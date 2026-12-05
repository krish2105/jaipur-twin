import pytest
import yaml
from fastapi.testclient import TestClient

from jaipurtwin import main
from jaipurtwin.main import CONTRACT_VERSION, app

client = TestClient(app)


def test_healthz_reports_ok_and_contract(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DEMO_MODE", raising=False)
    response = client.get("/healthz")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["contract_version"] == CONTRACT_VERSION
    assert body["demo_mode"] == "offline"  # the default needs no key


def test_healthz_carries_run_id_and_synthetic_flag() -> None:
    body = client.get("/healthz").json()
    assert body["run_id"] is None
    assert body["is_synthetic"] is False


def test_engine_mode_comes_from_config() -> None:
    with (main.config_dir() / "agents.yaml").open(encoding="utf-8") as handle:
        configured = yaml.safe_load(handle)["engine"]
    assert client.get("/healthz").json()["engine_mode"] == configured


def test_demo_mode_follows_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DEMO_MODE", "live")
    assert client.get("/healthz").json()["demo_mode"] == "live"


def test_unknown_demo_mode_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DEMO_MODE", "production")
    with pytest.raises(ValueError, match="DEMO_MODE"):
        main.demo_mode()
