"""Simulator invariants (docs/07 section 7.5), property-tested on the fixture network:
conservation, no-op equality, monotonicity, bounds, determinism. Plus the overlay shapes,
the interventions' bounds and costs, breakpoint and ranking rules."""

from __future__ import annotations

import numpy as np
import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from jaipurtwin.bins import window_bins
from jaipurtwin.interventions import cost_of, validate
from jaipurtwin.overlay import build_overlay, event_by_id, normal_bins, plateau_bins
from jaipurtwin.rank import score_options
from jaipurtwin.simulate import breakpoint, simulate
from tests import eventflow_fixture as fx

EVENTS = ["ipl_sms_evening", "diwali2026_evening", "teej2026", None]
BAND_ORDER = {
    b: k for k, b in enumerate(["A", "B", "C", "D", "E", "F", "ok", "busy", "heavy", "over"])
}
SETTINGS = settings(max_examples=25, deadline=None, suppress_health_check=[HealthCheck.too_slow])

NET = fx.network()
BG = fx.background(NET)

PLANS = st.lists(
    st.sampled_from(
        [
            {
                "type": "pedestrianise_zone",
                "params": {"zone": "walled_city", "from": "18:00", "to": "23:00"},
            },
            {
                "type": "one_way_loop",
                "params": {
                    "segments": ["tripolia_bazaar", "gangauri_bazaar"],
                    "direction": "clockwise",
                    "from": "17:00",
                    "to": "22:00",
                },
            },
            {
                "type": "gate_metering",
                "params": {
                    "node": "tripolia_gate",
                    "max_flow_per_15min": 4000,
                    "from": "17:00",
                    "to": "19:00",
                },
            },
            {
                "type": "wayfinding_redirect",
                "params": {
                    "from_node": "tripolia_bazaar",
                    "to_node": "gangauri_bazaar",
                    "share": 0.2,
                },
            },
            {
                "type": "metro_boost",
                "params": {
                    "line": "pink",
                    "from": "17:00",
                    "to": "22:00",
                    "headway_min": 7,
                    "extend_until": "23:30",
                },
            },
            {
                "type": "erickshaw_loop",
                "params": {
                    "route": [
                        "tripolia_gate",
                        "tripolia_bazaar",
                        "chhoti_chaupar",
                        "gangauri_bazaar",
                    ],
                    "vehicles": 80,
                    "from": "18:00",
                    "to": "23:00",
                },
            },
            {
                "type": "park_and_ride",
                "params": {
                    "lot": "pk_walled_perimeter",
                    "shuttle_buses": 10,
                    "to_node": "sms_stadium",
                    "from": "17:00",
                    "to": "20:00",
                },
            },
            {
                "type": "junction_diversion",
                "params": {
                    "junction": "tonk_road_1",
                    "diverted_movements": "through",
                    "from": "18:00",
                    "to": "22:00",
                },
            },
            {
                "type": "staggered_exit",
                "params": {"event": "ipl_sms_evening", "spread_minutes": 30},
            },
        ]
    ),
    max_size=3,
)


def bands(run) -> dict[str, list[int]]:
    return {r["node"]: [BAND_ORDER[b] for b in r["band"]] for r in run.result["rows"]}


@SETTINGS
@given(event=st.sampled_from(EVENTS), attendance=st.floats(0, 200_000), plan=PLANS)
def test_conservation(event, attendance, plan) -> None:
    run = simulate(NET, BG, event, attendance, plan)
    c = run.conservation
    assert c["in"] == pytest.approx(c["out"] + c["inside"] + c["diverted"], rel=1e-9, abs=1e-6)


@SETTINGS
@given(event=st.sampled_from(EVENTS), attendance=st.floats(0, 200_000), plan=PLANS)
def test_bounds(event, attendance, plan) -> None:
    run = simulate(NET, BG, event, attendance, plan)
    for row in run.result["rows"]:
        for key in ("demand", "served", "queue", "wait_min", "value"):
            assert np.all(np.asarray(row[key]) >= -1e-9), (row["node"], key)
    s = run.result["summary"]
    assert all(v >= 0 for k, v in s.items() if isinstance(v, int | float))


@SETTINGS
@given(event=st.sampled_from(EVENTS), attendance=st.floats(0, 200_000))
def test_no_interventions_returns_the_baseline_exactly(event, attendance) -> None:
    base = simulate(NET, BG, event, attendance, [])
    # Proposals outside their bounds are dropped before simulation: the result is the baseline.
    bad = [
        {
            "type": "wayfinding_redirect",
            "params": {"from_node": "tripolia_bazaar", "to_node": "gangauri_bazaar", "share": 0.9},
        }
    ]
    noop = simulate(NET, BG, event, attendance, bad)
    assert noop.dropped and not noop.plan
    assert noop.result["summary"] == base.result["summary"]
    for a, b in zip(base.result["rows"], noop.result["rows"], strict=True):
        assert np.array_equal(a["value"], b["value"]) and a["band"] == b["band"]


@SETTINGS
@given(
    event=st.sampled_from(EVENTS[:3]),
    low=st.floats(0, 100_000),
    extra=st.floats(1, 100_000),
    plan=PLANS,
)
def test_more_attendance_never_makes_a_band_better(event, low, extra, plan) -> None:
    a = bands(simulate(NET, BG, event, low, plan))
    b = bands(simulate(NET, BG, event, low + extra, plan))
    for node in a:
        assert all(y >= x for x, y in zip(a[node], b[node], strict=True)), node


@SETTINGS
@given(
    event=st.sampled_from(EVENTS),
    attendance=st.floats(0, 200_000),
    node=st.sampled_from(
        [
            "tripolia_gate",
            "tripolia_bazaar",
            "gangauri_bazaar",
            "chhoti_chaupar",
            "chaugan",
            "sms_stadium",
        ]
    ),
    factor=st.floats(1.01, 4),
)
def test_more_capacity_never_makes_that_node_worse(event, attendance, node, factor) -> None:
    base_node = next(n for n in fx.NODES if n["id"] == node)
    width = base_node["width_m"] * factor
    change = {"width_m": width}
    if "area_m2" in base_node and base_node["kind"] != "chaupar":
        change["area_m2"] = base_node["area_m2"] * factor
    if base_node["kind"] == "chaupar":
        change["area_m2"] = base_node["area_m2"] * factor
    wider = fx.network(**{node: change})
    a = bands(simulate(NET, BG, event, attendance, []))[node]
    b = bands(simulate(wider, fx.background(wider), event, attendance, []))[node]
    assert all(y <= x for x, y in zip(a, b, strict=True))


@SETTINGS
@given(event=st.sampled_from(EVENTS), attendance=st.floats(0, 200_000))
def test_more_trains_never_make_a_station_worse(event, attendance) -> None:
    boost = [
        {
            "type": "metro_boost",
            "params": {"line": "pink", "from": "06:00", "to": "24:00", "headway_min": 6},
        }
    ]
    a = bands(simulate(NET, BG, event, attendance, []))
    b = bands(simulate(NET, BG, event, attendance, boost))
    for s in NET.ids("metro_station"):
        assert all(y <= x for x, y in zip(a[s], b[s], strict=True)), s


@SETTINGS
@given(event=st.sampled_from(EVENTS), attendance=st.floats(0, 200_000), plan=PLANS)
def test_determinism(event, attendance, plan) -> None:
    a = simulate(NET, BG, event, attendance, plan)
    b = simulate(NET, BG, event, attendance, plan)
    assert a.result["summary"] == b.result["summary"]
    assert a.conservation == b.conservation


def test_venue_overlay_arrives_before_and_leaves_after() -> None:
    event = event_by_id("ipl_sms_evening")
    bins = window_bins()
    sc = build_overlay(NET, event, 22_000, bins)
    arrive = sum(p.arrivals for p in sc.paths if p.tag.endswith(":in"))
    leave = sum(p.arrivals for p in sc.paths if p.tag.endswith(":out"))
    assert arrive.sum() == pytest.approx(22_000, rel=0.02)
    assert np.argmax(arrive) < np.argmax(leave)
    assert sc.road_pcu and sc.parking_in


def test_staggered_exit_widens_the_departure_curve() -> None:
    peak = normal_bins(23 * 60, 20).max()
    wider = normal_bins(23 * 60, 20 + 15).max()
    assert wider < peak
    assert plateau_bins(18 * 60, 23 * 60, 60).sum() == pytest.approx(1)


def test_procession_closes_crossing_roads_and_fills_the_route() -> None:
    sc = build_overlay(NET, event_by_id("teej2026"), 50_000, window_bins())
    assert "amer_road_1" in sc.closures and sc.closures["amer_road_1"].any()
    assert sc.standing["chaugan"].max() > 0
    # The head reaches the end of the route after the start.
    assert np.argmax(sc.standing["chaugan"]) > np.argmax(sc.standing["city_palace"])


def test_validation_drops_out_of_bounds_proposals_with_a_reason() -> None:
    proposals = [
        {
            "type": "gate_metering",
            "params": {
                "node": "tripolia_gate",
                "max_flow_per_15min": 10,
                "from": "17:00",
                "to": "18:00",
            },
        },
        {
            "type": "metro_boost",
            "params": {"line": "pink", "from": "17:00", "to": "18:00", "headway_min": 2},
        },
        {
            "type": "pedestrianise_zone",
            "params": {"zone": "walled_city", "from": "10:00", "to": "20:00"},
        },
        {"type": "teleport", "params": {}},
        {"type": "staggered_exit", "params": {"event": "teej2026", "spread_minutes": 10}},
        {
            "type": "one_way_loop",
            "params": {
                "segments": ["chaugan"],
                "direction": "clockwise",
                "from": "17:00",
                "to": "18:00",
            },
        },
        {
            "type": "pedestrianise_zone",
            "params": {"zone": "walled_city", "from": "18:00", "to": "23:00"},
        },
    ]
    kept, dropped = validate(NET, proposals, "ipl_sms_evening")
    assert [k["type"] for k in kept] == ["pedestrianise_zone"]
    reasons = " | ".join(d["reason"] for d in dropped)
    for text in (
        "below",
        "headway_min=2",
        "lasts 600 min",
        "unknown intervention",
        "scenario's event",
        "expected bazaar_segment",
    ):
        assert text in reasons


def test_costs_follow_the_config() -> None:
    item = {
        "type": "erickshaw_loop",
        "params": {"route": ["a", "b"], "vehicles": 100, "from": "18:00", "to": "23:00"},
    }
    assert cost_of(item) == pytest.approx(0.05 * 100 * 5)
    assert cost_of({"type": "wayfinding_redirect", "params": {}}) == 2


def test_breakpoint_finds_the_attendance_at_the_line() -> None:
    result = breakpoint(NET, BG, "teej2026", max_attendance=200_000)
    crossing = {n: a for n, a in result.items() if a not in (None, 0.0)}
    assert crossing, "some node should cross the line under 200,000 spectators"
    node, at = next(iter(crossing.items()))
    assert node in simulate(NET, BG, "teej2026", at).result["summary"]["over_line_nodes"]
    assert node not in simulate(NET, BG, "teej2026", at - 100).result["summary"]["over_line_nodes"]


def test_ranking_never_puts_a_hotspot_mover_first_and_mixes_kinds() -> None:
    base = simulate(NET, BG, "diwali2026_evening", None, [])
    options = {
        "ped": [
            {
                "type": "pedestrianise_zone",
                "params": {"zone": "walled_city", "from": "18:00", "to": "23:00"},
            }
        ],
        "ped2": [
            {
                "type": "pedestrianise_zone",
                "params": {"zone": "tripolia_axis", "from": "18:00", "to": "23:00"},
            }
        ],
        "loop": [
            {
                "type": "one_way_loop",
                "params": {
                    "segments": ["tripolia_bazaar"],
                    "direction": "clockwise",
                    "from": "18:00",
                    "to": "23:00",
                },
            }
        ],
        "meter": [
            {
                "type": "gate_metering",
                "params": {
                    "node": "tripolia_gate",
                    "max_flow_per_15min": 2900,
                    "from": "18:00",
                    "to": "21:00",
                },
            }
        ],
    }
    runs = [
        (name, simulate(NET, BG, "diwali2026_evening", None, plan))
        for name, plan in options.items()
    ]
    ranked = score_options(base, runs)
    assert not ranked[0]["new_hotspots"]
    top_kinds = [o["kind"] for o in ranked[:3]]
    assert len(set(top_kinds)) == len(top_kinds)
    assert [o["rank"] for o in ranked] == list(range(1, len(ranked) + 1))
