"""Small geometry helpers shared by the bake: moving to the grid, OSM elements, scene JSON."""

from __future__ import annotations

import json
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow.parquet as pq
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

from scripts.scene.common import RAW, extent_bbox, grid_crs

OSM_LINE_KEYS = {"highway", "railway", "barrier", "waterway", "power"}
OSM_AREA_KEYS = {
    "building",
    "historic",
    "tourism",
    "leisure",
    "landuse",
    "amenity",
    "aeroway",
    "natural",
    "place",
    "man_made",
    "water",
}


def to_grid() -> Transformer:
    return Transformer.from_crs(4326, grid_crs(), always_xy=True)


def project(geoms: np.ndarray | Iterable, transformer: Transformer) -> np.ndarray:
    """Lon/lat geometries onto another CRS (vectorised over all coordinates)."""
    geoms = np.asarray(geoms, dtype=object)
    if len(geoms) == 0:
        return geoms
    return shapely.transform(
        geoms, lambda c: np.column_stack(transformer.transform(c[:, 0], c[:, 1]))
    )


def scene_xz(coords: np.ndarray, digits: int = 1) -> list[list[float]]:
    """Grid (gx, gy) pairs -> scene [x, z] pairs (z = -gy), rounded for JSON."""
    coords = np.asarray(coords, dtype=float).reshape(-1, 2)
    return [[round(float(x), digits), round(float(-y), digits) + 0.0] for x, y in coords]


def polygon_rings(geom: shapely.Geometry, digits: int = 1) -> list[list[list[list[float]]]]:
    """Polygon or MultiPolygon -> list of polygons, each [outer, *holes] in scene [x, z]."""
    polygons = [geom] if geom.geom_type == "Polygon" else list(getattr(geom, "geoms", []))
    out = []
    for polygon in polygons:
        if polygon.is_empty:
            continue
        rings = [polygon.exterior, *polygon.interiors]
        out.append([scene_xz(np.asarray(ring.coords)[:-1], digits) for ring in rings])
    return out


def write_json(path: Path, data: Any) -> int:
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


# ---- OpenStreetMap elements (Overpass JSON) ----


def osm_elements(layer: str) -> list[dict[str, Any]]:
    path = RAW / "osm" / f"{layer}.json"
    return json.loads(path.read_text(encoding="utf-8"))["elements"]


def _line(points: list[dict[str, float]]) -> LineString | None:
    coords = [(p["lon"], p["lat"]) for p in points if p]
    return LineString(coords) if len(coords) >= 2 else None


def osm_geometry(element: dict[str, Any]) -> shapely.Geometry | None:
    """Lon/lat geometry of an Overpass element fetched with `out geom` (or `out center`).

    A closed way is a polygon when it carries an area key (building, historic, leisure, ...) or no
    linear key (road, rail, barrier, ...): a walled site is an area, a roundabout is a line.
    Relations become polygons from their outer and inner member ways when they close.
    """
    tags = element.get("tags", {})
    if element["type"] == "node":
        return Point(element["lon"], element["lat"])
    if element["type"] == "way" and element.get("geometry"):
        line = _line(element["geometry"])
        if line is None:
            return None
        closed = line.is_closed and len(line.coords) >= 4
        area = bool(OSM_AREA_KEYS & tags.keys()) or tags.get("area") == "yes"
        linear = bool(OSM_LINE_KEYS & tags.keys())
        if closed and (area or not linear):
            polygon = Polygon(line.coords)
            return polygon if polygon.is_valid else shapely.make_valid(polygon)
        return line
    if element["type"] == "relation" and element.get("members"):
        outer = [
            _line(m["geometry"])
            for m in element["members"]
            if m.get("type") == "way" and m.get("geometry") and m.get("role") in ("outer", "")
        ]
        inner = [
            _line(m["geometry"])
            for m in element["members"]
            if m.get("type") == "way" and m.get("geometry") and m.get("role") == "inner"
        ]
        outer = [line for line in outer if line is not None]
        inner = [line for line in inner if line is not None]
        shells = list(polygonize(unary_union(outer))) if outer else []
        if shells:
            area = unary_union(shells)
            holes = list(polygonize(unary_union(inner))) if inner else []
            return area.difference(unary_union(holes)) if holes else area
        if outer:
            return unary_union(outer)
    if "center" in element:
        return Point(element["center"]["lon"], element["center"]["lat"])
    return None


# ---- Overture ----


def read_overture(
    overture_type: str,
    columns: list[str],
    extent: str = "detail",
    margin_deg: float = 0.0,
) -> dict[str, np.ndarray]:
    """Rows of an Overture file whose bounding box meets the extent's lon/lat box (plus a margin).

    Geometry comes back as lon/lat shapely objects under "geometry"; other columns as Python
    objects. Callers filter precisely on the grid.
    """
    w, s, e, n = extent_bbox(extent)
    w, s, e, n = w - margin_deg, s - margin_deg, e + margin_deg, n + margin_deg
    table = pq.read_table(
        RAW / "overture" / f"{overture_type}.parquet",
        columns=list(dict.fromkeys(["geometry", "bbox", *columns])),
    )
    bbox = table.column("bbox").combine_chunks()
    xmin, xmax = bbox.field("xmin").to_numpy(), bbox.field("xmax").to_numpy()
    ymin, ymax = bbox.field("ymin").to_numpy(), bbox.field("ymax").to_numpy()
    keep = (xmax >= w) & (xmin <= e) & (ymax >= s) & (ymin <= n)
    table = table.filter(keep)
    out: dict[str, np.ndarray] = {
        "geometry": shapely.from_wkb(table.column("geometry").to_numpy(zero_copy_only=False))
    }
    for name in columns:
        if name != "geometry":
            out[name] = np.array(table.column(name).to_pylist(), dtype=object)
    return out


def overture_names(names: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """English (primary) and Hindi (common['hi']) names from an Overture `names` column."""
    primary, hindi = [], []
    for value in names:
        value = value or {}
        primary.append(value.get("primary"))
        common = value.get("common") or []
        common = dict(common) if isinstance(common, list) else common
        hindi.append(common.get("hi"))
    return np.array(primary, dtype=object), np.array(hindi, dtype=object)
