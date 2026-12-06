"""FastAPI app: the EventFlow API v1 (docs/02 "API contract"). Stateless: every run rebuilds from
its request, so any instance gives the same answer. Every response carries run_id, is_synthetic
and contract_version; every number comes from the deterministic code (forecast, simulate, rank,
breakpoint) and names its source as "<tool> <run_id>"."""

from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path
from typing import Any, Literal, get_args

import numpy as np
import yaml
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from . import settings
from .bins import bin_labels, window_bins
from .forecast import background, panel_path
from .network import load_network, network_path
from .overlay import build_overlay, event_by_id
from .rank import rank
from .simulate import breakpoint, simulate

CONTRACT_VERSION = "v1"

DemoMode = Literal["offline", "live"]
EngineMode = Literal["graph", "seq"]

_REPO_ROOT = settings.REPO_ROOT


def config_dir() -> Path:
    """Where config/*.yaml lives. JAIPURTWIN_CONFIG_DIR overrides it for container deploys."""
    return settings.config_dir()


def demo_mode() -> DemoMode:
    """DEMO_MODE from the environment. Offline (recorded answers, code policies) is the default."""
    value = os.environ.get("DEMO_MODE", "offline").strip().lower()
    if value not in get_args(DemoMode):
        raise ValueError(f"DEMO_MODE must be 'offline' or 'live', got {value!r}")
    return value  # type: ignore[return-value]


def engine_mode() -> EngineMode:
    """The agent engine named in config/agents.yaml: graph (LangGraph) or seq (plain loop)."""
    with (config_dir() / "agents.yaml").open(encoding="utf-8") as handle:
        value = yaml.safe_load(handle)["engine"]
    if value not in get_args(EngineMode):
        raise ValueError(f"config/agents.yaml engine must be 'graph' or 'seq', got {value!r}")
    return value


# ---- envelopes and requests ----


class Envelope(BaseModel):
    run_id: str | None = None
    is_synthetic: bool = False
    contract_version: str = CONTRACT_VERSION


class Health(Envelope):
    ok: bool
    engine_mode: EngineMode
    demo_mode: DemoMode


Window = tuple[str, str]


class Intervention(BaseModel):
    type: str
    params: dict[str, Any] = Field(default_factory=dict)


class ForecastRequest(BaseModel):
    event_id: str | None = None
    date: str | None = Field(None, description="YYYY-MM-DD; defaults to the event's date")
    attendance: float | None = Field(None, ge=0)
    window: Window = ("06:00", "24:00")
    nodes: list[str] | None = None


class SimulateRequest(BaseModel):
    event_id: str | None = None
    date: str | None = None
    attendance: float | None = Field(None, ge=0)
    interventions: list[Intervention] = Field(default_factory=list)
    window: Window = ("06:00", "24:00")
    detail: Literal["summary", "full"] = "full"


class RankOption(BaseModel):
    name: str
    interventions: list[Intervention]


class RankRequest(BaseModel):
    event_id: str
    attendance: float | None = Field(None, ge=0)
    options: list[RankOption] = Field(min_length=1, max_length=12)
    window: Window = ("06:00", "24:00")


class BreakpointRequest(BaseModel):
    event_id: str
    max_attendance: float | None = Field(None, gt=0)
    window: Window = ("06:00", "24:00")


class Decision(BaseModel):
    run_id: str
    option: str
    decision: Literal["approve", "reject"]
    by: str = Field(min_length=1, max_length=80)
    note: str = Field("", max_length=500)


class Payload(Envelope):
    """A tool's answer: `source` says which tool and run produced every number in it."""

    source: str
    data: dict[str, Any]


app = FastAPI(title="Jaipur Twin EventFlow API", version=CONTRACT_VERSION)


@app.get("/healthz")
def healthz() -> Health:
    return Health(ok=True, engine_mode=engine_mode(), demo_mode=demo_mode())


def _network():
    if not network_path().exists():
        raise HTTPException(503, "network.json is missing: run python -m scripts.build_network")
    return load_network()


def _background(date: str):
    if not panel_path().exists():
        raise HTTPException(503, "the synthetic panel is missing: run make synth")
    return background(date)


def _event(event_id: str | None) -> dict[str, Any] | None:
    if event_id is None:
        return None
    try:
        return event_by_id(event_id)
    except KeyError:
        raise HTTPException(404, f"unknown event {event_id!r}") from None


def _date(event: dict[str, Any] | None, date: str | None) -> str:
    value = date or (event or {}).get("date")
    if not value:
        raise HTTPException(422, "give an event_id or a date")
    try:
        dt.date.fromisoformat(value)
    except ValueError:
        raise HTTPException(422, f"bad date {value!r}") from None
    return value


def _r(a: np.ndarray, d: int = 2) -> list[float]:
    return [round(float(x), d) for x in a]


@app.get("/nodes")
def nodes() -> Payload:
    net = _network()
    rid = settings.run_id("nodes", net.raw.get("config_hash"))
    keep = (
        "id",
        "kind",
        "name",
        "lat",
        "lon",
        "x",
        "y",
        "line",
        "length_m",
        "width_m",
        "area_m2",
        "lanes",
        "capacity_pcu_15",
        "spaces",
        "road_class",
        "corridor",
        "assumed",
        "matched",
    )
    return Payload(
        run_id=rid,
        source=f"build_network {net.raw.get('built')} (config {net.raw.get('config_hash')})",
        data={
            "nodes": [{k: n[k] for k in keep if k in n} for n in net.nodes.values()],
            "links": net.links,
            "not_in_map": net.raw.get("not_in_map", []),
            "assumptions": net.raw.get("assumptions", {}),
            "pedestrian": net.raw.get("pedestrian", {}),
        },
    )


@app.get("/events")
def events() -> Payload:
    cfg = settings.load_config("events")
    return Payload(
        run_id=settings.run_id("events", None),
        source="config/events.yaml",
        data={"events": cfg["events"], "to_verify": cfg.get("to_verify", [])},
    )


@app.post("/forecast")
def forecast(req: ForecastRequest) -> Payload:
    net = _network()
    event = _event(req.event_id)
    date = _date(event, req.date)
    bg = _background(date)
    bins = window_bins(*req.window)
    sc = build_overlay(net, event, req.attendance, bins)
    overlay: dict[str, np.ndarray] = {}
    for path in sc.paths:
        for node in path.nodes:
            overlay[node] = overlay.get(node, 0) + path.arrivals
    for link, pcu in sc.road_pcu.items():
        overlay[link] = overlay.get(link, 0) + pcu
    wanted = req.nodes or list(net.nodes)
    unknown = [n for n in wanted if n not in net.nodes]
    if unknown:
        raise HTTPException(404, f"unknown nodes {unknown}")
    rid = settings.run_id("forecast", req.model_dump())
    rows = []
    for node in wanted:
        k = bg.row(node)
        factor = sc.road_factor if net.kind(node) == "road_link" else 1.0
        rows.append(
            {
                "id": node,
                "kind": net.kind(node),
                "unit": "pcu" if net.kind(node) == "road_link" else "people",
                "p10": _r(bg.p10[k, bins] * factor),
                "p50": _r(bg.p50[k, bins] * factor),
                "p90": _r(bg.p90[k, bins] * factor),
                "event_overlay": _r(np.asarray(overlay.get(node, np.zeros(len(bins))))),
            }
        )
    return Payload(
        run_id=rid,
        is_synthetic=True,
        source=f"forecast {rid}",
        data={
            "date": date,
            "bins": bin_labels(bins),
            "nodes": rows,
            "history_dates": bg.history_dates,
            "dataset_version": bg.dataset_version,
            "overlay_model": "scenario model (docs/07 section 7.3)",
            "notes": sc.notes,
        },
    )


def _run_payload(run, rid: str, detail: str) -> dict[str, Any]:
    out: dict[str, Any] = {
        "summary": run.result["summary"],
        "plan": run.plan,
        "dropped": run.dropped,
        "conservation": {k: round(v, 3) for k, v in run.conservation.items()},
        "notes": run.result.get("notes", []),
        "bins": run.result["bins"],
    }
    if detail == "full":
        out["rows"] = [
            {
                "node": r["node"],
                "kind": r["kind"],
                "measure": r["measure"],
                "line": r["line"],
                "value": _r(r["value"], 3),
                "demand": _r(r["demand"], 1),
                "queue": _r(r["queue"], 1),
                "wait_min": _r(r["wait_min"], 1),
                "capacity": _r(r["capacity"], 1),
                "served": _r(r["served"], 1),
                "band": r["band"],
                "over_line": [bool(x) for x in r["over_line"]],
                "danger": [bool(x) for x in r["danger"]],
                **({"closed": [bool(x) for x in r["closed"]]} if "closed" in r else {}),
            }
            for r in run.result["rows"]
        ]
    return out


@app.post("/simulate")
def simulate_endpoint(req: SimulateRequest) -> Payload:
    net = _network()
    event = _event(req.event_id)
    bg = _background(_date(event, req.date))
    run = simulate(
        net,
        bg,
        req.event_id,
        req.attendance,
        [i.model_dump() for i in req.interventions],
        req.window,
    )
    rid = settings.run_id("simulate", req.model_dump())
    return Payload(
        run_id=rid,
        is_synthetic=True,
        source=f"simulate {rid}",
        data=_run_payload(run, rid, req.detail),
    )


@app.post("/rank")
def rank_endpoint(req: RankRequest) -> Payload:
    net = _network()
    event = _event(req.event_id)
    bg = _background(_date(event, None))
    options = [
        {"name": o.name, "interventions": [i.model_dump() for i in o.interventions]}
        for o in req.options
    ]
    baseline, ranked = rank(net, bg, req.event_id, req.attendance, options, req.window)
    rid = settings.run_id("rank", req.model_dump())
    for o in ranked:
        o.pop("plan", None)
    return Payload(
        run_id=rid,
        is_synthetic=True,
        source=f"rank {rid}",
        data={"baseline": baseline.result["summary"], "ranked": ranked},
    )


@app.post("/breakpoint")
def breakpoint_endpoint(req: BreakpointRequest) -> Payload:
    net = _network()
    event = _event(req.event_id)
    bg = _background(_date(event, None))
    rid = settings.run_id("breakpoint", req.model_dump())
    result = breakpoint(net, bg, req.event_id, req.window, req.max_attendance)
    return Payload(
        run_id=rid,
        is_synthetic=True,
        source=f"breakpoint {rid}",
        data={
            "attendance_at_line": result,
            "step": 100,
            "label": "exact for the model, not a prediction of the city",
        },
    )


def decisions_path() -> Path:
    return settings.data_dir() / "processed" / "decisions_log.jsonl"


@app.post("/decisions")
def add_decision(decision: Decision) -> Payload:
    """Approvals and rejections, append-only (CLAUDE.md rule 4: nothing applies without Approve)."""
    path = decisions_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    ist = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30)))
    record = {**decision.model_dump(), "at": ist.isoformat(timespec="seconds")}
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")
    return Payload(run_id=decision.run_id, source="decisions_log.jsonl", data={"recorded": record})


@app.get("/decisions")
def list_decisions() -> Payload:
    path = decisions_path()
    rows = (
        [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        if path.exists()
        else []
    )
    return Payload(run_id=None, source="decisions_log.jsonl", data={"decisions": rows})


@app.get("/evidence")
def evidence() -> Payload:
    """The newest eval results per suite and where the data came from."""
    results = settings.REPO_ROOT / "eval" / "results"
    newest: dict[str, dict[str, Any]] = {}
    for path in sorted(results.glob("*_*.json")):
        suite = (
            path.name.rsplit("_", 2)[0] if path.name.count("_") >= 2 else path.name.split("_")[0]
        )
        try:
            body = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        suite = body.get("suite", suite)
        newest[suite] = {
            "file": path.name,
            "metrics": body.get("metrics"),
            "timestamp": body.get("timestamp"),
            "is_synthetic": body.get("is_synthetic"),
        }
    net_info = None
    if network_path().exists():
        raw = load_network().raw
        net_info = {
            "built": raw.get("built"),
            "config_hash": raw.get("config_hash"),
            "sources": raw.get("sources"),
        }
    demand = settings.load_config("demand")
    return Payload(
        run_id=settings.run_id("evidence", sorted(newest)),
        is_synthetic=True,
        source="eval/results",
        data={
            "suites": newest,
            "network": net_info,
            "demand": {
                "dataset_version": demand["dataset_version"],
                "is_synthetic": True,
                "scaled_to": demand["scale_to"],
            },
        },
    )


# ---- the agent team (docs/08) ----


class Constraints(BaseModel):
    """Typed constraints: the only way a planner limits the team (free text never does)."""

    forbid: list[str] = Field(default_factory=list)
    protect: list[str] = Field(default_factory=list)
    cost_cap: float | None = Field(None, ge=0)


class AgentRunRequest(BaseModel):
    event_id: str
    attendance: float | None = Field(None, ge=0)
    goal: str = Field("", max_length=2000)
    notes: str = Field("", max_length=2000)
    constraints: Constraints = Field(default_factory=Constraints)
    engine: Literal["graph", "seq"] | None = None


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=1000)


class WatchRequest(BaseModel):
    event_id: str
    clock: str = Field("17:00", pattern=r"^\d{2}:\d{2}$")
    attendance: float | None = Field(None, ge=0)


@app.post("/agent/run")
def agent_run(req: AgentRunRequest) -> Payload:
    from .agents.engine import run_mission

    net = _network()
    _event(req.event_id)
    _background(event_by_id(req.event_id)["date"])
    result = run_mission(net, req.model_dump(exclude={"engine"}), req.engine)
    return Payload(
        run_id=result["run_id"],
        is_synthetic=True,
        source=f"agent team {result['run_id']} (figures from simulate)",
        data=result,
    )


@app.get("/agent/roster")
def agent_roster() -> Payload:
    from .agents.engine import roster

    return Payload(
        run_id=settings.run_id("roster", None),
        source="agents/engine.py (compiled graph)",
        data=roster(),
    )


@app.post("/agent/ask")
def agent_ask(req: AskRequest) -> Payload:
    from .agents.standing import ask

    out = ask(_network(), req.question)
    return Payload(
        run_id=out.get("run_id"),
        is_synthetic=not out["refused"],
        source=out.get("source", "ask"),
        data=out,
    )


@app.post("/watch/scan")
def watch_scan(req: WatchRequest) -> Payload:
    from .agents.standing import watch

    _event(req.event_id)
    out = watch(_network(), req.event_id, req.clock, req.attendance)
    return Payload(
        run_id=out["run_id"], is_synthetic=True, source=f"simulate {out['run_id']}", data=out
    )
