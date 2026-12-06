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


def test_gate_fails_when_a_required_suite_has_no_results(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setattr(gate, "RESULTS_DIR", tmp_path)
    assert gate.main() == 1


SCENE_RULES = gate.load_thresholds()["scene"]
GOOD_SCENE = {
    "grid_roundtrip_max_m": 0.001,
    "height_sources_sum_equals_total": True,
    "max_file_mib": 3.2,
    "must_landmarks_snapped": 1.0,
    "attribution_complete": True,
}


def test_scene_metrics_that_meet_every_rule_pass() -> None:
    assert gate.compare(SCENE_RULES, GOOD_SCENE) == []


def test_each_kind_of_rule_can_fail() -> None:
    bad = {
        **GOOD_SCENE,
        "grid_roundtrip_max_m": 0.2,
        "attribution_complete": False,
        "must_landmarks_snapped": 0.95,
    }
    failures = gate.compare(SCENE_RULES, bad)
    assert len(failures) == 3
    assert any(f.startswith("grid_roundtrip_max_m") for f in failures)


def test_a_missing_metric_fails_its_rule() -> None:
    metrics = {k: v for k, v in GOOD_SCENE.items() if k != "max_file_mib"}
    assert gate.compare(SCENE_RULES, metrics) == ["max_file_mib: no such metric in the results"]


def test_a_true_false_rule_needs_a_real_boolean() -> None:
    assert gate.compare({"ok": True}, {"ok": 1}) == ["ok: 1 (needs = True)"]
