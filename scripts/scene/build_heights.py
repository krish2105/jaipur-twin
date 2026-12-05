"""Buildings inside DETAIL: clean the footprints, then give each exactly one height (docs/04 s3).

Height ladder, in order: 0 curated (config/landmarks.yaml with a source_url), 1 mapped (Overture
height, else floors x floor_height + roof allowance), 2 satellite (75th percentile of Open
Buildings 2.5D 2023 inside the footprint shrunk by `inset_m`, at least `min_pixels` pixels and
2.5 m), 3 default (3.2 m under 60 m2, else 6.4 m). Clamped to 2.5-150 m unless curated. The numbers
live in config/city.yaml `buildings`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pyarrow.compute as pc
import pyarrow.parquet as pq
import rasterio
import shapely
from pyproj import Transformer
from rasterio.features import rasterize

from scripts.scene.build_rasters import GridSpec, Imagery, Terrain, bilinear
from scripts.scene.common import RAW, extent_m, grid_crs, load_city
from scripts.scene.geo import to_grid

SOURCES = ("curated", "mapped", "satellite", "default")
CURATED, MAPPED, SATELLITE, DEFAULT = range(4)
CLASSES = ("other", "residential", "commercial", "industrial", "civic", "religious", "heritage")
CLASS_CODE = {name: code for code, name in enumerate(CLASSES)}
OB_PATH = RAW / "ob25d" / "building_height_2023_detail_4m.tif"
OB_NODATA = -99.0

# Overture subtype / class -> scene class. Class wins over subtype when both are known.
BY_SUBTYPE = {
    "residential": "residential",
    "commercial": "commercial",
    "industrial": "industrial",
    "agricultural": "industrial",
    "civic": "civic",
    "education": "civic",
    "medical": "civic",
    "transportation": "civic",
    "entertainment": "civic",
    "service": "civic",
    "military": "civic",
    "religious": "religious",
}
BY_CLASS = {
    **{
        c: "residential"
        for c in (
            "house",
            "apartments",
            "residential",
            "detached",
            "dormitory",
            "hut",
            "semidetached_house",
            "terrace",
            "bungalow",
        )
    },
    **{
        c: "commercial" for c in ("retail", "commercial", "hotel", "office", "kiosk", "supermarket")
    },
    **{
        c: "industrial"
        for c in ("industrial", "warehouse", "storage_tank", "factory", "manufacture")
    },
    **{
        c: "civic"
        for c in (
            "school",
            "hospital",
            "university",
            "library",
            "government",
            "public",
            "college",
            "post_office",
            "train_station",
            "stadium",
            "sports_centre",
            "grandstand",
            "civic",
            "fire_station",
        )
    },
    **{c: "religious" for c in ("temple", "mosque", "church", "shrine", "chapel", "cathedral")},
    **{c: "heritage" for c in ("castle", "fort", "palace", "monument")},
}


@dataclass
class Buildings:
    """One row per building that will be written, in grid metres (gx east, gy north)."""

    ids: np.ndarray  # Overture id (with #k for the parts of a split multipolygon)
    geoms: np.ndarray  # Polygon, exterior counter-clockwise, holes clockwise
    height_attr: np.ndarray  # Overture height, NaN when missing
    floors: np.ndarray  # Overture num_floors, NaN when missing
    cls: np.ndarray  # uint8 code into CLASSES
    upstream: np.ndarray  # the footprint's first source dataset in Overture
    dropped: dict[str, int] = field(default_factory=dict)
    height: np.ndarray | None = None
    source: np.ndarray | None = None
    base: np.ndarray | None = None
    walled: np.ndarray | None = None
    roof: np.ndarray | None = None  # (n, 3) uint8

    def __len__(self) -> int:
        return len(self.ids)

    def subset(self, keep: np.ndarray) -> Buildings:
        def pick(array: np.ndarray | None) -> np.ndarray | None:
            return None if array is None else array[keep]

        return Buildings(
            self.ids[keep],
            self.geoms[keep],
            self.height_attr[keep],
            self.floors[keep],
            self.cls[keep],
            self.upstream[keep],
            dict(self.dropped),
            pick(self.height),
            pick(self.source),
            pick(self.base),
            pick(self.walled),
            pick(self.roof),
        )

    def upstream_counts(self) -> dict[str, int]:
        names, counts = np.unique(self.upstream.astype(str), return_counts=True)
        order = np.argsort(-counts)
        return {str(names[i]): int(counts[i]) for i in order}


def scene_class(subtype: Any, cls: Any) -> int:
    name = BY_CLASS.get(cls) if cls else None
    name = name or (BY_SUBTYPE.get(subtype) if subtype else None) or "other"
    return CLASS_CODE[name]


# ---- reading ----


def read_footprints(extent: tuple[float, float, float, float], transformer: Transformer) -> dict:
    """Overture buildings whose centroid lies in the extent (as the Phase 1 inventory counts)."""
    file = pq.ParquetFile(RAW / "overture" / "building.parquet")
    cols = ["id", "geometry", "height", "num_floors", "subtype", "class", "has_parts", "sources"]
    parts: dict[str, list] = {c: [] for c in [*cols[:-1], "upstream"]}
    x0, y0, x1, y1 = extent
    for batch in file.iter_batches(batch_size=200_000, columns=cols):
        geoms = shapely.from_wkb(batch.column("geometry").to_numpy(zero_copy_only=False))
        centroid = shapely.centroid(geoms)
        gx, gy = transformer.transform(shapely.get_x(centroid), shapely.get_y(centroid))
        gx, gy = np.asarray(gx), np.asarray(gy)
        keep = (gx >= x0) & (gx < x1) & (gy >= y0) & (gy < y1)
        index = np.flatnonzero(keep)
        parts["geometry"].append(geoms[index])
        for name in ("height", "num_floors"):
            column = pc.cast(batch.column(name), "float64").to_numpy(zero_copy_only=False)
            parts[name].append(np.asarray(column, dtype=float)[index])
        for name in ("id", "subtype", "class", "has_parts"):
            parts[name].append(np.array(batch.column(name).to_pylist(), dtype=object)[index])
        first = pc.struct_field(pc.list_element(batch.column("sources"), 0), "dataset")
        parts["upstream"].append(np.array(first.to_pylist(), dtype=object)[index])
    return {name: np.concatenate(chunks) for name, chunks in parts.items()}


def read_parts() -> dict[str, list[dict[str, Any]]]:
    """Building parts grouped by parent id."""
    table = pq.read_table(
        RAW / "overture" / "building_part.parquet",
        columns=["building_id", "geometry", "height", "num_floors"],
    )
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in table.to_pylist():
        grouped.setdefault(row["building_id"], []).append(row)
    return grouped


def use_parts(raw: dict, parts: dict[str, list[dict[str, Any]]]) -> tuple[dict, int]:
    """Where a building has parts with their own height or floors, keep the parts instead."""
    replace = [
        i
        for i, (bid, flag) in enumerate(zip(raw["id"], raw["has_parts"], strict=True))
        if flag
        and any(p["height"] is not None or p["num_floors"] is not None for p in parts.get(bid, []))
    ]
    if not replace:
        return raw, 0
    keep = np.ones(len(raw["id"]), dtype=bool)
    keep[replace] = False
    extra: dict[str, list] = {name: [] for name in raw}
    for i in replace:
        for k, part in enumerate(parts[raw["id"][i]]):
            extra["id"].append(f"{raw['id'][i]}#part{k}")
            extra["geometry"].append(shapely.from_wkb(part["geometry"]))
            extra["height"].append(np.nan if part["height"] is None else float(part["height"]))
            extra["num_floors"].append(
                np.nan if part["num_floors"] is None else float(part["num_floors"])
            )
            extra["subtype"].append(raw["subtype"][i])
            extra["class"].append(raw["class"][i])
            extra["has_parts"].append(False)
            extra["upstream"].append(raw["upstream"][i])
    merged = {
        name: np.concatenate([raw[name][keep], np.array(extra[name], dtype=raw[name].dtype)])
        for name in raw
    }
    return merged, len(replace)


# ---- cleaning ----


def polygon_parts(geoms: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Valid polygonal parts of each geometry, with the index of the geometry they came from."""
    valid = shapely.make_valid(geoms)
    index = np.arange(len(valid))
    for _ in range(3):  # a collection may hold a multipolygon
        multi = np.isin(shapely.get_type_id(valid), [6, 7])  # MultiPolygon, GeometryCollection
        if not multi.any():
            break
        parts, where = shapely.get_parts(valid[multi], return_index=True)
        valid = np.concatenate([valid[~multi], parts])
        index = np.concatenate([index[~multi], index[multi][where]])
    polygon = shapely.get_type_id(valid) == 3
    order = np.argsort(index[polygon], kind="stable")  # keep parts next to their source
    return valid[polygon][order], index[polygon][order]


def drop_small_holes(geoms: np.ndarray, min_hole_m2: float) -> np.ndarray:
    out = geoms.copy()
    for i in np.flatnonzero(shapely.get_num_interior_rings(geoms) > 0):
        polygon = geoms[i]
        holes = [ring for ring in polygon.interiors if shapely.Polygon(ring).area > min_hole_m2]
        out[i] = shapely.Polygon(polygon.exterior, holes)
    return out


def ring_vertex_counts(geoms: np.ndarray) -> np.ndarray:
    """Largest ring of each polygon, in vertices without the closing repeat."""
    rings, index = shapely.get_rings(geoms, return_index=True)
    counts = shapely.get_num_coordinates(rings) - 1
    out = np.zeros(len(geoms), dtype=np.int64)
    np.maximum.at(out, index, counts)
    return out


def simplify_capped(geoms: np.ndarray, tolerance: float, max_vertices: int) -> np.ndarray:
    """Simplify; where a ring still has more than `max_vertices`, double the tolerance and retry."""
    out = shapely.simplify(geoms, tolerance, preserve_topology=True)
    tol = tolerance
    for _ in range(16):
        over = np.flatnonzero(ring_vertex_counts(out) > max_vertices)
        if len(over) == 0:
            return out
        tol *= 2
        out[over] = shapely.simplify(geoms[over], tol, preserve_topology=True)
    over = np.flatnonzero(ring_vertex_counts(out) > max_vertices)
    out[over] = shapely.oriented_envelope(geoms[over])
    return out


def clean(raw: dict, transformer: Transformer, cfg: dict[str, Any]) -> Buildings:
    dropped: dict[str, int] = {}
    geoms = shapely.transform(
        raw["geometry"], lambda c: np.column_stack(transformer.transform(c[:, 0], c[:, 1]))
    )
    parts, origin = polygon_parts(geoms)
    dropped["not_polygonal"] = int(len(geoms) - len(np.unique(origin)))
    split = np.bincount(origin, minlength=len(geoms)) > 1
    ids = np.array(
        [
            raw["id"][o] if not split[o] else f"{raw['id'][o]}#{k}"
            for k, o in zip(_rank_within(origin), origin, strict=True)
        ],
        dtype=object,
    )
    small = shapely.area(parts) < cfg["min_area_m2"]
    dropped["under_min_area"] = int(small.sum())
    parts, origin, ids = parts[~small], origin[~small], ids[~small]

    parts = drop_small_holes(parts, cfg["min_hole_area_m2"])
    parts = simplify_capped(parts, cfg["simplify_tolerance_m"], cfg["max_ring_vertices"])
    parts = drop_small_holes(parts, cfg["min_hole_area_m2"])  # simplifying can shrink a hole
    ok = ~shapely.is_empty(parts) & shapely.is_valid(parts) & (shapely.area(parts) > 0)
    ok &= shapely.get_type_id(parts) == 3
    dropped["degenerate_after_simplify"] = int((~ok).sum())
    parts, origin, ids = parts[ok], origin[ok], ids[ok]
    parts = shapely.orient_polygons(parts, exterior_cw=False)

    cls = np.array([scene_class(raw["subtype"][o], raw["class"][o]) for o in origin], np.uint8)
    return Buildings(
        ids,
        parts,
        raw["height"][origin].astype(float),
        raw["num_floors"][origin].astype(float),
        cls,
        raw["upstream"][origin],
        dropped,
    )


def _rank_within(groups: np.ndarray) -> np.ndarray:
    """0, 1, 2, ... within each run of equal values (parts of one geometry are adjacent)."""
    order = np.argsort(groups, kind="stable")
    ranks = np.empty(len(groups), dtype=np.int64)
    sorted_groups = groups[order]
    starts = np.r_[0, np.flatnonzero(np.diff(sorted_groups)) + 1]
    counts = np.diff(np.r_[starts, len(groups)])
    ranks[order] = np.arange(len(groups)) - np.repeat(starts, counts)
    return ranks


def load_buildings(city: dict[str, Any] | None = None) -> Buildings:
    city = city or load_city()
    transformer = to_grid()
    raw = read_footprints(extent_m("detail", city), transformer)
    raw, replaced = use_parts(raw, read_parts())
    buildings = clean(raw, transformer, city["buildings"])
    buildings.dropped["parents_replaced_by_parts"] = replaced
    # A cleaned centroid can slip over the edge of DETAIL; tiles need it inside.
    x0, y0, x1, y1 = extent_m("detail", city)
    c = shapely.centroid(buildings.geoms)
    gx, gy = shapely.get_x(c), shapely.get_y(c)
    inside = (gx >= x0) & (gx < x1) & (gy >= y0) & (gy < y1)
    buildings.dropped["centroid_left_detail"] = int((~inside).sum())
    return buildings.subset(inside) if not inside.all() else buildings


# ---- zonal statistics ----


def zonal_quantile(
    labels: np.ndarray, values: np.ndarray, n: int, q: float, valid: np.ndarray | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """Per label 1..n: the q-quantile (linear interpolation) of `values` and the pixel count."""
    mask = labels > 0 if valid is None else (labels > 0) & valid
    lab, val = labels[mask].astype(np.int64), values[mask].astype(np.float64)
    order = np.lexsort((val, lab))
    lab, val = lab[order], val[order]
    count = np.bincount(lab, minlength=n + 1)[1:]
    start = np.r_[0, np.cumsum(count)[:-1]]
    result = np.full(n, np.nan)
    has = count > 0
    pos = start[has] + q * (count[has] - 1)
    lo, hi = np.floor(pos).astype(np.int64), np.ceil(pos).astype(np.int64)
    result[has] = val[lo] + (val[hi] - val[lo]) * (pos - lo)
    return result, count


def burn_labels(geoms: np.ndarray, shape: tuple[int, int], transform: Any) -> np.ndarray:
    """Label raster: building i (0-based) burns i + 1 into the pixels whose centre it covers."""
    keep = ~shapely.is_empty(geoms)
    shapes = ((g, i + 1) for i, g in zip(np.flatnonzero(keep), geoms[keep], strict=True))
    return rasterize(shapes, out_shape=shape, transform=transform, fill=0, dtype="int32")


def satellite_heights(geoms: np.ndarray, sat: dict[str, Any]) -> tuple[np.ndarray, np.ndarray]:
    """75th percentile of the 2023 height raster inside each footprint shrunk by `inset_m`."""
    inset = shapely.buffer(geoms, -float(sat["inset_m"]), quad_segs=2)
    with rasterio.open(OB_PATH) as ds:
        to_raster = Transformer.from_crs(grid_crs(), ds.crs, always_xy=True)
        moved = shapely.transform(
            inset, lambda c: np.column_stack(to_raster.transform(c[:, 0], c[:, 1]))
        )
        heights = ds.read(1)
        labels = burn_labels(moved, ds.shape, ds.transform)
    valid = heights != OB_NODATA
    return zonal_quantile(labels, heights, len(geoms), sat["percentile"] / 100.0, valid)


# ---- the ladder ----


def height_ladder(
    curated_m: np.ndarray,
    mapped_height: np.ndarray,
    floors: np.ndarray,
    sat_value: np.ndarray,
    sat_pixels: np.ndarray,
    area_m2: np.ndarray,
    cfg: dict[str, Any],
) -> tuple[np.ndarray, np.ndarray]:
    """Exactly one height and one source code per building."""
    from_floors = floors * cfg["floor_height_m"] + cfg["roof_allowance_m"]
    mapped = np.where(np.isnan(mapped_height), from_floors, mapped_height)
    sat_ok = (sat_pixels >= cfg["satellite"]["min_pixels"]) & (
        np.nan_to_num(sat_value, nan=-1) >= cfg["satellite"]["min_height_m"]
    )
    default = np.where(
        area_m2 < cfg["small_area_m2"],
        cfg["default_height_m"]["small"],
        cfg["default_height_m"]["other"],
    )
    conditions = [~np.isnan(curated_m), ~np.isnan(mapped), sat_ok]
    source = np.select(conditions, [CURATED, MAPPED, SATELLITE], default=DEFAULT).astype(np.uint8)
    height = np.select(conditions, [curated_m, mapped, sat_value], default=default)
    lo, hi = cfg["clamp_m"]
    height = np.where(source == CURATED, height, np.clip(height, lo, hi))
    return height.astype(np.float32), source


def base_heights(geoms: np.ndarray, terrain: Terrain) -> np.ndarray:
    """Lowest terrain under each footprint: at its vertices and at raster centres inside it."""
    spec = terrain.detail_spec
    coords, index = shapely.get_coordinates(geoms, return_index=True)
    z = bilinear(terrain.detail, spec, coords[:, 0], coords[:, 1])
    base = np.full(len(geoms), np.inf)
    np.minimum.at(base, index, z)
    labels = burn_labels(geoms, spec.shape, spec.transform)
    mask = labels > 0
    inner = np.full(len(geoms), np.inf)
    np.minimum.at(inner, labels[mask] - 1, terrain.detail[mask])
    return np.minimum(base, inner).astype(np.float32)


def roof_colours(geoms: np.ndarray, imagery: Imagery) -> np.ndarray:
    """Median imagery colour inside each footprint; the pixel under the centroid when none."""
    spec: GridSpec = imagery.detail_spec
    labels = burn_labels(geoms, spec.shape, spec.transform)
    out = np.zeros((len(geoms), 3), dtype=np.uint8)
    counts = None
    for channel in range(3):
        med, counts = zonal_quantile(labels, imagery.detail[..., channel], len(geoms), 0.5)
        out[:, channel] = np.rint(np.nan_to_num(med)).astype(np.uint8)
    empty = np.flatnonzero(counts == 0)
    if len(empty):
        c = shapely.centroid(geoms[empty])
        col, row = spec.pixel(shapely.get_x(c), shapely.get_y(c))
        col = np.clip(np.rint(col).astype(np.int64), 0, spec.width - 1)
        row = np.clip(np.rint(row).astype(np.int64), 0, spec.height - 1)
        out[empty] = imagery.detail[row, col]
    return out


def assign_heights(
    buildings: Buildings,
    curated_m: np.ndarray,
    terrain: Terrain,
    imagery: Imagery,
    walled_city: shapely.Geometry | None,
    city: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Fill height, source, base, walled and roof. Returns counts for the manifest."""
    cfg = (city or load_city())["buildings"]
    sat_value, sat_pixels = satellite_heights(buildings.geoms, cfg["satellite"])
    buildings.height, buildings.source = height_ladder(
        curated_m,
        buildings.height_attr,
        buildings.floors,
        sat_value,
        sat_pixels,
        shapely.area(buildings.geoms),
        cfg,
    )
    buildings.base = base_heights(buildings.geoms, terrain)
    c = shapely.centroid(buildings.geoms)
    if walled_city is None:
        buildings.walled = np.zeros(len(buildings), dtype=bool)
    else:
        buildings.walled = shapely.contains_xy(walled_city, shapely.get_x(c), shapely.get_y(c))
    buildings.roof = roof_colours(buildings.geoms, imagery)
    return {
        "satellite_pixels_median": float(np.median(sat_pixels)),
        "satellite_rejected_low": int(
            (
                (sat_pixels >= cfg["satellite"]["min_pixels"])
                & (np.nan_to_num(sat_value, nan=-1) < cfg["satellite"]["min_height_m"])
            ).sum()
        ),
        "satellite_too_few_pixels": int((sat_pixels < cfg["satellite"]["min_pixels"]).sum()),
    }
