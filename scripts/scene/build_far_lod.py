"""far.bin: the skyline seen beyond the streamed tiles (docs/04_SCENE_PIPELINE.md section 7).

Buildings at least `far_lod.min_height_m` tall or with a footprint over `far_lod.min_area_m2`,
each reduced to its oriented bounding rectangle, plus motorway, trunk and primary roads.

Same JTC1 layout as a chunk, with two documented differences: header flag bit 0 is set, and the
file holds 9 x 9 tiles of 4 km (one per chunk, t = cy * 9 + cx) at a 0.5 m quantum. One 36 km
tile in decimetres would overflow the i16 first vertex; per-chunk tiles also let the browser hide
the far version of a chunk once the chunk itself has loaded.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import shapely

from scripts.scene import jtc1
from scripts.scene.build_chunks import (
    CLASS_CODE,
    Roads,
    TileGrid,
    building_flags,
    encode_building_tiles,
    encode_road_tiles,
)
from scripts.scene.build_heights import Buildings
from scripts.scene.common import extent_m, load_city

FAR_QUANTUM_M = 0.5
FAR_ROAD_CLASSES = ("motorway", "trunk", "primary")
FAR_ROAD_SIMPLIFY_M = 5.0


def far_grid(city: dict[str, Any]) -> TileGrid:
    x0, y0, x1, y1 = extent_m("detail", city)
    chunk = city["chunking"]["chunk_m"]
    n = round((x1 - x0) / chunk)
    # One "file" of n x n tiles, each tile the size of a chunk.
    return TileGrid(x0, y0, chunk, n, 1, 1, FAR_QUANTUM_M)


def write_far(
    out: Path, buildings: Buildings, roads: Roads, zmin: float, city: dict[str, Any] | None = None
) -> dict[str, Any]:
    city = city or load_city()
    rule = city["buildings"]["far_lod"]
    pick = (buildings.height >= rule["min_height_m"]) | (
        shapely.area(buildings.geoms) > rule["min_area_m2"]
    )
    boxes = shapely.orient_polygons(
        shapely.oriented_envelope(buildings.geoms[pick]), exterior_cw=False
    )
    grid = far_grid(city)
    encoded = encode_building_tiles(
        boxes,
        buildings.height[pick],
        buildings.base[pick],
        building_flags(buildings)[pick],
        buildings.roof[pick],
        grid,
        zmin,
    )
    major = np.isin(roads.cls, [CLASS_CODE[c] for c in FAR_ROAD_CLASSES])
    lines = shapely.simplify(roads.geoms[major], FAR_ROAD_SIMPLIFY_M)
    road_blocks, road_counts, _ = encode_road_tiles(
        lines, roads.cls[major], roads.width_m[major], roads.flags[major], roads.level[major], grid
    )
    n = grid.per_file
    blocks = [
        (encoded.blocks.get((0, 0, t), b""), road_blocks.get((0, 0, t), b"")) for t in range(n * n)
    ]
    data = jtc1.encode_file(
        0, 0, blocks, flags=jtc1.FLAG_FAR, quantum_cm=round(FAR_QUANTUM_M * 100)
    )
    (out / "far.bin").write_bytes(data)
    return {
        "file": "far.bin",
        "buildings": int(sum(encoded.counts.values())),
        "roads": int(sum(road_counts.values())),
        "bytes": len(data),
        "tiles": n * n,
        "tile_m": grid.tile_m,
        "quantum_m": FAR_QUANTUM_M,
    }
