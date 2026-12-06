"""The agent engine (docs/08 "Graph"): a LangGraph StateGraph, and the same node functions as a
plain sequential loop (`engine: seq`). Both must produce identical plans and events (eval suite
`orchestration`). The diagram the UI shows is drawn from the compiled graph."""

from __future__ import annotations

import operator
import time
from typing import Annotated, Any, TypedDict

from langgraph.graph import END, START, StateGraph

from ..network import Network
from ..settings import load_config, run_id
from . import nodes
from .llm import LLM

SPECIALISTS = nodes.SPECIALIST_NAMES


def _merge(a: dict, b: dict) -> dict:
    return {**(a or {}), **(b or {})}


class State(TypedDict, total=False):
    objective: dict
    findings: list
    forecast: dict
    target: dict
    round: int
    proposals: Annotated[dict, _merge]
    pending: list
    tested: list
    options: list
    decision: str
    ranked: list
    texts: dict
    stress: dict
    explainer_events: list
    stress_events: list
    final: list
    verify: dict
    outcome: str
    events: Annotated[list, operator.add]


def _wrap(m: nodes.Mission, fn):
    return lambda state: fn(m, state)


def build_graph(m: nodes.Mission):
    g = StateGraph(State)
    simple = {
        "intake": nodes.intake,
        "forecast": nodes.forecast,
        "diagnosis": nodes.diagnosis,
        "composer": nodes.composer,
        "simulation": nodes.simulation,
        "critic": nodes.critic,
        "supervisor": nodes.supervisor,
        "ranker": nodes.ranker,
        "explainer": nodes.explainer,
        "stress": nodes.stress,
        "verifier": nodes.verifier,
        "conclude": nodes.conclude,
    }
    for name, fn in simple.items():
        g.add_node(name, _wrap(m, fn))
    for name in SPECIALISTS:
        g.add_node(name, _wrap(m, nodes.make_specialist(name)))
    g.add_edge(START, "intake")
    g.add_edge("intake", "forecast")
    g.add_edge("forecast", "diagnosis")
    g.add_conditional_edges(
        "diagnosis",
        lambda s: SPECIALISTS if nodes.route_after_diagnosis(s) == "specialists" else "conclude",
        [*SPECIALISTS, "conclude"],
    )
    for name in SPECIALISTS:
        g.add_edge(name, "composer")
    g.add_edge("composer", "simulation")
    g.add_edge("simulation", "critic")
    g.add_edge("critic", "supervisor")

    def after_supervisor(state: dict[str, Any]):
        target = nodes.route_after_supervisor(state)
        return SPECIALISTS if target == "specialists" else target

    g.add_conditional_edges("supervisor", after_supervisor, [*SPECIALISTS, "ranker", "conclude"])
    g.add_edge("ranker", "explainer")
    g.add_edge("ranker", "stress")
    g.add_edge(["explainer", "stress"], "verifier")
    g.add_edge("verifier", "conclude")
    g.add_edge("conclude", END)
    return g.compile()


def run_seq(m: nodes.Mission) -> dict[str, Any]:
    """The same nodes in a plain loop, routed by the same functions."""
    state: dict[str, Any] = {"events": []}

    def apply(update: dict[str, Any]) -> None:
        for k, v in update.items():
            if k == "events":
                state["events"] = state["events"] + v
            elif k == "proposals":
                state["proposals"] = {**state.get("proposals", {}), **v} if v else {}
            else:
                state[k] = v

    for fn in (nodes.intake, nodes.forecast, nodes.diagnosis):
        apply(fn(m, state))
    if nodes.route_after_diagnosis(state) == "specialists":
        while True:
            for name in SPECIALISTS:
                apply(nodes.make_specialist(name)(m, state))
            for fn in (nodes.composer, nodes.simulation, nodes.critic, nodes.supervisor):
                apply(fn(m, state))
            route = nodes.route_after_supervisor(state)
            if route == "specialists":
                continue
            if route == "ranker":
                for fn in (nodes.ranker, nodes.explainer, nodes.stress, nodes.verifier):
                    apply(fn(m, state))
            break
    apply(nodes.conclude(m, state))
    return state


def run_mission(
    net: Network, request: dict[str, Any], engine: str | None = None, llm: LLM | None = None
) -> dict[str, Any]:
    """Run the team on a request: {event_id, attendance?, goal?, notes?, constraints?}."""
    engine = engine or load_config("agents")["engine"]
    started = time.perf_counter()
    m = nodes.Mission(net, request, llm or LLM())
    if engine == "graph":
        state = build_graph(m).invoke({"events": []}, {"recursion_limit": 100})
    else:
        state = run_seq(m)
    events = [{"t": k, **e} for k, e in enumerate(state.get("events", []))]
    rid = run_id("agent", {"request": request})
    return {
        "run_id": rid,
        "engine": engine,
        "outcome": state.get("outcome"),
        "objective": state.get("objective"),
        "findings": state.get("findings", []),
        "target": {k: v for k, v in (state.get("target") or {}).items() if k != "summary"},
        "baseline": (state.get("target") or {}).get("summary"),
        "options": state.get("final", []),
        "rejected": [
            {"name": o["name"], "plan": o["plan"], "reasons": o["reasons"], "run_id": o["run_id"]}
            for o in state.get("options", [])
            if not o["passed"]
        ],
        "verify": state.get("verify"),
        "events": events,
        "budget": {
            **m.budget,
            "model_calls": m.llm.used,
            "wall_ms": round((time.perf_counter() - started) * 1000),
        },
        "llm_calls": [c.__dict__ for c in m.llm.calls],
        "is_synthetic": True,
    }


def roster() -> dict[str, Any]:
    """The agents, their layers and the orchestration graph drawn from the compiled graph."""
    layers = {
        1: "Command",
        2: "Understand",
        3: "Propose",
        4: "Test and challenge",
        5: "Explain and govern",
        0: "Standing",
    }
    agents = [
        {"agent": name, "layer": layer, "layer_name": layers[layer], "kind": kind}
        for name, layer, kind in nodes.ROSTER
    ]
    graph = build_graph(_DiagramMission()).get_graph()
    return {
        "agents": agents,
        "human": "You approve or reject each option; nothing is applied without that click.",
        "mermaid": graph.draw_mermaid(),
    }


class _DiagramMission:
    """A stand-in so the graph can be compiled for drawing without a scenario."""
