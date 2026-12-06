"""Event overlay (docs/07 section 7.3): parametric, transparent, labelled "scenario model".

Three shapes: a venue event (arrive before, leave after, split by mode over access nodes and road
links), a procession (spectators gather ahead of the head and leave after the tail; crossing roads
close), an area festival (visitors circulate through a zone's squares and bazaars). Profiles and
mode shares are the assumptions in config/events.yaml. Pure functions of (network, event,
attendance, bins); nothing random, nothing from a language model.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import shapely

from .bins import BIN_MIN, BINS_PER_DAY, minutes
from .network import PEDESTRIAN, Network
from .settings import load_config


@dataclass
class PathFlow:
    """People moving through pedestrian nodes in order. Roles: 'pass' (limited by the node's flow
    capacity), 'source' (alighting from a train: not limited), 'board' (limited by train
    capacity)."""

    nodes: list[str]
    roles: list[str]
    arrivals: np.ndarray
    tag: str
    dwell_min: float | None = None


@dataclass
class Scenario:
    bins: np.ndarray
    paths: list[PathFlow] = field(default_factory=list)
    road_pcu: dict[str, np.ndarray] = field(default_factory=dict)
    road_factor: float = 1.0
    parking_in: dict[str, np.ndarray] = field(default_factory=dict)
    parking_out: dict[str, np.ndarray] = field(default_factory=dict)
    standing: dict[str, np.ndarray] = field(default_factory=dict)
    closures: dict[str, np.ndarray] = field(default_factory=dict)
    car_people: np.ndarray | None = None
    venue: str | None = None
    notes: list[str] = field(default_factory=list)

    def add_road(self, link: str, pcu: np.ndarray) -> None:
        self.road_pcu[link] = self.road_pcu.get(link, np.zeros(len(self.bins))) + pcu


def normal_bins(centre_min: float, sigma_min: float) -> np.ndarray:
    """Share of a normal distribution in each of the day's 96 bins (sums to at most 1)."""
    edges = np.arange(BINS_PER_DAY + 1) * BIN_MIN
    cdf = np.array(
        [0.5 * (1 + math.erf((e - centre_min) / (sigma_min * math.sqrt(2)))) for e in edges]
    )
    return np.diff(cdf)


def plateau_bins(start_min: float, end_min: float, ramp_min: float) -> np.ndarray:
    """A trapezoid over [start, end] with ramps of `ramp_min`, normalised to sum 1."""
    t = np.arange(BINS_PER_DAY) * BIN_MIN + BIN_MIN / 2
    up = np.clip((t - start_min) / max(ramp_min, 1), 0, 1)
    down = np.clip((end_min - t) / max(ramp_min, 1), 0, 1)
    y = np.minimum(up, down)
    return y / y.sum() if y.sum() else y


def shift_shares(shares: dict[str, float], metro_delta: float) -> dict[str, float]:
    """Mode shares with the metro share moved by `metro_delta` (to or from the car share), for
    stress tests. Shares stay non-negative and sum to the same total. Pure."""
    if not metro_delta:
        return shares
    out = dict(shares)
    move = max(-out.get("metro", 0.0), min(metro_delta, out.get("car", 0.0)))
    out["metro"] = out.get("metro", 0.0) + move
    out["car"] = out.get("car", 0.0) - move
    return out


def event_by_id(event_id: str) -> dict[str, Any]:
    for event in load_config("events")["events"]:
        if event["id"] == event_id:
            return event
    raise KeyError(event_id)


def profile_of(event: dict[str, Any]) -> dict[str, Any]:
    return load_config("events")["profiles"][event["profile"]]


def road_shares(net: Network, x: float, y: float) -> dict[str, float]:
    """How much of the event traffic each road link near a point carries (docs/14 #93): links
    within road_reach_m, exp(-distance / road_decay_m), divided over the approach corridors."""
    geo = load_config("network")["geometry"]
    near: dict[str, float] = {}
    for link_id in net.ids("road_link"):
        node = net.nodes[link_id]
        d = line_distance(node, x, y)
        if d <= geo["road_reach_m"]:
            near[link_id] = math.exp(-d / geo["road_decay_m"])
    corridors = {net.nodes[i].get("corridor") for i, w in near.items() if w > math.exp(-1)}
    n = max(1, len(corridors))
    return {i: w / n for i, w in near.items()}


def line_distance(node: dict[str, Any], x: float, y: float) -> float:
    if "line" in node:
        return float(shapely.distance(shapely.LineString(node["line"]), shapely.Point(x, y)))
    return math.hypot(node["x"] - x, node["y"] - y)


def nearest_lots(net: Network, venue: str) -> dict[str, float]:
    """Car parks serving a venue: those configured near it, else the nearest within 2 km."""
    config = {n["id"]: n for n in load_config("network")["nodes"]}
    lots = [i for i in net.ids("parking") if venue in config.get(i, {}).get("near", [])]
    if not lots:
        lots = [i for i in net.ids("parking") if net.distance_m(i, venue) <= 2000]
    return {lot: 1.0 / len(lots) for lot in lots}


def access_stations(net: Network, venue: str) -> dict[str, float]:
    """w_n ~ exp(-walk_minutes(venue, n) / tau) over the operational stations (docs/07 7.3)."""
    tau = load_config("network")["geometry"]["access_tau_min"]
    w = {s: math.exp(-net.walk_minutes(s, venue) / tau) for s in net.ids("metro_station")}
    total = sum(w.values())
    if total < 1e-12:  # all far away: the nearest takes everyone
        nearest = min(w, key=lambda s: net.walk_minutes(s, venue))
        return {nearest: 1.0}
    return {s: v / total for s, v in w.items() if v / total >= 0.01}


def vehicles_pcu(people: np.ndarray, shares: dict[str, float]) -> tuple[np.ndarray, np.ndarray]:
    """PCU on the road for one direction of travel, and the cars among them."""
    occ = load_config("events")["occupancy"]
    pcu = load_config("network")["road"]["pcu"]
    cars = people * shares.get("car", 0) / occ["car"]
    two = people * shares.get("two_wheeler", 0) / occ["two_wheeler"]
    autos = people * shares.get("auto_or_cab", 0) / occ["auto_or_cab"]
    buses = people * shares.get("bus", 0) / occ["bus"]
    total = (
        cars * pcu["car"]
        + two * pcu["two_wheeler"]
        + autos * pcu["auto_or_cab"] * 2
        + buses * pcu["bus"]
    )
    return total, cars


def venue_overlay(
    sc: Scenario,
    net: Network,
    event: dict[str, Any],
    attendance: float,
    spread_min: float,
    metro_delta: float = 0.0,
) -> None:
    prof = profile_of(event)
    venue = event["venue"]
    sc.venue = venue
    w = sc.bins
    trips = attendance * (1 - prof.get("resident_on_site_share", 0.0))
    start, end = minutes(event["start"]), minutes(event["end"])
    if prof.get(
        "dwell_min"
    ):  # a monument day: arrivals spread over the opening, leave after a visit
        arrive = plateau_bins(start, end - prof["dwell_min"], prof["sigma_in_min"])
        shift = int(round(prof["dwell_min"] / BIN_MIN))
        leave = np.concatenate([np.zeros(shift), arrive[: BINS_PER_DAY - shift]])
    else:
        arrive = normal_bins(start - prof["lead_in_min"], prof["sigma_in_min"])
        leave = normal_bins(end + prof["lag_out_min"], prof["sigma_out_min"] + spread_min / 2)
    arr = trips * arrive[w]
    dep = trips * leave[w]
    shares = shift_shares(prof["mode_share"], metro_delta)
    tag = f"event:{event['id']}"
    # Metro: alight at the access stations, walk to the venue; walk back and board.
    if shares.get("metro"):
        for station, s in access_stations(net, venue).items():
            path = net.walk_path(station, venue)
            mids = [n for n in path[1:-1] if net.kind(n) in PEDESTRIAN]
            sc.paths.append(
                PathFlow(
                    [station, *mids, venue],
                    ["source", *["pass"] * len(mids), "pass"],
                    arr * shares["metro"] * s,
                    f"{tag}:metro:in",
                )
            )
            sc.paths.append(
                PathFlow(
                    [venue, *mids[::-1], station],
                    ["pass", *["pass"] * len(mids), "board"],
                    dep * shares["metro"] * s,
                    f"{tag}:metro:out",
                )
            )
    # Everyone else reaches the venue gate directly (bus stops are not in the network, docs/14 #78).
    other = 1 - shares.get("metro", 0)
    sc.paths.append(PathFlow([venue], ["pass"], arr * other, f"{tag}:other:in"))
    sc.paths.append(PathFlow([venue], ["pass"], dep * other, f"{tag}:other:out"))
    pcu_in, cars_in = vehicles_pcu(arr, shares)
    pcu_out, cars_out = vehicles_pcu(dep, shares)
    v = net.nodes[venue]
    for link, share in road_shares(net, v["x"], v["y"]).items():
        sc.add_road(link, (pcu_in + pcu_out) * share)
    for lot, share in nearest_lots(net, venue).items():
        sc.parking_in[lot] = sc.parking_in.get(lot, 0) + cars_in * share
        sc.parking_out[lot] = sc.parking_out.get(lot, 0) + cars_out * share
    sc.car_people = arr * shares.get("car", 0)


def area_overlay(
    sc: Scenario, net: Network, event: dict[str, Any], attendance: float, metro_delta: float = 0.0
) -> None:
    prof = profile_of(event)
    zone = net.zone_nodes(event["zone"])
    walkers = [n for n in zone if net.kind(n) in ("chaupar", "bazaar_segment")]
    gates = [n for n in zone if net.kind(n) == "gate"]
    stations = [n for n in zone if net.kind(n) == "metro_station"]
    start, end = minutes(event["start"]), minutes(event["end"])
    w = sc.bins
    arrive = plateau_bins(start, end - prof.get("ramp_min", 60), prof.get("ramp_min", 60))
    leave = plateau_bins(start + prof.get("ramp_min", 60), end, prof.get("ramp_min", 60))
    arr = attendance * arrive[w]
    dep = attendance * leave[w]
    shares = shift_shares(prof["mode_share"], metro_delta)
    tag = f"event:{event['id']}"
    # Circulation: each visitor walks through a few squares and bazaar stretches (by area).
    from .network import effective_area

    areas = {n: effective_area(net.nodes[n]) for n in walkers}
    total = sum(areas.values()) or 1.0
    visits = prof.get("segments_per_visit", 3)
    present = np.cumsum(arr - dep)  # visitors in the zone
    present = np.maximum(present, 0)
    # Visits start at the rate visitors arrive and keep circulating while they are present.
    circulating = (
        present * (BIN_MIN / max(prof.get("dwell_min_per_segment", 12) * visits, 1)) * visits
    )
    for n in walkers:
        sc.paths.append(
            PathFlow(
                [n],
                ["pass"],
                circulating * areas[n] / total,
                f"{tag}:visit",
                dwell_min=prof.get("dwell_min_per_segment", 12),
            )
        )
    # Entry and exit: metro riders at the zone's stations, everyone else through the gates.
    metro = shares.get("metro", 0) if stations else 0.0
    for s in stations:
        sc.paths.append(PathFlow([s], ["source"], arr * metro / len(stations), f"{tag}:metro:in"))
        sc.paths.append(PathFlow([s], ["board"], dep * metro / len(stations), f"{tag}:metro:out"))
    for g in gates:
        sc.paths.append(
            PathFlow([g], ["pass"], (arr + dep) * (1 - metro) / max(len(gates), 1), f"{tag}:gates")
        )
    pcu_in, cars_in = vehicles_pcu(arr, shares)
    pcu_out, cars_out = vehicles_pcu(dep, shares)
    cx = float(np.mean([net.nodes[n]["x"] for n in zone]))
    cy = float(np.mean([net.nodes[n]["y"] for n in zone]))
    for link, share in road_shares(net, cx, cy).items():
        sc.add_road(link, (pcu_in + pcu_out) * share)
    lots = [i for i in net.ids("parking") if any(a in zone for a in _near(i))]
    for lot in lots:
        sc.parking_in[lot] = sc.parking_in.get(lot, 0) + cars_in / len(lots)
        sc.parking_out[lot] = sc.parking_out.get(lot, 0) + cars_out / len(lots)


def _near(lot: str) -> list[str]:
    for n in load_config("network")["nodes"]:
        if n["id"] == lot:
            return n.get("near", [])
    return []


def route_points(net: Network, route: list[str]) -> list[tuple[str, float, float]]:
    """Route nodes present in the network with their positions (a route node may be a bazaar
    split into parts: the parts are taken in order)."""
    out = []
    for r in route:
        ids = (
            [r]
            if r in net.nodes
            else [i for i in net.nodes if i.startswith(r + "_") and net.kind(i) == "bazaar_segment"]
        )
        out += [(i, net.nodes[i]["x"], net.nodes[i]["y"]) for i in ids]
    return out


def procession_overlay(
    sc: Scenario, net: Network, event: dict[str, Any], attendance: float
) -> None:
    prof = profile_of(event)
    detour = load_config("network")["geometry"]["walk_detour_factor"]
    pts = route_points(net, event["route"])
    if len(pts) < 2:
        sc.notes.append("procession route has fewer than two mapped nodes")
        return
    start = minutes(event["start"])
    dist = [0.0]
    for a, b in zip(pts, pts[1:], strict=False):
        dist.append(dist[-1] + math.hypot(a[1] - b[1], a[2] - b[2]) * detour)
    head_at = {p[0]: start + d / prof["speed_m_per_min"] for p, d in zip(pts, dist, strict=True)}
    tail_lag = prof.get("procession_length_min", 30)
    t = np.arange(BINS_PER_DAY) * BIN_MIN + BIN_MIN / 2
    w = sc.bins
    weights = {
        p[0]: (net.nodes[p[0]].get("length_m") or math.sqrt(net.nodes[p[0]].get("area_m2", 400)))
        for p in pts
    }
    total = sum(weights.values())
    tag = f"event:{event['id']}"
    for node, head in head_at.items():
        people = attendance * weights[node] / total
        gather = prof.get("spectators_gather_min", 60)
        leave = prof.get("spectators_leave_min", 30)
        arrived = np.clip((t - (head - gather)) / gather, 0, 1)
        gone = np.clip((t - (head + tail_lag)) / leave, 0, 1)
        standing = people * (arrived - gone).clip(0, 1)
        sc.standing[node] = sc.standing.get(node, 0) + standing[w]
        inflow = np.diff(np.concatenate([[0.0], people * arrived]))
        outflow = np.diff(np.concatenate([[0.0], people * gone]))
        sc.paths.append(PathFlow([node], ["pass"], (inflow + outflow)[w], f"{tag}:spectators"))
    # Roads that cross the route close from close_lead_min before the head to reopen_lag_min
    # after the tail.
    for link in net.ids("road_link"):
        node = net.nodes[link]
        hits = [
            head
            for (n, x, y), head in zip(pts, head_at.values(), strict=True)
            if line_distance(node, x, y) <= 80
        ]
        if not hits:
            continue
        closed = (t >= min(hits) - prof["close_lead_min"]) & (
            t <= max(hits) + tail_lag + prof["reopen_lag_min"]
        )
        sc.closures[link] = closed[w]
    shares = prof["mode_share"]
    arr = np.zeros(len(w))
    for n in head_at:
        arr += np.maximum(np.diff(np.concatenate([[0.0], sc.standing[n]])), 0)
    pcu, _ = vehicles_pcu(arr, shares)
    cx = float(np.mean([p[1] for p in pts]))
    cy = float(np.mean([p[2] for p in pts]))
    for link, share in road_shares(net, cx, cy).items():
        sc.add_road(link, pcu * share * 2)


def rooftop_factor(event: dict[str, Any]) -> float:
    prof = profile_of(event)
    return float(prof.get("road_demand_factor_day", 1.0))


def build_overlay(
    net: Network,
    event: dict[str, Any] | None,
    attendance: float | None,
    bins: np.ndarray,
    spread_min: float = 0.0,
    metro_delta: float = 0.0,
) -> Scenario:
    sc = Scenario(bins=bins)
    if event is None:
        return sc
    events = [event] + [event_by_id(e) for e in event.get("coincides_with", [])]
    for ev in events:
        shape = ev["shape"]
        people = float(
            attendance if ev is event and attendance is not None else (ev.get("attendance") or 0)
        )
        if ev["profile"] == "rooftop_festival":
            sc.road_factor *= rooftop_factor(ev)
            sc.notes.append(f"{ev['id']}: road demand x{rooftop_factor(ev)} (people on rooftops)")
            continue
        # A procession runs (and closes its crossing roads) whatever the crowd; the other shapes
        # add nothing without people.
        if people <= 0 and shape != "procession":
            continue
        if shape == "venue":
            venue_overlay(sc, net, ev, people, spread_min, metro_delta)
        elif shape == "area":
            area_overlay(sc, net, ev, people, metro_delta)
        elif shape == "procession":
            procession_overlay(sc, net, ev, people)
    return sc
