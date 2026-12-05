"""Quality gate: `python -m eval.gate` (docs/11_EVAL_PLAN.md, eval/thresholds.yaml).

Phase 0 skeleton. It finds the newest results file per suite and fails on any required suite that
has none. Comparing metrics with the thresholds arrives with the suites themselves (Phases 2, 5,
6 and 8). Until then the gate cannot pass, on purpose: a gate that checks nothing must not say OK.
"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

EVAL_DIR = Path(__file__).resolve().parent
THRESHOLDS_PATH = EVAL_DIR / "thresholds.yaml"
RESULTS_DIR = EVAL_DIR / "results"

# eval/results/<suite>_<YYYYMMDD-HHMM>.json (CLAUDE.md rule 10)
_STAMP = re.compile(r"_(\d{8}-\d{4})\.json$")


@dataclass(frozen=True)
class SuiteStatus:
    suite: str
    required: bool
    results_file: Path | None


def load_thresholds(path: Path = THRESHOLDS_PATH) -> dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        return yaml.safe_load(handle)


def newest_result(results_dir: Path, suite: str) -> Path | None:
    """The results file with the latest timestamp in its name for `suite`, or None."""
    stamped = [
        (match.group(1), path)
        for path in results_dir.glob(f"{suite}_*.json")
        if (match := _STAMP.search(path.name)) and path.name == f"{suite}_{match.group(1)}.json"
    ]
    return max(stamped)[1] if stamped else None


def collect(thresholds: dict[str, Any], results_dir: Path = RESULTS_DIR) -> list[SuiteStatus]:
    """Required suites first, then advisory ones, each with its newest results file."""
    required = [(name, True) for name in thresholds.get("required_suites", [])]
    advisory = [(name, False) for name in thresholds.get("advisory_suites", [])]
    return [
        SuiteStatus(suite, is_required, newest_result(results_dir, suite))
        for suite, is_required in required + advisory
    ]


def missing_required(statuses: list[SuiteStatus]) -> list[str]:
    return [s.suite for s in statuses if s.required and s.results_file is None]


def main() -> int:
    statuses = collect(load_thresholds())
    for status in statuses:
        kind = "required" if status.required else "advisory"
        found = status.results_file.name if status.results_file else "no results file"
        print(f"{status.suite:<14} {kind:<9} {found}")
    missing = missing_required(statuses)
    if missing:
        print(f"\nGATE FAILED: no results for required suites: {', '.join(missing)}")
        return 1
    print("\nGATE FAILED: results exist, but threshold checks are not implemented yet.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
