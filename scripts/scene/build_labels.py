"""labels.json (docs/04_SCENE_PIPELINE.md section 8): { n, h, x, z, k, r } per label.

n English name, h Hindi name (empty when the map has none: never machine-transliterated),
x z scene position, k kind, r rank (1 shows first). Every name comes from the map data, except
landmark names, which come from config/landmarks.yaml (the map spelling is kept alongside in
landmarks.json). Kinds present: locality, ward, landmark, gate, bazaar, water, metro. No hill
names were fetched, so there is no `hill` label yet.
"""

from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import shapely

from scripts.scene.build_chunks import Roads
from scripts.scene.common import extent_m, load_city
from scripts.scene.geo import osm_elements, osm_geometry, project, scene_xz, to_grid, write_json

LOCALITY_RANK = {
    "city": 1,
    "town": 2,
    "suburb": 2,
    "quarter": 3,
    "village": 3,
    "neighbourhood": 4,
    "locality": 4,
    "hamlet": 5,
}
BAZAAR = re.compile(r"\bbaza+r\b", re.IGNORECASE)
WATER_RANK = {"lake": 3, "reservoir": 3, "pond": 4, "river": 4}


def label(n: str, h: str | None, gx: float, gy: float, kind: str, rank: int) -> dict[str, Any]:
    x, z = scene_xz([[gx, gy]])[0]
    return {"n": n, "h": h or "", "x": x, "z": z, "k": kind, "r": rank}


def inside(gx: float, gy: float, extent: tuple[float, float, float, float]) -> bool:
    x0, y0, x1, y1 = extent
    return x0 <= gx < x1 and y0 <= gy < y1


def locality_labels(extent) -> list[dict[str, Any]]:
    transformer = to_grid()
    out = []
    for e in osm_elements("localities"):
        tags = e.get("tags", {})
        geom = osm_geometry(e)
        if not tags.get("name") or geom is None:
            continue
        point = shapely.centroid(project([geom], transformer)[0])
        if inside(point.x, point.y, extent):
            out.append(
                label(
                    tags["name"],
                    tags.get("name:hi"),
                    point.x,
                    point.y,
                    "locality",
                    LOCALITY_RANK.get(tags.get("place", ""), 5),
                )
            )
    return out


def ward_labels(wards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for ward in wards:
        point = shapely.point_on_surface(ward["polygon"])
        out.append(label(f"Ward {ward['number']}", "", point.x, point.y, "ward", 4))
    return out


def landmark_labels(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for item in items:
        if not item.get("snapped") or item["kind"] == "view":
            continue
        x, z = item["position"]
        kind = "gate" if item["kind"] == "gate" else "landmark"
        hindi = item.get("name_hi_map") or item.get("name_hi") or ""
        out.append(label(item["name"], hindi, x, -z, kind, 1 if item["chip"] else 2))
    return out


def gate_labels(existing: list[dict[str, Any]], extent) -> list[dict[str, Any]]:
    """Named city gates in the map that no landmark already labels within 150 m."""
    transformer = to_grid()
    out = []
    for e in osm_elements("walls_gates"):
        tags = e.get("tags", {})
        if tags.get("historic") != "city_gate" or not tags.get("name"):
            continue
        point = shapely.centroid(project([osm_geometry(e)], transformer)[0])
        if not inside(point.x, point.y, extent):
            continue
        near = any(np.hypot(point.x - lb["x"], -point.y - lb["z"]) < 150 for lb in existing)
        if not near:
            out.append(label(tags["name"], tags.get("name:hi"), point.x, point.y, "gate", 3))
            existing = [*existing, out[-1]]
    return out


def bazaar_labels(roads: Roads) -> list[dict[str, Any]]:
    """One label per bazaar street name, at the middle of its longest stretch."""
    by_name: dict[str, list] = defaultdict(list)
    for geom, name in zip(roads.geoms, roads.names, strict=True):
        if name and BAZAAR.search(name):
            by_name[name.strip()].append(geom)
    out = []
    for name, lines in sorted(by_name.items()):
        merged = shapely.line_merge(shapely.union_all(lines))
        longest = max(shapely.get_parts(merged), key=lambda g: g.length)
        point = shapely.line_interpolate_point(longest, 0.5, normalized=True)
        out.append(label(name, "", point.x, point.y, "bazaar", 3))
    return out


def water_labels(path_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Named water areas: one label per name, on its largest polygon."""
    best: dict[str, tuple[float, Any, dict]] = {}
    for item in path_items:
        if not item["name"]:
            continue
        for rings in item["polygons"]:
            polygon = shapely.Polygon(
                [(x, -z) for x, z in rings[0]], [[(x, -z) for x, z in hole] for hole in rings[1:]]
            )
            if item["name"] not in best or polygon.area > best[item["name"]][0]:
                best[item["name"]] = (polygon.area, polygon, item)
    out = []
    for name, (_, polygon, item) in sorted(best.items()):
        point = shapely.point_on_surface(polygon)
        out.append(
            label(
                name,
                item.get("name_hi"),
                point.x,
                point.y,
                "water",
                WATER_RANK.get(item.get("class"), 4),
            )
        )
    return out


def metro_labels(stations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        label(s["name"], s["name_hi"], s["position"][0], -s["position"][1], "metro", 3)
        for s in stations
    ]


def build_labels(
    out: Path,
    wards: list[dict[str, Any]],
    landmarks: list[dict[str, Any]],
    roads: Roads,
    water_items: list[dict[str, Any]],
    stations: list[dict[str, Any]],
    city: dict[str, Any] | None = None,
) -> dict[str, Any]:
    city = city or load_city()
    extent = extent_m("detail", city)
    labels = landmark_labels(landmarks)
    labels += gate_labels(labels, extent)
    labels += locality_labels(extent)
    labels += ward_labels(wards)
    labels += bazaar_labels(roads)
    labels += water_labels(water_items)
    labels += metro_labels(stations)
    size = write_json(out / "labels.json", labels)
    kinds: dict[str, int] = defaultdict(int)
    for item in labels:
        kinds[item["k"]] += 1
    return {
        "labels": len(labels),
        "by_kind": dict(kinds),
        "with_hindi": sum(1 for item in labels if item["h"]),
        "bytes": size,
    }
