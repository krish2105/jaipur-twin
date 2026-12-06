"""Synthetic background demand shapes (docs/07 section 7.2, config/demand.yaml). Pure functions:
`make synth` uses them to write the labelled panel, tests use them to check shapes and scaling.
Every value they produce is synthetic."""

from __future__ import annotations

import datetime as dt
from typing import Any

import numpy as np

from .bins import BIN_MIN, BINS_PER_DAY, minutes
from .settings import load_config


def day_type(day: dt.date) -> str:
    """Weekend is Saturday and Sunday (CLAUDE.md)."""
    return "weekend" if day.weekday() >= 5 else "weekday"


def shape(bumps: list[list[float]], hours: tuple[str, str] | None = None) -> np.ndarray:
    """A day profile over the 96 bins from Gaussian bumps (hour, width, weight); sums to 1."""
    t = (np.arange(BINS_PER_DAY) * BIN_MIN + BIN_MIN / 2) / 60
    y = np.zeros(BINS_PER_DAY)
    for hour, width, weight in bumps:
        y += weight * np.exp(-0.5 * ((t - hour) / width) ** 2)
    y += 0.002  # a little life at every hour
    if hours:
        t_min = np.arange(BINS_PER_DAY) * BIN_MIN
        y[(t_min < minutes(hours[0])) | (t_min >= minutes(hours[1]))] = 0.0
    return y / y.sum()


def family(kind: str) -> str:
    return load_config("demand")["shape_of_kind"][kind]


def profile(kind: str, day: dt.date) -> np.ndarray:
    cfg = load_config("demand")
    hours = cfg["hours"].get(kind)
    return shape(cfg["shapes"][family(kind)][day_type(day)], tuple(hours) if hours else None)


def day_factor(kind: str, day: dt.date) -> float:
    """Weekend and tourist-season factors for a node kind on a day."""
    cfg = load_config("demand")
    fam = family(kind)
    factor = cfg["weekend_factor"][fam] if day_type(day) == "weekend" else 1.0
    if day.month in cfg["season"]["months"]:
        factor *= cfg["season"]["factor"][fam]
    return factor


def base_daily(node: dict[str, Any], station_share: float | None = None) -> float:
    """Typical weekday total for a node before season, weekend and scaling (assumptions)."""
    cfg = load_config("demand")["daily_weekday"]
    kind = node["kind"]
    if kind == "metro_station":
        target = load_config("demand")["scale_to"]["metro_daily_boardings"]["value"]
        return float(target) * (station_share or 0.0)
    if kind == "road_link":
        per_lane = cfg["road_link_pcu_per_lane"]
        return float(per_lane.get(node.get("road_class"), per_lane["default"])) * node.get(
            "lanes", 2
        )
    if kind == "parking":
        return float(node.get("spaces", 0)) * float(cfg["parking_turnover_per_space"])
    if kind == "venue_gate":
        table = cfg[kind]
        if node["id"] == "amer_fort":
            return float(load_config("demand")["scale_to"]["amer_fort_daily_visits"]["value"])
        return float(table.get(node["id"], table["default"]))
    return float(cfg[kind])


def station_shares(station_ids: list[str]) -> dict[str, float]:
    weights = load_config("demand")["station_weights"]
    total = sum(weights.get(s, 1.0) for s in station_ids) or 1.0
    return {s: weights.get(s, 1.0) / total for s in station_ids}


def expected_inflow(
    node: dict[str, Any], day: dt.date, station_share: float | None = None
) -> np.ndarray:
    """Noise-free inflow per bin for a node on a day (the synthetic panel's mean)."""
    return (
        base_daily(node, station_share) * day_factor(node["kind"], day) * profile(node["kind"], day)
    )
