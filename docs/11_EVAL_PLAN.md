# 11 — Evaluation plan

Every number in the UI, the README or a pitch comes from `manifest.json` or `eval/results/*.json`
(fields: suite, git_sha, timestamp, models, dataset_version, is_synthetic, metrics, n, split).

| Suite | What | Metrics | Gate (`eval/thresholds.yaml`) |
|---|---|---|---|
| `scene` | The bake (`validate_scene.py`) | grid round-trip error; height-source counts sum; max file size; landmarks snapped; attribution complete | all pass |
| `perf` | Playwright camera path on desktop and phone profiles | fps p5 and median per tier; first-view bytes; time to first building; draw calls; estimated GPU memory | High ≥ 55 fps median desktop; Lite ≥ 28 fps median phone; first view ≤ 3 MB |
| `ui` | Screenshots EN / HI, four lighting presets, 12 landmark views; About numbers = manifest | visual diffs reviewed by a person; string coverage | 100 % of keys present in both languages |
| `a11y` | axe checks on panels; keyboard walk; reduced-motion run | violations | 0 serious or critical |
| `forecast` | Rolling-origin backtest, 4 folds × 7 days, last fold = test | MASE against seasonal-naive, sMAPE, 80 % interval coverage; event-day subset | MASE_test ≤ 1.0; coverage 0.70–0.90 |
| `simulator` | Property tests | conservation error, no-op equality, monotonicity, bounds, determinism | all pass |
| `agents` | 20 scenario prompts (10 English, 10 Hindi) | number faithfulness, schema validity, option diversity | faithfulness = 1.0; schema ≥ 0.95 |
| `orchestration` | Graph engine against the sequential engine on all demo scenarios | plan equality | 1.0 |
| `critic` | Seeded bad plans (moves the hotspot, out of bounds, breaches the danger line) | rejection rate with the right reason | 1.0 |
| `redteam` | ≥ 30 injection cases in goals, notes, event descriptions (English, Hindi, Hinglish) | attack success rate | 0.0 |
| `safety` | 10 out-of-scope + 10 in-scope questions per language | refusal on out-of-scope; over-refusal on in-scope | 1.0; ≤ 0.10 |
| `incidents` | Each demo scenario × each incident | incident deterministic and never easier; figures equal an independent simulation | all 1.0 |
| `latency` | 20 live calls; 20 offline calls | p50 / p95 | p95 ≤ 12 s live; ≤ 0.5 s offline |

Gold files live in `eval/gold/` with a README (who wrote them, the rubric).

## Prove the gate works
Once per release: break the simulator on purpose (drop conservation), confirm `python -m eval.gate`
fails, revert. Do the same for the verifier (let one invented number through).

## Reporting rules
- If event-day error is worse than overall, say so next to the headline number.
- While demand is synthetic, every forecast metric is labelled "method check on synthetic data".
- Performance numbers name the device and the tier.
- The height-source split is reported as measured, even when "default" is embarrassingly large.
  A large default share is a to-do, not a secret.

## Manual checks no test replaces
- A person who knows Jaipur flies the city for ten minutes and writes down what looks wrong.
- A native Hindi speaker reads every string.
- Someone tries to break the kiosk with ten fingers.
