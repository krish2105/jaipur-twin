"""The simulator (docs/07 sections 7.4, 7.5 and 7.7): 15-minute fluid queues on the network.

Pedestrians move along paths of nodes; at each node a bin's demand (arrivals plus the queue carried
from the last bin) is served up to the node's flow capacity, shared in proportion between paths;
what cannot pass waits. Density = occupancy / effective area, banded by level of service. Metro
boardings are limited by train capacity; parking fills and overflows onto nearby roads; road links
take volume over capacity with BPR delay. Interventions change capacities, paths and volumes within
their bounds. Pure and deterministic: the same inputs give the same outputs.

Invariants (property-tested, tests/test_simulate.py): conservation, no-op equality, monotonicity,
bounds, determinism.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from .bins import BIN_MIN, active, bin_labels, minutes, window_bins
from .forecast import Background
from .interventions import cost_of, validate
from .network import (
    PEDESTRIAN,
    Network,
    comfort_density,
    effective_area,
    flow_capacity_15,
    los_band,
    metro_capacity_15,
    road_band,
    traverse_minutes,
)
from .overlay import PathFlow, Scenario, build_overlay, event_by_id
from .settings import load_config

LF_CAP = 9.99


@dataclass
class SimInputs:
    """Everything the core needs, after the overlay and the interventions are applied."""

    bins: np.ndarray
    paths: list[PathFlow]
    capacity: dict[str, np.ndarray]  # pedestrian nodes: people per bin; stations: boardings per bin
    area: dict[str, np.ndarray]
    standing: dict[str, np.ndarray]
    road_volume: dict[str, np.ndarray]
    road_capacity: dict[str, np.ndarray]
    parking_in: dict[str, np.ndarray]
    parking_out: dict[str, np.ndarray]
    parking_start: dict[str, float]
    diverted: float = 0.0
    notes: list[str] = field(default_factory=list)


def _metro_capacity(bins: np.ndarray, boosts: list[dict[str, Any]]) -> np.ndarray:
    metro = load_config("network")["metro"]
    t = bins * BIN_MIN
    peak = np.zeros(len(bins), bool)
    for a, b in metro["peak_hours"]:
        peak |= (t >= minutes(a)) & (t < minutes(b))
    headway = np.where(peak, metro["headway_min"]["peak"], metro["headway_min"]["off_peak"]).astype(
        float
    )
    open_until = minutes(metro["service_hours"][1])
    service = (t >= minutes(metro["service_hours"][0])) & (t < open_until)
    for boost in boosts:
        p = boost["params"]
        on = active(bins, p["from"], p["to"])
        headway = np.where(on, np.minimum(headway, p["headway_min"]), headway)
        if p.get("extend_until"):
            service |= (t >= open_until) & (t < minutes(p["extend_until"]))
    cap = np.array([metro_capacity_15(h) for h in headway])
    return np.where(service, cap, 0.0)


def prepare(net: Network, bg: Background, sc: Scenario, plan: list[dict[str, Any]]) -> SimInputs:
    bins = sc.bins
    n = len(bins)
    by_type: dict[str, list[dict]] = {}
    for item in plan:
        by_type.setdefault(item["type"], []).append(item)
    zones_on: dict[str, np.ndarray] = {}
    for item in by_type.get("pedestrianise_zone", []):
        p = item["params"]
        for node in net.zone_nodes(p["zone"]):
            zones_on[node] = zones_on.get(node, np.zeros(n, bool)) | active(
                bins, p["from"], p["to"]
            )

    capacity: dict[str, np.ndarray] = {}
    area: dict[str, np.ndarray] = {}
    for node_id in net.ids(*PEDESTRIAN):
        node = net.nodes[node_id]
        ped = zones_on.get(node_id, np.zeros(n, bool))
        capacity[node_id] = np.where(
            ped, flow_capacity_15(node, True), flow_capacity_15(node, False)
        )
        area[node_id] = np.where(ped, effective_area(node, True), effective_area(node, False))
    effect = load_config("interventions")["interventions"]
    for item in by_type.get("one_way_loop", []):
        p = item["params"]
        on = active(bins, p["from"], p["to"])
        for seg in p["segments"]:
            capacity[seg] = np.where(
                on,
                capacity[seg] * effect["one_way_loop"]["effect"]["flow_capacity_factor"],
                capacity[seg],
            )
    for item in by_type.get("gate_metering", []):
        p = item["params"]
        on = active(bins, p["from"], p["to"])
        capacity[p["node"]] = np.where(
            on, np.minimum(capacity[p["node"]], p["max_flow_per_15min"]), capacity[p["node"]]
        )
    station_cap = _metro_capacity(bins, by_type.get("metro_boost", []))
    for s in net.ids("metro_station"):
        capacity[s] = station_cap.copy()
        area[s] = np.full(n, float(net.nodes[s].get("area_m2", 600)))

    # Paths: the background (each node on its own) and the event overlay.
    paths: list[PathFlow] = []
    for node_id in net.ids(*PEDESTRIAN):
        paths.append(
            PathFlow([node_id], ["pass"], bg.p50[bg.row(node_id), bins].copy(), "background")
        )
    for s in net.ids("metro_station"):
        paths.append(PathFlow([s], ["board"], bg.p50[bg.row(s), bins].copy(), "background"))
    paths += [
        PathFlow(list(p.nodes), list(p.roles), p.arrivals.copy(), p.tag, p.dwell_min)
        for p in sc.paths
    ]
    inputs = SimInputs(
        bins, paths, capacity, area, dict(sc.standing), {}, {}, {}, {}, {}, notes=list(sc.notes)
    )

    for item in by_type.get("wayfinding_redirect", []):
        p = item["params"]
        moved = []
        for path in inputs.paths:
            if p["from_node"] in path.nodes and p["to_node"] not in path.nodes:
                share = path.arrivals * p["share"]
                path.arrivals = path.arrivals - share
                nodes = [p["to_node"] if x == p["from_node"] else x for x in path.nodes]
                moved.append(
                    PathFlow(
                        nodes, list(path.roles), share, path.tag + ":redirected", path.dwell_min
                    )
                )
        inputs.paths += moved
        # Signs and volunteers also move a share of the people standing there (spectators).
        if p["from_node"] in inputs.standing:
            shifted = inputs.standing[p["from_node"]] * p["share"]
            inputs.standing[p["from_node"]] = inputs.standing[p["from_node"]] - shifted
            inputs.standing[p["to_node"]] = inputs.standing.get(p["to_node"], 0) + shifted
    occ = load_config("events")["occupancy"]
    for item in by_type.get("erickshaw_loop", []):
        p = item["params"]
        eff = effect["erickshaw_loop"]["effect"]
        per_bin = p["vehicles"] * eff["occupancy"] * BIN_MIN / eff["round_trip_min"]
        on = active(bins, p["from"], p["to"])
        inner = set(p["route"][1:-1]) or set(p["route"])
        riding = [
            path
            for path in inputs.paths
            if path.tag != "background"
            and set(path.nodes) & inner
            and all(r == "pass" for r in path.roles)
        ]
        demand_now = sum((path.arrivals for path in riding), np.zeros(n))
        take = np.where(on, np.minimum(1.0, per_bin / np.maximum(demand_now, 1e-9)), 0.0)
        for path in riding:
            removed = path.arrivals * take
            path.arrivals = path.arrivals - removed
            inputs.diverted += float(removed.sum())

    # Roads: background PCU (times the event day's road factor), the overlay, the interventions.
    road = load_config("network")["road"]
    geo = load_config("network")["geometry"]
    for link in net.ids("road_link"):
        node = net.nodes[link]
        inputs.road_volume[link] = bg.p50[bg.row(link), bins] * sc.road_factor + sc.road_pcu.get(
            link, np.zeros(n)
        )
        inputs.road_capacity[link] = np.full(n, float(node["capacity_pcu_15"]))
    park = by_type.get("park_and_ride", [])
    if park and sc.car_people is not None and sc.venue:
        for item in park:
            p = item["params"]
            eff = effect["park_and_ride"]["effect"]
            on = active(bins, p["from"], p["to"])
            shuttle = p["shuttle_buses"] * eff["bus_capacity"] * BIN_MIN / eff["round_trip_min"]
            max_share = effect["park_and_ride"]["bounds"]["max_car_share_diverted"]
            people = np.where(on, np.minimum(sc.car_people * max_share, shuttle), 0.0)
            cars = people / occ["car"]
            share = {k: v for k, v in _road_shares(net, sc.venue).items()}
            for link, w in share.items():
                inputs.road_volume[link] = np.maximum(
                    inputs.road_volume[link] - cars * road["pcu"]["car"] * w * 2, 0
                )
                inputs.road_volume[link] = inputs.road_volume[link] + np.where(
                    on,
                    p["shuttle_buses"] * BIN_MIN / eff["round_trip_min"] * road["pcu"]["bus"] * w,
                    0,
                )
            for lot, cars_in in sc.parking_in.items():
                total = sc.car_people / occ["car"]
                frac = np.divide(cars, total, out=np.zeros(n), where=total > 0)
                sc.parking_in[lot] = cars_in * (1 - frac)
    zones_road = by_type.get("pedestrianise_zone", [])
    displaced = load_config("network")["zones"]["displaced_pcu_per_segment_per_15min"]
    for item in zones_road:
        p = item["params"]
        on = active(bins, p["from"], p["to"])
        segs = [x for x in net.zone_nodes(p["zone"]) if net.kind(x) == "bazaar_segment"]
        cx = float(np.mean([net.nodes[x]["x"] for x in segs])) if segs else 0.0
        cy = float(np.mean([net.nodes[x]["y"] for x in segs])) if segs else 0.0
        perimeter = sorted(
            net.ids("road_link"),
            key=lambda r: (net.nodes[r]["x"] - cx) ** 2 + (net.nodes[r]["y"] - cy) ** 2,
        )[:4]
        for link in perimeter:
            inputs.road_volume[link] = inputs.road_volume[link] + np.where(
                on, displaced * len(segs) / len(perimeter), 0
            )
    closures = {k: v.copy() for k, v in sc.closures.items()}
    moves = load_config("interventions")["interventions"]["junction_diversion"]["effect"][
        "movement_share"
    ]
    for item in by_type.get("junction_diversion", []):
        p = item["params"]
        on = active(bins, p["from"], p["to"])
        _divert(net, inputs, p["junction"], np.where(on, moves[p["diverted_movements"]], 0.0))
    for link, closed in closures.items():
        _divert(net, inputs, link, closed.astype(float))
        inputs.road_capacity[link] = np.where(closed, 0.0, inputs.road_capacity[link])

    # Parking: the background stock at the window's start, then arrivals and departures.
    dwell = int(round(load_config("demand")["dwell_min"]["parking"] / BIN_MIN))
    for lot in net.ids("parking"):
        day = bg.p50[bg.row(lot)]
        out_day = np.concatenate([np.zeros(dwell), day[: len(day) - dwell]])
        stock = np.cumsum(day - out_day)
        start = int(bins[0])
        inputs.parking_start[lot] = float(max(stock[start - 1], 0)) if start > 0 else 0.0
        inputs.parking_in[lot] = day[bins] + np.asarray(sc.parking_in.get(lot, np.zeros(n)))
        inputs.parking_out[lot] = out_day[bins] + np.asarray(sc.parking_out.get(lot, np.zeros(n)))
    del geo
    return inputs


def apply_stress(net: Network, inputs: SimInputs, stress: dict[str, Any]) -> None:
    """Capacity changes of a stress case (weather, a blocked gate, a metro fault)."""
    ped = float(stress.get("pedestrian_capacity", 1.0))
    road = float(stress.get("road_capacity", 1.0))
    if ped != 1.0:
        for node in net.ids(*PEDESTRIAN):
            inputs.capacity[node] = inputs.capacity[node] * ped
    if road != 1.0:
        for link in inputs.road_capacity:
            inputs.road_capacity[link] = inputs.road_capacity[link] * road
    for block in stress.get("zero_capacity", []):
        on = active(inputs.bins, block["from"], block["to"])
        node = block["node"]
        if node in inputs.capacity:
            inputs.capacity[node] = np.where(on, 0.0, inputs.capacity[node])


def _road_shares(net: Network, venue: str) -> dict[str, float]:
    from .overlay import road_shares

    v = net.nodes[venue]
    return road_shares(net, v["x"], v["y"])


def _divert(net: Network, inputs: SimInputs, link: str, share: np.ndarray) -> None:
    """Move `share` of a link's volume to its open neighbours (next-shortest path), or to the
    nearest other link when it has none."""
    if not share.any():
        return
    moved = inputs.road_volume[link] * share
    inputs.road_volume[link] = inputs.road_volume[link] - moved
    neighbours = list(net.road_graph.neighbors(link)) if link in net.road_graph else []
    if not neighbours:
        others = [r for r in net.ids("road_link") if r != link]
        neighbours = [min(others, key=lambda r: net.distance_m(r, link))]
    for nb in neighbours:
        inputs.road_volume[nb] = inputs.road_volume[nb] + moved / len(neighbours)


def core(net: Network, inputs: SimInputs) -> dict[str, Any]:
    """The fluid queue over the bins. Returns per-node arrays and the conservation account."""
    bins = inputs.bins
    n = len(bins)
    paths = inputs.paths
    queues = [np.zeros(len(p.nodes)) for p in paths]
    dwell_r = {}
    for p in paths:
        for node in p.nodes:
            if node not in dwell_r and net.kind(node) in PEDESTRIAN:
                dwell_r[node] = min(1.0, traverse_minutes(net.nodes[node]) / BIN_MIN)
    nodes = sorted({x for p in paths for x in p.nodes} | set(inputs.capacity))
    demand = {x: np.zeros(n) for x in nodes}
    served = {x: np.zeros(n) for x in nodes}
    queue_end = {x: np.zeros(n) for x in nodes}
    occupancy = {x: np.zeros(n) for x in nodes}
    entered = 0.0
    completed = 0.0
    stages = max((len(p.nodes) for p in paths), default=0)
    for t in range(n):
        remaining = {x: float(c[t]) for x, c in inputs.capacity.items()}
        current = [float(p.arrivals[t]) for p in paths]
        entered += sum(current)
        for s in range(stages):
            groups: dict[tuple[str, str], list[int]] = {}
            for k, p in enumerate(paths):
                if s < len(p.nodes):
                    groups.setdefault((p.nodes[s], p.roles[s]), []).append(k)
            for (node, role), members in sorted(groups.items()):
                requests = [current[k] + queues[k][s] for k in members]
                total = sum(requests)
                if role == "source" or total <= 0:
                    ratio = 1.0
                else:
                    ratio = min(1.0, max(remaining.get(node, 0.0), 0.0) / total)
                for k, req in zip(members, requests, strict=True):
                    got = req * ratio
                    queues[k][s] = req - got
                    current[k] = got
                    r = (
                        1.0
                        if role == "board"
                        else (
                            min(1.0, paths[k].dwell_min / BIN_MIN)
                            if paths[k].dwell_min
                            else dwell_r.get(node, 1.0)
                        )
                    )
                    if role != "source":
                        demand[node][t] += req
                        served[node][t] += got
                        queue_end[node][t] += req - got
                        occupancy[node][t] += req - got * (1 - r) if role == "pass" else req - got
                if role != "source":
                    remaining[node] = remaining.get(node, 0.0) - total * ratio
        completed += sum(current)
    for node, stock in inputs.standing.items():
        occupancy.setdefault(node, np.zeros(n))
        occupancy[node] = occupancy[node] + stock
    inside = float(sum(q.sum() for q in queues))
    return {
        "demand": demand,
        "served": served,
        "queue": queue_end,
        "occupancy": occupancy,
        "conservation": {
            "in": entered + inputs.diverted,
            "out": completed,
            "inside": inside,
            "diverted": inputs.diverted,
        },
    }


def evaluate(net: Network, inputs: SimInputs, flows: dict[str, Any], cost: float) -> dict[str, Any]:
    """Densities, load factors, v/c, bands and the summary (docs/07 section 7.5)."""
    bins = inputs.bins
    n = len(bins)
    comfort = comfort_density()
    danger = load_config("network")["pedestrian"]["danger_density_ped_per_m2"]
    metro = load_config("network")["metro"]
    road = load_config("network")["road"]
    labels = bin_labels(bins)
    rows: list[dict[str, Any]] = []
    over_bins = 0
    excess = 0.0
    peak_density = 0.0
    peak_lf = 0.0
    max_wait = 0.0
    peak_vc = 0.0
    overflow_peak = 0.0
    over_nodes: set[str] = set()
    for node_id in net.ids(*PEDESTRIAN):
        occ = flows["occupancy"].get(node_id, np.zeros(n))
        area = inputs.area[node_id]
        density = occ / area
        cap = inputs.capacity[node_id]
        q = flows["queue"].get(node_id, np.zeros(n))
        wait = np.divide(q, cap, out=np.full(n, 0.0), where=cap > 0) * BIN_MIN
        over = density > comfort
        over_bins += int(over.sum())
        excess += float(np.maximum(occ - comfort * area, 0).sum() * BIN_MIN)
        peak_density = max(peak_density, float(density.max(initial=0)))
        max_wait = max(max_wait, float(wait.max(initial=0)))
        if over.any():
            over_nodes.add(node_id)
        rows.append(
            {
                "node": node_id,
                "kind": net.kind(node_id),
                "measure": "density_ped_per_m2",
                "demand": flows["demand"].get(node_id, np.zeros(n)),
                "served": flows["served"].get(node_id, np.zeros(n)),
                "queue": q,
                "wait_min": wait,
                "value": density,
                "band": [los_band(d) for d in density],
                "over_line": over,
                "danger": density > danger,
                "line": comfort,
                "capacity": cap,
            }
        )
    for s in net.ids("metro_station"):
        req = flows["demand"].get(s, np.zeros(n))
        cap = inputs.capacity[s]
        # Outside service hours nobody can board: a whole person waiting there is over the line.
        lf = np.where(cap > 0, req / np.maximum(cap, 1e-9), np.where(req >= 1, LF_CAP, 0.0))
        lf = np.minimum(lf, LF_CAP)
        q = flows["queue"].get(s, np.zeros(n))
        wait = np.where(
            cap > 0, np.divide(q, np.maximum(cap, 1e-9)) * BIN_MIN, np.where(q >= 1, 60.0, 0.0)
        )
        over = lf > metro["comfort_load_factor"]
        over_bins += int(over.sum())
        excess += float(np.maximum(req - metro["comfort_load_factor"] * cap, 0).sum() * BIN_MIN)
        peak_lf = max(peak_lf, float(lf.max(initial=0)))
        max_wait = max(max_wait, float(wait.max(initial=0)))
        if over.any():
            over_nodes.add(s)
        rows.append(
            {
                "node": s,
                "kind": "metro_station",
                "measure": "load_factor",
                "demand": req,
                "served": flows["served"].get(s, np.zeros(n)),
                "queue": q,
                "wait_min": wait,
                "value": lf,
                "band": ["over" if x else "ok" for x in over],
                "over_line": over,
                "danger": np.zeros(n, bool),
                "line": metro["comfort_load_factor"],
                "capacity": cap,
            }
        )
    free_m_per_min = road["free_speed_kmh"] * 1000 / 60
    circulation = road["parking_circulation_pcu"]
    volume = {k: v.copy() for k, v in inputs.road_volume.items()}
    parking_rows = []
    for lot in net.ids("parking"):
        stock = inputs.parking_start[lot] + np.cumsum(
            inputs.parking_in[lot] - inputs.parking_out[lot]
        )
        stock = np.maximum(stock, 0)
        spaces = float(net.nodes[lot].get("spaces", 0))
        overflow = np.maximum(stock - spaces, 0)
        overflow_peak = max(overflow_peak, float(overflow.max(initial=0)))
        nearest = sorted(net.ids("road_link"), key=lambda r: net.distance_m(r, lot))[:2]
        for link in nearest:
            volume[link] = volume[link] + overflow * circulation / len(nearest)
        over = overflow > 0
        over_bins += int(over.sum())
        if over.any():
            over_nodes.add(lot)
        parking_rows.append(
            {
                "node": lot,
                "kind": "parking",
                "measure": "occupied_spaces",
                "demand": inputs.parking_in[lot],
                "served": np.minimum(stock, spaces),
                "queue": overflow,
                "wait_min": np.zeros(n),
                "value": stock,
                "band": ["over" if x else "ok" for x in over],
                "over_line": over,
                "danger": np.zeros(n, bool),
                "line": spaces,
                "capacity": np.full(n, spaces),
            }
        )
    rows += parking_rows
    for link in net.ids("road_link"):
        cap = inputs.road_capacity[link]
        vol = volume[link]
        vc = np.divide(vol, cap, out=np.zeros(n), where=cap > 0)
        free = net.nodes[link]["length_m"] / free_m_per_min
        delay = free * (1 + road["bpr"]["a"] * vc ** road["bpr"]["b"])
        over = vc > road["pressure_bands_vc"]["heavy"]
        over_bins += int(over.sum())
        peak_vc = max(peak_vc, float(vc.max(initial=0)))
        if over.any():
            over_nodes.add(link)
        rows.append(
            {
                "node": link,
                "kind": "road_link",
                "measure": "v_over_c",
                "demand": vol,
                "served": np.minimum(vol, cap),
                "queue": np.zeros(n),
                "wait_min": delay - free,
                "value": vc,
                "band": [road_band(x) for x in vc],
                "over_line": over,
                "danger": np.zeros(n, bool),
                "line": road["pressure_bands_vc"]["heavy"],
                "closed": cap <= 0,
                "capacity": cap,
            }
        )
    summary = {
        "over_line_node_bins": over_bins,
        "over_line_nodes": sorted(over_nodes),
        "excess_person_minutes": round(excess, 1),
        "peak_density": round(peak_density, 3),
        "peak_load_factor": round(peak_lf, 3),
        "max_wait_min": round(max_wait, 1),
        "road_pressure_peak": round(peak_vc, 3),
        "parking_overflow": round(overflow_peak, 1),
        "cost_proxy": round(cost, 3),
    }
    return {"bins": labels, "summary": summary, "rows": rows}


@dataclass
class Run:
    event_id: str | None
    attendance: float | None
    plan: list[dict[str, Any]]
    dropped: list[dict[str, Any]]
    result: dict[str, Any]
    conservation: dict[str, float]


def simulate(
    net: Network,
    bg: Background,
    event_id: str | None,
    attendance: float | None = None,
    proposals: list[dict[str, Any]] | None = None,
    window: tuple[str, str] = ("06:00", "24:00"),
    stress: dict[str, Any] | None = None,
) -> Run:
    """`stress` (stress tests, docs/08): attendance_factor, metro_share_delta,
    pedestrian_capacity and road_capacity factors, and zero_capacity windows
    [{node, from, to}] for a blocked gate or a metro fault."""
    stress = stress or {}
    event = event_by_id(event_id) if event_id else None
    plan, dropped = validate(net, proposals or [], event_id)
    spread = sum(p["params"]["spread_minutes"] for p in plan if p["type"] == "staggered_exit")
    bins = window_bins(*window)
    if stress.get("attendance_factor") and event is not None:
        base = attendance if attendance is not None else float(event.get("attendance") or 0)
        attendance = base * float(stress["attendance_factor"])
    sc = build_overlay(
        net, event, attendance, bins, spread, float(stress.get("metro_share_delta", 0))
    )
    inputs = prepare(net, bg, sc, plan)
    apply_stress(net, inputs, stress)
    flows = core(net, inputs)
    cost = sum(cost_of(p) for p in plan)
    result = evaluate(net, inputs, flows, cost)
    result["notes"] = inputs.notes
    return Run(event_id, attendance, plan, dropped, result, flows["conservation"])


def breakpoint(
    net: Network,
    bg: Background,
    event_id: str,
    window: tuple[str, str] = ("06:00", "24:00"),
    max_attendance: float | None = None,
    step: int = 100,
) -> dict[str, float | None]:
    """Per node, the attendance at which it first crosses its line (to the nearest `step`).
    Exact for the model (docs/07 section 7.7): bisection relies on monotonicity in attendance."""
    event = event_by_id(event_id)
    top = float(max_attendance or max(4 * (event.get("attendance") or 10_000), 10_000))
    cache: dict[float, set[str]] = {}

    def over_at(a: float) -> set[str]:
        if a not in cache:
            cache[a] = set(
                simulate(net, bg, event_id, a, [], window).result["summary"]["over_line_nodes"]
            )
        return cache[a]

    at_zero = over_at(0.0)
    at_top = over_at(top)
    out: dict[str, float | None] = {}
    for node in sorted(set(net.nodes)):
        if node in at_zero:
            out[node] = 0.0
        elif node not in at_top:
            out[node] = None
        else:
            lo, hi = 0.0, top
            while hi - lo > step:
                mid = round((lo + hi) / 2 / step) * step
                if mid in (lo, hi):
                    break
                if node in over_at(mid):
                    hi = mid
                else:
                    lo = mid
            out[node] = hi
    return out
