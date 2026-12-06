"""`make snapshot`: the offline copy of the EventFlow API for the demo scenarios (docs/02 "Offline
mode"), written to apps/web/public/cache/. The workspace reads it when the API is unreachable and
says so on screen. Every file is a real API answer (same shape, run id and source), recorded with
DEMO_MODE=offline. Approval re-simulations are recorded for every combination of the top options.
Run: python -m scripts.snapshot"""

from __future__ import annotations

import datetime as dt
import itertools
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))
os.environ.setdefault("DEMO_MODE", "offline")

from fastapi.testclient import TestClient  # noqa: E402

from jaipurtwin.main import CONTRACT_VERSION, app  # noqa: E402
from jaipurtwin.settings import config_hash, load_config  # noqa: E402

OUT = ROOT / "apps" / "web" / "public" / "cache"
SCENARIOS = ["jlf2027_d1", "diwali2026_evening", "ipl_sms_evening", "teej2026", "amer_peak_day"]
GOAL = "Keep every node under its comfort line."


def combine(plans: list[list[dict]]) -> list[dict]:
    """The approved options' measures together (the first of each type wins), as the workspace
    does before re-simulating. Pure."""
    out: list[dict] = []
    for plan in plans:
        out += [m for m in plan if m["type"] not in {x["type"] for x in out}]
    return out


def approval_key(names: list[str]) -> str:
    return "+".join(sorted(names))


def write(path: Path, body: dict) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return len(text)


def main() -> int:
    client = TestClient(app)
    sizes = 0

    def get(path: str) -> dict:
        r = client.get(path)
        r.raise_for_status()
        return r.json()

    def post(path: str, body: dict) -> dict:
        r = client.post(path, json=body)
        r.raise_for_status()
        return r.json()

    sizes += write(OUT / "nodes.json", get("/nodes"))
    sizes += write(OUT / "events.json", get("/events"))
    sizes += write(OUT / "roster.json", get("/agent/roster"))
    sizes += write(OUT / "evidence.json", get("/evidence"))
    sizes += write(
        OUT / "decisions.json", {"note": "Approvals made while offline stay in this browser."}
    )
    index: dict = {"scenarios": {}}
    for event_id in SCENARIOS:
        d = OUT / event_id
        sizes += write(d / "forecast.json", post("/forecast", {"event_id": event_id}))
        sizes += write(
            d / "simulate.json", post("/simulate", {"event_id": event_id, "detail": "full"})
        )
        agent = post("/agent/run", {"event_id": event_id, "goal": GOAL})
        sizes += write(d / "agent.json", agent)
        sizes += write(d / "breakpoint.json", post("/breakpoint", {"event_id": event_id}))
        options = agent["data"]["options"]
        keys = []
        for k in range(1, len(options) + 1):
            for combo in itertools.combinations(options, k):
                names = [o["name"] for o in combo]
                body = {
                    "event_id": event_id,
                    "interventions": combine([o["plan"] for o in combo]),
                    "detail": "full",
                }
                key = approval_key(names)
                sizes += write(d / "approved" / f"{key}.json", post("/simulate", body))
                keys.append(key)
        index["scenarios"][event_id] = {"options": [o["name"] for o in options], "approvals": keys}
    ist = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30)))
    index.update(
        {
            "generated": ist.isoformat(timespec="seconds"),
            "contract_version": CONTRACT_VERSION,
            "config_hash": config_hash(),
            "dataset_version": load_config("demand")["dataset_version"],
            "demo_mode": os.environ["DEMO_MODE"],
            "goal": GOAL,
        }
    )
    sizes += write(OUT / "index.json", index)
    print(f"wrote {OUT.relative_to(ROOT)}: {sizes / 1e6:.1f} MB, {len(SCENARIOS)} scenarios")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
