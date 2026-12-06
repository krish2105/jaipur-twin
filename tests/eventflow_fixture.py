"""A small, hand-made network and background for the EventFlow tests (no raw data needed).

Node ids match the ones config/events.yaml names (venues, the Teej route, the Walled City zone),
so the real event profiles drive the overlay. Positions are made up; this is not Jaipur."""

from __future__ import annotations

import copy
from typing import Any

import numpy as np

from jaipurtwin.demand import shape
from jaipurtwin.forecast import Background
from jaipurtwin.network import Network, from_dict


def _road(i: str, corridor: str, line: list[list[float]], lanes: int = 4) -> dict[str, Any]:
    (x0, y0), (x1, y1) = line[0], line[-1]
    length = float(np.hypot(x1 - x0, y1 - y0))
    return {
        "id": i,
        "kind": "road_link",
        "name": corridor,
        "x": (x0 + x1) / 2,
        "y": (y0 + y1) / 2,
        "line": line,
        "length_m": length,
        "width_m": lanes * 3.5,
        "lanes": lanes,
        "road_class": "primary",
        "friction": "arterial",
        "corridor": corridor,
        "capacity_pcu_15": lanes * 1500 / 4 * 0.85,
    }


NODES: list[dict[str, Any]] = [
    {"id": "ms_chandpole", "kind": "metro_station", "x": 0, "y": 0, "area_m2": 600},
    {"id": "ms_chhoti_chaupar", "kind": "metro_station", "x": 800, "y": 0, "area_m2": 600},
    {"id": "ms_civil_lines", "kind": "metro_station", "x": -2000, "y": -1000, "area_m2": 600},
    {"id": "chhoti_chaupar", "kind": "chaupar", "x": 800, "y": 50, "area_m2": 2500, "width_m": 50},
    {"id": "tripolia_gate", "kind": "gate", "x": 1200, "y": 50, "width_m": 8, "area_m2": 160},
    {
        "id": "tripolia_bazaar",
        "kind": "bazaar_segment",
        "x": 1000,
        "y": 50,
        "length_m": 400,
        "width_m": 18,
        "line": [[800, 50], [1200, 50]],
    },
    {
        "id": "gangauri_bazaar",
        "kind": "bazaar_segment",
        "x": 800,
        "y": 400,
        "length_m": 700,
        "width_m": 18,
        "line": [[800, 50], [800, 750]],
    },
    {"id": "chaugan", "kind": "venue_gate", "x": 800, "y": 800, "width_m": 10, "area_m2": 300},
    {"id": "city_palace", "kind": "venue_gate", "x": 1300, "y": 300, "width_m": 10, "area_m2": 300},
    {
        "id": "sms_stadium",
        "kind": "venue_gate",
        "x": -1500,
        "y": -2500,
        "width_m": 30,
        "area_m2": 900,
    },
    {"id": "pk_sms", "kind": "parking", "x": -1400, "y": -2600, "spaces": 120},
    {"id": "pk_walled_perimeter", "kind": "parking", "x": 600, "y": -100, "spaces": 360},
    _road("tonk_road_1", "tonk_road", [[-1500, -2300], [-1500, -1000]]),
    _road("jln_marg_1", "jln_marg", [[-2500, -2800], [-1500, -2800]]),
    _road("mi_road_1", "mi_road", [[0, -300], [1500, -300]]),
    _road("amer_road_1", "amer_road", [[700, 900], [900, 600]], lanes=2),
]


def _walk(a: str, b: str, length: float) -> dict[str, Any]:
    return {
        "id": f"walk:{a}~{b}",
        "kind": "walk",
        "a": a,
        "b": b,
        "length_m": length,
        "minutes": round(length / 75, 1),
    }


LINKS = [
    _walk("ms_chhoti_chaupar", "chhoti_chaupar", 65),
    _walk("ms_chandpole", "chhoti_chaupar", 1050),
    _walk("chhoti_chaupar", "tripolia_bazaar", 60),
    _walk("tripolia_bazaar", "tripolia_gate", 60),
    _walk("chhoti_chaupar", "gangauri_bazaar", 60),
    _walk("gangauri_bazaar", "chaugan", 60),
    _walk("tripolia_gate", "city_palace", 330),
    _walk("pk_walled_perimeter", "chhoti_chaupar", 260),
    _walk("sms_stadium", "pk_sms", 180),
    {
        "id": "road:mi_road_1~tonk_road_1",
        "kind": "road",
        "a": "mi_road_1",
        "b": "tonk_road_1",
        "length_m": 1500,
    },
    {
        "id": "road:jln_marg_1~tonk_road_1",
        "kind": "road",
        "a": "jln_marg_1",
        "b": "tonk_road_1",
        "length_m": 1100,
    },
    {
        "id": "transit:ms_chandpole~ms_chhoti_chaupar",
        "kind": "transit",
        "a": "ms_chandpole",
        "b": "ms_chhoti_chaupar",
        "length_m": 800,
    },
]

ZONES = {
    "walled_city": {
        "kinds": ["gate", "chaupar", "bazaar_segment"],
        "stations": ["ms_chandpole", "ms_chhoti_chaupar"],
    },
    "tripolia_axis": {"nodes": ["tripolia_gate", "tripolia_bazaar", "chhoti_chaupar"]},
    "johari_axis": {"nodes": ["tripolia_bazaar"]},
    "displaced_pcu_per_segment_per_15min": 60,
}


def network(**changes: dict[str, Any]) -> Network:
    """The fixture network; `changes` maps a node id to fields to override."""
    nodes = copy.deepcopy(NODES)
    for node in nodes:
        node.setdefault("name", node["id"])
        node.update(changes.get(node["id"], {}))
    return from_dict(
        {"nodes": nodes, "links": copy.deepcopy(LINKS), "zones": ZONES, "config_hash": "fixture"}
    )


DAILY = {
    "metro_station": 6000,
    "gate": 25000,
    "chaupar": 40000,
    "bazaar_segment": 30000,
    "venue_gate": 3000,
    "parking": 300,
    "road_link": 24000,
}
SHAPES = {
    "metro_station": [[9.5, 1.2, 0.35], [18.5, 1.6, 0.40], [13.5, 3.0, 0.25]],
    "road_link": [[9.5, 1.2, 0.35], [18.5, 1.6, 0.40], [13.5, 3.0, 0.25]],
    "venue_gate": [[10.5, 1.5, 0.45], [14.5, 2.0, 0.55]],
}
MARKET = [[11.5, 2.0, 0.30], [19.0, 2.0, 0.50], [15.0, 3.0, 0.20]]


def background(net: Network, scale: float = 1.0) -> Background:
    ids = list(net.nodes)
    p50 = np.array(
        [
            DAILY[net.kind(i)]
            * scale
            * shape(
                SHAPES.get(net.kind(i), MARKET),
                ("06:00", "22:00") if net.kind(i) == "metro_station" else None,
            )
            for i in ids
        ]
    )
    return Background("2026-11-08", ids, p50 * 0.8, p50, p50 * 1.2, [], "fixture", True)
