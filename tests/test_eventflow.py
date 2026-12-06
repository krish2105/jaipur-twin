"""Network build helpers, synthetic demand shapes, the background forecast and the API envelope."""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import numpy as np
import pytest
import shapely
from fastapi.testclient import TestClient

from jaipurtwin import demand, main
from jaipurtwin.forecast import history, season_ratio
from jaipurtwin.settings import load_config, run_id
from scripts.build_network import cut_line, pick_candidate
from scripts.scene.build_landmarks import Candidate
from tests import eventflow_fixture as fx

ROOT = Path(__file__).resolve().parents[1]


# ---- network build ----


def _cand(source: str, name: str, x: float, y: float, ident: str = "") -> Candidate:
    return Candidate(
        source, ident or f"{source}:{name}", (name.lower(),), name, None, shapely.Point(x, y)
    )


def test_a_node_snaps_to_a_source_trusted_for_its_kind() -> None:
    centre = shapely.Point(0, 0)
    cands = [
        _cand("overture_place", "Ajmeri Gate", 10, 0),
        _cand("osm_gates", "Ajmeri Gate", 50, 0),
        _cand("osm_gates", "Ajmeri Gate", 9000, 0),  # same name, far outside the old city
    ]
    best = pick_candidate("gate", ["Ajmeri Gate"], cands, centre)
    assert best is not None and best.source == "osm_gates" and best.geom.x == 50
    assert pick_candidate("gate", ["Ghat Gate"], cands, centre) is None
    # A metro station is taken from the metro layer, not a shop of the same name.
    stations = [
        _cand("overture_place", "Civil Lines", 0, 0),
        _cand("osm_metro", "Civil Lines", 300, 0),
    ]
    assert pick_candidate("metro_station", ["Civil Lines"], stations, None).source == "osm_metro"


def test_corridors_are_cut_into_links_no_longer_than_the_limit() -> None:
    line = shapely.LineString([(0, 0), (6100, 0)])
    pieces = cut_line(line, 2500)
    assert len(pieces) == 3
    assert sum(p.length for p in pieces) == pytest.approx(6100)
    assert max(p.length for p in pieces) <= 2500


def test_names_the_map_lacks_are_listed_not_guessed() -> None:
    config = load_config("network")
    listed = {n["id"] for n in config["not_in_map"]}
    nodes = {n["id"] for n in config["nodes"]}
    assert listed and not listed & nodes
    assert all(n.get("checked") for n in config["not_in_map"])


@pytest.mark.skipif(
    not (ROOT / "data" / "processed" / "network.json").exists(),
    reason="needs make fetch and the network build",
)
def test_the_built_network_places_every_configured_node() -> None:
    net = json.loads((ROOT / "data" / "processed" / "network.json").read_text())
    built = {n["id"] for n in net["nodes"]}
    for node in load_config("network")["nodes"]:
        if node["kind"] == "road_link":
            assert any(b.startswith(node["id"] + "_") for b in built), node["id"]
        elif node["kind"] == "bazaar_segment":
            assert node["id"] in built or any(b.startswith(node["id"] + "_") for b in built)
        else:
            assert node["id"] in built
    for n in net["nodes"]:
        assert 26.7 < n["lat"] < 27.1 and 75.6 < n["lon"] < 76.0, n["id"]


# ---- synthetic demand and forecast ----


def test_day_shapes_sum_to_one_and_respect_opening_hours() -> None:
    day = dt.date(2026, 11, 4)
    metro = demand.profile("metro_station", day)
    assert metro.sum() == pytest.approx(1)
    assert metro[: 6 * 4].sum() == 0 and metro[22 * 4 :].sum() == 0
    assert demand.day_type(dt.date(2026, 11, 7)) == "weekend"  # Saturday
    assert demand.day_factor("venue_gate", dt.date(2026, 12, 6)) > demand.day_factor(
        "venue_gate", dt.date(2026, 9, 7)
    )


def test_station_shares_sum_to_one_and_scaling_targets_have_sources() -> None:
    shares = demand.station_shares(list(load_config("demand")["station_weights"]))
    assert sum(shares.values()) == pytest.approx(1)
    for target in load_config("demand")["scale_to"].values():
        assert target["source_url"].startswith("https://")


def test_history_takes_the_same_day_type_and_skips_event_days() -> None:
    dates = [dt.date(2026, 10, 1) + dt.timedelta(d) for d in range(60)]
    event = np.zeros(60, bool)
    event[dates.index(dt.date(2026, 11, 4))] = True
    target = dt.date(2026, 11, 11)  # a Wednesday
    idx = history(dates, event, target)
    assert idx and all(demand.day_type(dates[i]) == "weekday" for i in idx)
    assert all(dates[i] < target for i in idx)
    assert dates.index(dt.date(2026, 11, 4)) not in idx
    outside = history(dates, event, dt.date(2027, 3, 1))
    assert outside and all(dates[i] >= dt.date(2026, 11, 1) for i in outside)
    assert season_ratio("venue_gate", dt.date(2026, 10, 5), [dt.date(2026, 9, 28)]) > 1


# ---- API ----


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    net = fx.network()
    monkeypatch.setattr(main, "_network", lambda: net)
    monkeypatch.setattr(main, "_background", lambda date: fx.background(net))
    monkeypatch.setenv("JAIPURTWIN_DATA_DIR", str(tmp_path))
    return TestClient(main.app)


def test_every_answer_carries_run_id_synthetic_flag_and_source(client: TestClient) -> None:
    body = {"event_id": "ipl_sms_evening", "detail": "summary"}
    a = client.post("/simulate", json=body).json()
    b = client.post("/simulate", json=body).json()
    assert a["run_id"] == b["run_id"] and a["run_id"].startswith("simulate-")
    assert a["is_synthetic"] is True and a["contract_version"] == "v1"
    assert a["source"] == f"simulate {a['run_id']}"
    assert a["data"]["summary"] == b["data"]["summary"]
    other = client.post("/simulate", json={**body, "attendance": 10_000}).json()
    assert other["run_id"] != a["run_id"]


def test_forecast_rank_and_breakpoint_answer(client: TestClient) -> None:
    f = client.post(
        "/forecast", json={"event_id": "ipl_sms_evening", "nodes": ["sms_stadium", "tonk_road_1"]}
    ).json()
    assert [n["id"] for n in f["data"]["nodes"]] == ["sms_stadium", "tonk_road_1"]
    assert len(f["data"]["nodes"][0]["p50"]) == len(f["data"]["bins"]) == 72
    assert max(f["data"]["nodes"][0]["event_overlay"]) > 0
    r = client.post(
        "/rank",
        json={
            "event_id": "ipl_sms_evening",
            "options": [
                {
                    "name": "late metro",
                    "interventions": [
                        {
                            "type": "metro_boost",
                            "params": {
                                "line": "pink",
                                "from": "19:00",
                                "to": "22:00",
                                "headway_min": 8,
                                "extend_until": "23:59",
                            },
                        }
                    ],
                },
                {
                    "name": "stagger",
                    "interventions": [
                        {
                            "type": "staggered_exit",
                            "params": {"event": "ipl_sms_evening", "spread_minutes": 30},
                        }
                    ],
                },
            ],
        },
    ).json()
    assert [o["rank"] for o in r["data"]["ranked"]] == [1, 2]
    b = client.post("/breakpoint", json={"event_id": "teej2026", "max_attendance": 100_000}).json()
    assert set(b["data"]["attendance_at_line"]) == set(fx.network().nodes)


def test_unknown_event_and_bad_dates_are_refused(client: TestClient) -> None:
    assert client.post("/simulate", json={"event_id": "nope"}).status_code == 404
    assert client.post("/forecast", json={"date": "14-01-2027"}).status_code == 422
    assert client.post("/forecast", json={}).status_code == 422


def test_decisions_are_appended_never_rewritten(client: TestClient, tmp_path: Path) -> None:
    for decision in ("approve", "reject"):
        r = client.post(
            "/decisions",
            json={
                "run_id": "rank-1",
                "option": "late metro",
                "decision": decision,
                "by": "duty officer",
            },
        )
        assert r.status_code == 200
    rows = client.get("/decisions").json()["data"]["decisions"]
    assert [r["decision"] for r in rows] == ["approve", "reject"]
    assert (tmp_path / "processed" / "decisions_log.jsonl").read_text().count("\n") == 2
    assert (
        client.post(
            "/decisions", json={"run_id": "x", "option": "y", "decision": "maybe", "by": "z"}
        ).status_code
        == 422
    )


def test_run_ids_depend_on_the_request_only() -> None:
    assert run_id("simulate", {"a": 1, "b": 2}) == run_id("simulate", {"b": 2, "a": 1})
    assert run_id("simulate", {"a": 1}) != run_id("forecast", {"a": 1})


def test_the_contract_file_matches_the_app() -> None:
    from scripts.write_contract import OUT, TS_OUT, contract, typescript

    assert OUT.read_text(encoding="utf-8") == contract(), "run python -m scripts.write_contract"
    assert TS_OUT.read_text(encoding="utf-8") == typescript(), "run scripts.write_contract"
