"""Building chunks (JTC1), roads and rail, water.json and metro.json (docs/04 sections 4 and 6).

Chunks: one file per 4 km chunk that holds anything, c_{cx}_{cy}.bin, (0, 0) the south-west
chunk. Each holds 16 tiles of 1 km, tile t = ty * 4 + tx counted east and north from the chunk's
south-west corner. A building belongs to the tile holding its centroid; a road is cut at tile
edges. Within a tile, roads are ordered major to minor and the optional ones (service, track)
come last.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import shapely
from shapely.ops import substring

from scripts.scene import jtc1
from scripts.scene.build_heights import Buildings
from scripts.scene.common import extent_m, load_city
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

ROAD_CLASSES = (
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "pedestrian",
    "track",
    "footway",
    "path",
    "steps",
    "cycleway",
    "unknown",
    "rail",
)
CLASS_CODE = {name: code for code, name in enumerate(ROAD_CLASSES)}
PEDESTRIAN = {"pedestrian", "footway", "path", "steps"}
UNPAVED = {"track", "path"}
ROAD_SIMPLIFY_M = 0.5
WATER_SIMPLIFY_M = 2.0
WIDTH_UNIT_M = 0.2


@dataclass
class Roads:
    """Road and rail pieces in grid metres, clipped to DETAIL, with their JTC1 attributes."""

    geoms: np.ndarray
    cls: np.ndarray  # uint8 code into ROAD_CLASSES
    width_m: np.ndarray
    flags: np.ndarray  # uint8 JTC1 road flags
    level: np.ndarray  # int8
    names: np.ndarray
    stats: dict[str, Any] = field(default_factory=dict)


# ---- roads ----


def _ranges(rules: Any, wanted: set[str] | None = None) -> list[tuple[float, float, Any]]:
    """(start, end, value) ranges of an Overture rule list; a rule without `between` is whole."""
    out = []
    for rule in rules or []:
        values = rule.get("values") if "values" in rule else rule.get("value")
        if wanted is not None:
            values = set(values or []) & wanted
            if not values:
                continue
        between = rule.get("between") or [0.0, 1.0]
        out.append((float(between[0]), float(between[1]), values))
    return out


def is_oneway(restrictions: Any) -> bool:
    """Whole-segment 'denied when heading backward' with no mode or time condition."""
    for rule in restrictions or []:
        when = rule.get("when") or {}
        if (
            rule.get("access_type") == "denied"
            and when.get("heading") == "backward"
            and not rule.get("between")
            and not any(when.get(k) for k in ("using", "mode", "during", "recognized"))
        ):
            return True
    return False


def covers(rules: list[tuple[float, float, Any]], fraction: float) -> bool:
    return any(start <= fraction <= end for start, end, _ in rules)


def split_by_rules(line: shapely.LineString, rules: list[tuple[float, float, Any]]) -> list:
    """Cut a line at every rule boundary; each piece with its (start, end) fraction."""
    cuts = sorted({0.0, 1.0, *[r[0] for r in rules], *[r[1] for r in rules]})
    cuts = [c for c in cuts if 0.0 <= c <= 1.0]
    if cuts == [0.0, 1.0]:
        return [(line, 0.0, 1.0)]
    pieces = []
    for a, b in zip(cuts, cuts[1:], strict=False):
        if b - a > 1e-9:
            pieces.append((substring(line, a, b, normalized=True), a, b))
    return pieces


def read_roads(city: dict[str, Any] | None = None) -> Roads:
    city = city or load_city()
    widths = city["roads"]["default_width_m"]
    optional = set(city["roads"].get("optional_classes", []))
    rows = read_overture(
        "segment",
        [
            "id",
            "subtype",
            "class",
            "road_flags",
            "rail_flags",
            "level_rules",
            "width_rules",
            "access_restrictions",
            "names",
        ],
        margin_deg=0.01,
    )
    primary, _ = overture_names(rows["names"])
    geoms = project(rows["geometry"], to_grid())
    detail = extent_m("detail", city)
    box = shapely.box(*detail)
    out: dict[str, list] = {k: [] for k in ("geoms", "cls", "width", "flags", "level", "names")}
    skipped = {"subway_in_metro_json": 0, "outside": 0}
    for i, geom in enumerate(geoms):
        subtype, cls = rows["subtype"][i], rows["class"][i] or "unknown"
        if subtype == "rail":
            if cls == "subway":
                skipped["subway_in_metro_json"] += 1
                continue
            cls, flag_rules = "rail", rows["rail_flags"][i]
        elif subtype == "road":
            flag_rules = rows["road_flags"][i]
            cls = cls if cls in CLASS_CODE else "unknown"
        else:
            continue
        if not shapely.intersects(geom, box):
            skipped["outside"] += 1
            continue
        bridge = _ranges(flag_rules, {"is_bridge"})
        tunnel = _ranges(flag_rules, {"is_tunnel"})
        building = _ranges(flag_rules, {"is_under_construction"})
        levels = _ranges(rows["level_rules"][i])
        width_rules = [r for r in _ranges(rows["width_rules"][i]) if (r[0], r[1]) == (0.0, 1.0)]
        width = (
            float(width_rules[0][2]) if width_rules else float(widths.get(cls, widths["unknown"]))
        )
        base_flags = jtc1.ROAD_ONEWAY if is_oneway(rows["access_restrictions"][i]) else 0
        base_flags |= jtc1.ROAD_PEDESTRIAN if cls in PEDESTRIAN else 0
        base_flags |= jtc1.ROAD_OPTIONAL if cls in optional else 0
        for piece, a, b in split_by_rules(geom, bridge + tunnel + building + levels):
            mid = (a + b) / 2
            flags = base_flags
            flags |= jtc1.ROAD_BRIDGE if covers(bridge, mid) else 0
            flags |= jtc1.ROAD_TUNNEL if covers(tunnel, mid) else 0
            flags |= jtc1.ROAD_CONSTRUCTION if covers(building, mid) else 0
            level = next((int(r[2]) for r in levels if r[0] <= mid <= r[1]), 0)
            clipped = shapely.clip_by_rect(piece, *detail)
            for part in shapely.get_parts(
                shapely.line_merge(clipped) if not clipped.is_empty else clipped
            ):
                if part.geom_type != "LineString" or part.length < 0.5:
                    continue
                out["geoms"].append(shapely.simplify(part, ROAD_SIMPLIFY_M))
                out["cls"].append(CLASS_CODE[cls])
                out["width"].append(width)
                out["flags"].append(flags)
                out["level"].append(max(-128, min(127, level)))
                out["names"].append(primary[i])
    roads = Roads(
        np.array(out["geoms"], dtype=object),
        np.array(out["cls"], np.uint8),
        np.array(out["width"], np.float32),
        np.array(out["flags"], np.uint8),
        np.array(out["level"], np.int8),
        np.array(out["names"], dtype=object),
    )
    km = {}
    lengths = shapely.length(roads.geoms)
    for code, name in enumerate(ROAD_CLASSES):
        total = float(lengths[roads.cls == code].sum()) / 1000
        if total:
            km[name] = round(total, 2)
    roads.stats = {
        "pieces": len(roads.geoms),
        "km_by_class": km,
        **skipped,
        "bridges_km": round(float(lengths[(roads.flags & jtc1.ROAD_BRIDGE) > 0].sum()) / 1000, 2),
    }
    return roads


def road_areas(roads: Roads) -> np.ndarray:
    """Paved road surfaces for the masks: roads (not rail, tunnels or unpaved classes) buffered
    to their width."""
    keep = (roads.cls != CLASS_CODE["rail"]) & ((roads.flags & jtc1.ROAD_TUNNEL) == 0)
    keep &= ~np.isin(roads.cls, [CLASS_CODE[c] for c in UNPAVED])
    return shapely.buffer(roads.geoms[keep], roads.width_m[keep] / 2, quad_segs=2)


# ---- tiling and encoding ----


@dataclass(frozen=True)
class TileGrid:
    """Tiles of `tile_m` over DETAIL, grouped into files of `per_file` x `per_file` tiles."""

    x0: float
    y0: float
    tile_m: float
    per_file: int
    files_x: int
    files_y: int
    quantum_m: float

    @property
    def tiles_x(self) -> int:
        return self.files_x * self.per_file

    def tile_of(self, gx: np.ndarray, gy: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        tx = np.floor((np.asarray(gx) - self.x0) / self.tile_m).astype(np.int64)
        ty = np.floor((np.asarray(gy) - self.y0) / self.tile_m).astype(np.int64)
        return tx, ty

    def origin(self, tx: np.ndarray, ty: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """South-west corner of a tile, grid metres."""
        return self.x0 + np.asarray(tx) * self.tile_m, self.y0 + np.asarray(ty) * self.tile_m

    def quantise(self, coords: np.ndarray, tx: np.ndarray, ty: np.ndarray) -> np.ndarray:
        """Grid metres -> JTC1 integers (x east, z = -north) from the tile's south-west corner."""
        ox, oy = self.origin(tx, ty)
        qx = np.rint((coords[:, 0] - ox) / self.quantum_m)
        qz = np.rint((oy - coords[:, 1]) / self.quantum_m)
        return np.column_stack([qx, qz]).astype(np.int64)


def chunk_grid(city: dict[str, Any]) -> TileGrid:
    x0, y0, x1, y1 = extent_m("detail", city)
    chunking = city["chunking"]
    per = round(chunking["chunk_m"] / chunking["tile_m"])
    return TileGrid(
        x0,
        y0,
        chunking["tile_m"],
        per,
        round((x1 - x0) / chunking["chunk_m"]),
        round((y1 - y0) / chunking["chunk_m"]),
        chunking["quantum_m"],
    )


def dedupe_rings(q: np.ndarray, ring_of_vertex: np.ndarray, closed: bool) -> np.ndarray:
    """Mask of vertices to keep: drop repeats of the previous vertex in the same ring, and for a
    closed ring a last vertex equal to the first."""
    same_ring = np.r_[False, ring_of_vertex[1:] == ring_of_vertex[:-1]]
    repeat = same_ring & np.r_[False, (q[1:] == q[:-1]).all(axis=1)]
    keep = ~repeat
    if closed:
        last = np.r_[ring_of_vertex[1:] != ring_of_vertex[:-1], True]
        first_index = np.searchsorted(ring_of_vertex, ring_of_vertex)
        keep &= ~(last & (q == q[first_index]).all(axis=1) & (np.arange(len(q)) != first_index))
    return keep


@dataclass
class EncodedBuildings:
    """Per tile key (file x, file y, tile index): the buildings block. Plus which rows survived."""

    blocks: dict[tuple[int, int, int], bytes]
    counts: dict[tuple[int, int, int], int]
    kept: np.ndarray  # bool per input building


def encode_building_tiles(
    geoms: np.ndarray,
    height_m: np.ndarray,
    base_m: np.ndarray,
    flags: np.ndarray,
    roof_rgb: np.ndarray,
    grid: TileGrid,
    zmin: float,
) -> EncodedBuildings:
    n = len(geoms)
    c = shapely.centroid(geoms)
    tx, ty = grid.tile_of(shapely.get_x(c), shapely.get_y(c))
    rings, owner = shapely.get_rings(geoms, return_index=True)
    is_outer = np.r_[True, owner[1:] != owner[:-1]]
    coords, ring_of_vertex = shapely.get_coordinates(rings, return_index=True)
    not_closing = np.r_[ring_of_vertex[1:] == ring_of_vertex[:-1], False]
    coords, ring_of_vertex = coords[not_closing], ring_of_vertex[not_closing]
    q = grid.quantise(coords, tx[owner[ring_of_vertex]], ty[owner[ring_of_vertex]])
    keep = dedupe_rings(q, ring_of_vertex, closed=True)
    q, ring_of_vertex = q[keep], ring_of_vertex[keep]
    ring_len = np.bincount(ring_of_vertex, minlength=len(rings))
    ring_ok = ring_len >= 3
    building_ok = np.ones(n, dtype=bool)
    building_ok[owner[is_outer & ~ring_ok]] = False
    ring_keep = ring_ok & building_ok[owner]
    vertex_keep = ring_keep[ring_of_vertex]
    q, ring_of_vertex = q[vertex_keep], ring_of_vertex[vertex_keep]

    file_x, file_y = tx // grid.per_file, ty // grid.per_file
    tile_index = (ty % grid.per_file) * grid.per_file + (tx % grid.per_file)
    height_dm = np.clip(np.rint(height_m * 10), 0, 65535).astype(np.int64)
    base_dm = np.rint((base_m - zmin) * 10).astype(np.int64)
    roof = jtc1.rgb565(roof_rgb)

    kept_rings = np.flatnonzero(ring_keep)
    ring_owner = owner[kept_rings]
    vertex_start = np.r_[0, np.cumsum(ring_len[kept_rings])[:-1]]
    order = np.lexsort((np.arange(n), tile_index, file_y, file_x))
    order = order[building_ok[order]]
    key = np.column_stack([file_x[order], file_y[order], tile_index[order]])
    breaks = np.r_[0, np.flatnonzero((np.diff(key, axis=0) != 0).any(axis=1)) + 1, len(order)]
    rings_by_owner = np.split(np.arange(len(kept_rings)), np.flatnonzero(np.diff(ring_owner)) + 1)
    owner_first_ring = {int(ring_owner[g[0]]): g for g in rings_by_owner if len(g)}
    blocks, counts = {}, {}
    for a, b in zip(breaks[:-1], breaks[1:], strict=True):
        members = order[a:b]
        ring_ids = np.concatenate([owner_first_ring[int(m)] for m in members])
        lengths = ring_len[kept_rings[ring_ids]]
        verts = np.concatenate(
            [
                np.arange(vertex_start[r], vertex_start[r] + ring_len[kept_rings[r]])
                for r in ring_ids
            ]
        )
        k = (int(file_x[members[0]]), int(file_y[members[0]]), int(tile_index[members[0]]))
        blocks[k] = jtc1.encode_buildings(
            height_dm[members],
            base_dm[members],
            flags[members],
            roof[members],
            np.array([len(owner_first_ring[int(m)]) for m in members]),
            lengths,
            q[verts],
        )
        counts[k] = len(members)
    return EncodedBuildings(blocks, counts, building_ok)


def encode_road_tiles(
    lines: np.ndarray,
    cls: np.ndarray,
    width_m: np.ndarray,
    flags: np.ndarray,
    level: np.ndarray,
    grid: TileGrid,
) -> tuple[dict[tuple[int, int, int], bytes], dict[tuple[int, int, int], int]]:
    """Cut lines at tile edges and encode each tile's roads block."""
    tree = shapely.STRtree(lines)
    width = np.clip(np.rint(width_m / WIDTH_UNIT_M), 1, 255).astype(np.int64)
    blocks, counts = {}, {}
    for ty in range(grid.files_y * grid.per_file):
        for tx in range(grid.tiles_x):
            ox, oy = grid.origin(tx, ty)
            box = shapely.box(ox, oy, ox + grid.tile_m, oy + grid.tile_m)
            hits = tree.query(box, predicate="intersects")
            if len(hits) == 0:
                continue
            parts, which = shapely.get_parts(
                shapely.clip_by_rect(lines[hits], *box.bounds), return_index=True
            )
            line_type = shapely.get_type_id(parts) == 1
            parts, which = parts[line_type], hits[which[line_type]]
            if len(parts) == 0:
                continue
            optional = (flags[which] & jtc1.ROAD_OPTIONAL) > 0
            order = np.lexsort((cls[which], optional))
            parts, which = parts[order], which[order]
            coords, line_of_vertex = shapely.get_coordinates(parts, return_index=True)
            q = grid.quantise(coords, np.full(len(coords), tx), np.full(len(coords), ty))
            keep = dedupe_rings(q, line_of_vertex, closed=False)
            q, line_of_vertex = q[keep], line_of_vertex[keep]
            npts = np.bincount(line_of_vertex, minlength=len(parts))
            ok = npts >= 2
            q = q[ok[line_of_vertex]]
            sel = which[ok]
            if len(sel) == 0:
                continue
            k = (
                tx // grid.per_file,
                ty // grid.per_file,
                (ty % grid.per_file) * grid.per_file + tx % grid.per_file,
            )
            blocks[k] = jtc1.encode_roads(cls[sel], width[sel], flags[sel], level[sel], npts[ok], q)
            counts[k] = len(sel)
    return blocks, counts


def building_flags(buildings: Buildings) -> np.ndarray:
    return (
        buildings.source.astype(np.int64)
        | (buildings.cls.astype(np.int64) << jtc1.CLASS_SHIFT)
        | np.where(buildings.walled, jtc1.WALLED_CITY, 0)
    )


def write_chunks(
    out: Path, buildings: Buildings, roads: Roads, zmin: float, city: dict[str, Any] | None = None
) -> dict[str, Any]:
    city = city or load_city()
    grid = chunk_grid(city)
    encoded = encode_building_tiles(
        buildings.geoms,
        buildings.height,
        buildings.base,
        building_flags(buildings),
        buildings.roof,
        grid,
        zmin,
    )
    road_blocks, road_counts = encode_road_tiles(
        roads.geoms, roads.cls, roads.width_m, roads.flags, roads.level, grid
    )
    tiles = grid.per_file * grid.per_file
    chunks, building_bytes = [], 0
    for cy in range(grid.files_y):
        for cx in range(grid.files_x):
            blocks = [
                (encoded.blocks.get((cx, cy, t), b""), road_blocks.get((cx, cy, t), b""))
                for t in range(tiles)
            ]
            if not any(b or r for b, r in blocks):
                continue
            data = jtc1.encode_file(cx, cy, blocks, quantum_cm=round(grid.quantum_m * 100))
            (out / f"c_{cx}_{cy}.bin").write_bytes(data)
            building_bytes += sum(len(b) for b, _ in blocks)
            chunks.append(
                {
                    "cx": cx,
                    "cy": cy,
                    "bytes": len(data),
                    "n": [encoded.counts.get((cx, cy, t), 0) for t in range(tiles)],
                    "r": [road_counts.get((cx, cy, t), 0) for t in range(tiles)],
                }
            )
    return {"chunks": chunks, "kept": encoded.kept, "building_bytes": building_bytes}


# ---- water ----


def build_water(out: Path, city: dict[str, Any] | None = None) -> tuple[np.ndarray, dict]:
    """water.json outlines and lines; returns the polygons (grid) for the masks."""
    city = city or load_city()
    rows = read_overture("water", ["id", "names", "subtype", "class"], margin_deg=0.01)
    primary, hindi = overture_names(rows["names"])
    geoms = project(rows["geometry"], to_grid())
    box = extent_m("detail", city)
    polygons, items, lines = [], [], []
    for i, geom in enumerate(geoms):
        clipped = shapely.clip_by_rect(geom, *box)
        if clipped.is_empty:
            continue
        kind = shapely.get_type_id(clipped)
        if kind in (3, 6):
            simple = shapely.make_valid(
                shapely.simplify(clipped, WATER_SIMPLIFY_M, preserve_topology=True)
            )
            polys = [p for p in shapely.get_parts(simple) if p.geom_type == "Polygon"]
            if not polys:
                continue
            polygons.extend(polys)
            items.append(
                {
                    "name": primary[i] or "",
                    "name_hi": hindi[i] or "",
                    "class": rows["class"][i] or rows["subtype"][i] or "",
                    "polygons": [r for p in polys for r in polygon_rings(p)],
                }
            )
        elif kind in (1, 5):
            for part in shapely.get_parts(clipped):
                lines.append(
                    {
                        "name": primary[i] or "",
                        "class": rows["class"][i] or "",
                        "line": scene_xz(
                            np.asarray(shapely.simplify(part, WATER_SIMPLIFY_M).coords)
                        ),
                    }
                )
    size = write_json(out / "water.json", {"areas": items, "lines": lines})
    return np.array(polygons, dtype=object), {
        "water_areas": len(items),
        "water_lines": len(lines),
        "bytes": size,
    }


# ---- metro ----


def metro_status(tags: dict[str, str]) -> str | None:
    railway = tags.get("railway")
    if railway in {"subway", "light_rail"}:
        return "operational"
    if railway == "construction" or tags.get("construction") in {"subway", "light_rail"}:
        return "under_construction"
    if railway == "proposed":
        return "proposed"
    return None


def metro_grade(tags: dict[str, str]) -> str:
    try:
        layer = int(tags.get("layer", "0"))
    except ValueError:
        layer = 0
    if tags.get("tunnel") in {"yes", "building_passage"} or layer < 0:
        return "underground"
    if tags.get("bridge") in {"yes", "viaduct"} or layer > 0:
        return "elevated"
    return "at_grade"


def build_metro(out: Path) -> dict[str, Any]:
    transformer = to_grid()
    lines, stations, seen = [], [], set()
    km: dict[str, float] = {}
    elements = osm_elements("metro")
    for e in elements:
        tags = e.get("tags", {})
        if e["type"] == "way" and (status := metro_status(tags)):
            geom = osm_geometry(e)
            if geom is None or geom.geom_type != "LineString":
                continue
            grid = project([geom], transformer)[0]
            km[status] = km.get(status, 0.0) + grid.length / 1000
            lines.append(
                {
                    "id": f"osm:way/{e['id']}",
                    "status": status,
                    "grade": metro_grade(tags),
                    "name": tags.get("name", ""),
                    "line": scene_xz(np.asarray(grid.coords)),
                }
            )
    for e in sorted(elements, key=lambda e: e["type"] != "node"):  # nodes before ways
        tags = e.get("tags", {})
        if tags.get("station") not in {"subway", "light_rail"} or not tags.get("name"):
            continue
        if tags["name"] in seen:
            continue
        geom = osm_geometry(e)
        if geom is None:
            continue
        point = shapely.centroid(project([geom], transformer)[0])
        seen.add(tags["name"])
        under = "construction" in tags.get("railway", "") or any(
            k.startswith("construction") for k in tags
        )
        stations.append(
            {
                "id": f"osm:{e['type']}/{e['id']}",
                "name": tags["name"],
                "name_hi": tags.get("name:hi", ""),
                "status": "under_construction" if under else "operational",
                "position": scene_xz([[point.x, point.y]])[0],
            }
        )
    size = write_json(
        out / "metro.json", {"lines": lines, "stations": stations, "source": "OpenStreetMap"}
    )
    return {
        "metro_km_by_status": {k: round(v, 2) for k, v in km.items()},
        "metro_stations": len(stations),
        "bytes": size,
    }
