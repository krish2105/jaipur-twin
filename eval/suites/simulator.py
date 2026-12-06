"""Simulator suite (docs/11, docs/07 section 7.5): the five invariants checked on the built Jaipur
network over seeded random scenarios, plus the JLF 2027 Day 1 baseline the acceptance asks for.
Run: python -m eval.suites.simulator [--cases N]"""

from __future__ import annotations

import argparse
import random

import numpy as np

from eval.suites.common import write_result
from jaipurtwin.forecast import background
from jaipurtwin.network import load_network
from jaipurtwin.overlay import event_by_id
from jaipurtwin.settings import config_hash, load_config
from jaipurtwin.simulate import simulate

ORDER = {b: k for k, b in enumerate(["A", "B", "C", "D", "E", "F", "ok", "busy", "heavy", "over"])}


def bands(run) -> dict[str, list[int]]:
    return {r["node"]: [ORDER[b] for b in r["band"]] for r in run.result["rows"]}


def plans(net) -> list[dict]:
    bazaars = net.ids("bazaar_segment")
    gates = net.ids("gate")
    return [
        {
            "type": "pedestrianise_zone",
            "params": {"zone": "walled_city", "from": "18:00", "to": "23:30"},
        },
        {
            "type": "one_way_loop",
            "params": {
                "segments": bazaars[:3],
                "direction": "clockwise",
                "from": "17:00",
                "to": "22:00",
            },
        },
        {
            "type": "gate_metering",
            "params": {
                "node": gates[0],
                "max_flow_per_15min": 3000,
                "from": "17:00",
                "to": "19:00",
            },
        },
        {
            "type": "metro_boost",
            "params": {
                "line": "pink",
                "from": "17:00",
                "to": "22:00",
                "headway_min": 7,
                "extend_until": "23:30",
            },
        },
        {
            "type": "erickshaw_loop",
            "params": {
                "route": [gates[0], bazaars[0], "badi_chaupar"],
                "vehicles": 100,
                "from": "18:00",
                "to": "23:00",
            },
        },
        {
            "type": "junction_diversion",
            "params": {
                "junction": "tonk_road_1",
                "diverted_movements": "through",
                "from": "18:00",
                "to": "22:00",
            },
        },
    ]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cases", type=int, default=60)
    args = parser.parse_args()
    rng = random.Random(20261206)
    net = load_network()
    events = [e["id"] for e in load_config("events")["events"] if e.get("attendance")]
    pool = plans(net)
    counts = {
        k: [0, 0]
        for k in ("conservation", "noop_equality", "monotonicity", "bounds", "determinism")
    }
    failures: list[str] = []
    cache = {}

    def bg_for(event_id: str):
        date = event_by_id(event_id)["date"]
        if date not in cache:
            cache[date] = background(date)
        return cache[date]

    for case in range(args.cases):
        event = rng.choice(events)
        bg = bg_for(event)
        base_att = float(event_by_id(event)["attendance"])
        attendance = base_att * rng.uniform(0.2, 2.0)
        plan = rng.sample(pool, rng.randint(0, 2))
        run = simulate(net, bg, event, attendance, plan)
        c = run.conservation
        ok = abs(c["in"] - c["out"] - c["inside"] - c["diverted"]) <= 1e-6 * max(c["in"], 1)
        counts["conservation"][0] += ok
        counts["conservation"][1] += 1
        ok = all(
            np.all(np.asarray(r[k]) >= -1e-9)
            for r in run.result["rows"]
            for k in ("demand", "queue", "wait_min", "value")
        )
        counts["bounds"][0] += ok
        counts["bounds"][1] += 1
        again = simulate(net, bg, event, attendance, plan)
        ok = (
            again.result["summary"] == run.result["summary"]
            and again.conservation == run.conservation
        )
        counts["determinism"][0] += ok
        counts["determinism"][1] += 1
        if case % 3 == 0:
            base = simulate(net, bg, event, attendance, [])
            bad = [
                {
                    "type": "metro_boost",
                    "params": {"line": "pink", "from": "17:00", "to": "18:00", "headway_min": 1},
                }
            ]
            noop = simulate(net, bg, event, attendance, bad)
            ok = noop.result["summary"] == base.result["summary"] and not noop.plan
            counts["noop_equality"][0] += ok
            counts["noop_equality"][1] += 1
        more = simulate(net, bg, event, attendance * rng.uniform(1.05, 2.0), plan)
        a, b = bands(run), bands(more)
        ok = all(all(y >= x for x, y in zip(a[n], b[n], strict=True)) for n in a)
        counts["monotonicity"][0] += ok
        counts["monotonicity"][1] += 1
        if not ok:
            failures.append(f"case {case}: {event} {attendance:.0f} {[p['type'] for p in plan]}")
    metrics = {k: round(float(v[0]) / v[1], 4) for k, v in counts.items()}
    jlf = simulate(net, bg_for("jlf2027_d1"), "jlf2027_d1")
    s = jlf.result["summary"]
    acceptance = {
        "event": "jlf2027_d1",
        "attendance": event_by_id("jlf2027_d1")["attendance"],
        "attendance_is_assumption": True,
        "over_line_nodes": s["over_line_nodes"],
        "summary": {k: v for k, v in s.items() if k != "over_line_nodes"},
    }
    path = write_result(
        "simulator",
        metrics,
        n=args.cases,
        split="seeded random scenarios on the built network",
        dataset_version=load_config("demand")["dataset_version"],
        models=[],
        is_synthetic=True,
        config_hash=config_hash(),
        checks={k: {"passed": v[0], "of": v[1]} for k, v in counts.items()},
        failures=failures[:20],
        jlf2027_d1_baseline=acceptance,
    )
    print(metrics)
    print("JLF 2027 Day 1 over the line:", s["over_line_nodes"])
    print(f"wrote {path.name}")
    return 0 if all(v == 1.0 for v in metrics.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
