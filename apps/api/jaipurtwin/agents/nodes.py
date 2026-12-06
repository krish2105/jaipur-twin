"""The agents as plain functions over a mission state (docs/08 "Roster" and "Graph"). The same
functions run in the LangGraph engine and in the plain sequential loop (engine.py). Code
simulates, checks, ranks and decides; the model (when there is one) only proposes and words."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from ..bins import hhmm, minutes
from ..network import PEDESTRIAN, Network
from ..overlay import event_by_id
from ..settings import load_config
from . import personas, tools
from .guard import figures_of, forbidden_claims, injection_findings, invented_numbers, wrap
from .llm import LLM

ROSTER = [
    ("supervisor", 1, "code"),
    ("intake", 2, "model+code"),
    ("forecast", 2, "code"),
    ("diagnosis", 2, "code"),
    ("streets", 3, "model+code"),
    ("transit", 3, "model+code"),
    ("traffic", 3, "model+code"),
    ("venue", 3, "model+code"),
    ("composer", 3, "code"),
    ("simulation", 4, "code"),
    ("critic", 4, "code"),
    ("stress", 4, "code"),
    ("ranker", 4, "code"),
    ("explainer", 5, "model/template"),
    ("verifier", 5, "code"),
    ("messenger", 5, "model/template"),
    ("watcher", 0, "code"),
    ("ask", 0, "model+code"),
]
LAYER = {name: layer for name, layer, _ in ROSTER}


@dataclass
class Mission:
    """What the nodes share besides the state: the network, the background, the model, the
    budget counters and the simulation results (kept out of the state, which stays plain)."""

    net: Network
    request: dict[str, Any]
    llm: LLM = field(default_factory=LLM)
    budget: dict[str, int] = field(default_factory=lambda: {"steps": 0, "simulations": 0})
    started: float = field(default_factory=time.perf_counter)
    runs: dict[str, tools.SimResult] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.event = event_by_id(self.request["event_id"])
        self.bg = tools.background_for(self.request["event_id"])
        self.limits = load_config("agents")["budget"]
        self.names = {i: n.get("name", i) for i, n in self.net.nodes.items()}

    def step(self) -> None:
        self.budget["steps"] += 1

    def simulate(
        self, plan: list[dict[str, Any]], stress: dict[str, Any] | None = None
    ) -> tools.SimResult:
        self.budget["simulations"] += 1
        return tools.sim(
            self.net,
            self.bg,
            self.request["event_id"],
            self.request.get("attendance"),
            plan,
            stress,
        )

    def over_budget(self) -> str | None:
        b, lim = self.budget, self.limits
        if b["steps"] >= lim["steps_max"]:
            return "steps"
        if b["simulations"] >= lim["simulations_max"]:
            return "simulations"
        if self.llm.used >= lim["model_calls_max"]:
            return "model_calls"
        if (time.perf_counter() - self.started) * 1000 >= lim["wall_ms_max"]:
            return "wall_clock"
        return None


def event(
    agent: str,
    kind: str,
    text: str,
    data: Any = None,
    to: str | None = None,
    run_id: str | None = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {"agent": agent, "layer": LAYER.get(agent, 0), "kind": kind, "text": text}
    if to:
        out["to"] = to
    if data is not None:
        out["data"] = data
    if run_id:
        out["run_id"] = run_id
    return out


# ---- layer 2: understand ----


def intake(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    req = m.request
    constraints = {
        "forbid": sorted(set(req.get("constraints", {}).get("forbid", []))),
        "protect": sorted(set(req.get("constraints", {}).get("protect", []))),
        "cost_cap": req.get("constraints", {}).get("cost_cap"),
    }
    texts = {
        "goal": req.get("goal"),
        "notes": req.get("notes"),
        "event_description": req.get("event_description") or m.event.get("note"),
    }
    findings = injection_findings(texts)
    system = (
        personas.SYSTEM_RULES
        + " You are the intake agent: restate the objective and suggest constraints."
    )
    user = "\n".join(wrap(k, v) for k, v in texts.items() if v)
    answer = personas.parse(
        personas.IntakeAnswer, m.llm.structured("intake", system, user, personas.INTAKE_SCHEMA)
    )
    attendance = (
        req.get("attendance") if req.get("attendance") is not None else m.event.get("attendance")
    )
    summary = f"Plan for {m.event['name']} with {attendance} people (assumed). Keep every node under its comfort line."
    suggestions = {}
    if answer is not None:
        suggestions = {
            "forbid": answer.suggest_forbid,
            "protect": answer.suggest_protect,
            "cost_cap": answer.suggest_cost_cap,
            "applied": False,
        }
    events = [
        event(
            "intake",
            "brief",
            summary,
            {"constraints": constraints, "suggestions_not_applied": suggestions},
        )
    ]
    for f in findings:
        events.append(
            event(
                "intake",
                "objection",
                f"Instruction-like text in {f['field']} was logged and not followed.",
                f,
            )
        )
    return {
        "objective": {"summary": summary, "attendance": attendance, "constraints": constraints},
        "findings": findings,
        "events": events,
    }


def forecast(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    base = m.simulate([])
    m.runs["baseline"] = base
    summary = tools.forecast_summary(m.net, m.bg, base)
    top = summary["busiest"][0] if summary["busiest"] else None
    text = (
        f"Busiest: {m.names.get(top['node'], top['node'])} at {top['bin']} ({top['demand']} per 15 min)."
        if top
        else "No demand."
    )
    return {
        "forecast": summary,
        "events": [event("forecast", "simulation", text, summary, run_id=base.run_id)],
    }


def _span(rows: list[dict[str, Any]], bins: list[str]) -> tuple[str, str]:
    over = [k for r in rows for k, o in enumerate(r["over_line"]) if o]
    if not over:
        return bins[0], bins[0]
    return bins[min(over)], hhmm(minutes(bins[max(over)]) + 15)


def diagnosis(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    base = m.runs["baseline"]
    net = m.net
    rows = tools.node_rows(base)
    bins = base.run.result["bins"]
    s = base.summary
    over = s["over_line_nodes"]
    ped_rows = [rows[n] for n in over if net.kind(n) in PEDESTRIAN]
    st_rows = [rows[n] for n in over if net.kind(n) == "metro_station"]
    road_rows = [rows[n] for n in over if net.kind(n) == "road_link"]
    park_rows = [rows[n] for n in over if net.kind(n) == "parking"]

    def peak(r: dict[str, Any]) -> float:
        return float(np.max(r["value"]) / max(r["line"], 1e-9))

    ped_sorted = sorted(ped_rows, key=lambda r: (-peak(r), r["node"]))
    worst_ped = ped_sorted[0]["node"] if ped_sorted else None
    walled = set(net.zone_nodes("walled_city"))

    def quiet_of(node: str | None) -> str | None:
        if not node or node not in net.walk_graph:
            return None
        options = []
        for nb in net.walk_graph.neighbors(node):
            if net.kind(nb) in PEDESTRIAN and nb not in over and net.walk_minutes(node, nb) <= 10:
                options.append((float(np.max(rows[nb]["value"]) / max(rows[nb]["line"], 1e-9)), nb))
        return min(options)[1] if options else None

    danger = sorted(
        (r["node"] for r in ped_rows if bool(np.any(r["danger"]))), key=lambda n: -peak(rows[n])
    )
    quiet = quiet_of(worst_ped)
    danger_moves = [(d, q) for d in danger if (q := quiet_of(d))]
    loop_route = None
    walled_over = [r["node"] for r in ped_sorted if r["node"] in walled]
    if walled_over:
        anchor = walled_over[0]
        gates = sorted(net.ids("gate"), key=lambda g: (net.distance_m(g, anchor), g))
        squares = sorted(net.ids("chaupar"), key=lambda c: (net.distance_m(c, anchor), c))
        route = [gates[0]] if gates else []
        route += [anchor] + ([squares[0]] if squares else [])
        loop_route = list(dict.fromkeys(route))
    spare = None
    lots = []
    for lot in net.ids("parking"):
        if lot in over:
            continue
        r = rows[lot]
        lots.append((float(np.max(r["value"])) - float(r["line"]), lot))
    if lots:
        best = min(lots)
        spare = best[1] if best[0] < 0 else None
    venue = m.event.get("venue") if m.event["shape"] == "venue" else None
    end_bin = minutes(m.event["end"])
    after_end = any(
        any(o for k, o in enumerate(r["over_line"]) if minutes(bins[k]) >= end_bin)
        for r in ped_rows + st_rows
    )
    start = minutes(m.event["start"])
    worst_node = (
        worst_ped
        or (st_rows[0]["node"] if st_rows else None)
        or (sorted(road_rows, key=lambda r: -peak(r))[0]["node"] if road_rows else None)
    )
    attendance = state["objective"]["attendance"] or 0
    bp = None
    if worst_node and attendance:
        bp = tools.breakpoint_of(
            net, m.bg, m.request["event_id"], worst_node, float(attendance) * 2, m.budget
        )
    target = {
        "event_id": m.request["event_id"],
        "over_line_nodes": over,
        "pedestrian": {
            "over": [r["node"] for r in ped_sorted],
            "worst": worst_ped,
            "from": _span(ped_rows, bins)[0],
            "to": _span(ped_rows, bins)[1],
        },
        "stations": {
            "over": [r["node"] for r in st_rows],
            "from": _span(st_rows, bins)[0],
            "to": _span(st_rows, bins)[1],
        },
        "roads": {
            "over": [r["node"] for r in road_rows],
            "worst": max(road_rows, key=lambda r: (peak(r), r["node"]))["node"]
            if road_rows
            else None,
            "from": _span(road_rows, bins)[0],
            "to": _span(road_rows, bins)[1],
        },
        "parking_overflow": [r["node"] for r in park_rows],
        "spare_lot": spare,
        "quiet_neighbour": quiet,
        "danger": danger,
        "danger_moves": danger_moves,
        "walled_city_over": bool(walled_over),
        "loop_route": loop_route,
        "bazaars": net.ids("bazaar_segment"),
        "venue": venue,
        "arrive_from": hhmm(max(start - 120, 6 * 60)),
        "arrive_to": hhmm(start),
        "over_after_end": after_end,
        "worst_node": worst_node,
        "breakpoint": {"node": worst_node, "attendance": bp},
        "summary": s,
    }
    text = (
        f"{len(over)} nodes over the line ({s['over_line_node_bins']} node-bins); worst {m.names.get(worst_node, worst_node)}."
        if over
        else "Nothing is over the line."
    )
    return {
        "target": target,
        "events": [
            event(
                "diagnosis",
                "brief",
                text,
                {k: target[k] for k in ("over_line_nodes", "breakpoint")},
                run_id=base.run_id,
            )
        ],
    }


def route_after_diagnosis(state: dict[str, Any]) -> str:
    return "specialists" if state["target"]["over_line_nodes"] else "conclude"


# ---- layer 3: propose ----


def _bounds() -> dict[str, Any]:
    cfg = load_config("interventions")["interventions"]
    return {k: v.get("bounds", {}) for k, v in cfg.items()}


def make_specialist(agent: str):
    types = personas.SPECIALISTS[agent]

    def run(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
        m.step()
        target = state["target"]
        round_ = state.get("round", 0)
        system, user = personas.specialist_prompt(
            agent,
            types,
            {k: v for k, v in target.items() if k != "summary"},
            m.request.get("goal") or "",
            _bounds(),
        )
        answer = personas.parse(
            personas.SpecialistAnswer,
            m.llm.structured(
                agent, system + f" Round {round_}.", user, personas.specialist_schema(types)
            ),
        )
        if answer is not None:
            bundles = [
                [mm.model_dump() for mm in b.interventions if mm.type in types][:2]
                for b in answer.bundles
            ][:2]
            bundles = [b for b in bundles if b]
            source = "model"
        else:
            policy = {
                "streets": lambda: personas.policy_streets(target, round_),
                "transit": lambda: personas.policy_transit(
                    target, round_, load_config("network")["metro"]
                ),
                "traffic": lambda: personas.policy_traffic(target, round_),
                "venue": lambda: personas.policy_venue(target, round_),
            }[agent]
            # docs/08: at most 2 bundles of at most 2 measures, whoever proposes them.
            bundles = [b[:2] for b in policy() if b][:2]
            source = "code policy"
        return {"proposals": {agent: {"bundles": bundles, "source": source}}}

    return run


SPECIALIST_NAMES = list(personas.SPECIALISTS)


def combine(bundles: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """One plan from several bundles: the first measure of each type wins. Pure."""
    merged: list[dict[str, Any]] = []
    for bundle in bundles:
        merged += [x for x in bundle if x["type"] not in {y["type"] for y in merged}]
    return merged


def composer(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    round_ = state.get("round", 0)
    proposals = state.get("proposals", {})
    events = []
    candidates: list[tuple[str, list[dict[str, Any]]]] = []
    for agent in SPECIALIST_NAMES:
        p = proposals.get(agent, {"bundles": [], "source": "none"})
        events.append(
            event(
                agent,
                "proposal",
                f"{len(p['bundles'])} bundle(s) ({p['source']}).",
                p["bundles"],
                to="composer",
            )
        )
        for k, bundle in enumerate(p["bundles"]):
            candidates.append((f"r{round_}-{agent}-{k + 1}", bundle))
    firsts = [b for name, b in candidates if b and name.endswith("-1")]
    if len(firsts) >= 2:
        candidates.append((f"r{round_}-combined", combine(firsts)))
    if round_:
        # Stronger combinations: measures from earlier options whose only failings (C1 no relief,
        # C4 a long wait) another measure can make good; C2, C3, C5 and C6 cannot be combined away.
        fixable = [
            o["plan"]
            for o in reversed(state.get("options", []))
            if o["reasons"] and all(r[:2] in ("C1", "C4") for r in o["reasons"])
        ]
        if len(fixable) >= 2:
            candidates.append((f"r{round_}-combined-fixable", combine(fixable)))
    seen = {str(o["plan"]) for o in state.get("options", [])}
    fresh = []
    for name, plan in candidates:
        if str(plan) in seen:
            continue
        seen.add(str(plan))
        fresh.append({"name": name, "plan": plan, "round": round_})
    room = max(0, m.limits["simulations_max"] - m.budget["simulations"] - 30)
    fresh = fresh[: max(1, min(len(fresh), room))]
    events.append(
        event(
            "composer",
            "proposal",
            f"{len(fresh)} option(s) to test in round {round_}.",
            [o["name"] for o in fresh],
            to="simulation",
        )
    )
    return {"pending": fresh, "events": events}


# ---- layer 4: test and challenge ----


def simulation(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    base = m.runs["baseline"].summary
    tested = []
    events = []
    for o in state.get("pending", []):
        r = m.simulate(o["plan"])
        m.runs[o["name"]] = r
        s = r.summary
        relief = round(base["excess_person_minutes"] - s["excess_person_minutes"], 1)
        tested.append(
            {
                **o,
                "run_id": r.run_id,
                "summary": s,
                "dropped": r.run.dropped,
                "kept_plan": r.run.plan,
                "relief": relief,
            }
        )
        events.append(
            event(
                "simulation",
                "simulation",
                f"{o['name']}: {s['over_line_node_bins']} node-bins over the line (baseline {base['over_line_node_bins']}).",
                {"summary": s},
                run_id=r.run_id,
            )
        )
    return {"tested": tested, "events": events}


def critic_verdict(
    option: dict[str, Any],
    base: dict[str, Any],
    rows: dict[str, Any],
    constraints: dict[str, Any],
    net: Network,
) -> list[str]:
    """Reasons an option fails C1-C6 (docs/08 "Critic criteria"); empty when it passes. Pure."""
    cfg = load_config("agents")["critic"]
    s = option["summary"]
    reasons = []
    relief = base["excess_person_minutes"] - s["excess_person_minutes"]
    fewer_bins = base["over_line_node_bins"] - s["over_line_node_bins"]
    if not (relief > 0 or (base["excess_person_minutes"] < 1 and fewer_bins > 0)):
        reasons.append("C1: does not reduce crowding over the comfort line")
    new = sorted(set(s["over_line_nodes"]) - set(base["over_line_nodes"]))
    if new:
        reasons.append(f"C2: pushes {', '.join(new)} over the line")
    if option.get("dropped"):
        reasons.append("C3: a measure is outside its bounds")
    types = {p["type"] for p in option["plan"]}
    if types & set(constraints.get("forbid", [])):
        reasons.append("C3: uses a forbidden measure")
    touched = {v for p in option["plan"] for v in p["params"].values() if isinstance(v, str)} | {
        x for p in option["plan"] for v in p["params"].values() if isinstance(v, list) for x in v
    }
    if touched & set(constraints.get("protect", [])):
        reasons.append("C3: touches a protected node")
    if constraints.get("cost_cap") is not None and s["cost_proxy"] > constraints["cost_cap"]:
        reasons.append("C3: over the cost cap")
    if s["max_wait_min"] > cfg["max_wait_min"]:
        reasons.append(f"C4: leaves a wait of {s['max_wait_min']} min")
    if (
        s["road_pressure_peak"]
        > base["road_pressure_peak"] * (1 + cfg["road_pressure_rise_max"]) + 1e-9
    ):
        reasons.append("C5: raises the road-pressure peak")
    if any(bool(np.any(r["danger"])) for r in rows.values()):
        reasons.append("C6: a node reaches the danger line")
    return reasons


def critic(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    base = m.runs["baseline"].summary
    constraints = state["objective"]["constraints"]
    judged = []
    events = []
    for o in state.get("tested", []):
        reasons = critic_verdict(o, base, tools.node_rows(m.runs[o["name"]]), constraints, m.net)
        judged.append({**o, "reasons": reasons, "passed": not reasons})
        if reasons:
            events.append(
                event(
                    "critic",
                    "objection",
                    f"{o['name']} rejected: {'; '.join(reasons)}.",
                    {"reasons": reasons},
                    to="supervisor",
                    run_id=o["run_id"],
                )
            )
    passed = sum(1 for o in judged if o["passed"])
    events.append(
        event(
            "critic",
            "objection" if not passed else "rank",
            f"{passed} of {len(judged)} option(s) pass C1-C6.",
            to="supervisor",
        )
    )
    return {
        "options": state.get("options", []) + judged,
        "tested": [],
        "pending": [],
        "events": events,
    }


def supervisor(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    passed = [o for o in state["options"] if o["passed"]]
    limit = m.over_budget()
    round_ = state.get("round", 0)
    if passed:
        decision, text = "rank", f"{len(passed)} option(s) passed: rank them."
    elif limit:
        decision, text = "handover", f"Budget reached ({limit}): handing over to you."
    elif round_ < m.limits["replan_rounds_max"]:
        decision, text = (
            "replan",
            f"No option passed: replan round {round_ + 1} with stronger and combined variants.",
        )
    else:
        decision, text = (
            "handover",
            "No option passed after the replan rounds: handing over to you with the reasons.",
        )
    out = {
        "decision": decision,
        "events": [
            event(
                "supervisor",
                "replan"
                if decision == "replan"
                else "handover"
                if decision == "handover"
                else "rank",
                text,
                {"budget": dict(m.budget), "model_calls": m.llm.used},
            )
        ],
    }
    if decision == "replan":
        out["round"] = round_ + 1
        out["proposals"] = {}
    return out


def route_after_supervisor(state: dict[str, Any]) -> str:
    return {"rank": "ranker", "replan": "specialists", "handover": "conclude"}[state["decision"]]


def ranker(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    passed = [o for o in state["options"] if o["passed"]]
    ranked = tools.rank_runs(m.runs["baseline"], [(o["name"], m.runs[o["name"]]) for o in passed])
    by_name = {o["name"]: o for o in passed}
    base = m.runs["baseline"].summary
    top = []
    for r in ranked[:3]:
        o = by_name[r["option"]]
        s = o["summary"]
        figures = {
            "relief": round(r["relief"], 1),
            "relief_pct": round(100 * r["relief"] / base["excess_person_minutes"], 1)
            if base["excess_person_minutes"] > 0
            else 0.0,
            "delta_over_bins": r["delta_over_line_node_bins"],
            "cost_proxy": s["cost_proxy"],
            "road_pressure_peak": s["road_pressure_peak"],
            "max_wait_min": s["max_wait_min"],
        }
        top.append(
            {
                "rank": r["rank"],
                "name": o["name"],
                "kind": r["kind"],
                "plan": o["kept_plan"],
                "run_id": o["run_id"],
                "score": r["score"],
                "summary": s,
                "figures": figures,
            }
        )
    text = "; ".join(f"{t['rank']}. {t['name']}" for t in top)
    return {
        "ranked": top,
        "events": [
            event(
                "ranker",
                "rank",
                text,
                [{"rank": t["rank"], "name": t["name"], "score": t["score"]} for t in top],
            )
        ],
    }


# ---- layer 5: explain and govern ----


def explainer(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    top = state.get("ranked", [])
    system = (
        personas.SYSTEM_RULES
        + " You are the explainer: write a title, what, risk and rationale per option in English and Hindi, using only the given figures."
    )
    user = "Options with their simulator figures:\n" + str(
        [{k: t[k] for k in ("rank", "kind", "plan", "figures", "run_id")} for t in top]
    )
    answer = m.llm.structured("explainer", system, user, personas.EXPLAIN_SCHEMA)
    texts = {}
    by_rank = (
        {o.get("rank"): o for o in (answer or {}).get("options", [])}
        if isinstance(answer, dict)
        else {}
    )
    for t in top:
        texts[t["name"]] = {
            k: v for k, v in by_rank.get(t["rank"], {}).items() if k != "rank"
        } or personas.template_texts(t, m.names)
        texts[t["name"]]["_source"] = "model" if t["rank"] in by_rank else "template"
    return {
        "texts": texts,
        "explainer_events": [
            event("explainer", "explain", f"Texts for {len(top)} option(s) in English and Hindi.")
        ],
    }


def stress_cases(m: Mission, base: tools.SimResult) -> list[tuple[str, dict[str, Any]]]:
    cfg = load_config("agents")["stress"]
    cases: list[tuple[str, dict[str, Any]]] = [
        (f"attendance x{a}", {"attendance_factor": a}) for a in cfg["attendance"]
    ]
    cases += [(f"metro share {d:+}", {"metro_share_delta": d}) for d in cfg["metro_share_delta"]]
    cases += [(f"weather {w}", dict(cfg["weather_effect"][w])) for w in cfg["weather"]]
    rows = tools.node_rows(base)
    bins = base.run.result["bins"]
    for incident in cfg["incidents"]:
        kind = "gate" if incident == "gate_blocked" else "metro_station"
        length = cfg["gate_blocked_min"] if kind == "gate" else cfg["metro_fault_min"]
        nodes = [n for n in m.net.ids(kind)]
        if not nodes:
            continue
        busiest = max(nodes, key=lambda n: (float(np.max(rows[n]["demand"])), n))
        k = int(np.argmax(rows[busiest]["demand"]))
        a = minutes(bins[k]) - length // 2
        a = max(a - a % 15, minutes(bins[0]))
        cases.append(
            (
                incident,
                {
                    "zero_capacity": [
                        {"node": busiest, "from": hhmm(a), "to": hhmm(min(a + length, 24 * 60))}
                    ]
                },
            )
        )
    return cases


def stress(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    cfg = load_config("agents")["critic"]
    base = m.runs["baseline"]
    results = {}
    for t in state.get("ranked", []):
        held = 0
        cases = stress_cases(m, base)
        detail = []
        for name, case in cases:
            b = m.simulate([], case)
            o = m.simulate(t["plan"], case)
            ok = (
                b.summary["excess_person_minutes"] - o.summary["excess_person_minutes"] > 0
                or b.summary["over_line_node_bins"] > o.summary["over_line_node_bins"]
            ) and not any(bool(np.any(r["danger"])) for r in tools.node_rows(o).values())
            held += ok
            detail.append({"case": name, "holds": ok, "run_id": o.run_id})
        results[t["name"]] = {
            "held": held,
            "cases": len(cases),
            "fragile": held / max(len(cases), 1) < cfg["stress_hold_min"],
            "detail": detail,
        }
    return {
        "stress": results,
        "stress_events": [
            event(
                "stress",
                "stress",
                f"{t['name']}: holds in {results[t['name']]['held']} of {results[t['name']]['cases']} cases.",
                results[t["name"]],
            )
            for t in state.get("ranked", [])
        ],
    }


def verifier(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    events = list(state.get("explainer_events", [])) + list(state.get("stress_events", []))
    base = m.runs["baseline"].summary
    final = []
    restored = 0
    checked = 0
    for t in state.get("ranked", []):
        st = state.get("stress", {}).get(t["name"])
        option = {**t, "stress_summary": st}
        figures = figures_of(
            t["figures"],
            t["summary"],
            base,
            t["plan"],
            st and {k: st[k] for k in ("held", "cases")},
            state["objective"]["attendance"],
            [15, t["rank"]],
        )
        texts = dict(state.get("texts", {}).get(t["name"], {}))
        source = texts.pop("_source", "template")
        template = personas.template_texts(option, m.names)
        figures |= figures_of(
            list(template.values())
        )  # the template is built from these figures only
        ok = True
        for value in texts.values():
            checked += 1
            if invented_numbers(value, figures) or forbidden_claims(value):
                ok = False
        if not ok or source == "template":
            if not ok:
                restored += 1
            texts = template
        if st:  # the stress figures arrive after the explainer: the risk line comes from them
            texts["risk_en"], texts["risk_hi"] = template["risk_en"], template["risk_hi"]
        drafts = personas.template_drafts(option, m.names, m.event["name"])
        bad = [
            k
            for k, v in drafts.items()
            if invented_numbers(v, figures | figures_of(list(drafts.values())))
            or forbidden_claims(v)
        ]
        final.append(
            {
                **option,
                "texts": texts,
                "drafts": drafts,
                "drafts_ok": not bad,
                "synthetic": True,
                "fragile": bool(st and st["fragile"]),
            }
        )
    events.append(
        event(
            "verifier",
            "verify",
            f"Checked {checked} text(s); {restored} restored from the template.",
            {"restored": restored},
        )
    )
    return {"final": final, "verify": {"checked": checked, "restored": restored}, "events": events}


def conclude(m: Mission, state: dict[str, Any]) -> dict[str, Any]:
    m.step()
    target = state.get("target", {})
    if not target.get("over_line_nodes"):
        cases = stress_cases(m, m.runs["baseline"])
        crossing = []
        for name, case in cases:
            r = m.simulate([], case)
            if r.summary["over_line_nodes"]:
                crossing.append(
                    {"case": name, "nodes": r.summary["over_line_nodes"], "run_id": r.run_id}
                )
        text = "Clear: nothing is over the line. A stricter comfort line can be tested; " + (
            f"{len(crossing)} stress case(s) put a node over the line."
            if crossing
            else "no stress case puts a node over the line."
        )
        return {
            "outcome": "clear",
            "events": [event("supervisor", "handover", text, {"stress_crossings": crossing})],
        }
    if state.get("final"):
        return {
            "outcome": "options",
            "events": [
                event(
                    "supervisor",
                    "handover",
                    f"{len(state['final'])} option(s) ready for your decision. Nothing is applied until you approve.",
                )
            ],
        }
    rejected = [{"name": o["name"], "reasons": o["reasons"]} for o in state.get("options", [])]
    return {
        "outcome": "handover",
        "events": [
            event(
                "supervisor",
                "handover",
                "No option passed the critic; the rejected options and their reasons are listed for you.",
                rejected,
            )
        ],
    }
