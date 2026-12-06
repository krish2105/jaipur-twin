"""Build the EventFlow simulation network (docs/07 section 7.1) from config/network.yaml and the
map.

Every node in the config is snapped to a named map feature (OSM extras, Overture places, buildings
and road segments, the same candidates the scene bake uses). An unmatched name fails the build;
names the map does not carry are listed under `not_in_map` in the config instead, never guessed.
Lengths, widths and positions come from the map; areas, gate widths and capacities that the map
does not give are the assumptions in config/network.yaml (`geometry`), and every node says which.

Writes data/processed/network.json and eval/results/network_<ts>.json (the build report).
Run: python -m scripts.build_network
"""

from __future__ import annotations

import hashlib
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import shapely
import shapely.ops
import yaml
from pyproj import Transformer
from shapely.geometry import Point

from scripts.scene.build_chunks import ROAD_CLASSES, read_roads
from scripts.scene.build_landmarks import Candidate, load_candidates, normalise
from scripts.scene.common import grid_crs, today_ist
from scripts.scene.geo import read_overture, to_grid

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "processed" / "network.json"
RESULTS = ROOT / "eval" / "results"

PEDESTRIAN_KINDS = ("gate", "chaupar", "bazaar_segment", "venue_gate", "metro_station", "parking")
# Which candidate sources are trusted for a kind, best first.
KIND_SOURCES = {
    "metro_station": ("osm_metro", "osm_landmark", "overture_place"),
    "gate": ("osm_gates", "osm_heritage", "osm_landmark", "overture_place", "overture_building"),
    "chaupar": ("osm_landmark", "osm_localities", "overture_place"),
}
OLD_CITY_KINDS = {"gate", "chaupar", "bazaar_segment"}
OLD_CITY_RADIUS_M = 2500
SAME_FEATURE_M = 300


class BuildError(RuntimeError):
    """A node could not be placed on the map."""


@dataclass
class Placed:
    geom: shapely.Geometry
    source: str
    ident: str
    label: str


def load_config(name: str) -> dict[str, Any]:
    return yaml.safe_load((ROOT / "config" / f"{name}.yaml").read_text(encoding="utf-8"))


def config_hash(names: tuple[str, ...] = ("network", "events", "interventions", "demand")) -> str:
    digest = hashlib.sha256()
    for name in names:
        path = ROOT / "config" / f"{name}.yaml"
        if path.exists():
            digest.update(path.read_bytes())
    return digest.hexdigest()[:12]


# ---- snapping ----


def pick_candidate(
    kind: str, names: list[str], candidates: list[Candidate], centre: Point | None
) -> Candidate | None:
    """The best map feature for a node: a name match from a source trusted for the kind, nearest
    the old city for old-city kinds. Pure, for tests."""
    wanted = [normalise(n) for n in names]
    sources = KIND_SOURCES.get(kind)
    hits = []
    for cand in candidates:
        ranks = [k for k, n in enumerate(wanted) if n in cand.names]
        if not ranks:
            continue
        if sources and cand.source not in sources:
            continue
        distance = float(shapely.distance(centre, cand.geom)) if centre is not None else 0.0
        if kind in OLD_CITY_KINDS and centre is not None and distance > OLD_CITY_RADIUS_M:
            continue
        source_rank = sources.index(cand.source) if sources else 0
        hits.append((source_rank, min(ranks), distance, cand.ident, cand))
    if not hits:
        return None
    hits.sort(key=lambda h: h[:4])
    return hits[0][4]


def named_lines(roads: Any, names: list[str], near: Point | None, radius: float | None) -> Any:
    """Road pieces whose map name is one of `names` (optionally within `radius` of `near`)."""
    wanted = {normalise(n) for n in names}
    keep = [
        i
        for i, name in enumerate(roads.names)
        if name
        and normalise(name) in wanted
        and roads.cls[i] < len(ROAD_CLASSES)
        and ROAD_CLASSES[roads.cls[i]] != "rail"
        and (near is None or radius is None or shapely.distance(near, roads.geoms[i]) <= radius)
    ]
    return np.array(keep, dtype=int)


def cut_line(line: shapely.LineString, max_m: float) -> list[shapely.LineString]:
    """A line cut into pieces of at most `max_m`, as equal as possible. Pure."""
    n = max(1, math.ceil(line.length / max_m))
    return [
        shapely.ops.substring(line, line.length * k / n, line.length * (k + 1) / n)
        for k in range(n)
    ]


# ---- the build ----


def build(
    candidates: list[Candidate] | None = None, roads: Any = None, places: Any = None
) -> dict[str, Any]:
    config = load_config("network")
    geo = config["geometry"]
    ped = config["pedestrian"]
    road_cfg = config["road"]
    landmarks = {lm["id"]: lm for lm in load_config("landmarks")["landmarks"]}
    grid = to_grid()
    to_lonlat = Transformer.from_crs(grid_crs(), "EPSG:4326", always_xy=True)
    candidates = candidates if candidates is not None else load_candidates()
    roads = roads if roads is not None else read_roads()
    centre_lm = landmarks["hawa_mahal"]
    centre = Point(*grid.transform(centre_lm["lon"], centre_lm["lat"]))

    nodes: list[dict[str, Any]] = []
    unmatched: list[str] = []

    def lonlat(geom: shapely.Geometry) -> tuple[float, float]:
        p = geom.representative_point() if geom.geom_type != "Point" else geom
        lon, lat = to_lonlat.transform(p.x, p.y)
        return round(lat, 6), round(lon, 6)

    def add(node: dict[str, Any], placed: Placed, extra: dict[str, Any]) -> None:
        lat, lon = lonlat(placed.geom)
        p = placed.geom.representative_point() if placed.geom.geom_type != "Point" else placed.geom
        nodes.append(
            {
                "id": node["id"],
                "kind": node["kind"],
                "name": placed.label,
                "lat": lat,
                "lon": lon,
                "x": round(p.x, 1),
                "y": round(p.y, 1),
                "matched": {"source": placed.source, "id": placed.ident, "label": placed.label},
                **extra,
                **line_of(placed.geom),
                "_geom": placed.geom,
            }
        )

    # Point nodes: stations, gates, squares.
    for node in config["nodes"]:
        kind = node["kind"]
        if kind not in KIND_SOURCES:
            continue
        cand = pick_candidate(kind, node["names"], candidates, centre)
        if cand is None:
            unmatched.append(node["id"])
            continue
        placed = Placed(cand.geom.centroid, cand.source, cand.ident, cand.label)
        if kind == "gate":
            width = float(node.get("gate_width_m", geo["gate_width_m_default"]))
            extra = {
                "width_m": width,
                "area_m2": width * geo["gate_depth_m"],
                "assumed": ["width_m", "area_m2"],
            }
        elif kind == "chaupar":
            area = float(geo["chaupar_area_m2"])
            extra = {"width_m": round(math.sqrt(area), 1), "area_m2": area, "assumed": ["area_m2"]}
        else:
            extra = {"area_m2": float(geo["station_area_m2"]), "assumed": ["area_m2"]}
        add(node, placed, extra)

    # Venues: the snapped landmark (config/landmarks.yaml seed and names).
    for node in config["nodes"]:
        if node["kind"] != "venue_gate":
            continue
        lm = landmarks.get(node["landmark"])
        if lm is None:
            unmatched.append(node["id"])
            continue
        seed = Point(*grid.transform(lm["lon"], lm["lat"]))
        tolerance = float(lm.get("snap_tolerance_m", 400))
        wanted = [normalise(n) for n in [lm["name"], *lm.get("names", [])]]
        hits = sorted(
            (
                (float(shapely.distance(seed, c.geom)), c.ident, c)
                for c in candidates
                if any(n in c.names for n in wanted) and shapely.distance(seed, c.geom) <= tolerance
            ),
            key=lambda h: h[:2],
        )
        if not hits:
            unmatched.append(node["id"])
            continue
        cand = hits[0][2]
        width = float(node.get("gate_width_m", geo["venue_gate_width_m_default"]))
        add(
            node,
            Placed(cand.geom, cand.source, cand.ident, lm["name"]),
            {
                "width_m": width,
                "area_m2": width * geo["venue_gate_depth_m"],
                "landmark": lm["id"],
                "assumed": ["width_m", "area_m2"]
                + ([] if "gate_width_m" in node else ["width_default"]),
            },
        )

    # Bazaar segments: mapped street pieces with the name, in the old city; split at squares.
    squares = [n for n in nodes if n["kind"] == "chaupar"]
    for node in config["nodes"]:
        if node["kind"] != "bazaar_segment":
            continue
        idx = named_lines(roads, node["names"], centre, OLD_CITY_RADIUS_M)
        if not len(idx):
            unmatched.append(node["id"])
            continue
        merged = shapely.line_merge(shapely.union_all(roads.geoms[idx]))
        parts = sorted(shapely.get_parts(merged), key=lambda g: -g.length)
        line = parts[0]
        mapped = [float(roads.width_m[i]) for i in idx]
        width = max(max(mapped), float(geo["bazaar_width_m_default"]))
        pieces = [line]
        for sq in squares:
            d = line.project(sq["_geom"])
            if shapely.distance(line, sq["_geom"]) < 60 and 120 < d < line.length - 120:
                pieces = [
                    shapely.ops.substring(line, 0, d),
                    shapely.ops.substring(line, d, line.length),
                ]
                break
        label = str(roads.names[idx[0]])
        for k, piece in enumerate(pieces):
            suffix = "" if len(pieces) == 1 else ("_a", "_b")[k]
            add(
                {**node, "id": node["id"] + suffix},
                Placed(piece, "overture_segment", f"{len(idx)} pieces", label),
                {
                    "length_m": round(piece.length, 1),
                    "width_m": round(width, 1),
                    "area_m2": round(piece.length * width, 1),
                    "assumed": [] if max(mapped) >= width else ["width_m"],
                },
            )

    # Road links: the corridor's mapped pieces, merged and cut between junctions.
    for node in config["nodes"]:
        if node["kind"] != "road_link":
            continue
        idx = named_lines(roads, node["names"], None, None)
        if not len(idx):
            unmatched.append(node["id"])
            continue
        merged = shapely.line_merge(shapely.union_all(roads.geoms[idx]))
        parts = [g for g in shapely.get_parts(merged) if g.length >= 300]
        widths = float(np.median(roads.width_m[idx]))
        cls_code = int(np.bincount(roads.cls[idx]).argmax())
        cls = ROAD_CLASSES[cls_code]
        lanes = max(1, round(widths / geo["lane_width_m"]))
        friction_key = "highway" if cls in ("motorway", "trunk") else "arterial"
        k = 0
        for part in sorted(parts, key=lambda g: -g.length):
            for piece in cut_line(part, geo["road_link_max_m"]):
                k += 1
                add(
                    {**node, "id": f"{node['id']}_{k}"},
                    Placed(
                        piece, "overture_segment", f"{len(idx)} pieces", str(roads.names[idx[0]])
                    ),
                    {
                        "corridor": node["id"],
                        "length_m": round(piece.length, 1),
                        "width_m": round(widths, 1),
                        "lanes": lanes,
                        "road_class": cls,
                        "friction": friction_key,
                        "capacity_pcu_15": round(
                            lanes
                            * road_cfg["lane_capacity_pcu_per_hour"]
                            / 4
                            * road_cfg["side_friction_factor"][friction_key],
                            1,
                        ),
                        "assumed": ["lanes", "capacity_pcu_15"],
                    },
                )

    # Parking: mapped parking places near the anchors; spaces per lot an assumption.
    places = places if places is not None else read_overture("place", ["id", "basic_category"])
    lots = [
        project_point(grid, g)
        for g, c in zip(places["geometry"], places["basic_category"], strict=True)
        if c == "parking"
    ]
    by_id = {n["id"]: n for n in nodes}
    for node in config["nodes"]:
        if node["kind"] != "parking":
            continue
        anchors = [by_id[a]["_geom"] for a in node["near"] if a in by_id]
        near = [p for p in lots if any(shapely.distance(p, a) <= node["radius_m"] for a in anchors)]
        spaces_per_lot = int(geo.get("parking_spaces_per_mapped_lot", 120))
        geom = shapely.MultiPoint(near).centroid if near else shapely.union_all(anchors).centroid
        anchor_names = ", ".join(by_id[a]["name"] for a in node["near"] if a in by_id)
        add(
            node,
            Placed(
                geom,
                "overture_place" if near else "anchors",
                f"{len(near)} lots",
                f"Car parks near {anchor_names}",
            ),
            {
                "mapped_lots": len(near),
                "spaces": len(near) * spaces_per_lot,
                "assumed": ["spaces"],
            },
        )

    if unmatched:
        raise BuildError(
            f"unmatched network nodes (fix the names or move to not_in_map): {unmatched}"
        )

    links = build_links(nodes, config)
    for n in nodes:
        n.pop("_geom")
    return {
        "version": 1,
        "built": today_ist(),
        "config_hash": config_hash(),
        "is_synthetic": False,
        "sources": [
            "Overture Maps (segments, places, buildings)",
            "OpenStreetMap extras (gates, metro, landmarks)",
            "config/network.yaml (names, assumptions)",
        ],
        "assumptions": {k: v for k, v in geo.items()},
        "pedestrian": ped,
        "not_in_map": config.get("not_in_map", []),
        "zones": config.get("zones", {}),
        "nodes": nodes,
        "links": links,
    }


def line_of(geom: shapely.Geometry) -> dict[str, Any]:
    """Simplified grid coordinates of a line node (streets, road links), for closures."""
    if geom.geom_type != "LineString":
        return {}
    coords = shapely.simplify(geom, 10).coords
    return {"line": [[round(x, 1), round(y, 1)] for x, y in coords]}


def project_point(grid: Transformer, geom: shapely.Geometry) -> Point:
    p = geom.centroid
    return Point(*grid.transform(p.x, p.y))


def build_links(nodes: list[dict[str, Any]], config: dict[str, Any]) -> list[dict[str, Any]]:
    """Walk links between nearby pedestrian nodes (touching ends, else the three nearest within
    max_walk_link_m), road links between corridor pieces that meet, transit links along the line."""
    geo = config["geometry"]
    detour = geo["walk_detour_factor"]
    links: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str]] = set()

    def link(kind: str, a: dict, b: dict, length: float, **extra: Any) -> None:
        key = (kind, *sorted((a["id"], b["id"])))
        if key in seen or a["id"] == b["id"]:
            return
        seen.add(key)
        links.append(
            {
                "id": f"{kind}:{key[1]}~{key[2]}",
                "kind": kind,
                "a": key[1],
                "b": key[2],
                "length_m": round(length, 1),
                **extra,
            }
        )

    walkers = [n for n in nodes if n["kind"] in PEDESTRIAN_KINDS]
    for a in walkers:
        dists = sorted(
            (
                (float(shapely.distance(a["_geom"], b["_geom"])), b["id"], b)
                for b in walkers
                if b is not a
            ),
            key=lambda d: d[:2],
        )
        touching = [d for d in dists if d[0] <= 60]
        nearest = [d for d in dists if d[0] <= geo["max_walk_link_m"]][:3]
        for d, _, b in touching + nearest:
            length = max(d * detour, 30.0)
            link(
                "walk",
                a,
                b,
                length,
                minutes=round(length / config["pedestrian"]["free_speed_m_per_min"], 1),
            )
    roads = [n for n in nodes if n["kind"] == "road_link"]
    for i, a in enumerate(roads):
        for b in roads[i + 1 :]:
            if shapely.distance(a["_geom"], b["_geom"]) <= 30:
                link("road", a, b, (a["length_m"] + b["length_m"]) / 2)
    order = [n["id"] for n in config["nodes"] if n["kind"] == "metro_station"]
    by_id = {n["id"]: n for n in nodes}
    for a_id, b_id in zip(order, order[1:], strict=False):
        if a_id in by_id and b_id in by_id:
            a, b = by_id[a_id], by_id[b_id]
            link("transit", a, b, float(shapely.distance(a["_geom"], b["_geom"])), line="pink")
    return links


def main() -> int:
    try:
        network = build()
    except BuildError as error:
        print(f"network build failed: {error}", file=sys.stderr)
        return 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(network, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    kinds: dict[str, int] = {}
    for n in network["nodes"]:
        kinds[n["kind"]] = kinds.get(n["kind"], 0) + 1
    link_kinds: dict[str, int] = {}
    for link in network["links"]:
        link_kinds[link["kind"]] = link_kinds.get(link["kind"], 0) + 1
    report = {
        "suite": "network",
        "built": network["built"],
        "config_hash": network["config_hash"],
        "nodes_by_kind": kinds,
        "links_by_kind": link_kinds,
        "not_in_map": [n["id"] for n in network["not_in_map"]],
        "parking_lots": {
            n["id"]: n["mapped_lots"] for n in network["nodes"] if n["kind"] == "parking"
        },
        "matched": {
            n["id"]: f"{n['matched']['source']} {n['matched']['id']} '{n['name']}'"
            for n in network["nodes"]
        },
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    stamp = network["built"].replace("-", "")
    from datetime import datetime, timedelta, timezone

    stamp = datetime.now(timezone(timedelta(hours=5, minutes=30))).strftime("%Y%m%d-%H%M")
    (RESULTS / f"network_{stamp}.json").write_text(
        json.dumps(report, indent=1, ensure_ascii=False) + "\n"
    )
    print(
        json.dumps(
            {k: report[k] for k in ("nodes_by_kind", "links_by_kind", "not_in_map", "parking_lots")}
        )
    )
    print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
