import re
from pathlib import Path

import pytest

import tasks

ROOT = Path(__file__).resolve().parents[1]

# "Commands (keep these working)" in CLAUDE.md.
DOCUMENTED = {
    "fetch",
    "scene",
    "scene-check",
    "web",
    "build",
    "synth",
    "api",
    "eval",
    "eval-fast",
    "ui-test",
    "snapshot",
    "test",
}


def makefile_tasks() -> set[str]:
    text = (ROOT / "Makefile").read_text(encoding="utf-8")
    match = re.search(r"^TASKS := (.+)$", text, flags=re.MULTILINE)
    assert match, "Makefile has no TASKS line"
    return set(match.group(1).split())


def test_every_documented_command_exists() -> None:
    assert DOCUMENTED <= set(tasks.TASKS)


def test_makefile_and_tasks_py_offer_the_same_targets() -> None:
    assert makefile_tasks() == set(tasks.TASKS)


def test_a_task_is_either_runnable_or_assigned_to_a_phase() -> None:
    for name, task in tasks.TASKS.items():
        assert bool(task.commands) != bool(task.phase), name


def test_unbuilt_task_says_so_and_does_not_exit_zero(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(tasks.TASKS, "later", tasks.Task("Something for a later phase", phase="9"))
    assert tasks.run("later") == tasks.NOT_IMPLEMENTED_EXIT != 0
    assert "not implemented" in capsys.readouterr().out


def test_unknown_task_is_an_error(capsys: pytest.CaptureFixture[str]) -> None:
    assert tasks.run("no-such-task") == 2
    assert "unknown task" in capsys.readouterr().err
