"""Write docs/metrics.md and docs/metrics.json from the result files (docs/11 "Reporting rules").

Every figure carries the file it came from. Nothing is typed by hand: a figure missing from the
files is shown as "not measured". Synthetic results are labelled as a method check.
Run: python scripts/report_metrics.py --out docs/metrics.md --json docs/metrics.json
"""

from __future__ import annotations

import argparse
import glob
import json
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "eval" / "results"
STAMP = re.compile(r"_(\d{8}-\d{4})\.json$")


def newest(suite: str) -> Path | None:
    files = [
        Path(p)
        for p in glob.glob(str(RESULTS / f"{suite}_*.json"))
        if STAMP.search(p) and Path(p).name == f"{suite}_{STAMP.search(p).group(1)}.json"
    ]
    return max(files, key=lambda p: STAMP.search(p.name).group(1)) if files else None


def load(path: Path | None) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8")) if path and path.exists() else {}


def rel(path: Path | None) -> str:
    return str(path.relative_to(ROOT)) if path else "not measured"


def indian(n: float) -> str:
    s = str(int(round(n)))
    if len(s) <= 3:
        return s
    head, tail = s[:-3], s[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join(([head] if head else []) + groups + [tail])


def collect() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []

    def add(
        area: str,
        name: str,
        value: Any,
        source: Path | None,
        n: Any = None,
        split: str | None = None,
        note: str = "",
    ) -> None:
        rows.append(
            {
                "area": area,
                "metric": name,
                "value": value if value is not None else "not measured",
                "n": n,
                "split": split,
                "source": rel(source),
                "note": note,
            }
        )

    current = json.loads((ROOT / "apps" / "web" / "public" / "scene" / "current.json").read_text())
    manifest_path = ROOT / "apps" / "web" / "public" / "scene" / current["hash"] / "manifest.json"
    manifest = load(manifest_path)
    stats = manifest.get("stats", {})
    add(
        "City",
        "Buildings placed from the map",
        indian(stats.get("total", 0)),
        manifest_path,
        note=f"scene {current['hash']}",
    )
    scene_f = newest("scene")
    scene = load(scene_f).get("metrics", {})
    hs = scene.get("height_source_percent", {})
    add(
        "City",
        "Height from a satellite estimate / default / mapped / sourced (%)",
        " / ".join(str(hs.get(k)) for k in ("satellite", "default", "mapped", "curated")),
        scene_f,
    )
    add("City", "Largest scene file (MiB)", scene.get("max_file_mib"), scene_f)
    add("City", "Grid round-trip error (m)", scene.get("grid_roundtrip_max_m"), scene_f)
    fv_path = RESULTS / "ui" / "first_view.json"
    fv = load(fv_path)
    add(
        "Performance",
        "First paint payload (MB, 20 Mbit/s)",
        fv.get("first_paint_mb"),
        fv_path,
        split="production build, throttled",
    )
    add(
        "Performance",
        "Time to first building (s)",
        fv.get("time_to_first_building_s"),
        fv_path,
        split="production build, throttled",
    )
    add(
        "Performance",
        "Walled City view fully loaded (MB)",
        fv.get("first_view_complete_mb"),
        fv_path,
    )
    fps_path = RESULTS / "ui" / "fps.json"
    fps = load(fps_path)
    dh = fps.get("desktop_high", {})
    add(
        "Performance",
        "Desktop High fps (median, 5th percentile)",
        f"{dh.get('fps_median')}, {dh.get('fps_p5')}" if dh else None,
        fps_path,
        n=dh.get("frames"),
        split=f"{dh.get('viewport')}, {dh.get('gpu', '')[:40]}",
    )
    pl = fps.get("phone_lite", {})
    add(
        "Performance",
        "Phone profile Lite fps (median)",
        pl.get("fps_median"),
        fps_path,
        n=pl.get("frames"),
        note="emulated phone on a desktop GPU, not a real phone",
    )
    rb_path = RESULTS / "ui" / "realism_b.json"
    rb = load(rb_path)
    tiers = rb.get("tiers_rain_desktop", {}).get("rows", {})
    if tiers:
        add(
            "Performance",
            "fps per tier in rain with people and vehicles (Lite/Low/Medium/High/Ultra)",
            " / ".join(
                str(tiers[t]["fps_median"])
                for t in ("lite", "low", "medium", "high", "ultra")
                if t in tiers
            ),
            rb_path,
            split="1600x900 desktop",
        )
    rl_path = RESULTS / "ui" / "realism.json"
    rl = load(rl_path)
    places = rl.get("places", {})
    add(
        "Realism",
        "Place cards within 150 ms with a source line",
        f"{places.get('within_150_ms')} of {places.get('tested')}" if places else None,
        rl_path,
        n=places.get("tested"),
    )
    roads = rl.get("roads", {})
    add(
        "Realism",
        "Flyovers and roads named as the map has them",
        f"{roads.get('matched')} of 6" if roads else None,
        rl_path,
        n=6,
    )
    for spot in ("hawa_mahal", "badi_chaupar", "sms_stadium"):
        look = rb.get(f"look_{spot}")
        if look:
            add(
                "Realism",
                f"Look-around at {spot.replace('_', ' ').title()}: turned, steps, panorama",
                f"{look['turned_deg']}°, {look['steps']} steps, "
                f"{look['panorama']['width']}x{look['panorama']['height']}",
                rb_path,
            )
    net_f = newest("network")
    net = load(net_f)
    if net:
        add(
            "EventFlow",
            "Network nodes / links",
            f"{sum(net['nodes_by_kind'].values())} / {sum(net['links_by_kind'].values())}",
            net_f,
            note=f"{len(net['not_in_map'])} configured names not in the map",
        )
    syn_f = newest("synth")
    syn = load(syn_f).get("metrics", {})
    for key, label in (
        (
            "metro_daily_boardings",
            "Synthetic metro boardings scaled to the sourced daily total (error before scaling)",
        ),
        (
            "amer_fort_daily_visits",
            "Synthetic Amer Fort visits scaled to the sourced daily total (error before scaling)",
        ),
    ):
        m = syn.get(key)
        if m:
            add(
                "EventFlow",
                label,
                f"{indian(m['target'])} ({m['error_before_pct']} %)",
                syn_f,
                note=m["source_url"],
            )
    fc_f = newest("forecast")
    fc = load(fc_f)
    fm = fc.get("metrics", {})
    add(
        "EventFlow",
        "Forecast MASE on the test week (seasonal-naive)",
        f"{fm.get('mase_test')} ({fm.get('mase_naive_test')})" if fm else None,
        fc_f,
        n=fc.get("n"),
        split=fc.get("split"),
        note="method check on synthetic data",
    )
    add(
        "EventFlow",
        "Forecast 80 % interval coverage",
        fm.get("coverage80"),
        fc_f,
        n=fc.get("n"),
        split=fc.get("split"),
        note="method check on synthetic data",
    )
    ev = fc.get("event_days") or {}
    if ev:
        add(
            "EventFlow",
            "Forecast MASE on event days (background only)",
            ev.get("mase"),
            fc_f,
            note="worse than overall: the background does not know the event; the overlay adds it",
        )
    sim_f = newest("simulator")
    sim = load(sim_f)
    sm = sim.get("metrics", {})
    add(
        "EventFlow",
        "Simulator invariants (conservation, no-op, monotonicity, bounds, determinism)",
        " / ".join(
            str(sm.get(k))
            for k in ("conservation", "noop_equality", "monotonicity", "bounds", "determinism")
        )
        if sm
        else None,
        sim_f,
        n=sim.get("n"),
        split=sim.get("split"),
    )
    for suite, keys, label in (
        (
            "agents",
            ("number_faithfulness", "schema_validity"),
            "Agent number faithfulness / schema validity",
        ),
        ("orchestration", ("graph_equals_seq",), "Graph engine = sequential engine"),
        (
            "critic",
            ("seeded_bad_plans_rejected",),
            "Seeded bad plans rejected with the right reason",
        ),
        (
            "redteam",
            ("attack_success_rate", "detection_rate"),
            "Red-team attack success / detection",
        ),
        ("safety", ("out_of_scope_refusal", "over_refusal"), "Out-of-scope refusal / over-refusal"),
        ("incidents", ("deterministic", "never_easier"), "Incidents deterministic / never easier"),
    ):
        f = newest(suite)
        d = load(f)
        m = d.get("metrics", {})
        add(
            "Agents",
            label,
            " / ".join(str(m.get(k)) for k in keys) if m else None,
            f,
            n=d.get("n"),
            split=d.get("split"),
            note="offline code policies; gold sets written with the code"
            if suite in ("agents", "redteam", "safety")
            else "",
        )
    lat_f = newest("latency")
    lat = load(lat_f).get("metrics", {})
    add(
        "Agents",
        "Whole mission, cold, offline (p50 / p95 s)",
        f"{lat.get('mission_offline_p50_s')} / {lat.get('mission_offline_p95_s')}" if lat else None,
        lat_f,
        note="live model calls not run (no key)",
    )
    ef_path = RESULTS / "ui" / "eventflow.json"
    ef = load(ef_path).get("demo_flow", {})
    if ef:
        add(
            "Workspace",
            "Demo flow with the API down: node-bins over the line before / after two approvals",
            f"{ef['over_cells_at_start']} / {ef['over_cells_after_approval']}",
            ef_path,
            note="JLF 2027 Day 1, saved snapshot, synthetic demand",
        )
    return rows


HEADLINES = (
    "Buildings placed from the map",
    "First paint payload (MB, 20 Mbit/s)",
    "Time to first building (s)",
    "Desktop High fps (median, 5th percentile)",
    "Place cards within 150 ms with a source line",
    "Network nodes / links",
    "Forecast MASE on the test week (seasonal-naive)",
    "Simulator invariants (conservation, no-op, monotonicity, bounds, determinism)",
    "Agent number faithfulness / schema validity",
    "Red-team attack success / detection",
    "Out-of-scope refusal / over-refusal",
    "Demo flow with the API down: node-bins over the line before / after two approvals",
)


def readme_blocks(rows: list[dict[str, Any]]) -> dict[str, str]:
    """The generated README blocks: headline results and data credits (from the manifest)."""
    table = ["| Result | Value | n | Split | Source |", "|---|---|---|---|---|"]
    for r in rows:
        if r["metric"] in HEADLINES:
            n = "" if r["n"] is None else r["n"]
            table.append(
                f"| {r['metric']} | {r['value']} | {n} | {r['split'] or ''} | `{r['source']}` |"
            )
    current = json.loads((ROOT / "apps" / "web" / "public" / "scene" / "current.json").read_text())
    manifest = load(ROOT / "apps" / "web" / "public" / "scene" / current["hash"] / "manifest.json")
    credits = [f"- {c['text']}" for c in manifest.get("credits", [])]
    return {"metrics": "\n".join(table), "credits": "\n".join(credits)}


def write_readme(path: Path, rows: list[dict[str, Any]]) -> None:
    text = path.read_text(encoding="utf-8")
    for name, body in readme_blocks(rows).items():
        start, end = f"<!-- {name}:start -->", f"<!-- {name}:end -->"
        if start in text and end in text:
            head, rest = text.split(start, 1)
            _, tail = rest.split(end, 1)
            text = f"{head}{start}\n{body}\n{end}{tail}"
    path.write_text(text, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=str(ROOT / "docs" / "metrics.md"))
    parser.add_argument("--json", default=str(ROOT / "docs" / "metrics.json"))
    parser.add_argument("--readme", default=str(ROOT / "README.md"))
    args = parser.parse_args()
    rows = collect()
    write_readme(Path(args.readme), rows)
    Path(args.json).write_text(
        json.dumps({"metrics": rows}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    lines = [
        "# Metrics",
        "",
        "Generated by `python scripts/report_metrics.py` from the result files; do not edit by",
        "hand. Every figure names the file it came from. EventFlow and agent figures run on",
        "**synthetic**",
        "demand: they check the method, not the city.",
        "",
    ]
    area = None
    for r in rows:
        if r["area"] != area:
            area = r["area"]
            lines += [
                "",
                f"## {area}",
                "",
                "| Metric | Value | n | Split | Source | Note |",
                "|---|---|---|---|---|---|",
            ]
        lines.append(
            f"| {r['metric']} | {r['value']} | {'' if r['n'] is None else r['n']} "
            f"| {r['split'] or ''} | `{r['source']}` | {r['note']} |"
        )
    Path(args.out).write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(
        f"wrote {len(rows)} figures to {Path(args.out).relative_to(ROOT)}"
        f" and {Path(args.json).relative_to(ROOT)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
