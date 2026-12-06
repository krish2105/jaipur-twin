"""The simulation network (data/processed/network.json, built by scripts/build_network.py) and its
capacities (docs/07 section 7.4). Capacities are computed here from geometry and config so an
intervention can change them; every input is a map value or a labelled assumption."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

import networkx as nx

from .settings import data_dir, load_config

PEDESTRIAN = ("gate", "chaupar", "bazaar_segment", "venue_gate")


@dataclass(eq=False)
class Network:
    nodes: dict[str, dict[str, Any]]
    links: list[dict[str, Any]]
    zones: dict[str, Any]
    raw: dict[str, Any] = field(repr=False)

    def kind(self, node_id: str) -> str:
        return self.nodes[node_id]["kind"]

    def ids(self, *kinds: str) -> list[str]:
        return [i for i, n in self.nodes.items() if not kinds or n["kind"] in kinds]

    @property
    def walk_graph(self) -> nx.Graph:
        return _walk_graph(self)

    @property
    def road_graph(self) -> nx.Graph:
        return _road_graph(self)

    def walk_minutes(self, a: str, b: str) -> float:
        """Walking time on the walk graph; straight-line estimate when not connected."""
        try:
            return float(nx.shortest_path_length(self.walk_graph, a, b, weight="minutes"))
        except (nx.NetworkXNoPath, nx.NodeNotFound):
            return self.straight_minutes(a, b)

    def straight_minutes(self, a: str, b: str) -> float:
        cfg = load_config("network")
        na, nb = self.nodes[a], self.nodes[b]
        d = math.hypot(na["x"] - nb["x"], na["y"] - nb["y"]) * cfg["geometry"]["walk_detour_factor"]
        return d / cfg["pedestrian"]["free_speed_m_per_min"]

    def distance_m(self, a: str, b: str) -> float:
        na, nb = self.nodes[a], self.nodes[b]
        return math.hypot(na["x"] - nb["x"], na["y"] - nb["y"])

    def walk_path(self, a: str, b: str) -> list[str]:
        """Pedestrian nodes on the way from a to b (both included)."""
        try:
            return list(nx.shortest_path(self.walk_graph, a, b, weight="minutes"))
        except (nx.NetworkXNoPath, nx.NodeNotFound):
            return [a, b]

    def zone_nodes(self, zone: str) -> list[str]:
        z = self.zones.get(zone, {})
        out = list(z.get("nodes", []))
        kinds = z.get("kinds", [])
        out += [i for i, n in self.nodes.items() if n["kind"] in kinds and i not in out]
        out += [s for s in z.get("stations", []) if s in self.nodes and s not in out]
        return [i for i in out if i in self.nodes]


@lru_cache(maxsize=8)
def _walk_graph(net: Network) -> nx.Graph:
    g = nx.Graph()
    for link in net.links:
        if link["kind"] == "walk":
            g.add_edge(link["a"], link["b"], minutes=link["minutes"], length=link["length_m"])
    return g


@lru_cache(maxsize=8)
def _road_graph(net: Network) -> nx.Graph:
    g = nx.Graph()
    for i, n in net.nodes.items():
        if n["kind"] == "road_link":
            g.add_node(i)
    for link in net.links:
        if link["kind"] == "road":
            g.add_edge(link["a"], link["b"], length=link["length_m"])
    return g


def network_path() -> Path:
    return data_dir() / "processed" / "network.json"


def load_network(path: Path | None = None) -> Network:
    path = path or network_path()
    return _load(str(path), path.stat().st_mtime)


@lru_cache(maxsize=4)
def _load(path: str, _mtime: float) -> Network:
    return from_dict(json.loads(Path(path).read_text(encoding="utf-8")))


def from_dict(raw: dict[str, Any]) -> Network:
    return Network({n["id"]: n for n in raw["nodes"]}, raw["links"], raw.get("zones", {}), raw)


# ---- capacities (docs/07 section 7.4) ----


def encroachment(node: dict[str, Any], pedestrianised: bool) -> float:
    shares = load_config("network")["pedestrian"]["encroachment_share"]
    if node["kind"] != "bazaar_segment":
        return 0.0
    return shares["bazaar_pedestrianised" if pedestrianised else "bazaar_normal"]


def effective_width(node: dict[str, Any], pedestrianised: bool = False) -> float:
    return float(node.get("width_m", 10.0)) * (1 - encroachment(node, pedestrianised))


def effective_area(node: dict[str, Any], pedestrianised: bool = False) -> float:
    if node["kind"] == "bazaar_segment":
        return float(node["length_m"]) * effective_width(node, pedestrianised)
    return float(node.get("area_m2", 100.0))


def flow_capacity_15(node: dict[str, Any], pedestrianised: bool = False) -> float:
    """People per 15 minutes through the node's effective width."""
    ped = load_config("network")["pedestrian"]
    return effective_width(node, pedestrianised) * ped["max_flow_ped_per_m_per_min"] * 15


def comfort_density() -> float:
    ped = load_config("network")["pedestrian"]
    return float(ped["los_density_ped_per_m2"][ped["comfort_line"]])


def los_band(density: float) -> str:
    bands = load_config("network")["pedestrian"]["los_density_ped_per_m2"]
    for band, upper in bands.items():
        if density <= upper:
            return band
    return "F"


def traverse_minutes(node: dict[str, Any]) -> float:
    """Time a pedestrian spends in the node at free speed (dwell for occupancy)."""
    ped = load_config("network")["pedestrian"]
    if node["kind"] == "bazaar_segment":
        return float(node["length_m"]) / ped["free_speed_m_per_min"]
    if node["kind"] == "chaupar":
        return math.sqrt(float(node["area_m2"])) / ped["free_speed_m_per_min"] * 2
    depth = float(node.get("area_m2", 100.0)) / max(float(node.get("width_m", 10.0)), 1.0)
    return depth / ped["free_speed_m_per_min"]


def walk_speed(density: float) -> float:
    """Metres per minute at a density: free speed falling linearly to zero at jam density."""
    ped = load_config("network")["pedestrian"]
    return max(0.0, ped["free_speed_m_per_min"] * (1 - density / ped["jam_density_ped_per_m2"]))


def metro_capacity_15(headway_min: float) -> float:
    metro = load_config("network")["metro"]
    return (15 / headway_min) * metro["train_capacity"] * metro["boardable_share"]


def road_band(vc: float) -> str:
    bands = load_config("network")["road"]["pressure_bands_vc"]
    for band, upper in bands.items():
        if vc <= upper:
            return band
    return "over"
