"""Forecast suite (docs/07 section 7.9): rolling-origin backtest on the synthetic panel.

4 folds x 7 days at 15-minute resolution at the end of the panel; the last fold is the test.
Metrics: MASE against seasonal-naive (same bin one week earlier; scale from the training days),
sMAPE, 80 % interval coverage; overall, per node kind, and event days separately. The served
background (same day type over four weeks) is compared with a LightGBM quantile model (backtested,
not served). On synthetic data these numbers validate the method, not the city.
Run: python -m eval.suites.forecast [--no-lgbm]
"""

from __future__ import annotations

import argparse

import lightgbm as lgb
import numpy as np

from eval.suites.common import write_result
from jaipurtwin.forecast import history, load_panel, season_ratio
from jaipurtwin.settings import load_config

FOLDS = 4
DAYS = 7


def background_quantiles(inflow, dates, event, kinds, d: int) -> np.ndarray:
    """p10/p50/p90 for day index d from the history before it (the served method)."""
    idx = history(dates, event, dates[d])
    ratios = np.array([season_ratio(k, dates[d], [dates[i] for i in idx]) for k in kinds])[:, None]
    return np.quantile(inflow[:, idx, :], [0.1, 0.5, 0.9], axis=1) * ratios


def mase_scale(inflow: np.ndarray, upto: int) -> np.ndarray:
    """Per node: mean |y_t - y_(t-7 days)| over the training days (seasonal-naive in-sample)."""
    y = inflow[:, :upto, :]
    return np.abs(y[:, 7:, :] - y[:, :-7, :]).mean(axis=(1, 2)) + 1e-9


def smape(y: np.ndarray, f: np.ndarray) -> float:
    denom = np.abs(y) + np.abs(f)
    return float(np.mean(np.where(denom > 0, 2 * np.abs(y - f) / np.maximum(denom, 1e-9), 0)) * 100)


def score(y, q, naive, scale) -> dict[str, float]:
    mae = np.abs(y - q[1]).mean(axis=(1, 2)) / scale
    mae_naive = np.abs(y - naive).mean(axis=(1, 2)) / scale
    return {
        "mase": float(mae.mean()),
        "mase_naive": float(mae_naive.mean()),
        "smape": smape(y, q[1]),
        "coverage80": float(((y >= q[0]) & (y <= q[2])).mean()),
    }


def features(inflow, dates, kinds, node_codes, days: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """Rows for (node, day, bin): bin, weekday, weekend, season, node, kind, lag 1 day, lag 7 days,
    4-week same-bin mean. Pure."""
    n_nodes = inflow.shape[0]
    rows, target = [], []
    kind_codes = {k: i for i, k in enumerate(sorted(set(kinds)))}
    for d in days:
        if d < 28:
            continue
        day = dates[d]
        same = np.mean(inflow[:, [d - 7, d - 14, d - 21, d - 28], :], axis=1)
        for k in range(n_nodes):
            block = np.column_stack(
                [
                    np.arange(96),
                    np.full(96, day.weekday()),
                    np.full(96, day.weekday() >= 5),
                    np.full(96, day.month in load_config("demand")["season"]["months"]),
                    np.full(96, node_codes[k]),
                    np.full(96, kind_codes[kinds[k]]),
                    inflow[k, d - 1],
                    inflow[k, d - 7],
                    same[k],
                ]
            )
            rows.append(block)
            target.append(inflow[k, d])
    return np.vstack(rows).astype(np.float32), np.concatenate(target).astype(np.float32)


def lgbm_quantiles(inflow, dates, kinds, train_days, test_days) -> np.ndarray:
    codes = list(range(inflow.shape[0]))
    x_train, y_train = features(inflow, dates, kinds, codes, train_days)
    x_test, _ = features(inflow, dates, kinds, codes, test_days)
    out = []
    for alpha in (0.1, 0.5, 0.9):
        params = {
            "objective": "quantile",
            "alpha": alpha,
            "learning_rate": 0.08,
            "num_leaves": 63,
            "min_data_in_leaf": 50,
            "verbose": -1,
            "seed": 7,
            "deterministic": True,
        }
        data = lgb.Dataset(x_train, y_train, categorical_feature=[4, 5], free_raw_data=False)
        model = lgb.train(params, data, num_boost_round=150)
        pred = model.predict(x_test).reshape(len(test_days), inflow.shape[0], 96).transpose(1, 0, 2)
        out.append(np.maximum(pred, 0))
    q = np.sort(np.stack(out), axis=0)  # keep the quantiles ordered
    return q


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-lgbm", action="store_true")
    args = parser.parse_args()
    node_ids, dates, inflow, event, kinds = load_panel()
    n_days = len(dates)
    folds = [
        list(range(n_days - (FOLDS - f) * DAYS, n_days - (FOLDS - f - 1) * DAYS))
        for f in range(FOLDS)
    ]
    per_fold = []
    lgbm_fold = []
    kinds_arr = np.array(kinds)
    by_kind: dict[str, dict[str, float]] = {}
    for f, days in enumerate(folds):
        start = days[0]
        scale = mase_scale(inflow, start)
        q = np.stack(
            [background_quantiles(inflow, dates, event, kinds, d) for d in days], axis=2
        )  # 3 x nodes x days x 96
        y = inflow[:, days, :]
        naive = inflow[:, [d - 7 for d in days], :]
        per_fold.append(score(y, q, naive, scale))
        if f == FOLDS - 1:
            for kind in sorted(set(kinds)):
                m = kinds_arr == kind
                by_kind[kind] = {
                    k: round(v, 4) for k, v in score(y[m], q[:, m], naive[m], scale[m]).items()
                }
        if not args.no_lgbm:
            train = list(range(max(28, start - 56), start))
            ql = lgbm_quantiles(inflow, dates, kinds, train, days)
            lgbm_fold.append(score(y, ql, naive, scale))
    test = per_fold[-1]
    # Event days in the panel, scored the same way (the background alone does not know the event).
    event_days = [d for d in range(28, n_days) if event[d]]
    ev = None
    if event_days:
        scale = mase_scale(inflow, event_days[0])
        q = np.stack(
            [background_quantiles(inflow, dates, event, kinds, d) for d in event_days], axis=2
        )
        ev = score(inflow[:, event_days, :], q, inflow[:, [d - 7 for d in event_days], :], scale)
        ev = {k: round(v, 4) for k, v in ev.items()} | {
            "dates": [dates[d].isoformat() for d in event_days]
        }
    metrics = {
        "mase_test": round(test["mase"], 4),
        "mase_test_max": round(test["mase"], 4),
        "mase_naive_test": round(test["mase_naive"], 4),
        "smape_test": round(test["smape"], 2),
        "coverage80": round(test["coverage80"], 4),
        "coverage80_min": round(test["coverage80"], 4),
        "coverage80_max": round(test["coverage80"], 4),
        "report_event_days_separately": ev is not None,
    }
    if lgbm_fold:
        metrics["lgbm_mase_test"] = round(lgbm_fold[-1]["mase"], 4)
        metrics["lgbm_coverage80_test"] = round(lgbm_fold[-1]["coverage80"], 4)
        metrics["lgbm_beats_background"] = bool(lgbm_fold[-1]["mase"] < test["mase"])
    path = write_result(
        "forecast",
        metrics,
        n=int(inflow.shape[0] * DAYS * 96),
        split=f"rolling origin, {FOLDS} folds x {DAYS} days, last fold = test",
        dataset_version=load_config("demand")["dataset_version"],
        models=["quantile background (served)"]
        + ([] if args.no_lgbm else ["lightgbm 4.7 quantile (backtested, not served)"]),
        is_synthetic=True,
        note="Synthetic panel: these numbers validate the method, not the city (docs/07 7.9).",
        folds=[
            {k: round(v, 4) for k, v in s.items()}
            | {"from": dates[d[0]].isoformat(), "to": dates[d[-1]].isoformat()}
            for s, d in zip(per_fold, folds, strict=True)
        ],
        lgbm_folds=[{k: round(v, 4) for k, v in s.items()} for s in lgbm_fold],
        by_kind_test=by_kind,
        event_days=ev,
    )
    print(metrics)
    print(f"wrote {path.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
