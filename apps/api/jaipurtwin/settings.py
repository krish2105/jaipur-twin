"""Paths, config files and the config hash (docs/02: a run id hashes the request with the
config)."""

from __future__ import annotations

import hashlib
import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
CONFIG_FILES = ("network", "events", "interventions", "demand")
CODE_VERSION = "eventflow-1"


def config_dir() -> Path:
    """Where config/*.yaml lives. JAIPURTWIN_CONFIG_DIR overrides it for container deploys."""
    return Path(os.environ.get("JAIPURTWIN_CONFIG_DIR", REPO_ROOT / "config"))


def data_dir() -> Path:
    """Where data/processed and data/synthetic live. JAIPURTWIN_DATA_DIR overrides it."""
    return Path(os.environ.get("JAIPURTWIN_DATA_DIR", REPO_ROOT / "data"))


@lru_cache(maxsize=16)
def _load(path: str, mtime: float) -> dict[str, Any]:
    return yaml.safe_load(Path(path).read_text(encoding="utf-8"))


def load_config(name: str) -> dict[str, Any]:
    path = config_dir() / f"{name}.yaml"
    return _load(str(path), path.stat().st_mtime)


def config_hash() -> str:
    digest = hashlib.sha256()
    for name in CONFIG_FILES:
        path = config_dir() / f"{name}.yaml"
        if path.exists():
            digest.update(path.read_bytes())
    return digest.hexdigest()[:12]


def run_id(kind: str, request: Any, *extra: str) -> str:
    """Deterministic: the same request with the same config and code gives the same id."""
    body = json.dumps(request, sort_keys=True, separators=(",", ":"), default=str)
    digest = hashlib.sha256("|".join([kind, body, config_hash(), CODE_VERSION, *extra]).encode())
    return f"{kind}-{digest.hexdigest()[:16]}"
