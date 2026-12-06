"""The deterministic tools the agents call (docs/08 "tools only"): forecast, simulate, break
point, rank. Every call counts against the mission budget and returns its run id; results are
memoised in-process by request, so a repeated request (another engine, a red-team twin) gives
the identical figures without recomputing."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

import numpy as np

from ..forecast import Background, background
from ..network import Network
from ..overlay import event_by_id
from ..rank import score_options
from ..settings import run_id
from ..simulate import Run, simulate

_MEMO: dict[str, Run] = {}
_MEMO_MAX = 512


@dataclass
class SimResult:
    run: Run
    run_id: str
    request: dict[str, Any]

    @property
    def summary(self) -> dict[str, Any]:
        return self.run.result["summary"]


def sim(
    net: Network,
    bg: Background,
    event_id: str,
    attendance: float | None,
    plan: list[dict[str, Any]],
    stress: dict[str, Any] | None = None,
) -> SimResult:
    request = {
        "event_id": event_id,
        "attendance": attendance,
        "interventions": plan,
        "stress": stress or {},
    }
    key = json.dumps(request, sort_keys=True, default=str)
    if key not in _MEMO:
        if len(_MEMO) >= _MEMO_MAX:
            _MEMO.pop(next(iter(_MEMO)))
        _MEMO[key] = simulate(net, bg, event_id, attendance, plan, stress=stress)
    return SimResult(_MEMO[key], run_id("simulate", request), request)


def background_for(event_id: str) -> Background:
    return background(event_by_id(event_id)["date"])


def node_rows(result: SimResult) -> dict[str, dict[str, Any]]:
    return {r["node"]: r for r in result.run.result["rows"]}


def forecast_summary(net: Network, bg: Background, base: SimResult) -> dict[str, Any]:
    """Demand per node kind at the busiest bin, from the baseline run's rows (p50 + overlay)."""
    rows = node_rows(base)
    bins = base.run.result["bins"]
    peaks = {}
    for node, r in rows.items():
        k = int(np.argmax(r["demand"]))
        peaks[node] = {"bin": bins[k], "demand": round(float(r["demand"][k]), 1)}
    busiest = sorted(
        (
            (v["demand"], n)
            for n, v in peaks.items()
            if net.kind(n) in ("bazaar_segment", "chaupar", "gate", "venue_gate", "metro_station")
        ),
        reverse=True,
    )[:5]
    return {
        "busiest": [{"node": n, **peaks[n]} for _, n in busiest],
        "history_days": len(bg.history_dates),
        "dataset_version": bg.dataset_version,
    }


def breakpoint_of(
    net: Network,
    bg: Background,
    event_id: str,
    node: str,
    top: float,
    budget: dict[str, int],
    step: int = 100,
) -> float | None:
    """The attendance at which `node` first crosses its line (bisection, to the nearest step)."""

    def over(a: float) -> bool:
        budget["simulations"] += 1
        return node in sim(net, bg, event_id, a, []).summary["over_line_nodes"]

    if over(0.0):
        return 0.0
    if not over(top):
        return None
    lo, hi = 0.0, top
    while hi - lo > step:
        mid = round((lo + hi) / 2 / step) * step
        if mid in (lo, hi):
            break
        if over(mid):
            hi = mid
        else:
            lo = mid
    return hi


def rank_runs(baseline: SimResult, options: list[tuple[str, SimResult]]) -> list[dict[str, Any]]:
    return score_options(baseline.run, [(name, r.run) for name, r in options])
