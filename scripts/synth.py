"""`make synth`: the labelled synthetic demand panel (docs/07 section 7.2).

node x 15-minute bin (Asia/Kolkata) with inflow, outflow and occupancy, every row is_synthetic=true.
Shapes, totals, season and noise are the assumptions in config/demand.yaml; festival days in the
period get the event overlay (the same code the simulator uses). Totals are scaled to the two
sourced figures only (metro daily boardings, Amer Fort daily visits) and the scaling error is
reported. Writes data/synthetic/node_bin.parquet and eval/results/synth_<ts>.json.
Run: python -m scripts.synth
"""

from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import polars as pl

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from jaipurtwin import demand  # noqa: E402
from jaipurtwin.bins import BINS_PER_DAY  # noqa: E402
from jaipurtwin.network import load_network  # noqa: E402
from jaipurtwin.overlay import build_overlay  # noqa: E402
from jaipurtwin.settings import config_hash, load_config  # noqa: E402

OUT = ROOT / "data" / "synthetic" / "node_bin.parquet"
RESULTS = ROOT / "eval" / "results"
MARKET_KINDS = ("gate", "chaupar", "bazaar_segment")


def days(period: dict[str, str]) -> list[dt.date]:
    start = dt.date.fromisoformat(period["start"])
    end = dt.date.fromisoformat(period["end"])
    return [start + dt.timedelta(d) for d in range((end - start).days + 1)]


def event_inflows(net, day: dt.date) -> tuple[dict[str, np.ndarray], float, list[str]]:
    """Extra inflow per node from the events on a day (no capacity limits), the road factor and
    the event ids."""
    extra: dict[str, np.ndarray] = {}
    factor = 1.0
    ids = []
    bins = np.arange(BINS_PER_DAY)
    for event in load_config("events")["events"]:
        if event["date"] != day.isoformat():
            continue
        ids.append(event["id"])
        sc = build_overlay(net, event, None, bins)
        factor *= sc.road_factor
        for path in sc.paths:
            for node in path.nodes:
                extra[node] = extra.get(node, 0) + path.arrivals
        for link, pcu in sc.road_pcu.items():
            extra[link] = extra.get(link, 0) + pcu
        for lot, cars in sc.parking_in.items():
            extra[lot] = extra.get(lot, 0) + cars
        for node, standing in sc.standing.items():
            extra[node] = extra.get(node, 0) + np.maximum(
                np.diff(np.concatenate([[0.0], standing])), 0
            )
    return extra, factor, ids


def prior_market_days() -> set[str]:
    """Market demand rises on the two days before a rooftop festival (profile assumption)."""
    out = set()
    for event in load_config("events")["events"]:
        if event.get("profile") == "rooftop_festival":
            day = dt.date.fromisoformat(event["date"])
            out |= {(day - dt.timedelta(k)).isoformat() for k in (1, 2)}
    return out


def build() -> tuple[pl.DataFrame, dict]:
    cfg = load_config("demand")
    net = load_network()
    rng = np.random.default_rng(cfg["seed"])
    all_days = days(cfg["period"])
    stations = net.ids("metro_station")
    shares = demand.station_shares(stations)
    dwell = cfg["dwell_min"]
    noise = cfg["noise"]
    market_days = prior_market_days()
    market_factor = next(
        (
            p["market_demand_factor_prior_days"]
            for p in load_config("events")["profiles"].values()
            if "market_demand_factor_prior_days" in p
        ),
        1.0,
    )
    node_ids = list(net.nodes)
    inflow = np.zeros((len(node_ids), len(all_days), BINS_PER_DAY))
    event_day = np.zeros(len(all_days), bool)
    events_on: dict[str, list[str]] = {}
    for d, day in enumerate(all_days):
        extra, road_factor, ids = event_inflows(net, day)
        if ids:
            event_day[d] = True
            events_on[day.isoformat()] = ids
        day_noise = rng.lognormal(0, noise["per_day"], len(node_ids))
        bin_noise = rng.lognormal(0, noise["per_bin"], (len(node_ids), BINS_PER_DAY))
        for k, node_id in enumerate(node_ids):
            node = net.nodes[node_id]
            base = demand.expected_inflow(node, day, shares.get(node_id))
            if node["kind"] == "road_link":
                base = base * road_factor
            if node["kind"] in MARKET_KINDS and day.isoformat() in market_days:
                base = base * market_factor
            inflow[k, d] = base * day_noise[k] * bin_noise[k] + extra.get(node_id, 0)
    # Scale to the sourced totals: metro boardings and Amer Fort visits (mean daily over the
    # period).
    report: dict = {}
    targets = cfg["scale_to"]
    st_idx = [node_ids.index(s) for s in stations]
    metro_mean = float(inflow[st_idx].sum(axis=(0, 2)).mean())
    k_metro = targets["metro_daily_boardings"]["value"] / metro_mean
    inflow[st_idx] *= k_metro
    report["metro_daily_boardings"] = {
        "target": targets["metro_daily_boardings"]["value"],
        "source_url": targets["metro_daily_boardings"]["source_url"],
        "before_scaling": round(metro_mean),
        "error_before_pct": round(
            100 * (metro_mean / targets["metro_daily_boardings"]["value"] - 1), 2
        ),
        "scale_factor": round(k_metro, 4),
        "after_scaling": round(float(inflow[st_idx].sum(axis=(0, 2)).mean())),
    }
    if "amer_fort" in node_ids:
        a = node_ids.index("amer_fort")
        normal = ~event_day
        amer_mean = float(inflow[a][normal].sum(axis=1).mean())
        k_amer = targets["amer_fort_daily_visits"]["value"] / amer_mean
        inflow[a] *= k_amer
        report["amer_fort_daily_visits"] = {
            "target": targets["amer_fort_daily_visits"]["value"],
            "source_url": targets["amer_fort_daily_visits"]["source_url"],
            "before_scaling": round(amer_mean),
            "error_before_pct": round(
                100 * (amer_mean / targets["amer_fort_daily_visits"]["value"] - 1), 2
            ),
            "scale_factor": round(k_amer, 4),
            "after_scaling": round(float(inflow[a][normal].sum(axis=1).mean())),
            "note": (
                "Scaled over days without events in the panel period (September to February,"
                " mostly tourist season); the source figure is a yearly average."
            ),
        }
    # Outflow: the inflow shifted by the node kind's dwell; occupancy: people present.
    outflow = np.zeros_like(inflow)
    for k, node_id in enumerate(node_ids):
        shift = int(round(dwell[net.nodes[node_id]["kind"]] / 15))
        flat = inflow[k].reshape(-1)
        out = np.concatenate([np.zeros(shift), flat[: flat.size - shift]]) if shift else flat
        outflow[k] = out.reshape(inflow[k].shape)
    occupancy = np.maximum(np.cumsum(inflow - outflow, axis=2), 0)
    n_nodes, n_days, n_bins = inflow.shape
    frame = pl.DataFrame(
        {
            "node_id": np.repeat(node_ids, n_days * n_bins),
            "kind": np.repeat([net.nodes[i]["kind"] for i in node_ids], n_days * n_bins),
            "date": np.tile(np.repeat(np.array(all_days, dtype="datetime64[D]"), n_bins), n_nodes),
            "bin": np.tile(np.arange(n_bins, dtype=np.int16), n_nodes * n_days),
            "inflow": inflow.reshape(-1).astype(np.float32),
            "outflow": outflow.reshape(-1).astype(np.float32),
            "occupancy": occupancy.reshape(-1).astype(np.float32),
            "event_day": np.tile(np.repeat(event_day, n_bins), n_nodes),
        }
    ).with_columns(
        pl.col("date").cast(pl.Date),
        pl.lit(True).alias("is_synthetic"),
        pl.lit(f"{cfg['dataset_version']} (config/demand.yaml, seed {cfg['seed']})").alias(
            "source"
        ),
    )
    report.update(
        {
            "rows": frame.height,
            "nodes": n_nodes,
            "days": n_days,
            "event_days": events_on,
        }
    )
    return frame, report


def git_sha() -> str:
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def main() -> int:
    frame, report = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    frame.write_parquet(OUT, compression="zstd")
    cfg = load_config("demand")
    ist = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30)))
    result = {
        "suite": "synth",
        "git_sha": git_sha(),
        "timestamp": ist.isoformat(timespec="seconds"),
        "models": [],
        "dataset_version": cfg["dataset_version"],
        "config_hash": config_hash(),
        "is_synthetic": True,
        "metrics": {
            k: v
            for k, v in report.items()
            if k in ("metro_daily_boardings", "amer_fort_daily_visits")
        },
        "n": report["rows"],
        "split": "all",
        **{k: v for k, v in report.items() if k in ("nodes", "days", "event_days")},
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / f"synth_{ist:%Y%m%d-%H%M}.json").write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps(result["metrics"], indent=1))
    print(
        f"wrote {OUT.relative_to(ROOT)}: {report['rows']:,} rows,"
        f" {report['nodes']} nodes x {report['days']} days"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
