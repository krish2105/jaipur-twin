"""landmarks.json: snap every seed in config/landmarks.yaml to a named map feature (docs/04 s9).

A seed snaps to the best feature within its tolerance whose name equals one of the landmark's
names (case, accents, punctuation, a leading "the" and a bracketed suffix ignored). Ranking:
outlines beat lines, lines beat points; then the landmark's own name beats its aliases, in list
order; then the more specific source; then the nearer feature. Transit stops named after a place
(bus stops, platforms, stop positions) never count.

Footprints: a matched outline is the footprint. A gate matched to a point or line moves to the
mapped city gate (named or not) within 75 m, and takes its outline if it has one. A monument,
temple, civic building, venue or transport building matched to a point takes the building under
(or within 15 m of) that point. Forts, squares and lakes never borrow a building's outline.
A `must` landmark that does not snap fails the build: fix the seed or the names, never skip.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import shapely
import yaml
from shapely.geometry import Point

from scripts.scene.build_heights import Buildings
from scripts.scene.common import RAW, ROOT, extent_bbox
from scripts.scene.geo import (
    osm_elements,
    osm_geometry,
    overture_names,
    polygon_rings,
    project,
    read_overture,
    scene_xz,
    to_grid,
    write_json,
)

FOOTPRINT_NEAR_M = 15.0
GATE_NEAR_M = 75.0
GROUP_NEAR_M = 100.0
DEFAULT_TOLERANCE_M = 400.0
HERITAGE_KINDS = {"monument", "fort", "gate"}
BORROW_KINDS = {"monument", "temple", "civic", "venue", "transport"}
TRANSIT_STOP = {"platform", "stop_position", "stop_area"}
# Source preference after the geometry kind: OSM features fetched by landmark name first.
SOURCE_RANK = {
    "osm_landmark": 0,
    "overture_building": 1,
    "overture_land_use": 2,
    "overture_water": 3,
    "osm_heritage": 4,
    "osm_gates": 5,
    "osm_metro": 6,
    "osm_localities": 7,
    "overture_place": 8,
}
PLACE_CATEGORIES = {
    "monument",
    "historic_site",
    "museum",
    "landmark_and_historical_building",
    "fort",
    "castle",
    "palace",
    "hindu_place_of_worship",
    "religious_organization",
    "place_of_worship",
    "park",
    "stadium_arena",
    "airport",
    "train_station",
    "public_transit_facility_or_service",
    "travel_and_transportation",
    "lake",
}


@dataclass
class Candidate:
    source: str
    ident: str
    names: tuple[str, ...]  # normalised
    label: str  # the name as written in the data
    name_hi: str | None
    geom: shapely.Geometry  # grid metres


def normalise(name: str | None) -> str:
    if not name:
        return ""
    text = unicodedata.normalize("NFKC", name).strip()
    if text.isascii() or any("a" <= ch.lower() <= "z" for ch in text):
        text = "".join(
            ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch)
        )
    text = re.sub(r"\([^)]*\)", " ", text.lower())
    text = re.sub(r"[^\wऀ-ॿ]+", " ", text).strip()
    text = re.sub(r"^the\s+", "", text)
    return re.sub(r"\s+", " ", text)


def geometry_rank(geom: shapely.Geometry) -> int:
    kind = geom.geom_type
    return 0 if kind.endswith("Polygon") else 1 if kind.endswith("LineString") else 2


# ---- candidates ----


def is_transit_stop(tags: dict[str, str]) -> bool:
    return (
        tags.get("public_transport") in TRANSIT_STOP
        or tags.get("highway") == "bus_stop"
        or tags.get("railway") in {"stop", "halt", "tram_stop"}
    )


def _osm_candidates(layer: str, source: str, transformer) -> list[Candidate]:
    out = []
    for element in osm_elements(layer):
        tags = element.get("tags", {})
        names = {normalise(tags.get(k)) for k in ("name", "name:en", "name:hi")} - {""}
        if not names or is_transit_stop(tags):
            continue
        geom = osm_geometry(element)
        if geom is None or geom.is_empty:
            continue
        out.append(
            Candidate(
                source,
                f"osm:{element['type']}/{element['id']}",
                tuple(names),
                tags.get("name") or tags.get("name:en") or "",
                tags.get("name:hi"),
                project([geom], transformer)[0],
            )
        )
    return out


def _named_overture_buildings(transformer) -> list[Candidate]:
    w, s, e, n = extent_bbox("detail")
    dataset = ds.dataset(RAW / "overture" / "building.parquet")
    table = dataset.to_table(
        columns=["id", "names", "geometry"],
        filter=pc.field("names", "primary").is_valid()
        & (pc.field("bbox", "xmax") >= w)
        & (pc.field("bbox", "xmin") <= e)
        & (pc.field("bbox", "ymax") >= s)
        & (pc.field("bbox", "ymin") <= n),
    )
    geoms = project(
        shapely.from_wkb(table.column("geometry").to_numpy(zero_copy_only=False)), transformer
    )
    primary, hindi = overture_names(np.array(table.column("names").to_pylist(), dtype=object))
    return [
        Candidate(
            "overture_building",
            f"overture:{ident}",
            tuple({normalise(p), normalise(h)} - {""}),
            p,
            h,
            g,
        )
        for ident, p, h, g in zip(
            table.column("id").to_pylist(), primary, hindi, geoms, strict=True
        )
    ]


def _overture_candidates(kind: str, source: str, transformer, extra: str | None = None) -> list:
    columns = ["id", "names"] + ([extra] if extra else [])
    rows = read_overture(kind, columns)
    primary, hindi = overture_names(rows["names"])
    named = np.flatnonzero([p is not None for p in primary])
    geoms = project(rows["geometry"][named], transformer)
    out = []
    for k, i in enumerate(named):
        if extra and rows[extra][i] not in PLACE_CATEGORIES:
            continue
        out.append(
            Candidate(
                source,
                f"overture:{rows['id'][i]}",
                tuple({normalise(primary[i]), normalise(hindi[i])} - {""}),
                primary[i],
                hindi[i],
                geoms[k],
            )
        )
    return out


def load_candidates() -> list[Candidate]:
    transformer = to_grid()
    out: list[Candidate] = []
    for layer, source in (
        ("landmark_features", "osm_landmark"),
        ("heritage_tourism", "osm_heritage"),
        ("walls_gates", "osm_gates"),
        ("metro", "osm_metro"),
        ("localities", "osm_localities"),
    ):
        out += _osm_candidates(layer, source, transformer)
    out += _named_overture_buildings(transformer)
    out += _overture_candidates("land_use", "overture_land_use", transformer)
    out += _overture_candidates("water", "overture_water", transformer)
    out += _overture_candidates("place", "overture_place", transformer, extra="basic_category")
    return out


# ---- snapping ----


@dataclass
class Snap:
    best: Candidate
    distance_m: float
    geometry: shapely.Geometry  # the best feature, or the union of same-named neighbours


def snap(
    seed: Point, names: list[str], tolerance: float, candidates: list[Candidate]
) -> Snap | None:
    """`names`: the landmark's normalised names, its own name first, aliases after."""
    hits = []
    for cand in candidates:
        ranks = [k for k, name in enumerate(names) if name in cand.names]
        if not ranks:
            continue
        distance = float(shapely.distance(seed, cand.geom))
        if distance <= tolerance:
            hits.append(
                (geometry_rank(cand.geom), min(ranks), SOURCE_RANK[cand.source], distance, cand)
            )
    if not hits:
        return None
    hits.sort(key=lambda h: h[:4])
    rank, name_rank, source_rank, distance, best = hits[0]
    group = [
        h[4].geom
        for h in hits
        if h[:3] == (rank, name_rank, source_rank)
        and shapely.distance(h[4].geom, best.geom) <= GROUP_NEAR_M
    ]
    return Snap(best, distance, shapely.union_all(group))


@dataclass
class Footprint:
    geometry: shapely.Geometry | None
    source: str
    position: Point


def footprint_for(
    snapped: Snap, kind: str, tree: shapely.STRtree, buildings: Buildings, gates: list[Candidate]
) -> Footprint:
    """The landmark's outline (or none), where it came from, and its position."""
    if geometry_rank(snapped.geometry) == 0:
        return Footprint(snapped.geometry, snapped.best.source, position_of(snapped.geometry))
    position = position_of(snapped.geometry)
    if kind == "gate":
        near = [g for g in gates if shapely.distance(g.geom, snapped.geometry) <= GATE_NEAR_M]
        if not near:
            return Footprint(None, "none", position)
        gate = min(
            near, key=lambda g: (geometry_rank(g.geom), shapely.distance(g.geom, snapped.geometry))
        )
        outline = gate.geom if geometry_rank(gate.geom) == 0 else None
        return Footprint(outline, f"mapped city gate {gate.ident}", position_of(gate.geom))
    if kind not in BORROW_KINDS:
        return Footprint(None, "none", position)
    near = tree.query(position, predicate="dwithin", distance=FOOTPRINT_NEAR_M)
    if len(near) == 0:
        return Footprint(None, "none", position)
    nearest = near[np.argmin(shapely.distance(buildings.geoms[near], position))]
    outline = buildings.geoms[nearest]
    return Footprint(outline, "building at the snapped position", position_of(outline))


def load_gates() -> list[Candidate]:
    """Every mapped city gate in DETAIL, named or not."""
    transformer = to_grid()
    out = []
    for element in osm_elements("walls_gates"):
        tags = element.get("tags", {})
        if tags.get("historic") != "city_gate":
            continue
        geom = osm_geometry(element)
        if geom is not None and not geom.is_empty:
            out.append(
                Candidate(
                    "osm_gates",
                    f"osm:{element['type']}/{element['id']}",
                    (),
                    tags.get("name", ""),
                    tags.get("name:hi"),
                    project([geom], transformer)[0],
                )
            )
    return out


def position_of(geom: shapely.Geometry) -> Point:
    """A label position: the centroid for outlines and points, the hull centroid for lines."""
    if geometry_rank(geom) == 1:
        return shapely.centroid(shapely.convex_hull(geom))
    return shapely.centroid(geom)


def describe(footprint: shapely.Geometry) -> dict[str, Any]:
    """Ring, centroid, long-axis angle, length and width of an outline (scene coordinates)."""
    box = shapely.oriented_envelope(footprint)
    corners = np.asarray(box.exterior.coords)[:4]
    sides = np.diff(np.vstack([corners, corners[:1]]), axis=0)
    lengths = np.hypot(sides[:, 0], sides[:, 1])
    long_side = sides[int(np.argmax(lengths))]
    angle = float(np.degrees(np.arctan2(long_side[1], long_side[0]))) % 180.0
    ring = footprint if footprint.geom_type == "Polygon" else shapely.convex_hull(footprint)
    c = shapely.centroid(footprint)
    return {
        "ring": scene_xz(np.asarray(ring.exterior.coords)[:-1]),
        "polygons": polygon_rings(footprint) if footprint.geom_type != "Polygon" else None,
        "centroid": scene_xz([[c.x, c.y]])[0],
        "axis_deg": round(angle, 2),
        "length_m": round(float(lengths.max()), 1),
        "width_m": round(float(lengths.min()), 1),
        "area_m2": round(float(footprint.area), 1),
    }


def covered_buildings(
    footprint: shapely.Geometry, tree: shapely.STRtree, buildings: Buildings
) -> np.ndarray:
    """Buildings with at least half their area inside the footprint."""
    near = tree.query(footprint, predicate="intersects")
    if len(near) == 0:
        return near
    share = shapely.area(shapely.intersection(buildings.geoms[near], footprint))
    return near[share >= 0.5 * shapely.area(buildings.geoms[near])]


@dataclass
class LandmarkResult:
    items: list[dict[str, Any]]
    curated_m: np.ndarray  # per building, NaN unless a sourced height applies
    heritage: np.ndarray  # building indices to class as heritage
    failures: list[str]
    stats: dict[str, Any]


def load_config() -> dict[str, Any]:
    with (ROOT / "config" / "landmarks.yaml").open(encoding="utf-8") as handle:
        return yaml.safe_load(handle)


def snap_landmarks(
    buildings: Buildings, candidates: list[Candidate] | None = None
) -> LandmarkResult:
    config = load_config()
    defaults = config.get("defaults", {})
    curated = {c["id"]: c for c in config.get("curated_heights", []) if c.get("source_url")}
    candidates = candidates if candidates is not None else load_candidates()
    gates = load_gates()
    tree = shapely.STRtree(buildings.geoms)
    transformer = to_grid()
    curated_m = np.full(len(buildings), np.nan)
    heritage: list[np.ndarray] = []
    items, failures = [], []
    for lm in config["landmarks"]:
        gx, gy = transformer.transform(lm["lon"], lm["lat"])
        seed = Point(gx, gy)
        item: dict[str, Any] = {
            "id": lm["id"],
            "name": lm["name"],
            "name_hi": lm.get("name_hi") or "",
            "kind": lm["kind"],
            "model": lm.get("model", "none"),
            "must": bool(lm.get("must")),
            "chip": bool(lm.get("chip")),
        }
        if lm.get("snap") is False:
            item.update(
                {
                    "snapped": False,
                    "position": scene_xz([[gx, gy]])[0],
                    "position_source": "config seed (camera target, not a map feature)",
                    "eye_m": lm.get("eye_m"),
                }
            )
            items.append(item)
            continue
        tolerance = float(
            lm.get("snap_tolerance_m", defaults.get("snap_tolerance_m", DEFAULT_TOLERANCE_M))
        )
        ordered = [lm["name"], *lm.get("names", []), lm.get("name_hi")]
        names = list(dict.fromkeys(n for n in map(normalise, ordered) if n))
        result = snap(seed, names, tolerance, candidates)
        if result is None:
            item.update({"snapped": False, "position": None})
            items.append(item)
            if lm.get("must"):
                failures.append(
                    f"{lm['id']}: no feature named {sorted(lm.get('names', []))} "
                    f"within {tolerance:g} m of the seed"
                )
            continue
        found = footprint_for(result, lm["kind"], tree, buildings, gates)
        footprint, footprint_source, position = found.geometry, found.source, found.position
        item.update(
            {
                "snapped": True,
                "position": scene_xz([[position.x, position.y]])[0],
                "matched": {
                    "source": result.best.source,
                    "id": result.best.ident,
                    "name": result.best.label,
                    "distance_m": round(result.distance_m, 1),
                },
                "name_hi_map": result.best.name_hi or None,
                "footprint": describe(footprint) if footprint is not None else None,
                "footprint_source": footprint_source,
                "seed_offset_m": round(float(shapely.distance(seed, position)), 1),
                "height_m": None,
                "height_source_url": None,
            }
        )
        if footprint is not None:
            covered = covered_buildings(footprint, tree, buildings)
            if lm["kind"] in HERITAGE_KINDS:
                heritage.append(covered)
            if lm["id"] in curated and footprint_source != "none":
                curated_m[covered] = float(curated[lm["id"]]["height_m"])
                item["height_m"] = float(curated[lm["id"]]["height_m"])
                item["height_source_url"] = curated[lm["id"]]["source_url"]
        items.append(item)
    snapped = [i for i in items if i.get("snapped")]
    musts = [i for i in items if i["must"]]
    stats = {
        "landmarks": len(items),
        "snapped": len(snapped),
        "must": len(musts),
        "must_snapped": sum(1 for i in musts if i.get("snapped")),
        "with_footprint": sum(1 for i in snapped if i.get("footprint")),
        "curated_buildings": int((~np.isnan(curated_m)).sum()),
    }
    return LandmarkResult(
        items,
        curated_m,
        np.unique(np.concatenate(heritage)) if heritage else np.array([], int),
        failures,
        stats,
    )


def write_landmarks(out: Path, result: LandmarkResult) -> int:
    return write_json(out / "landmarks.json", {"landmarks": result.items})
