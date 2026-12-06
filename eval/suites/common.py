"""Writing eval results (CLAUDE.md rule 10): eval/results/<suite>_<YYYYMMDD-HHMM>.json with suite,
git_sha, timestamp, models, dataset_version, metrics{}, n, split."""

from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "eval" / "results"
sys.path.insert(0, str(ROOT / "apps" / "api"))


def git_sha() -> str:
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def write_result(
    suite: str,
    metrics: dict[str, Any],
    n: int,
    split: str,
    dataset_version: str,
    models: list[str] | None = None,
    **extra: Any,
) -> Path:
    ist = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30)))
    body = {
        "suite": suite,
        "git_sha": git_sha(),
        "timestamp": ist.isoformat(timespec="seconds"),
        "models": models or [],
        "dataset_version": dataset_version,
        "metrics": metrics,
        "n": n,
        "split": split,
        **extra,
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    path = RESULTS / f"{suite}_{ist:%Y%m%d-%H%M}.json"
    path.write_text(
        json.dumps(body, indent=1, ensure_ascii=False, default=_plain) + "\n", encoding="utf-8"
    )
    return path


def _plain(value: Any) -> Any:
    """numpy scalars and arrays to plain JSON."""
    if hasattr(value, "tolist"):
        return value.tolist()
    return str(value)
