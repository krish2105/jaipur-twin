"""Quality gate: `python -m eval.gate` (docs/11_EVAL_PLAN.md, eval/thresholds.yaml).

It finds the newest results file per suite, compares its metrics with the suite's thresholds,
and fails on any required suite that has no results or misses a threshold. Advisory suites are
reported only. Rules: a true/false threshold must be matched exactly; a name containing "max"
is an upper bound; anything else numeric is a lower bound (a name containing "min", or a rate
such as 1.0). A metric missing from the results file fails its rule.
"""

from __future__ import annotations

import json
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


def collect(thresholds: dict[str, Any], results_dir: Path | None = None) -> list[SuiteStatus]:
    """Required suites first, then advisory ones, each with its newest results file."""
    results_dir = results_dir or RESULTS_DIR
    required = [(name, True) for name in thresholds.get("required_suites", [])]
    advisory = [(name, False) for name in thresholds.get("advisory_suites", [])]
    return [
        SuiteStatus(suite, is_required, newest_result(results_dir, suite))
        for suite, is_required in required + advisory
    ]


def missing_required(statuses: list[SuiteStatus]) -> list[str]:
    return [s.suite for s in statuses if s.required and s.results_file is None]


def compare(rules: dict[str, Any], metrics: dict[str, Any]) -> list[str]:
    """Every rule the metrics miss, as a readable line; empty when all pass."""
    failures = []
    for name, limit in (rules or {}).items():
        if name not in metrics:
            failures.append(f"{name}: no such metric in the results")
            continue
        value = metrics[name]
        if isinstance(limit, bool):
            ok = value is limit
            want = f"= {limit}"
        elif "max" in name:
            ok = isinstance(value, int | float) and value <= limit
            want = f"<= {limit}"
        else:
            ok = isinstance(value, int | float) and value >= limit
            want = f">= {limit}"
        if not ok:
            failures.append(f"{name}: {value} (needs {want})")
    return failures


def main() -> int:
    thresholds = load_thresholds()
    statuses = collect(thresholds)
    failed_required = []
    for status in statuses:
        kind = "required" if status.required else "advisory"
        if status.results_file is None:
            print(f"{status.suite:<14} {kind:<9} no results file")
            continue
        metrics = json.loads(status.results_file.read_text(encoding="utf-8")).get("metrics", {})
        failures = compare(thresholds.get(status.suite, {}), metrics)
        verdict = "pass" if not failures else "FAIL"
        print(f"{status.suite:<14} {kind:<9} {status.results_file.name}  {verdict}")
        for line in failures:
            print(f"    {line}")
        if failures and status.required:
            failed_required.append(status.suite)
    missing = missing_required(statuses)
    if missing:
        print(f"\nGATE FAILED: no results for required suites: {', '.join(missing)}")
    if failed_required:
        print(f"GATE FAILED: thresholds missed in: {', '.join(failed_required)}")
    if missing or failed_required:
        return 1
    print("\nGATE PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
