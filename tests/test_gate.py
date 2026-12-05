from pathlib import Path

from eval import gate


def touch(directory: Path, name: str) -> Path:
    path = directory / name
    path.write_text("{}", encoding="utf-8")
    return path


def test_thresholds_name_required_and_advisory_suites() -> None:
    thresholds = gate.load_thresholds()
    assert thresholds["required_suites"]
    assert not set(thresholds["required_suites"]) & set(thresholds["advisory_suites"])
    for suite in thresholds["required_suites"]:
        assert suite in thresholds, f"required suite {suite} has no thresholds"


def test_newest_result_picks_the_latest_timestamp(tmp_path: Path) -> None:
    touch(tmp_path, "scene_20261201-0900.json")
    newest = touch(tmp_path, "scene_20261205-1830.json")
    touch(tmp_path, "scene_20261205-0700.json")
    assert gate.newest_result(tmp_path, "scene") == newest


def test_newest_result_ignores_other_suites_and_bad_names(tmp_path: Path) -> None:
    touch(tmp_path, "scene_inventory_20261205-1830.json")  # a different suite
    touch(tmp_path, "scene_latest.json")  # no timestamp
    assert gate.newest_result(tmp_path, "scene") is None


def test_missing_required_suite_fails_the_gate(tmp_path: Path) -> None:
    thresholds = {"required_suites": ["scene", "simulator"], "advisory_suites": ["perf"]}
    touch(tmp_path, "scene_20261205-1830.json")
    statuses = gate.collect(thresholds, tmp_path)
    assert gate.missing_required(statuses) == ["simulator"]


def test_gate_cannot_pass_before_threshold_checks_exist() -> None:
    assert gate.main() == 1
