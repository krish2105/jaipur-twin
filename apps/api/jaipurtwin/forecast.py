"""Background demand forecast (docs/07 section 7.3, served): for each node and 15-minute bin, the
p10 / p50 / p90 of the same day type over the four weeks before the date, from the labelled
synthetic panel, adjusted for the tourist season. Event days are left out of the history (the
event overlay adds events). A date outside the panel uses the nearest four weeks of it. Every
number here is synthetic until a real source replaces the panel (docs/07 section 7.10).
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import polars as pl

from . import demand
from .settings import data_dir, load_config

HISTORY_DAYS = 28


@dataclass
class Background:
    date: str
    node_ids: list[str]
    p10: np.ndarray  # nodes x 96
    p50: np.ndarray
    p90: np.ndarray
    history_dates: list[str]
    dataset_version: str
    is_synthetic: bool = True

    def row(self, node_id: str) -> int:
        return self.node_ids.index(node_id)


def panel_path() -> Path:
    return data_dir() / "synthetic" / "node_bin.parquet"


@lru_cache(maxsize=2)
def _panel(
    path: str, _mtime: float
) -> tuple[list[str], list[dt.date], np.ndarray, np.ndarray, list[str]]:
    frame = pl.read_parquet(
        path, columns=["node_id", "kind", "date", "bin", "inflow", "event_day"]
    ).sort(["node_id", "date", "bin"])
    node_ids = frame["node_id"].unique(maintain_order=True).to_list()
    dates = (
        frame.filter(pl.col("node_id") == node_ids[0])["date"].unique(maintain_order=True).to_list()
    )
    inflow = frame["inflow"].to_numpy().reshape(len(node_ids), len(dates), 96)
    event = (
        frame.filter(pl.col("node_id") == node_ids[0])["event_day"]
        .to_numpy()
        .reshape(len(dates), 96)[:, 0]
    )
    kinds = frame.filter(pl.col("date") == dates[0], pl.col("bin") == 0)["kind"].to_list()
    return node_ids, dates, inflow, event, kinds


def load_panel() -> tuple[list[str], list[dt.date], np.ndarray, np.ndarray, list[str]]:
    path = panel_path()
    return _panel(str(path), path.stat().st_mtime)


def history(dates: list[dt.date], event: np.ndarray, target: dt.date) -> list[int]:
    """Indices of the same day type in the four weeks before `target` (or the nearest four weeks
    of the panel), excluding event days. Pure."""
    kind = demand.day_type(target)
    before = [i for i, d in enumerate(dates) if target - dt.timedelta(HISTORY_DAYS) <= d < target]
    if len(before) < HISTORY_DAYS // 2:  # outside the panel: the nearest four weeks
        order = sorted(range(len(dates)), key=lambda i: abs((dates[i] - target).days))
        before = sorted(order[:HISTORY_DAYS])
    return [i for i in before if demand.day_type(dates[i]) == kind and not event[i]]


def season_ratio(kind: str, target: dt.date, days: list[dt.date]) -> float:
    """Season adjustment: the target day's factor over the history's mean factor."""
    if not days:
        return 1.0
    return demand.day_factor(kind, target) / float(
        np.mean([demand.day_factor(kind, d) for d in days])
    )


def background(date: str) -> Background:
    return _background(date, str(panel_path()), panel_path().stat().st_mtime)


@lru_cache(maxsize=16)
def _background(date: str, _path: str, _mtime: float) -> Background:
    node_ids, dates, inflow, event, kinds = load_panel()
    target = dt.date.fromisoformat(date)
    idx = history(dates, event, target)
    hist = inflow[:, idx, :]
    ratios = np.array([season_ratio(k, target, [dates[i] for i in idx]) for k in kinds])[:, None]
    q = np.quantile(hist, [0.1, 0.5, 0.9], axis=1)
    return Background(
        date=date,
        node_ids=node_ids,
        p10=q[0] * ratios,
        p50=q[1] * ratios,
        p90=q[2] * ratios,
        history_dates=[dates[i].isoformat() for i in idx],
        dataset_version=load_config("demand")["dataset_version"],
    )
