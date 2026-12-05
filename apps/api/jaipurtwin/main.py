"""FastAPI app. Phase 0 skeleton: only /healthz. The v1 contract is in docs/02_ARCHITECTURE.md."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal, get_args

import yaml
from fastapi import FastAPI
from pydantic import BaseModel

CONTRACT_VERSION = "v1"

DemoMode = Literal["offline", "live"]
EngineMode = Literal["graph", "seq"]

_REPO_ROOT = Path(__file__).resolve().parents[3]


def config_dir() -> Path:
    """Where config/*.yaml lives. JAIPURTWIN_CONFIG_DIR overrides it for container deploys."""
    return Path(os.environ.get("JAIPURTWIN_CONFIG_DIR", _REPO_ROOT / "config"))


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


class Health(BaseModel):
    ok: bool
    contract_version: str
    engine_mode: EngineMode
    demo_mode: DemoMode
    # Every response carries these two (docs/02). A health check runs nothing and reads no demand.
    run_id: str | None = None
    is_synthetic: bool = False


app = FastAPI(title="Jaipur Twin EventFlow API", version=CONTRACT_VERSION)


@app.get("/healthz")
def healthz() -> Health:
    return Health(
        ok=True,
        contract_version=CONTRACT_VERSION,
        engine_mode=engine_mode(),
        demo_mode=demo_mode(),
    )
