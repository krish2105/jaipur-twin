"""Fixtures for the TypeScript engine tests, written by the Python reference code.

`python -m scripts.scene.write_jtc1_fixture` regenerates
packages/engine/src/__fixtures__/: sample.jtc1 and sample.json (a chunk written by the Python
encoder) and lonlat.json (the grid polynomial and exactly projected points), so the browser code
is tested against what the bake writes.
"""

from __future__ import annotations

import json

import numpy as np

from scripts.scene import jtc1
from scripts.scene.common import ROOT

OUT = ROOT / "packages" / "engine" / "src" / "__fixtures__"


def sample() -> tuple[bytes, dict]:
    # Tile 5: a 20 m square with a 6 m square courtyard, and a triangle. Scene axes, decimetres:
    # x east from the tile's south-west corner, z = -north (so z <= 0 inside the tile).
    outer = [[100, -100], [300, -100], [300, -300], [100, -300]]  # CCW from above
    hole = [[170, -170], [170, -230], [230, -230], [230, -170]]  # CW from above
    triangle = [[600, -600], [900, -600], [750, -9500]]
    rings = [outer, hole, triangle]
    buildings = jtc1.encode_buildings(
        height_dm=np.array([125, 64]),
        base_dm=np.array([4321, 4400]),
        flags=np.array([2 | (1 << jtc1.CLASS_SHIFT), 3 | (6 << jtc1.CLASS_SHIFT)]),
        roof=jtc1.rgb565(np.array([[200, 120, 90], [16, 32, 48]])),
        ring_counts=np.array([2, 1]),
        ring_lengths=np.array([4, 4, 3]),
        qcoords=np.vstack(rings),
    )
    lines = [[[0, 0], [1000, -500], [-20, -9999]], [[5, -5], [6, -6]]]
    roads = jtc1.encode_roads(
        cls=np.array([2, 8]),
        width=np.array([70, 18]),
        flags=np.array([jtc1.ROAD_BRIDGE, jtc1.ROAD_OPTIONAL]),
        level=np.array([1, -1]),
        point_counts=np.array([3, 2]),
        qcoords=np.vstack(lines),
    )
    blocks = [(b"", b"")] * 16
    blocks[5] = (buildings, roads)
    data = jtc1.encode_file(3, 7, blocks)
    expected = {
        "header": {"version": 1, "flags": 0, "cx": 3, "cy": 7, "tileCount": 16, "quantumCm": 10},
        "tile": 5,
        "buildings": {
            "heightDm": [125, 64],
            "baseDm": [4321, 4400],
            "flags": [2 | (1 << jtc1.CLASS_SHIFT) | jtc1.HAS_HOLES, 3 | (6 << jtc1.CLASS_SHIFT)],
            "roof": jtc1.rgb565(np.array([[200, 120, 90], [16, 32, 48]])).tolist(),
            "rings": [[outer, hole], [triangle]],
        },
        "roads": {
            "cls": [2, 8],
            "width": [70, 18],
            "flags": [1, 16],
            "level": [1, -1],
            "lines": lines,
        },
    }
    return data, expected


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    data, expected = sample()
    (OUT / "sample.jtc1").write_bytes(data)
    (OUT / "sample.json").write_text(json.dumps(expected, indent=1) + "\n", encoding="utf-8")
    (OUT / "lonlat.json").write_text(
        json.dumps(lonlat_fixture(), indent=1) + "\n", encoding="utf-8"
    )
    print(f"wrote {len(data)} bytes to {(OUT / 'sample.jtc1').relative_to(ROOT)}")
    return 0


def lonlat_fixture() -> dict:
    """The bake's lon/lat polynomial and points projected exactly, for the TypeScript grid tests."""
    from scripts.scene.build_grid import fit_lonlat, to_lonlat

    poly = fit_lonlat()
    grid_points = [(0.0, 0.0), (2637.9, 2635.5), (-17000.0, 16500.0), (40000.0, -50000.0)]
    lons, lats = to_lonlat().transform([p[0] for p in grid_points], [p[1] for p in grid_points])
    return {
        "lonlat": poly,
        "points": [
            {"gx": gx, "gy": gy, "lon": float(lon), "lat": float(lat)}
            for (gx, gy), lon, lat in zip(grid_points, lons, lats, strict=True)
        ],
    }


if __name__ == "__main__":
    raise SystemExit(main())
