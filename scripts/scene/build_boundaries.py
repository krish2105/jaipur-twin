"""boundaries.json (docs/04_SCENE_PIPELINE.md section 8): city, wards, Walled City; no region.

- city: the "Jaipur Municipal Corporation" area from Overture divisions.
- wards: the 150-ward file as fetched. It shows only the pre-merger Greater Jaipur corporation
  (Phase 1 inventory), so the layer is labelled that way and has no polygons over the Walled City.
- walled_city: the mapped city wall, and a closed outline derived from it: the wall lines are
  thickened just enough to close the gaps at gates and breaks, and the enclosed hole that holds
  the Walled City landmark seeds is taken back out to the wall's centre line. When the mapped
  wall does not enclose the Walled City (the case on 5 Dec 2026: only short pieces near two gates
  are mapped), the outline is null and no building carries the Walled City flag. No outline is
  drawn by hand.
- region: omitted. No sourced outline of the Jaipur Development Authority region was found.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import shapely
import yaml
from shapely.geometry import Polygon

from scripts.scene.common import RAW, ROOT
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

SIMPLIFY_M = 2.0
GAP_STEPS_M = (15, 25, 40, 60, 80, 100, 125, 150, 200)
# Seeds that must fall inside the Walled City outline (config/landmarks.yaml ids).
WALLED_CITY_SEEDS = ("hawa_mahal", "city_palace", "jantar_mantar", "badi_chaupar", "chhoti_chaupar")
WARDS_LABEL = "Greater Jaipur wards, pre-merger"
CITY_NAME = "Jaipur Municipal Corporation"


@dataclass
class Boundaries:
    walled_city: Polygon | None
    gap_closed_m: float | None
    wall_lines: shapely.Geometry
    wards: list[dict[str, Any]]  # number, name, polygon (grid)
    city: shapely.Geometry | None
    stats: dict[str, Any]


def is_wall(tags: dict[str, str]) -> bool:
    return tags.get("barrier") == "city_wall" or tags.get("historic") in {"citywalls", "citywall"}


def is_gate(tags: dict[str, str]) -> bool:
    return tags.get("historic") == "city_gate"


def enclosed_outline(
    lines: shapely.Geometry, seeds: np.ndarray, gaps: tuple[float, ...] = GAP_STEPS_M
) -> tuple[Polygon, float]:
    """The smallest area enclosed by `lines`, once thickened by g, that holds every seed.

    Tries g in increasing order. Returns the outline at the wall's centre line and the g used.
    """
    for gap in gaps:
        thick = shapely.buffer(lines, gap, quad_segs=4)
        holes = [
            Polygon(ring) for part in getattr(thick, "geoms", [thick]) for ring in part.interiors
        ]
        holding = [h for h in holes if shapely.contains_xy(h, seeds[:, 0], seeds[:, 1]).all()]
        if holding:
            hole = min(holding, key=lambda h: h.area)
            return shapely.buffer(hole, gap, quad_segs=4), float(gap)
    raise RuntimeError(
        f"the mapped city wall does not enclose the Walled City seeds with gaps up to {gaps[-1]} m"
    )


def landmark_seeds(ids: tuple[str, ...]) -> np.ndarray:
    with (ROOT / "config" / "landmarks.yaml").open(encoding="utf-8") as handle:
        landmarks = {lm["id"]: lm for lm in yaml.safe_load(handle)["landmarks"]}
    xs, ys = to_grid().transform(
        [landmarks[i]["lon"] for i in ids], [landmarks[i]["lat"] for i in ids]
    )
    return np.column_stack([xs, ys])


def load_walls() -> tuple[shapely.Geometry, list[shapely.Geometry]]:
    elements = osm_elements("walls_gates")
    transformer = to_grid()
    walls = [osm_geometry(e) for e in elements if e["type"] == "way" and is_wall(e.get("tags", {}))]
    gates = [osm_geometry(e) for e in elements if is_gate(e.get("tags", {}))]
    # A closed wall way is still a wall line, not an area.
    walls = [shapely.boundary(g) if g.geom_type.endswith("Polygon") else g for g in walls if g]
    walls = project(walls, transformer)
    gates = project([g for g in gates if g is not None], transformer)
    return shapely.line_merge(shapely.union_all(walls)), list(gates)


def load_wards() -> list[dict[str, Any]]:
    features = json.loads((RAW / "wards" / "wards_jaipur.geojson").read_text(encoding="utf-8"))
    transformer = to_grid()
    wards = []
    for feature in features["features"]:
        props = feature["properties"]
        geom = shapely.from_geojson(json.dumps(feature["geometry"]))
        geom = project([geom], transformer)[0]
        geom = shapely.make_valid(shapely.simplify(geom, SIMPLIFY_M, preserve_topology=True))
        wards.append(
            {
                "number": int(props["wardcode"]),
                "name": props.get("ward_lgd_name") or "",
                "polygon": geom,
            }
        )
    return sorted(wards, key=lambda w: w["number"])


def load_city_outline() -> shapely.Geometry | None:
    areas = read_overture("division_area", ["names", "subtype"], margin_deg=0.2)
    primary, _ = overture_names(areas["names"])
    hits = [g for g, name in zip(areas["geometry"], primary, strict=True) if name == CITY_NAME]
    if not hits:
        return None
    city = project([shapely.union_all(hits)], to_grid())[0]
    return shapely.simplify(city, SIMPLIFY_M, preserve_topology=True)


def build_boundaries(out: Path) -> Boundaries:
    wall_lines, gates = load_walls()
    seeds = landmark_seeds(WALLED_CITY_SEEDS)
    outline: Polygon | None
    gap: float | None
    try:
        outline, gap = enclosed_outline(shapely.union_all([wall_lines, *gates]), seeds)
        outline = shapely.simplify(outline, SIMPLIFY_M, preserve_topology=True)
        derived = (
            f"Closed outline derived from the mapped city wall, gaps up to {2 * gap:g} m bridged"
        )
    except RuntimeError as error:
        outline, gap = None, None
        derived = f"Not derived: {error}. No outline is drawn by hand."
    wards = load_wards()
    city = load_city_outline()

    data = {
        "city": {
            "name": CITY_NAME,
            "source": "Overture Maps divisions",
            "polygons": polygon_rings(city) if city is not None else [],
        },
        "wards": {
            "label": WARDS_LABEL,
            "note": "Only the wards of the former Greater Jaipur corporation; the Walled City and "
            "the former Heritage corporation have no polygons in this file.",
            "items": [
                {"number": w["number"], "name": w["name"], "polygons": polygon_rings(w["polygon"])}
                for w in wards
            ],
        },
        "walled_city": {
            "wall": [
                scene_xz(np.asarray(line.coords))
                for line in getattr(wall_lines, "geoms", [wall_lines])
                if line.geom_type == "LineString" and not line.is_empty
            ],
            "wall_note": "Every way mapped as a city wall in DETAIL, including the hill walls "
            "above Nahargarh",
            "polygon": polygon_rings(outline) if outline is not None else None,
            "derived": derived,
        },
        "region": None,
    }
    size = write_json(out / "boundaries.json", data)
    stats = {
        "walled_city_outline": outline is not None,
        "walled_city_area_km2": round(outline.area / 1e6, 3) if outline is not None else None,
        "walled_city_gap_closed_m": 2 * gap if gap is not None else None,
        "city_wall_km": round(float(shapely.length(wall_lines)) / 1000, 2),
        "ward_polygons": len(wards),
        "ward_invalid": sum(not w["polygon"].is_valid for w in wards),
        "city_outline": city is not None,
        "bytes": size,
    }
    return Boundaries(outline, gap, wall_lines, wards, city, stats)
