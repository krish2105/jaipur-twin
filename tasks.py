"""Task runner for Jaipur Twin.

`make <task>` calls this file, and on Windows you run `python tasks.py <task>` directly, so the
two can never drift. Targets that belong to a later phase print "not implemented" and exit with
status 3: a task that did nothing must not look like a pass.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NOT_IMPLEMENTED_EXIT = 3


@dataclass(frozen=True)
class Task:
    """One runnable target. `phase` set and `commands` empty means "not built yet"."""

    help: str
    commands: tuple[tuple[str, ...], ...] = ()
    phase: str | None = None


def python_bin() -> str:
    """The project's virtualenv Python when it exists, else the interpreter running this file."""
    for candidate in (ROOT / ".venv" / "bin" / "python", ROOT / ".venv" / "Scripts" / "python.exe"):
        if candidate.exists():
            return str(candidate)
    return sys.executable


def npm_bin() -> str:
    return "npm.cmd" if os.name == "nt" else "npm"


def install_commands() -> tuple[tuple[str, ...], ...]:
    """uv when present (uses uv.lock), else a plain venv with pip."""
    if shutil.which("uv"):
        python_steps: tuple[tuple[str, ...], ...] = (
            (
                "uv",
                "sync",
                "--extra",
                "dev",
                "--extra",
                "scene",
                "--extra",
                "model",
                "--extra",
                "agents",
            ),
        )
    else:
        python_steps = (
            (sys.executable, "-m", "venv", ".venv"),
            ("{py}", "-m", "pip", "install", "-e", ".[dev,scene,model,agents]"),
        )
    return (*python_steps, ("{npm}", "install"))


TASKS: dict[str, Task] = {
    "install": Task("Create .venv, install Python and Node dependencies", install_commands()),
    "fetch": Task(
        "Download raw open data into data/raw/ (re-runnable, needs internet)",
        (("{py}", "-m", "scripts.scene.fetch_all"),),
    ),
    "scene": Task(
        "Bake data/raw/ into apps/web/public/scene/<hash>/",
        (("{py}", "-m", "scripts.scene.build_scene"),),
    ),
    "scene-check": Task(
        "Validate the bake; write eval/results/scene_<ts>.json and a contact sheet",
        (("{py}", "-m", "scripts.scene.validate_scene"),),
    ),
    "web": Task(
        "Vite dev server on port 5173",
        (("{npm}", "run", "dev", "--workspace", "@jaipur-twin/web"),),
    ),
    "build": Task(
        "Production build of the web app",
        (("{npm}", "run", "build", "--workspace", "@jaipur-twin/web"),),
    ),
    "synth": Task(
        "Build the EventFlow network from the map, then the labelled synthetic demand panel",
        (("{py}", "-m", "scripts.build_network"), ("{py}", "-m", "scripts.synth")),
    ),
    "api": Task(
        "FastAPI on port 8000",
        (
            (
                "{py}",
                "-m",
                "uvicorn",
                "jaipurtwin.main:app",
                "--app-dir",
                "apps/api",
                "--port",
                "8000",
                "--reload",
            ),
        ),
    ),
    "eval": Task(
        "Run every eval suite (simulator, forecast with LightGBM, the agent suites), then the gate",
        (
            ("{py}", "-m", "eval.suites.simulator"),
            ("{py}", "-m", "eval.suites.forecast"),
            ("{py}", "-m", "eval.suites.agents"),
            ("{py}", "-m", "eval.gate"),
        ),
    ),
    "eval-fast": Task(
        "Fast eval suites: simulator, forecast (no LightGBM), critic, red team, safety, incidents",
        (
            ("{py}", "-m", "eval.suites.simulator", "--cases", "20"),
            ("{py}", "-m", "eval.suites.forecast", "--no-lgbm"),
            ("{py}", "-m", "eval.suites.agents", "--only", "critic,redteam,safety,incidents"),
        ),
    ),
    "ui-test": Task(
        "Playwright probe: fps, memory, payload, screenshots -> eval/results/ui/ (needs Chrome)",
        (("{npm}", "run", "ui-test", "--workspace", "@jaipur-twin/web"),),
    ),
    "deploy-prep": Task(
        "Build the web app and keep only the current scene; check file sizes and count",
        (
            ("{npm}", "run", "build", "--workspace", "@jaipur-twin/web"),
            ("{py}", "-m", "scripts.prepare_deploy"),
        ),
    ),
    "deploy-vercel": Task(
        "deploy-prep, then Vercel's prebuilt output in .vercel/output/ (headers from _headers)",
        (
            ("{npm}", "run", "build", "--workspace", "@jaipur-twin/web"),
            ("{py}", "-m", "scripts.prepare_deploy"),
            ("{py}", "-m", "scripts.vercel_output"),
        ),
    ),
    "snapshot": Task(
        "Build the offline API snapshot into apps/web/public/cache/",
        (("{py}", "-m", "scripts.snapshot"),),
    ),
    "test": Task(
        "Python and TypeScript unit tests",
        (("{py}", "-m", "pytest"), ("{npm}", "test")),
    ),
    "lint": Task(
        "ruff, eslint and the TypeScript type check",
        (
            ("{py}", "-m", "ruff", "check", "."),
            ("{npm}", "run", "lint"),
            ("{npm}", "run", "typecheck"),
        ),
    ),
}


def resolve(command: Sequence[str]) -> list[str]:
    """Fill the {py} and {npm} placeholders at run time (the venv may not exist at import)."""
    table = {"{py}": python_bin(), "{npm}": npm_bin()}
    return [table.get(part, part) for part in command]


def run(name: str) -> int:
    """Run one task. Returns a process exit status."""
    task = TASKS.get(name)
    if task is None:
        print(f"unknown task: {name}\n", file=sys.stderr)
        print(listing(), file=sys.stderr)
        return 2
    if not task.commands:
        print(f"{name}: not implemented yet (arrives in Phase {task.phase}). {task.help}.")
        return NOT_IMPLEMENTED_EXIT
    for command in task.commands:
        argv = resolve(command)
        print("$", " ".join(argv), flush=True)
        status = subprocess.call(argv, cwd=ROOT)
        if status != 0:
            return status
    return 0


def listing() -> str:
    width = max(len(name) for name in TASKS)
    lines = ["Tasks (make <task>, or python tasks.py <task>):"]
    for name, task in TASKS.items():
        note = "" if task.commands else f"  [not implemented, Phase {task.phase}]"
        lines.append(f"  {name.ljust(width)}  {task.help}{note}")
    return "\n".join(lines)


def main(argv: Sequence[str]) -> int:
    if len(argv) != 1 or argv[0] in {"-h", "--help", "--list"}:
        print(listing())
        return 0 if argv else 2
    return run(argv[0])


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
