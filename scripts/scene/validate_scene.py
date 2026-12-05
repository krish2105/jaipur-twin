"""`make scene-check`: validate the current bake (docs/04_SCENE_PIPELINE.md section 12).

Reads only the scene folder (plus data/raw/_records/ and config/ for the cross-checks), decodes
every chunk with the reference decoder, writes eval/results/scene_<YYYYMMDD-HHMM>.json and a
contact sheet eval/results/scene/contact_<hash>.png. Exit status 1 when any check fails.
"""

from __future__ import annotations

import gzip
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import mapbox_earcut
import numpy as np
import shapely
import yaml
from PIL import Image

from scripts.scene import build_grid, jtc1
from scripts.scene.build_rasters import unpack_elevation
from scripts.scene.build_scene import SCENE_ROOT, credits, git_sha
from scripts.scene.common import ROOT, extent_m, load_city, read_records

RESULTS = ROOT / "eval" / "results"
MAX_FILE_MIB = 25
HOST_FILE_LIMIT = 20_000  # Cloudflare free plan, files per Worker version (docs/15)
EXPECTED_WARDS = 150
PANEL = 600


@dataclass
class Check:
    name: str
    passed: bool
    detail: str


def decode_chunk(path: str) -> dict[str, Any]:
    """Counts and first-vertex positions of one chunk file (runs in a worker process)."""
    header, tiles = jtc1.decode_file(Path(path).read_bytes())
    q = header.quantum_cm / 100.0
    n_tiles, r_tiles, sources, xs, ys = [], [], [], [], []
    min_ring, max_height_dm, untriangulated = 99, 0, 0
    per = round(np.sqrt(header.tile_count))
    for t, (buildings, roads) in enumerate(tiles):
        n_tiles.append(0 if buildings is None else len(buildings.height_dm))
        r_tiles.append(0 if roads is None else len(roads.cls))
        if buildings is None:
            continue
        tx, ty = t % per, t // per
        for rings in buildings.rings:
            vertices = np.vstack(rings).astype(np.float64)
            ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
            triangles = len(mapbox_earcut.triangulate_float64(vertices, ends)) // 3
            untriangulated += triangles == 0
        sources.append(buildings.flags & jtc1.SOURCE_BITS)
        first = np.array([rings[0][0] for rings in buildings.rings])
        xs.append(first[:, 0] * q + tx * 1000.0)
        ys.append(ty * 1000.0 - first[:, 1] * q)
        min_ring = min(min_ring, min(len(r) for rings in buildings.rings for r in rings))
        max_height_dm = max(max_height_dm, int(buildings.height_dm.max()))

    def cat(parts: list[np.ndarray], dtype: Any) -> np.ndarray:
        return np.concatenate(parts) if parts else np.zeros(0, dtype)

    return {
        "cx": header.cx,
        "cy": header.cy,
        "n": n_tiles,
        "r": r_tiles,
        "sources": cat(sources, np.uint8),
        "x": cat(xs, float),
        "y": cat(ys, float),
        "min_ring": min_ring,
        "max_height_dm": max_height_dm,
        "quantum_cm": header.quantum_cm,
        "untriangulated": untriangulated,
    }


def check_chunks(folder: Path, manifest: dict[str, Any]) -> tuple[list[Check], dict[str, Any]]:
    files = sorted(folder.glob("c_*.bin"))
    with ProcessPoolExecutor() as pool:
        decoded = list(pool.map(decode_chunk, [str(f) for f in files]))
    listed = {(c["cx"], c["cy"]): c for c in manifest["chunks"]}
    stats = manifest["stats"]
    sources = np.bincount(np.concatenate([d["sources"] for d in decoded]), minlength=4)
    total = int(sum(sum(d["n"]) for d in decoded))
    mismatched = [
        f"{d['cx']},{d['cy']}"
        for d in decoded
        if listed.get((d["cx"], d["cy"]), {}).get("n") != d["n"]
        or listed.get((d["cx"], d["cy"]), {}).get("r") != d["r"]
    ]
    by_source = [stats[s] for s in ("curated", "mapped", "satellite", "default")]
    checks = [
        Check(
            "height sources sum to the total",
            sum(by_source) == stats["total"],
            f"{' + '.join(map(str, by_source))} = {sum(by_source)} vs total {stats['total']}",
        ),
        Check(
            "buildings in the chunk files equal the total",
            total == stats["total"],
            f"{total} decoded vs {stats['total']} in the manifest",
        ),
        Check(
            "height sources in the files equal the manifest",
            sources.tolist() == by_source,
            f"decoded {sources.tolist()}",
        ),
        Check(
            "per-tile counts match the manifest",
            not mismatched and len(decoded) == len(listed),
            f"{len(decoded)} files, {len(listed)} listed, mismatched: {mismatched or 'none'}",
        ),
        Check(
            "every ring has at least 3 vertices",
            min(d["min_ring"] for d in decoded) >= 3,
            f"shortest ring {min(d['min_ring'] for d in decoded)}",
        ),
        Check(
            "every footprint triangulates (earcut)",
            sum(d["untriangulated"] for d in decoded) == 0,
            f"{sum(d['untriangulated'] for d in decoded)} footprints gave no triangles",
        ),
    ]
    x0, y0, _, _ = extent_m("detail")
    chunk = manifest["chunk"]
    points = {
        "x": np.concatenate([d["x"] + x0 + d["cx"] * chunk for d in decoded]),
        "y": np.concatenate([d["y"] + y0 + d["cy"] * chunk for d in decoded]),
        "source": np.concatenate([d["sources"] for d in decoded]),
    }
    return checks, points


def check_far(folder: Path, manifest: dict[str, Any]) -> Check:
    header, tiles = jtc1.decode_file((folder / manifest["far"]["file"]).read_bytes())
    n = sum(0 if b is None else len(b.height_dm) for b, _ in tiles)
    r = sum(0 if r is None else len(r.cls) for _, r in tiles)
    ok = (
        header.flags & jtc1.FLAG_FAR
        and n == manifest["far"]["buildings"]
        and r == manifest["far"]["roads"]
    )
    return Check(
        "far.bin decodes and matches the manifest",
        bool(ok),
        f"{n} buildings, {r} roads, {header.tile_count} tiles at {header.quantum_cm} cm",
    )


def check_files(folder: Path) -> tuple[list[Check], float]:
    files = [p for p in folder.rglob("*") if p.is_file()]
    biggest = max(files, key=lambda p: p.stat().st_size)
    mib = biggest.stat().st_size / 2**20
    total = sum(p.stat().st_size for p in files) / 2**20
    return [
        Check(
            f"no file over {MAX_FILE_MIB} MiB",
            mib <= MAX_FILE_MIB,
            f"largest {biggest.name} {mib:.2f} MiB; {len(files)} files, {total:.1f} MiB in all",
        ),
        Check(
            "file count under the host limit",
            len(files) < HOST_FILE_LIMIT,
            f"{len(files)} of {HOST_FILE_LIMIT}",
        ),
    ], round(mib, 3)


def check_grid(manifest: dict[str, Any]) -> tuple[list[Check], float]:
    detail = build_grid.roundtrip_error_m(manifest["lonlat"], extent_m("detail"))
    region = build_grid.roundtrip_error_m(manifest["lonlat"], extent_m("region"))
    return [
        Check("grid round-trip under 0.1 m in DETAIL", detail < 0.1, f"{detail:.4f} m"),
        Check("grid round-trip under 5 m in REGION", region < 5.0, f"{region:.4f} m"),
    ], detail


def check_landmarks(folder: Path) -> tuple[Check, float]:
    items = json.loads((folder / "landmarks.json").read_text(encoding="utf-8"))["landmarks"]
    with (ROOT / "config" / "landmarks.yaml").open(encoding="utf-8") as handle:
        musts = {lm["id"] for lm in yaml.safe_load(handle)["landmarks"] if lm.get("must")}
    snapped = {i["id"] for i in items if i.get("snapped")}
    missing = sorted(musts - snapped)
    share = (len(musts) - len(missing)) / len(musts) if musts else 1.0
    return Check(
        "every must landmark snapped",
        not missing,
        f"{len(musts) - len(missing)} of {len(musts)}; missing: {missing or 'none'}",
    ), share


def check_labels(folder: Path) -> Check:
    labels = json.loads((folder / "labels.json").read_text(encoding="utf-8"))
    x0, y0, x1, y1 = extent_m("region")
    outside = [lb["n"] for lb in labels if not (x0 <= lb["x"] <= x1 and -y1 <= lb["z"] <= -y0)]
    return Check(
        "every label inside REGION",
        not outside,
        f"{len(labels)} labels; outside: {outside[:5] or 'none'}",
    )


def check_wards(folder: Path) -> Check:
    wards = json.loads((folder / "boundaries.json").read_text(encoding="utf-8"))["wards"]["items"]
    bad = []
    for ward in wards:
        for rings in ward["polygons"]:
            polygon = shapely.Polygon(rings[0], rings[1:])
            if not polygon.is_valid:
                bad.append(ward["number"])
    return Check(
        f"wards: {EXPECTED_WARDS} polygons, none self-intersecting",
        len(wards) == EXPECTED_WARDS and not bad,
        f"{len(wards)} wards; invalid: {sorted(set(bad)) or 'none'}",
    )


def check_attribution(manifest: dict[str, Any]) -> Check:
    records = read_records()
    expected, unused = credits(records)
    credited = {k for c in manifest["credits"] for k in c["records"]}
    skipped = {u["record"] for u in manifest["not_used"]}
    missing = sorted({r.key for r in records} - credited - skipped)
    ok = (
        not missing
        and manifest["sources"] == [c["text"] for c in manifest["credits"]]
        and all(c["text"] for c in manifest["credits"])
        and {k for c in expected for k in c["records"]} <= credited
    )
    return Check(
        "one credit for every dataset that fed the bake",
        ok,
        f"{len(manifest['sources'])} credit lines; {len(credited)} records credited, "
        f"{len(skipped)} not used; uncredited: {missing or 'none'}",
    )


def check_rasters(folder: Path, manifest: dict[str, Any]) -> Check:
    problems = []
    h = manifest["height"]
    lo = Image.open(folder / h["lo"]).size
    if lo != (round(h["w"] * h["res"] / h["lo_res"]), round(h["h"] * h["res"] / h["lo_res"])):
        problems.append(f"{h['lo']} size")
    if (h["tile"] * h["nx"], h["tile"] * h["ny"]) != (h["w"], h["h"]):
        problems.append("height tiles do not cover the height grid")
    for key, prefix in (("height", "h"), ("masks", "masks"), ("ao", "ao"), ("sat", "sat")):
        spec = manifest[key]
        ext = "jpg" if key == "sat" else "png"
        for i in range(spec["nx"]):
            for j in range(spec["ny"]):
                path = folder / f"{prefix}_{i}_{j}.{ext}"
                if not path.exists() or Image.open(path).size != (spec["tile"], spec["tile"]):
                    problems.append(path.name)
    return Check(
        "rasters present at the manifest's sizes", not problems, f"problems: {problems or 'none'}"
    )


def check_places(folder: Path, manifest: dict[str, Any]) -> Check:
    """Phase 4R: icon files within budget, details beside them, road names, search index."""
    places = manifest.get("places")
    if not places:
        return Check("places and road names baked", False, "manifest has no places block")
    budget_kb = 60
    problems, largest = [], 0.0
    for chunk in manifest["chunks"]:
        key = f"{chunk['cx']}_{chunk['cy']}"
        icons = folder / f"pois_{key}.json"
        if icons.exists():
            kb = len(gzip.compress(icons.read_bytes(), 6)) / 1024
            largest = max(largest, kb)
            if kb > budget_kb:
                problems.append(f"{icons.name} {kb:.1f} KB")
            if not any(folder.glob(f"poi_details_{key}_*.json")):
                problems.append(f"poi_details_{key}_*.json missing")
        if sum(chunk["r"]) and not (folder / f"roads_{key}.json").exists():
            problems.append(f"roads_{key}.json missing")
    if not (folder / places["search"]).exists():
        problems.append("search.json missing")
    return Check(
        "places and road names baked, icons within 60 KB gzip a chunk",
        not problems,
        f"largest icon file {largest:.1f} KB; problems: {problems or 'none'}",
    )


# ---- contact sheet ----


def mosaic(folder: Path, prefix: str, spec: dict[str, Any], mode: str) -> np.ndarray:
    """Join tiles {prefix}_{i}_{j}.png (i east, j north) into one array, north row first."""
    rows = [
        np.hstack(
            [
                np.asarray(Image.open(folder / f"{prefix}_{i}_{j}.png").convert(mode))
                for i in range(spec["nx"])
            ]
        )
        for j in reversed(range(spec["ny"]))
    ]
    return np.vstack(rows)


def panel_points(points: dict[str, np.ndarray], values: np.ndarray | None, extent, size=PANEL):
    x0, y0, x1, y1 = extent
    col = np.clip(((points["x"] - x0) / (x1 - x0) * size).astype(int), 0, size - 1)
    row = np.clip(((y1 - points["y"]) / (y1 - y0) * size).astype(int), 0, size - 1)
    return col, row


def contact_sheet(
    folder: Path, manifest: dict[str, Any], points: dict[str, np.ndarray], out: Path
) -> None:
    extent = extent_m("detail")
    z = unpack_elevation(
        mosaic(folder, "h", manifest["height"], "RGB"), manifest["zmin"], manifest["zstep"]
    )
    dzdy, dzdx = np.gradient(z.astype(float), manifest["height"]["res"])
    shade = np.clip(0.5 + (dzdx * -0.7 + dzdy * 0.7) * 2, 0, 1)
    hill = Image.fromarray((shade * 255).astype(np.uint8)).resize((PANEL, PANEL))

    col, row = panel_points(points, None, extent)
    density = np.zeros((PANEL, PANEL))
    np.add.at(density, (row, col), 1)
    dens = Image.fromarray(
        (np.clip(np.log1p(density) / np.log1p(density.max()), 0, 1) * 255).astype(np.uint8)
    )

    colours = np.array([[230, 60, 200], [40, 120, 240], [250, 170, 30], [150, 150, 150]], np.uint8)
    src = np.full((PANEL, PANEL, 3), 255, np.uint8)
    order = np.argsort(points["source"])[::-1]  # rarer sources drawn last, on top
    src[row[order], col[order]] = colours[points["source"][order]]
    source_map = Image.fromarray(src)

    ao = Image.fromarray(mosaic(folder, "ao", manifest["ao"], "L")).resize((PANEL, PANEL))
    sat = Image.open(folder / manifest["sat"]["lo"]).convert("RGB").resize((PANEL, PANEL))

    sheet = Image.new("RGB", (PANEL * 5 + 40, PANEL + 20), "white")
    for k, panel in enumerate([hill, dens, source_map, ao, sat]):
        sheet.paste(panel.convert("RGB"), (10 + k * (PANEL + 5), 10))
    out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out)


def main() -> int:
    current = json.loads((SCENE_ROOT / "current.json").read_text(encoding="utf-8"))
    folder = SCENE_ROOT / current["hash"]
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    print(f"Checking scene {current['hash']}")

    grid_checks, grid_error = check_grid(manifest)
    chunk_checks, points = check_chunks(folder, manifest)
    file_checks, largest = check_files(folder)
    landmark_check, snapped_share = check_landmarks(folder)
    attribution = check_attribution(manifest)
    checks = [
        *grid_checks,
        *chunk_checks,
        check_far(folder, manifest),
        *file_checks,
        landmark_check,
        check_labels(folder),
        check_wards(folder),
        attribution,
        check_rasters(folder, manifest),
        check_places(folder, manifest),
    ]
    for c in checks:
        print(f"  {'PASS' if c.passed else 'FAIL'}  {c.name}: {c.detail}")

    sheet = RESULTS / "scene" / f"contact_{current['hash']}.png"
    contact_sheet(folder, manifest, points, sheet)
    print(
        f"  contact sheet: {sheet.relative_to(ROOT)} "
        "(hillshade | building density | height source | AO | imagery)"
    )

    stats = manifest["stats"]
    city = load_city()
    now = datetime.now(ZoneInfo(city["city"]["timezone"]))
    result = {
        "suite": "scene",
        "git_sha": git_sha(),
        "timestamp": now.isoformat(timespec="seconds"),
        "models": [],
        "dataset_version": {
            "scene_hash": current["hash"],
            "overture_release": manifest["build"]["overture_release"],
            "osm_data_as_of": manifest["build"]["osm_data_as_of"],
            "sentinel2_dates": manifest["imagery_dates"],
        },
        "is_synthetic": False,
        "metrics": {
            "grid_roundtrip_max_m": round(grid_error, 6),
            "height_sources_sum_equals_total": chunk_checks[0].passed and chunk_checks[2].passed,
            "max_file_mib": largest,
            "must_landmarks_snapped": round(snapped_share, 4),
            "attribution_complete": attribution.passed,
            "buildings_total": stats["total"],
            "height_source_percent": {
                s: round(100 * stats[s] / stats["total"], 2)
                for s in ("curated", "mapped", "satellite", "default")
            },
            "chunks": len(manifest["chunks"]),
            "chunk_bytes_total": stats["bytes_total"],
            "bytes_per_building": stats["bytes_per_building"],
            "checks": {c.name: c.passed for c in checks},
        },
        "n": stats["total"],
        "split": "DETAIL extent of config/city.yaml",
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    out = RESULTS / f"scene_{now:%Y%m%d-%H%M}.json"
    out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"  saved {out.relative_to(ROOT)}")
    failed = [c.name for c in checks if not c.passed]
    if failed:
        print(f"\nSCENE CHECK FAILED: {'; '.join(failed)}")
        return 1
    print("\nAll scene checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
