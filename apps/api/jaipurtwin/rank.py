"""Ranking of intervention options (docs/07 section 7.8).

relief = baseline excess_person_minutes - option's;  score = relief - lambda x cost_proxy.
Ties: larger drop in over_line_node_bins, then lower max_wait_min. An option that creates a new
over-line node (only moves the hotspot) is never first. The top three are of different kinds.
Every number comes from the simulator; nothing here is estimated.
"""

from __future__ import annotations

from typing import Any

from .forecast import Background
from .network import Network
from .settings import load_config
from .simulate import Run, simulate


def option_kind(plan: list[dict[str, Any]]) -> str:
    """An option's kind: its first intervention's type (or 'none')."""
    return plan[0]["type"] if plan else "none"


def score_options(baseline: Run, runs: list[tuple[str, Run]]) -> list[dict[str, Any]]:
    """Scores, flags and order for already simulated options. Pure."""
    lam = float(load_config("interventions")["ranking"]["lambda"])
    base = baseline.result["summary"]
    base_over = set(base["over_line_nodes"])
    scored = []
    for name, run in runs:
        s = run.result["summary"]
        relief = base["excess_person_minutes"] - s["excess_person_minutes"]
        new_hotspots = sorted(set(s["over_line_nodes"]) - base_over)
        scored.append(
            {
                "option": name,
                "kind": option_kind(run.plan),
                "plan": run.plan,
                "dropped": run.dropped,
                "relief": round(relief, 1),
                "cost_proxy": s["cost_proxy"],
                "score": round(relief - lam * s["cost_proxy"], 1),
                "delta_over_line_node_bins": base["over_line_node_bins"] - s["over_line_node_bins"],
                "max_wait_min": s["max_wait_min"],
                "new_hotspots": new_hotspots,
                "summary": s,
            }
        )
    scored.sort(
        key=lambda o: (-o["score"], -o["delta_over_line_node_bins"], o["max_wait_min"], o["option"])
    )
    # Never first: an option that only moves the hotspot.
    clean = [o for o in scored if not o["new_hotspots"]]
    if scored and scored[0]["new_hotspots"] and clean:
        first = clean[0]
        scored.remove(first)
        scored.insert(0, first)
    # The top three are of different kinds.
    if load_config("interventions")["ranking"].get("distinct_kinds_in_top3", True):
        top: list[dict[str, Any]] = []
        rest: list[dict[str, Any]] = []
        for o in scored:
            if len(top) < 3 and o["kind"] not in {t["kind"] for t in top}:
                top.append(o)
            else:
                rest.append(o)
        scored = top + rest
    for k, o in enumerate(scored, 1):
        o["rank"] = k
    return scored


def rank(
    net: Network,
    bg: Background,
    event_id: str,
    attendance: float | None,
    options: list[dict[str, Any]],
    window: tuple[str, str] = ("06:00", "24:00"),
) -> tuple[Run, list[dict[str, Any]]]:
    """Simulate the baseline and every option ({name, interventions}) and rank them."""
    baseline = simulate(net, bg, event_id, attendance, [], window)
    runs = [
        (o["name"], simulate(net, bg, event_id, attendance, o["interventions"], window))
        for o in options
    ]
    return baseline, score_options(baseline, runs)
