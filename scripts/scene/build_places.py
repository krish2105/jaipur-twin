"""Clickable places (docs/16 section 3, config/pois.yaml).

Overture places inside DETAIL, kept when confidence and status pass `filters`, put in the first
group whose categories they carry, ranked by kind (never by quality), linked to the building that
contains them, and written per 4 km chunk:

- `pois_{cx}_{cy}.json`: icons, capped per 1 km tile by rank; and every kept place's building link.
- `poi_details_{cx}_{cy}_{t}.json`: what a card shows, per 1 km tile t, fetched on click
  (address, phone, website, category, dataset, confidence). Nothing the open dataset lacks.
- `search.json`: names of places, landmarks and labels for the search box (loaded on first use).

Curated name seeds in `config/pois.yaml` are matched against the map by name only; a seed that does
not match is reported in eval/results/scene/unmatched_pois.json and dropped, never placed by guess.
"""

from __future__ import annotations

import gzip
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import shapely
import yaml

from scripts.scene.common import ROOT, extent_m, load_city, today_ist
from scripts.scene.geo import overture_names, project, read_overture, to_grid, write_json

RESULTS = ROOT / "eval" / "results" / "scene"
CURATED_GROUP = {"luxury_hotels": "hotels", "malls": "shopping", "hospitals": "health"}


def load_pois() -> dict[str, Any]:
    return yaml.safe_load((ROOT / "config" / "pois.yaml").read_text(encoding="utf-8"))


def group_of(categories: set[str], groups: dict[str, Any], exclude: set[str]) -> str | None:
    """The first group (config order) that lists any of the place's categories; None if excluded."""
    if categories & exclude:
        return None
    for name, group in groups.items():
        if categories & set(group["match"]):
            return name
    return None


def rank_of(categories: set[str], ranks: dict[int, list[str]]) -> int:
    for rank in sorted(ranks):
        if categories & set(ranks[rank]):
            return int(rank)
    return 3


def normalise(name: str) -> str:
    """Lower case, letters and digits only, single spaces: for matching names, never for display."""
    return " ".join(re.sub(r"[^a-z0-9]+", " ", (name or "").lower()).split())


GENERIC = {"jaipur", "hotel", "hospital", "mall", "garden", "palace", "the", "rajasthan", "india"}


def match_quality(seed: str, name: str) -> int:
    """0 no match; 3 the same name; 2 the seed inside a longer name (whole words); 1 a shorter
    name inside the seed, only when it carries at least 60 % of the seed's distinctive words."""
    a, b = normalise(seed), normalise(name)
    if not a or not b:
        return 0
    if a == b:
        return 3
    if f" {a} " in f" {b} " and len(a) >= 4:
        return 2
    words_a = [w for w in a.split() if w not in GENERIC]
    words_b = [w for w in b.split() if w not in GENERIC]
    if f" {b} " in f" {a} " and words_b and len(b.split()) >= 2 and words_a:
        if len(set(words_b) & set(words_a)) / len(words_a) >= 0.6:
            return 1
    return 0


def name_matches(seed: str, name: str) -> bool:
    return match_quality(seed, name) > 0


def band(confidence: float, bands: dict[str, float]) -> str:
    for label in ("high", "medium", "low"):
        if confidence >= bands[label]:
            return label
    return "low"


@dataclass
class Place:
    key: str  # chunk-local reference "cx_cy_i", set when written
    oid: str
    name: str
    name_hi: str
    x: float
    z: float
    group: str
    rank: int
    category: str
    confidence: float
    dataset: str
    address: str
    phone: str
    website: str
    tag: str = ""
    tile: int = -1  # the linked building's global tile id
    building: int = -1  # the linked building's index in that tile
    tx: int = 0  # the place's own 1 km tile, counted east and north
    ty: int = 0


def read_places(cfg: dict[str, Any], city: dict[str, Any]) -> tuple[list[Place], dict[str, Any]]:
    rows = read_overture(
        "place",
        [
            "id",
            "names",
            "confidence",
            "operating_status",
            "basic_category",
            "taxonomy",
            "addresses",
            "phones",
            "websites",
            "sources",
        ],
    )
    primary, hindi = overture_names(rows["names"])
    points = project(rows["geometry"], to_grid())
    x0, y0, x1, y1 = extent_m("detail", city)
    f = cfg["filters"]
    exclude_status = set(f["exclude_operating_status"])
    exclude_cat = set(f["exclude_categories"])
    groups = cfg["groups"]
    taxonomy: dict[str, int] = {}
    counts = {"read": 0, "outside": 0, "low_confidence": 0, "closed": 0, "no_name": 0}
    counts.update({"excluded_sensitive_or_ungrouped": 0})
    out: list[Place] = []
    for i, point in enumerate(points):
        gx, gy = shapely.get_x(point), shapely.get_y(point)
        if not (x0 <= gx < x1 and y0 <= gy < y1):
            counts["outside"] += 1
            continue
        counts["read"] += 1
        tax = rows["taxonomy"][i] or {}
        cats = {c for c in (tax.get("hierarchy") or []) if c}
        cats |= {c for c in (tax.get("primary"), rows["basic_category"][i]) if c}
        for c in tax.get("hierarchy") or []:
            taxonomy[c] = taxonomy.get(c, 0) + 1
        confidence = float(rows["confidence"][i] or 0)
        if confidence < f["min_confidence"]:
            counts["low_confidence"] += 1
            continue
        if (rows["operating_status"][i] or "") in exclude_status:
            counts["closed"] += 1
            continue
        if f.get("require_name", True) and not primary[i]:
            counts["no_name"] += 1
            continue
        group = group_of(cats, groups, exclude_cat)
        if group is None:
            counts["excluded_sensitive_or_ungrouped"] += 1
            continue
        address = (rows["addresses"][i] or [{}])[0] or {}
        sources = rows["sources"][i] or [{}]
        out.append(
            Place(
                key="",
                oid=str(rows["id"][i]),
                name=str(primary[i]),
                name_hi=str(hindi[i] or ""),
                x=round(float(gx), 1),
                z=round(float(-gy), 1),
                group=group,
                rank=rank_of(cats, cfg["rank"]),
                category=str(tax.get("primary") or rows["basic_category"][i] or group),
                confidence=round(confidence, 2),
                dataset=str(sources[0].get("dataset") or ""),
                address=", ".join(
                    p for p in (address.get("freeform"), address.get("locality")) if p
                ),
                phone=str((rows["phones"][i] or [""])[0] or ""),
                website=str((rows["websites"][i] or [""])[0] or ""),
            )
        )
    counts["kept"] = len(out)
    return out, {
        "counts": counts,
        "taxonomy": dict(sorted(taxonomy.items(), key=lambda kv: -kv[1])),
    }


#: A place geocoded just outside its building (often on the street front) links to the nearest
#: footprint within this distance.
LINK_NEAR_M = 10.0


def link_buildings(
    places: list[Place], geoms: np.ndarray, tile_id: np.ndarray, slot: np.ndarray
) -> dict[str, int]:
    """Set each place's building (global tile id, index in tile): the footprint that contains it,
    else the nearest within LINK_NEAR_M metres."""
    tree = shapely.STRtree(geoms)
    pts = shapely.points([p.x for p in places], [-p.z for p in places])
    which_place, which_building = tree.query(pts, predicate="within")
    inside = near = 0
    for p, b in zip(which_place, which_building, strict=True):
        place = places[int(p)]
        if place.building >= 0 or tile_id[b] < 0:
            continue
        place.tile, place.building = int(tile_id[b]), int(slot[b])
        inside += 1
    rest = np.array([i for i, p in enumerate(places) if p.building < 0], dtype=np.int64)
    if len(rest):
        idx, dist = tree.query_nearest(pts[rest], max_distance=LINK_NEAR_M, return_distance=True)
        best: dict[int, tuple[float, int]] = {}
        for (k, b), d in zip(idx.T, dist, strict=True):
            if tile_id[b] < 0:
                continue
            i = int(rest[k])
            if i not in best or d < best[i][0]:
                best[i] = (float(d), int(b))
        for i, (_, b) in best.items():
            places[i].tile, places[i].building = int(tile_id[b]), int(slot[b])
            near += 1
    return {"inside": inside, "near": near}


def match_curated(
    places: list[Place], cfg: dict[str, Any], road_names: set[str]
) -> dict[str, dict[str, Any]]:
    """Match each curated seed by name; tag luxury hotels (never "5-star" without a source)."""
    report: dict[str, dict[str, Any]] = {}
    curated = cfg.get("curated", {})
    for kind, block in curated.items():
        matched, unmatched = {}, []
        for seed in block.get("names", []):
            if kind == "bridges_and_flyovers":
                hits = sorted((-match_quality(seed, n), len(n), n) for n in road_names)
                hit = hits[0][2] if hits and hits[0][0] < 0 else None
                (matched.__setitem__(seed, hit) if hit else unmatched.append(seed))
                continue
            group = CURATED_GROUP.get(kind)
            scored = [
                (q, p)
                for p in places
                if (group is None or p.group == group) and (q := match_quality(seed, p.name)) > 0
            ]
            if not scored:
                unmatched.append(seed)
                continue
            # Best: the closest name (exact, then fewest extra words), then confidence.
            best = max(
                scored,
                key=lambda qp: (qp[0], -len(normalise(qp[1].name).split()), qp[1].confidence),
            )[1]
            matched[seed] = best.name
            best.rank = 1
            if kind == "luxury_hotels":
                best.tag = block.get("tag_until_confirmed", "")
        report[kind] = {"matched": matched, "unmatched": unmatched}
    return report


def write_places(
    out: Path,
    places: list[Place],
    metro_stations: list[dict[str, Any]],
    cfg: dict[str, Any],
    city: dict[str, Any],
) -> dict[str, Any]:
    chunking = city["chunking"]
    x0, y0, _, _ = extent_m("detail", city)
    per = round(chunking["chunk_m"] / chunking["tile_m"])
    tiles_x = round((extent_m("detail", city)[2] - x0) / chunking["tile_m"])
    group_names = list(cfg["groups"])
    # Metro stations from metro.json are transit places too (one each; Overture copies within
    # 150 m named "... metro station" are dropped in their favour).
    stations = [s for s in metro_stations if s.get("position")]
    kept = []
    for p in places:
        near_station = any(
            np.hypot(p.x - s["position"][0], p.z - s["position"][1]) < 150 for s in stations
        )
        if near_station and "metro" in p.name.lower():
            continue
        kept.append(p)
    for s in stations:
        kept.append(
            Place(
                key="",
                oid=s["id"],
                name=s["name"],
                name_hi=s.get("name_hi") or "",
                x=s["position"][0],
                z=s["position"][1],
                group="transit",
                rank=1,
                category="metro_station",
                confidence=1.0,
                dataset="OpenStreetMap",
                address="",
                phone="",
                website="",
                tag="under_construction" if s.get("status") != "operational" else "",
            )
        )
    chunks: dict[tuple[int, int], list[Place]] = {}
    for p in kept:
        p.tx = int((p.x - x0) // chunking["tile_m"])
        p.ty = int((-p.z - y0) // chunking["tile_m"])
        chunks.setdefault((p.tx // per, p.ty // per), []).append(p)
    stats = {"icons": 0, "places": len(kept), "linked": 0, "files": 0, "bytes": 0, "by_group": {}}
    search: list[list[Any]] = []
    largest_gz = 0
    for (cx, cy), items in sorted(chunks.items()):
        items.sort(key=lambda p: (p.rank, -p.confidence))
        per_tile: dict[tuple[int, int], int] = {}
        icons, by_building, details = [], {}, {}
        details_by_tile: dict[int, dict[str, Any]] = {}
        for i, p in enumerate(items):
            t = (p.ty % per) * per + (p.tx % per)
            p.key = f"{cx}_{cy}_{t}_{i}"
            details = details_by_tile.setdefault(t, {})
            tile_xy = (p.tx, p.ty)
            n = per_tile.get(tile_xy, 0)
            icon = cfg["groups"][p.group].get("chip", True) and n < cfg["filters"]["max_per_tile"]
            if icon:
                per_tile[tile_xy] = n + 1
                icons.append(
                    [i, p.x, p.z, group_names.index(p.group), p.rank, p.name, p.name_hi, t]
                )
            if p.building >= 0:
                by_building[f"{p.tile}:{p.building}"] = f"{t}_{i}"
                stats["linked"] += 1
            details[str(i)] = {
                "n": p.name,
                "h": p.name_hi,
                "x": p.x,
                "z": p.z,
                "g": p.group,
                "c": p.category,
                "a": p.address,
                "p": p.phone,
                "w": p.website,
                "d": p.dataset,
                "conf": p.confidence,
                "band": band(p.confidence, cfg["confidence_bands"]),
                "id": p.oid,
                "tag": p.tag,
                "b": [p.tile, p.building] if p.building >= 0 else None,
            }
            stats["by_group"][p.group] = stats["by_group"].get(p.group, 0) + 1
            search.append([p.name, p.name_hi, p.group, p.x, p.z, p.key])
        stats["icons"] += len(icons)
        size = write_json(out / f"pois_{cx}_{cy}.json", {"items": icons, "buildings": by_building})
        stats["bytes"] += size
        largest_gz = max(
            largest_gz, len(gzip.compress((out / f"pois_{cx}_{cy}.json").read_bytes(), 6))
        )
        # Details per 1 km tile, so a click fetches a small file (docs/16: card within 150 ms).
        for t, details in details_by_tile.items():
            stats["bytes"] += write_json(
                out / f"poi_details_{cx}_{cy}_{t}.json", {"items": details}
            )
            stats["files"] += 1
    stats["largest_icons_file_gzip_kb"] = round(largest_gz / 1024, 1)
    stats["tiles_x"] = tiles_x
    return {"stats": stats, "search": search}


def write_search(
    out: Path,
    places_search: list[list[Any]],
    labels: list[dict[str, Any]],
    landmarks: list[dict[str, Any]],
) -> int:
    """search.json: [name, Hindi name, kind, x, z, reference] for landmarks, labels and places."""
    items: list[list[Any]] = []
    for lm in landmarks:
        if lm.get("position") and lm.get("kind") != "view":
            items.append(
                [
                    lm["name"],
                    lm.get("name_hi") or "",
                    "landmark",
                    lm["position"][0],
                    lm["position"][1],
                    lm["id"],
                ]
            )
    for label in labels:
        if label["k"] in ("locality", "water", "bazaar", "gate", "ward"):
            items.append([label["n"], label.get("h") or "", label["k"], label["x"], label["z"], ""])
    items.extend(places_search)
    return write_json(out / "search.json", {"items": items})


def build_places(
    out: Path,
    buildings_geoms: np.ndarray,
    tile_id: np.ndarray,
    slot: np.ndarray,
    metro_stations: list[dict[str, Any]],
    labels: list[dict[str, Any]],
    landmarks: list[dict[str, Any]],
    road_names: set[str],
    city: dict[str, Any] | None = None,
) -> dict[str, Any]:
    city = city or load_city()
    cfg = load_pois()
    places, inventory = read_places(cfg, city)
    linked = link_buildings(places, buildings_geoms, tile_id, slot)
    report = match_curated(places, cfg, road_names)
    written = write_places(out, places, metro_stations, cfg, city)
    search_bytes = write_search(out, written["search"], labels, landmarks)
    RESULTS.mkdir(parents=True, exist_ok=True)
    release = (ROOT / "data" / "raw" / "overture" / "RELEASE").read_text(encoding="utf-8").strip()
    unmatched = {k: v["unmatched"] for k, v in report.items()}
    (RESULTS / "unmatched_pois.json").write_text(
        json.dumps(
            {
                "date": today_ist(),
                "overture_release": release,
                "rule": "A curated name that does not match a place (or, for bridges, a road) in "
                "the map is reported here and dropped. config/pois.yaml curated.",
                "unmatched": unmatched,
                "matched": {k: v["matched"] for k, v in report.items()},
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (RESULTS / "places_taxonomy.json").write_text(
        json.dumps({"date": today_ist(), "overture_release": release, **inventory}, indent=2)
        + "\n",
        encoding="utf-8",
    )
    stats = written["stats"]
    stats.update(
        {
            "read_in_detail": inventory["counts"]["read"],
            "filtered": {k: v for k, v in inventory["counts"].items() if k not in ("read", "kept")},
            "linked_inside_footprint": linked["inside"],
            "linked_within_10_m": linked["near"],
            "search_bytes": search_bytes,
            "curated_unmatched": sum(len(v) for v in unmatched.values()),
            "curated_matched": sum(len(v["matched"]) for v in report.values()),
        }
    )
    return stats
