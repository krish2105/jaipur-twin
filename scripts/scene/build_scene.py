"""`make scene`: bake data/raw/ into apps/web/public/scene/<hash>/ (docs/04_SCENE_PIPELINE.md).

Every step writes into a temporary folder; the folder is then named after a SHA-256 over its
files and moved into place, and scene/current.json points at it. Old hashes stay until the next
deploy so open tabs keep working. Scene folders are not committed to git (docs/14).
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import numpy as np
import yaml

from scripts.scene import build_chunks, build_grid, build_heights, build_rasters
from scripts.scene import build_places as build_places_module
from scripts.scene.build_boundaries import build_boundaries
from scripts.scene.build_far_lod import write_far
from scripts.scene.build_labels import build_labels
from scripts.scene.build_landmarks import snap_landmarks, write_landmarks
from scripts.scene.build_places import build_places
from scripts.scene.common import RAW, ROOT, extent_m, load_city, read_records
from scripts.scene.geo import write_json

SCENE_ROOT = ROOT / "apps" / "web" / "public" / "scene"
PIPELINE_VERSION = 1
HASH_LENGTH = 10

# Raw records that feed the bake, grouped into one credit line each, and those that do not.
CREDIT_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Buildings", ("overture_building", "overture_building_part")),
    ("Roads, rail and water", ("overture_segment", "overture_water")),
    ("City outline and landmark outlines", ("overture_division_area", "overture_land_use")),
    ("Landmark positions", ("overture_place",)),
    (
        "City walls, gates, metro, localities and landmark names",
        (
            "osm_walls_gates",
            "osm_metro",
            "osm_localities",
            "osm_heritage_tourism",
            "osm_landmark_features",
        ),
    ),
    ("Terrain", ("dem_",)),
    ("Ground and roof colour", ("s2_",)),
    ("Tree and water masks", ("worldcover_",)),
    ("Building height estimates", ("ob25d_",)),
    ("Wards", ("wards_",)),
)
NOT_USED = {
    "overture_land_cover": "not needed: tree cover comes from ESA WorldCover",
    "overture_division": "not needed: only the division areas are used",
    "overture_division_boundary": "not needed: only the division areas are used",
    "gtfs_jaipur_bus": "for the EventFlow layer; no licence stated, never redistributed",
    "gtfs_jaipur_metro": "for the EventFlow layer; no licence stated, never redistributed",
}


def group_of(key: str) -> str | None:
    for title, prefixes in CREDIT_GROUPS:
        if any(key == p or (p.endswith("_") and key.startswith(p)) for p in prefixes):
            return title
    return None


def clean_licence(text: str) -> str:
    """A licence note as a credit: instructions to ourselves ("Keep the ... column") dropped."""
    return re.split(r"\.\s+Keep\b", text)[0].strip().rstrip(".")


def credits(
    records: list[Any], footprint_sources: list[str] | None = None
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """One credit per group of raw records that fed the bake, and the records that did not.

    `footprint_sources` names the upstream datasets of the building footprints (Overture keeps
    them per feature), credited on the Buildings line. Raises when a record is neither credited
    nor listed as unused: a dataset cannot reach the scene without a credit line."""
    grouped: dict[str, list[Any]] = {}
    unused, unknown = [], []
    for record in records:
        title = group_of(record.key)
        if title:
            grouped.setdefault(title, []).append(record)
        elif record.key in NOT_USED:
            unused.append({"record": record.key, "why": NOT_USED[record.key]})
        else:
            unknown.append(record.key)
    if unknown:
        raise RuntimeError(f"raw records with no credit and no reason to skip: {unknown}")
    out = []
    for title, _ in CREDIT_GROUPS:
        members = grouped.get(title)
        if not members:
            continue
        datasets = sorted({re.split(r",|:| \(", m.dataset)[0] for m in members})
        notes = sorted(
            {m.note.split(";")[0] for m in members if m.note.startswith("OSM data as of")}
        )
        licences = sorted({clean_licence(m.licence) for m in members})
        text = f"{title}: {'; '.join(datasets)}"
        if title == "Ground and roof colour":
            dates = sorted({m.dataset.split(", ")[1] for m in members})
            text = (
                f"{title}: Copernicus Sentinel-2 L2A, {len(dates)} dates, {dates[0]} to {dates[-1]}"
            )
        if title == "Buildings" and footprint_sources:
            text += f", footprints from {', '.join(footprint_sources)}"
        if notes:
            text += f" ({notes[-1]})"
        if any(m.key.startswith("overture_") for m in members):
            text += ", © Overture Maps Foundation, © OpenStreetMap contributors"
        text += ". " + " / ".join(licences)
        out.append({"text": text, "records": sorted(m.key for m in members)})
    return out, unused


def git_sha() -> str:
    result = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True)
    return result.stdout.strip() or "unknown"


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def scene_hash(folder: Path) -> str:
    lines = [f"{p.name} {file_sha256(p)}" for p in sorted(folder.iterdir()) if p.is_file()]
    return hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()[:HASH_LENGTH]


def percent(part: int, whole: int) -> float:
    return round(100.0 * part / whole, 2) if whole else 0.0


def metro_service() -> dict[str, Any]:
    """Headway and dwell for the generated trains (assumptions in config/network.yaml and
    config/realism.yaml, carried with their flag so About can say so)."""
    network = yaml.safe_load((ROOT / "config" / "network.yaml").read_text(encoding="utf-8"))
    realism = yaml.safe_load((ROOT / "config" / "realism.yaml").read_text(encoding="utf-8"))
    dwell = (realism.get("transit") or {}).get("metro_dwell_s")
    return {
        "headway_min": network["metro"]["headway_min"],
        "dwell_s": dwell,
        "is_assumption": True,
        "source": "config/network.yaml metro.headway_min, config/realism.yaml metro_dwell_s",
    }


def indian(n: int) -> str:
    """Indian digit grouping: 856203 -> 8,56,203 (CLAUDE.md, Style)."""
    digits = str(abs(int(n)))
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return ("-" if n < 0 else "") + ",".join([*groups, tail])


def about_values(
    stats: dict,
    imagery_dates: list[str],
    boundary: dict,
    metro: dict,
    landmark_stats: dict,
    landmark_items: list[dict[str, Any]],
    sun_date: str,
    places: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Every number and condition the About text (config/about.yaml) may use, from this bake."""
    total = stats["total"]
    km = metro["metro_km_by_status"]
    heroes = [
        i
        for i in landmark_items
        if i.get("model") == "hero"
        and i.get("must")
        and i.get("snapped")
        and not i.get("footprint")
    ]
    return {
        "total": indian(total),
        "satellite_pct": percent(stats["satellite"], total),
        "default_pct": percent(stats["default"], total),
        "mapped_pct": percent(stats["mapped"], total),
        "curated_pct": percent(stats["curated"], total),
        "measured_pct": percent(stats["satellite"] + stats["mapped"] + stats["curated"], total),
        "imagery_n": len(imagery_dates),
        "imagery_first": imagery_dates[0],
        "imagery_last": imagery_dates[-1],
        "ward_polygons": boundary["ward_polygons"],
        "walled_city_missing": not boundary["walled_city_outline"],
        "walled_city_derived": bool(boundary["walled_city_outline"]),
        "walled_gap_m": boundary.get("walled_city_gap_closed_m"),
        "metro_operational_km": km.get("operational", 0),
        "metro_construction_km": km.get("under_construction", 0),
        "metro_proposed_km": km.get("proposed", 0),
        "landmarks_point": landmark_stats["snapped"] - landmark_stats["with_footprint"],
        "landmarks_snapped": landmark_stats["snapped"],
        "heroes_without_outline": bool(heroes),
        "heroes_without_outline_en": ", ".join(i["name"] for i in heroes),
        "heroes_without_outline_hi": ", ".join(i.get("name_hi") or i["name"] for i in heroes),
        "sun_date": sun_date,
        "places_kept": indian((places or {}).get("places", 0)),
        "places_linked": indian((places or {}).get("linked", 0)),
        "places_min_confidence": load_city_pois_min_confidence(),
        "curated_unmatched": (places or {}).get("curated_unmatched", 0),
        **life_values(),
    }


VEHICLE_ORDER = ("two_wheeler", "car", "auto_rickshaw", "e_rickshaw", "bus", "light_truck")


def life_values(realism: dict[str, Any] | None = None) -> dict[str, Any]:
    """The assumed vehicle mix, metro dwell and rain reactions (config/realism.yaml) for About."""
    path = ROOT / "config" / "realism.yaml"
    realism = realism or yaml.safe_load(path.read_text(encoding="utf-8"))
    mix = realism["vehicles"]["mix"]
    total = sum(mix.get(k, 0) for k in VEHICLE_ORDER) or 1
    shares = [str(round(100 * mix.get(k, 0) / total)) for k in VEHICLE_ORDER]
    reactions = realism["weather"]["reactions"]
    return {
        "vehicle_mix_pct": " / ".join(shares),
        "metro_dwell_s": realism["transit"]["metro_dwell_s"],
        "umbrella_pct": round(100 * reactions["umbrella_share"]),
        "people_rain_pct": round(100 * (1 - reactions["pedestrians_outdoors_factor"])),
    }


def load_city_pois_min_confidence() -> float:
    return float(build_places_module.load_pois()["filters"]["min_confidence"])


def about_text(values: dict[str, Any], config: dict[str, Any] | None = None) -> dict[str, Any]:
    """config/about.yaml filled with `values`: about, real, generated and limits, each {en, hi}.
    An entry with `when:` is kept only when that value is true. A missing placeholder fails."""
    config = config or yaml.safe_load((ROOT / "config" / "about.yaml").read_text(encoding="utf-8"))

    def fill(entry: dict[str, str]) -> dict[str, str]:
        return {lang: entry[lang].format(**values) for lang in ("en", "hi")}

    out: dict[str, Any] = {"about": fill(config["about"])}
    for key in ("real", "generated", "limits"):
        out[key] = [fill(e) for e in config[key] if not e.get("when") or values[e["when"]]]
    return out


def build(city: dict[str, Any] | None = None) -> Path:
    city = city or load_city()
    started = time.time()
    SCENE_ROOT.mkdir(parents=True, exist_ok=True)
    tmp = SCENE_ROOT / f".building-{os.getpid()}"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir()
    step = lambda name: print(f"[{time.time() - started:6.1f} s] {name}", flush=True)  # noqa: E731
    try:
        step("grid")
        lonlat = build_grid.fit_lonlat(city)
        grid_error = build_grid.roundtrip_error_m(lonlat, extent_m("detail", city))
        step("terrain")
        terrain = build_rasters.build_terrain(tmp, city)
        step("imagery")
        imagery = build_rasters.build_imagery(tmp, city)
        step("boundaries")
        bounds = build_boundaries(tmp)
        step("buildings: read and clean")
        buildings = build_heights.load_buildings(city)
        step("landmarks")
        landmarks = snap_landmarks(buildings)
        if landmarks.failures:
            raise RuntimeError("must landmarks did not snap:\n  " + "\n  ".join(landmarks.failures))
        buildings.cls[landmarks.heritage] = build_heights.CLASS_CODE["heritage"]
        step("buildings: heights, bases, roof colours")
        ladder = build_heights.assign_heights(
            buildings, landmarks.curated_m, terrain, imagery, bounds.walled_city, city
        )
        step("roads")
        roads = build_chunks.read_roads(city)
        step("chunks")
        chunked = build_chunks.write_chunks(tmp, buildings, roads, terrain.zmin, city)
        dropped_at_encoding = int((~chunked["kept"]).sum())
        buildings = buildings.subset(chunked["kept"])
        step("far LOD")
        far = write_far(tmp, buildings, roads, terrain.zmin, city)
        step("water")
        water_polygons, water_stats = build_chunks.build_water(tmp, city)
        step("masks")
        masks = build_rasters.build_masks(tmp, water_polygons, build_chunks.road_areas(roads), city)
        step("ambient occlusion")
        ao = build_rasters.build_ao(tmp, buildings.geoms, buildings.height, city)
        step("metro")
        metro = build_chunks.build_metro(tmp)
        step("landmarks and labels")
        write_landmarks(tmp, landmarks)
        labels = build_labels(
            tmp,
            bounds.wards,
            landmarks.items,
            roads,
            json.loads((tmp / "water.json").read_text(encoding="utf-8"))["areas"],
            json.loads((tmp / "metro.json").read_text(encoding="utf-8"))["stations"],
            city,
        )
        step("places and road names")
        road_kinds = build_chunks.structure_kinds(roads, water_polygons)
        road_names = build_chunks.write_road_names(tmp, roads, chunked["road_sources"], road_kinds)
        samples = build_chunks.road_samples(roads, road_kinds)
        (ROOT / "eval" / "results" / "scene").mkdir(parents=True, exist_ok=True)
        (ROOT / "eval" / "results" / "scene" / "road_samples.json").write_text(
            json.dumps(samples, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        kept = chunked["kept"]
        places = build_places(
            tmp,
            buildings.geoms,
            chunked["tile_id"][kept],
            chunked["slot"][kept],
            json.loads((tmp / "metro.json").read_text(encoding="utf-8"))["stations"],
            json.loads((tmp / "labels.json").read_text(encoding="utf-8")),
            landmarks.items,
            {str(n) for n in roads.names if n},
            city,
        )
        step("manifest")
        manifest = make_manifest(
            city,
            lonlat,
            grid_error,
            terrain,
            imagery,
            buildings,
            chunked,
            dropped_at_encoding,
            ladder,
            far,
            roads,
            bounds,
            landmarks,
            masks,
            ao,
            metro,
            water_stats,
            labels,
            tmp,
            places=places,
            road_names=road_names,
        )
        write_json(tmp / "manifest.json", manifest)
        digest = scene_hash(tmp)
        final = SCENE_ROOT / digest
        if final.exists():
            shutil.rmtree(final)
        tmp.rename(final)
        write_json(
            SCENE_ROOT / "current.json", {"hash": digest, "built_at": manifest["build"]["built_at"]}
        )
        step(f"done: scene/{digest}")
        print_stats(manifest, digest)
        return final
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def make_manifest(
    city,
    lonlat,
    grid_error,
    terrain,
    imagery,
    buildings,
    chunked,
    dropped_enc,
    ladder,
    far,
    roads,
    bounds,
    landmarks,
    masks,
    ao,
    metro,
    water,
    labels,
    folder: Path,
    places: dict[str, Any] | None = None,
    road_names: dict[str, Any] | None = None,
) -> dict[str, Any]:
    rasters, chunking = city["rasters"], city["chunking"]
    detail, region = extent_m("detail", city), extent_m("region", city)
    n = len(buildings)
    counts = np.bincount(buildings.source, minlength=4)
    chunk_files = sorted(folder.glob("c_*.bin"))
    bytes_total = sum(p.stat().st_size for p in chunk_files)
    gzip_total = sum(len(gzip.compress(p.read_bytes(), 6)) for p in chunk_files)
    stats = {
        "total": n,
        "curated": int(counts[0]),
        "mapped": int(counts[1]),
        "satellite": int(counts[2]),
        "default": int(counts[3]),
        "bytes_total": bytes_total,
        "bytes_per_building": round(chunked["building_bytes"] / n, 2) if n else 0,
        "gzip_bytes_total": gzip_total,
        "dropped": {**buildings.dropped, "degenerate_after_quantising": dropped_enc},
        "ladder": ladder,
        "buildings_in_walled_city": int(buildings.walled.sum()),
        "buildings_by_class": {
            name: int(c)
            for name, c in zip(
                build_heights.CLASSES,
                np.bincount(buildings.cls, minlength=len(build_heights.CLASSES)),
                strict=False,
            )
        },
        "roads": roads.stats,
        "masks_cover": masks,
        "ao": ao,
        "landmarks": landmarks.stats,
        "boundaries": bounds.stats,
        "metro": metro,
        "water": water,
        "labels": labels,
        "grid_roundtrip_max_m": round(grid_error, 6),
    }
    records = read_records()
    upstream = buildings.upstream_counts()
    stats["footprints_by_source"] = upstream
    credit_list, unused = credits(records, list(upstream))
    release = (RAW / "overture" / "RELEASE").read_text(encoding="utf-8").strip()
    osm_dates = sorted(
        {
            r.note.split(";")[0].replace("OSM data as of ", "")
            for r in records
            if r.note.startswith("OSM data as of")
        }
    )
    built_at = datetime.now(ZoneInfo(city["city"]["timezone"])).isoformat(timespec="seconds")
    sat_tiles = round((detail[2] - detail[0]) / rasters["raster_tile_m"])
    near = build_rasters.near_tiles(city)
    about = about_text(
        about_values(
            stats,
            imagery.dates,
            bounds.stats,
            metro,
            landmarks.stats,
            landmarks.items,
            city["sun"]["date"],
            places,
        )
    )
    if places is not None:
        stats["places"] = places
    if road_names is not None:
        stats["road_names"] = road_names
    pois = build_places_module.load_pois()
    realism = yaml.safe_load((ROOT / "config" / "realism.yaml").read_text(encoding="utf-8"))
    return {
        "version": 1,
        "city": city["city"]["id"],
        "origin": city["grid"]["origin"],
        "extent": list(detail),
        "axes": "extent and grid in metres: gx east, gy north. Scene: x = gx, z = -gy, y up",
        "chunk": chunking["chunk_m"],
        "tile": chunking["tile_m"],
        "ncx": round((detail[2] - detail[0]) / chunking["chunk_m"]),
        "ncy": round((detail[3] - detail[1]) / chunking["chunk_m"]),
        "chunkExt": "bin",
        "quantum": chunking["quantum_m"],
        "zmin": terrain.zmin,
        "zstep": terrain.step,
        "height": {
            "lo": "height_lo.png",
            "lo_res": rasters["height_lo_res_m"],
            "res": rasters["height_res_m"],
            "w": terrain.detail_spec.width,
            "h": terrain.detail_spec.height,
            "tile": round(rasters["near_tile_m"] / rasters["height_res_m"]),
            "nx": near,
            "ny": near,
            "pattern": "h_{i}_{j}.png",
        },
        "masks": {
            "res": rasters["masks_res_m"],
            "tile": round(rasters["near_tile_m"] / rasters["masks_res_m"]),
            "nx": near,
            "ny": near,
            "channels": "R water, G trees, B paved road",
        },
        "ao": {
            "res": rasters["ao_res_m"],
            "tile": round(rasters["near_tile_m"] / rasters["ao_res_m"]),
            "nx": near,
            "ny": near,
        },
        "sat": {
            "res": rasters["sat_res_m"],
            "tile": round(rasters["raster_tile_m"] / rasters["sat_res_m"]),
            "nx": sat_tiles,
            "ny": sat_tiles,
            "lo": "sat_lo.jpg",
            "lo_res": rasters["sat_lo_res_m"],
            "stretch": imagery.stretch,
        },
        "region": {
            "extent": list(region),
            "sat": {
                "file": "region_sat.jpg",
                "res": rasters["region_sat_res_m"],
                "w": round((region[2] - region[0]) / rasters["region_sat_res_m"]),
                "h": round((region[3] - region[1]) / rasters["region_sat_res_m"]),
            },
            "height": {
                "file": "region_h.png",
                "res": rasters["region_height_res_m"],
                "w": terrain.region_spec.width,
                "h": terrain.region_spec.height,
            },
        },
        "raster_layout": "rows north to south, columns west to east; a pixel's value belongs to "
        "its centre; tile {i}_{j}: i counted east, j counted north, from the south-west",
        "chunks": chunked["chunks"],
        "chunk_layout": "tile t = ty * 4 + tx inside a chunk, counted east and north; vertices "
        "are (x - x_sw, z - z_sw) in units of the header's quantum_cm",
        "far": far,
        "stats": stats,
        "height_sources": list(build_heights.SOURCES),
        "building_classes": list(build_heights.CLASSES),
        "road_classes": list(build_chunks.ROAD_CLASSES),
        "lonlat": lonlat,
        "files": {
            "labels": "labels.json",
            "boundaries": "boundaries.json",
            "landmarks": "landmarks.json",
            "metro": "metro.json",
            "water": "water.json",
        },
        "sun_date": city["sun"]["date"],
        # Values the engine draws with, copied from config so the engine hard-codes none of them.
        "buildings": {
            "floor_height_m": city["buildings"]["floor_height_m"],
            "default_height_m": city["buildings"]["default_height_m"],
            "wall_skirt_m": city["buildings"]["wall_skirt_m"],
        },
        "metro_service": metro_service(),
        # Phase 4R: weather, rain, reactions and bridge drawing values, from config/realism.yaml.
        "realism": {
            k: realism[k]
            for k in ("weather", "bridges", "lookaround", "vehicles", "people", "transit")
            if k in realism
        },
        "places": {
            "groups": [
                {
                    "id": gid,
                    "label": g["label"],
                    "label_hi": g["label_hi"],
                    "glyph": g.get("glyph", "·"),
                    "default_on": bool(g.get("default_on")),
                    "chip": bool(g.get("chip", True)),
                }
                for gid, g in pois["groups"].items()
            ],
            "confidence_bands": pois["confidence_bands"],
            "never_show": pois["card"]["never_show"],
            "icons": "pois_{cx}_{cy}.json",
            "details": "poi_details_{cx}_{cy}_{t}.json",
            "roads": "roads_{cx}_{cy}.json",
            "search": "search.json",
            "source": "Overture Maps places",
        },
        "sun": {
            "date": city["sun"]["date"],
            "lat": city["sun"]["location"]["lat"],
            "lon": city["sun"]["location"]["lon"],
            "presets": city["sun"]["presets"],
        },
        # The engine reads these rather than hard-coding them (CLAUDE.md, config/city.yaml).
        "quality_tiers": city["quality_tiers"],
        "budgets": city["budgets"],
        "imagery_dates": imagery.dates,
        "sources": [c["text"] for c in credit_list],
        "credits": credit_list,
        "not_used": unused,
        "about": about,
        "limits": [entry["en"] for entry in about["limits"]],
        "generated": [entry["en"] for entry in about["generated"]],
        "build": {
            "git_sha": git_sha(),
            "built_at": built_at,
            "overture_release": release,
            "osm_data_as_of": osm_dates[-1] if osm_dates else None,
            "pipeline_version": PIPELINE_VERSION,
        },
    }


def print_stats(manifest: dict[str, Any], digest: str) -> None:
    s = manifest["stats"]
    total = s["total"]
    print(f"\nScene {digest}")
    print(f"  buildings            {total:,}")
    for name in ("curated", "mapped", "satellite", "default"):
        print(f"    {name:<10}         {s[name]:>9,}  {percent(s[name], total):6.2f} %")
    print(f"  chunks               {len(manifest['chunks'])}")
    print(f"  chunk bytes          {s['bytes_total']:,} (gzip {s['gzip_bytes_total']:,})")
    print(f"  bytes per building   {s['bytes_per_building']}")
    print(
        f"  far LOD              {manifest['far']['buildings']:,} buildings, "
        f"{manifest['far']['roads']:,} roads, {manifest['far']['bytes']:,} bytes"
    )
    print(
        f"  landmarks            {s['landmarks']['must_snapped']}/{s['landmarks']['must']} "
        f"must snapped, {s['landmarks']['snapped']}/{s['landmarks']['landmarks']} in all"
    )
    print(f"  grid round-trip      {s['grid_roundtrip_max_m']} m max")


def main() -> int:
    try:
        build()
    except RuntimeError as error:
        print(f"\nBAKE FAILED: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
