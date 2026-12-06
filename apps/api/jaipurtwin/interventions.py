"""The nine typed, bounded interventions (docs/07 section 7.6, config/interventions.yaml).

`validate` checks every proposal against its parameter types and bounds before it reaches the
simulator; anything outside is dropped with a reason. `cost_of` gives the cost proxy (relative
units, not rupees). Pure functions.
"""

from __future__ import annotations

from typing import Any

from .bins import minutes
from .network import Network, flow_capacity_15
from .settings import load_config

TYPES = (
    "pedestrianise_zone",
    "one_way_loop",
    "gate_metering",
    "wayfinding_redirect",
    "metro_boost",
    "erickshaw_loop",
    "park_and_ride",
    "junction_diversion",
    "staggered_exit",
)


class Invalid(ValueError):
    pass


def _spec(kind: str) -> dict[str, Any]:
    return load_config("interventions")["interventions"][kind]


def _time(params: dict[str, Any], key: str) -> int:
    value = params.get(key)
    if not isinstance(value, str) or ":" not in value:
        raise Invalid(f"{key} must be a time HH:MM")
    t = minutes(value)
    if not 0 <= t <= 24 * 60:
        raise Invalid(f"{key} out of the day")
    return t


def _window(params: dict[str, Any], bounds: dict[str, Any]) -> tuple[int, int]:
    a, b = _time(params, "from"), _time(params, "to")
    if b <= a:
        raise Invalid("'to' must be after 'from'")
    limit = bounds.get("max_duration_min")
    if limit is not None and b - a > limit:
        raise Invalid(f"lasts {b - a} min, more than the {limit} min allowed")
    return a, b


def _node(net: Network, value: Any, kinds: tuple[str, ...] | None = None) -> str:
    if not isinstance(value, str) or value not in net.nodes:
        raise Invalid(f"unknown node {value!r}")
    if kinds and net.kind(value) not in kinds:
        raise Invalid(f"{value} is a {net.kind(value)}, expected {'/'.join(kinds)}")
    return value


def _number(
    params: dict[str, Any], key: str, low: float | None = None, high: float | None = None
) -> float:
    value = params.get(key)
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise Invalid(f"{key} must be a number")
    if low is not None and value < low:
        raise Invalid(f"{key}={value} below {low}")
    if high is not None and value > high:
        raise Invalid(f"{key}={value} above {high}")
    return float(value)


def check(net: Network, proposal: dict[str, Any], event_id: str | None) -> dict[str, Any]:
    """A proposal normalised, or Invalid with the reason."""
    kind = proposal.get("type")
    if kind not in TYPES:
        raise Invalid(f"unknown intervention type {kind!r}")
    params = dict(proposal.get("params") or {})
    spec = _spec(kind)
    bounds = spec.get("bounds", {})
    out: dict[str, Any] = {"type": kind, "params": params}
    if kind == "pedestrianise_zone":
        if params.get("zone") not in spec["params"]["zone"]["enum"]:
            raise Invalid(f"zone must be one of {spec['params']['zone']['enum']}")
        _window(params, bounds)
    elif kind == "one_way_loop":
        segs = params.get("segments")
        if not isinstance(segs, list) or not segs or len(segs) > spec["params"]["segments"]["max"]:
            raise Invalid("segments: one to six bazaar segment ids")
        for s in segs:
            _node(net, s, ("bazaar_segment",))
        if params.get("direction") not in spec["params"]["direction"]["enum"]:
            raise Invalid("direction must be clockwise or anticlockwise")
        _window(params, bounds)
    elif kind == "gate_metering":
        node = _node(net, params.get("node"), ("gate", "venue_gate"))
        floor = bounds["min_flow_share_of_capacity"] * flow_capacity_15(net.nodes[node])
        _number(params, "max_flow_per_15min", low=floor)
        _window(params, bounds)
    elif kind == "wayfinding_redirect":
        a = _node(net, params.get("from_node"))
        b = _node(net, params.get("to_node"))
        if a == b:
            raise Invalid("from_node and to_node are the same")
        _number(params, "share", low=0.01, high=bounds["max_share"])
        extra = net.walk_minutes(a, b)
        if extra > bounds["max_extra_walk_min"]:
            raise Invalid(
                f"{b} is {extra:.0f} min from {a}, more than {bounds['max_extra_walk_min']}"
            )
    elif kind == "metro_boost":
        if params.get("line") != "pink":
            raise Invalid("line must be pink")
        _window(params, {})
        low = load_config("network")["metro"]["min_headway_min"]
        _number(params, "headway_min", low=low, high=30)
        if params.get("extend_until"):
            end = minutes(load_config("network")["metro"]["service_hours"][1])
            ext = _time(params, "extend_until") - end
            if not 0 < ext <= bounds["max_extension_min"]:
                raise Invalid(
                    f"extend_until must be within {bounds['max_extension_min']} min"
                    " after service ends"
                )
    elif kind == "erickshaw_loop":
        route = params.get("route")
        if not isinstance(route, list) or not 2 <= len(route) <= spec["params"]["route"]["max"]:
            raise Invalid("route: two to eight node ids")
        for n in route:
            _node(net, n)
        _number(params, "vehicles", low=1, high=bounds["max_vehicles"])
        _window(params, bounds)
    elif kind == "park_and_ride":
        _node(net, params.get("lot"), ("parking",))
        _node(net, params.get("to_node"))
        _number(params, "shuttle_buses", low=1, high=bounds["max_buses"])
        _window(params, {})
    elif kind == "junction_diversion":
        _node(net, params.get("junction"), ("road_link",))
        if params.get("diverted_movements") not in spec["effect"]["movement_share"]:
            raise Invalid(
                f"diverted_movements must be one of {list(spec['effect']['movement_share'])}"
            )
        _window(params, bounds)
    elif kind == "staggered_exit":
        if params.get("event") != event_id:
            raise Invalid("staggered_exit must name the scenario's event")
        _number(params, "spread_minutes", low=1, high=bounds["max_spread_minutes"])
    return out


def validate(
    net: Network, proposals: list[dict[str, Any]], event_id: str | None
) -> tuple[list[dict], list[dict]]:
    """(kept, dropped): dropped proposals carry the reason; plan-level bounds apply too."""
    kept: list[dict] = []
    dropped: list[dict] = []
    junctions = 0
    max_junctions = _spec("junction_diversion")["bounds"]["max_junctions_per_plan"]
    for proposal in proposals:
        try:
            item = check(net, proposal, event_id)
            if item["type"] == "junction_diversion":
                junctions += 1
                if junctions > max_junctions:
                    raise Invalid(f"more than {max_junctions} junction diversions in one plan")
            kept.append(item)
        except Invalid as reason:
            dropped.append({"proposal": proposal, "reason": str(reason)})
    return kept, dropped


def _hours(params: dict[str, Any]) -> float:
    return (minutes(params["to"]) - minutes(params["from"])) / 60


def cost_of(item: dict[str, Any]) -> float:
    """Cost proxy in relative units (config/interventions.yaml)."""
    kind, p = item["type"], item["params"]
    c = _spec(kind)["cost"]
    if kind in ("pedestrianise_zone", "gate_metering", "junction_diversion"):
        return c["fixed"] + c["per_hour"] * _hours(p)
    if kind == "one_way_loop":
        return c["fixed"] + c["per_segment"] * len(p["segments"])
    if kind in ("wayfinding_redirect", "staggered_exit"):
        return float(c["fixed"])
    if kind == "metro_boost":
        metro = load_config("network")["metro"]
        base = min(metro["headway_min"].values())
        extra_trains = max(0.0, 60 / p["headway_min"] - 60 / base) * _hours(p)
        cost = c["per_extra_train_hour"] * extra_trains / max(60 / base, 1)
        if p.get("extend_until"):
            cost += (
                c["per_extended_hour"]
                * (minutes(p["extend_until"]) - minutes(metro["service_hours"][1]))
                / 60
            )
        return round(cost, 3)
    if kind == "erickshaw_loop":
        return c["per_vehicle_hour"] * p["vehicles"] * _hours(p)
    if kind == "park_and_ride":
        return c["fixed"] + c["per_bus_hour"] * p["shuttle_buses"] * _hours(p)
    return 0.0
