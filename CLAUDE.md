# CLAUDE.md — Jaipur Twin

You are building **Jaipur Twin**: a browser 3D model of Jaipur from open data (the City layer) with an
event crowding and mobility planner on top (the EventFlow layer).

## Product in one sentence
Every building in Jaipur in 3D with terrain, landmarks and time of day, plus a twin that forecasts where
crowds and traffic will exceed capacity around an event and proposes interventions a human approves.

## Read these first (in order)
docs/00_RESEARCH_BRIEF.md → docs/01_PRD.md → docs/02_ARCHITECTURE.md → docs/04_SCENE_PIPELINE.md →
docs/05_RENDERING_SPEC.md → docs/07_MODELING_SPEC.md → docs/08_AGENTS_SPEC.md → docs/09_UI_SPEC.md →
docs/11_EVAL_PLAN.md → docs/12_RISKS_AND_INTEGRITY.md → docs/16_REALISM_SPEC.md
New to the project? CONTEXT.md, then STATUS.md, then HANDOFF.md.

## Hard rules
1. **The City layer is a static site.** No server is needed to explore the 3D city. It must work from a
   plain file host and offline after first load.
2. **Real vs generated is always declared.** Footprints, positions, terrain, roads, imagery are real.
   Facades, window lights, trees shapes, traffic, kites, the Walled City pink wash are generated. The
   About panel lists both, read from the manifest.
3. **Numbers come from deterministic code, never from the LLM.** Agents call tools (forecast, simulate,
   rank). The LLM only proposes, routes and explains. Every number in the UI carries a `source`
   (tool name + run id) or comes from `manifest.json`.
4. **Human-in-the-loop.** No intervention is applied without an explicit Approve click. Approvals are
   appended to `data/processed/decisions_log.jsonl`.
5. **Synthetic data is labelled.** Any table derived from `data/synthetic/` carries `is_synthetic=true`.
   The UI shows a SYNTHETIC badge. There is no open hourly ridership or footfall feed for Jaipur, so
   demand is synthetic until a real source is ingested (docs/03, docs/07).
6. **No endorsement claims.** "Designed for" and "aligned with" only. No government emblems or logos.
7. **Never invent a fact about Jaipur.** Event dates, capacities, heights and counts need a `source_url`
   in config, or the field is `null` with `verify: true`. An assumption is marked `is_assumption: true`.
8. **Clean-room build.** Do not fetch, read or copy code, shaders, binary data or models from the Mumbai 3D
   site. Work from docs/04 and docs/05 only.
9. **Never commit** `.env`, API keys, anything in `data/raw/`, or a file over 25 MiB (the static host limit).
10. Every eval writes `eval/results/<suite>_<YYYYMMDD-HHMM>.json` with: suite, git_sha, timestamp, models,
    dataset_version, metrics{}, n, split.
11. Record non-trivial choices in docs/14_DECISIONS.md, one short entry each.
12. **Git: no AI attribution.** Never add `Co-Authored-By`, "Generated with" or a session link to a
    commit message or pull request. Commit under the owner's git identity. `.claude/settings.json`
    enforces this; do not change it. Check with `git log -3 --format='%an <%ae>%n%B'` before pushing.
13. **Generated people and vehicles only.** No real individuals, logos, brand names or number plates.
    No ratings, reviews, prices or photos from commercial map services on place cards. No "5-star"
    or similar classification without a source for that place (docs/16).
14. Update `STATUS.md` at the end of every session.
15. Scope discipline: MUST items in docs/01_PRD.md and docs/10_FEATURES.md before any SHOULD item.
    If a phase overruns, cut scope, not quality.

## Stack
- **Scene pipeline (offline, Python 3.11+):** uv or pip, DuckDB + `overturemaps` CLI, GeoPandas, Shapely 2,
  pyproj, rasterio, rio-cogeo, numpy, Pillow, mapbox-earcut (checks only), pytest.
- **Engine (TypeScript, no framework):** three.js pinned to one release (check the latest stable on npm
  before pinning, record it in docs/14), `WebGLRenderer` (WebGL2), web workers for chunk decode and meshing,
  earcut. Lives in `packages/engine`. No React inside the engine.
- **Web app:** Vite + React + TypeScript, zustand, CSS variables from `apps/web/src/tokens.css`, i18n with
  English and Hindi (Devanagari), Playwright. The app talks to the engine through a small typed API.
- **API (EventFlow layer, Python):** FastAPI, Pydantic v2, NumPy, Polars, NetworkX, LightGBM (backtests),
  LangGraph + Anthropic SDK, pytest.
- **LLM (optional, `DEMO_MODE=live`):** Anthropic Claude via `ANTHROPIC_API_KEY`, model id from `LLM_MODEL`.
  Check current model ids at docs.claude.com before setting. Keep one provider interface in
  `apps/api/jaipurtwin/agents/llm.py`. Default is `DEMO_MODE=offline`: recorded answers and code policies.
- **Deploy:** Vercel prebuilt static output for the web app and scene data (`make deploy-vercel`, docs/15 section 1a, docs/14 #118); the Cloudflare Workers config is kept as an alternative. API optional
  (any container host). The offline snapshot is the fallback.

## Commands (keep these working)
- `make fetch` — download raw open data into `data/raw/` (needs internet, writes `data/raw/MANIFEST.md`)
- `make scene` — bake `data/raw/` → `apps/web/public/scene/<hash>/` (chunks, rasters, manifest)
- `make scene-check` — validate the bake (counts, sizes, attribution, landmark snapping)
- `make web` — Vite dev server (port 5173)
- `make build` — production build of the web app
- `make synth` — generate labelled synthetic demand
- `make api` — FastAPI (port 8000)
- `make eval` / `make eval-fast` — run eval suites; `python -m eval.gate` checks thresholds
- `make ui-test` — Playwright: screenshots, fps, payload → `eval/results/ui/`
- `make snapshot` — build the offline API snapshot into `apps/web/public/cache/`
- `make test`

On Windows use `python tasks.py <task>` with the same targets.

## Repo map (target)
```
apps/web/                 Vite + React shell, tokens.css, messages/{en,hi}.json, public/scene/<hash>/
apps/api/jaipurtwin/      FastAPI app: forecast, simulate, rank, agents
packages/engine/          three.js engine: streaming, terrain, buildings, sky, labels, landmarks
scripts/scene/            fetch_*.py, build_*.py, validate_scene.py
scripts/                  synth.py, build_network.py, snapshot, report_metrics.py
config/                   city.yaml, landmarks.yaml, pois.yaml, realism.yaml, events.yaml, network.yaml,
                          interventions.yaml, agents.yaml, about.yaml (About panel text, EN + HI)
.claude/                  settings.json (no attribution), skills/city-twin-realism/
data/raw|interim|processed|synthetic|demo_cache
eval/                     gold/, suites/, results/, gate.py, thresholds.yaml
docs/
```

## Style
Small, typed, tested functions. Clarity over cleverness. UI copy in plain English plus Hindi.
Timezone Asia/Kolkata (IST, UTC+05:30, no daylight saving). Numbers in Indian digit grouping in the UI
(5,94,244). Weekend is Saturday and Sunday. Distances in metres and kilometres.
Coordinates: WGS84 lat/lon at the edges; inside the scene everything is metres on the local grid
defined in `config/city.yaml` (x east, y up, z south).
