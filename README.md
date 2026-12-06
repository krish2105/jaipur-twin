# Jaipur Twin — Project Kit (START HERE)

**Jaipur Twin** is a browser-based 3D model of Jaipur, Rajasthan, built from open map data, with a
planning layer on top that forecasts crowding and road pressure around large events and proposes
interventions that a human planner approves.

It combines two reference projects into one product for Jaipur:

| Reference | What it is | What Jaipur Twin takes from it |
|---|---|---|
| Mumbai 3D (`mumbai-3d.easemyhood.workers.dev`) | City-scale 3D model, 5,94,244 buildings, time-of-day lighting, static site | The **City layer**: every building, terrain, roads, landmarks, wards, time of day |
| EventFlow Twin (`eventflow-twin.vercel.app`, Dubai) | Agentic digital twin: event crowding forecast, simulated interventions, human approval | The **EventFlow layer**: scenarios, forecast, simulator, agent team, evidence |

The full teardown of both references is in `docs/00_RESEARCH_BRIEF.md`.

> **Reading taken for this kit.** The request was "the same for Jaipur". This kit reads that as *both*
> references merged into one Jaipur product. If you only want the 3D city (no events, no agents), run
> Phases 0 to 4R of `MASTER_BUILD_PROMPT.md` and stop: the City layer is a complete static site on its own.

---

## What is in this kit

| File | What it is | When you use it |
|---|---|---|
| `CONTEXT.md` | Self-contained briefing for anyone new, on any account or tool | Read first |
| `STATUS.md` | What is done, what remains, open questions | Start and end of every session |
| `HANDOFF.md` | How to pick the work up, the first prompt, git rules, traps | When continuing |
| `CLAUDE.md` | Project memory for Claude Code: rules, stack, commands, repo map | Claude Code reads it automatically |
| `MASTER_BUILD_PROMPT.md` | Eleven phased prompts (0–9 plus 4R) to paste into Claude Code, each with acceptance checks | From day 1 |
| `docs/00_RESEARCH_BRIEF.md` | Teardown of both reference sites and the Jaipur research findings | Read first |
| `docs/01_PRD.md` | Problem, users, user stories, MUST / SHOULD / WON'T, demo flow, success metrics | Before building |
| `docs/02_ARCHITECTURE.md` | System diagram, components, API contract, offline mode | Build |
| `docs/03_DATA_SOURCES.md` | Every dataset: where, what for, licence, download steps | Phase 1 |
| `docs/04_SCENE_PIPELINE.md` | Offline bake: metric grid, heights, chunk format, rasters, manifest | Phase 2 |
| `docs/05_RENDERING_SPEC.md` | three.js engine: streaming, LOD, lighting, facades, landmarks, quality tiers | Phases 3 and 4 |
| `docs/06_JAIPUR_CONTEXT.md` | Jaipur itself: geography, Walled City, landmarks, wards, metro, events | Reference throughout |
| `docs/07_MODELING_SPEC.md` | Network model, demand forecast, crowd / road / metro simulator, ranking | Phase 5 |
| `docs/08_AGENTS_SPEC.md` | Agent team, orchestration graph, guardrails, human approval | Phase 6 |
| `docs/09_UI_SPEC.md` | Design tokens, layout, screens, Hindi / English, kiosk mode | Phases 3, 4, 7 |
| `docs/10_FEATURES.md` | Complete feature list with IDs, priority and done-when checks | Planning, tracking |
| `docs/11_EVAL_PLAN.md` | Suites, metrics, thresholds, CI gate | Phase 8 |
| `docs/12_RISKS_AND_INTEGRITY.md` | Risks, mitigations, honesty rules, licences, privacy | Ongoing |
| `docs/13_ROADMAP.md` | Milestones from first pixels to a deployed MVP | Planning |
| `docs/14_DECISIONS.md` | Decision log, seeded with the choices already made in this kit | Ongoing |
| `docs/15_DEPLOY.md` | Static deploy (Vercel live, Cloudflare kept), optional API deploy, cache rules | Phase 9 |
| `docs/16_REALISM_SPEC.md` | Weather and light rain, wet streets, clickable places, people, vehicles, buses, metro, bridges, 360° look-around | Phase 4R |
| `docs/17_RAJASTHAN_GOV_BRIEF.md` | Does the Rajasthan government need this, what it already has, policy hooks, who to approach | Before any pitch |
| `docs/SOURCES.md` | Every link used in the research, grouped by topic | Checking a claim |
| `config/city.yaml` | Origin, extents, chunk sizes, quality tiers | Phase 2 |
| `config/landmarks.yaml` | Landmark seeds (approximate, snapped to map data by the pipeline) | Phases 2 and 4 |
| `config/events.yaml` | Event calendar with a source for every date | Phase 5 |
| `config/network.yaml` | Metro stations, gates, chaupars, venues, parking: the simulation graph seed | Phase 5 |
| `config/interventions.yaml` | The nine typed, bounded interventions | Phase 5 |
| `config/agents.yaml` | Agent engine, budgets, critic criteria, stress cases | Phase 6 |
| `config/realism.yaml` | Weather presets, rain, people, vehicles, look-around parameters | Phase 4R |
| `config/pois.yaml` | Clickable place groups, filters, curated name seeds | Phase 4R |
| `.claude/skills/city-twin-realism/` | Project skill: the working method for realism | Phase 4R |
| `.claude/settings.json` | Turns off AI attribution on commits and pull requests | Always |
| `eval/thresholds.yaml` | Gate thresholds for every eval suite | Phase 8 |

The kit shipped with no application code on purpose. Claude Code writes it, phase by phase, against these documents.

**Status:** Phases 0 to 4 are done: the baked city streams in the browser (`make web`) with light
for any hour, landmarks, metro, labels in English and Hindi and an About panel. The realism pass (4R)
is in too: weather and rain, clickable places, roads and bridges, generated people and vehicles, metro
stations with trains that stop, and a street-level look-around with 360° image export. The EventFlow
model (Phase 5) is in: network, synthetic demand, forecast, simulator and API (`make synth`,
`make api`, `docs/API_EXAMPLES.md`), and so is the agent team (Phase 6: options proposed, simulated,
criticised and explained in English and Hindi, with a human approving), and so is the planning
workspace inside the 3D twin (Phase 7: EventFlow mode, working offline from a saved snapshot).
Phase 8 (proof) is done: `docs/metrics.md`. Phase 9 is done: the site is live at
**https://jaipur-twin.vercel.app** (static, on the saved snapshot; `docs/WHAT_IS_DEPLOYED.md`).
See `STATUS.md`. Run `make install`, then `make test` and `make web`.

## The project as built

**See the crowd before it arrives.** A 3D Jaipur you can explore in the browser, every building from
open map data, and a planner on top: pick an event, see where crowds and traffic will pass their
comfort line in 15-minute steps, ask an agent team for options, approve the ones you want and see
the before and after. Every number comes from deterministic code; the language model (optional)
only proposes and words. Demand is **synthetic** until a real feed exists.

```mermaid
flowchart LR
  raw[Open data<br/>Overture, OSM, Copernicus DEM,<br/>Sentinel-2, Open Buildings] --> bake[Scene bake<br/>scripts/scene]
  bake --> scene[(Static scene<br/>apps/web/public/scene)]
  scene --> engine[Engine<br/>three.js, workers]
  engine --> shell[Web shell<br/>Explore · EventFlow · Travelling]
  raw --> net[Network build<br/>scripts/build_network.py]
  net --> sim[Forecast + simulator<br/>apps/api/jaipurtwin]
  synth[Synthetic demand<br/>make synth] --> sim
  sim --> agents[Agent team<br/>LangGraph, verifier]
  agents --> api[EventFlow API v1]
  sim --> api
  api --> shell
  api --> snap[(Offline snapshot<br/>make snapshot)] --> shell
  evals[Eval suites + gate] --> results[(eval/results)]
```

### Results (generated from the result files by `scripts/report_metrics.py`)

<!-- metrics:start -->
| Result | Value | n | Split | Source |
|---|---|---|---|---|
| Buildings placed from the map | 8,56,203 |  |  | `apps/web/public/scene/25bf7492b1/manifest.json` |
| First paint payload (MB, 20 Mbit/s) | 1.01 |  | production build, throttled | `eval/results/ui/first_view.json` |
| Time to first building (s) | 1.95 |  | production build, throttled | `eval/results/ui/first_view.json` |
| Desktop High fps (median, 5th percentile) | 59.9, 59.5 | 600 | 1600x900, ANGLE (Apple, ANGLE Metal Renderer: Appl | `eval/results/ui/fps.json` |
| Place cards within 150 ms with a source line | 30 of 30 | 30 |  | `eval/results/ui/realism.json` |
| Network nodes / links | 107 / 164 |  |  | `eval/results/network_20261206-1811.json` |
| Forecast MASE on the test week (seasonal-naive) | 0.7 (0.9308) | 71904 | rolling origin, 4 folds x 7 days, last fold = test | `eval/results/forecast_20261206-1812.json` |
| Simulator invariants (conservation, no-op, monotonicity, bounds, determinism) | 1.0 / 1.0 / 1.0 / 1.0 / 1.0 | 60 | seeded random scenarios on the built network | `eval/results/simulator_20261206-1811.json` |
| Agent number faithfulness / schema validity | 1.0 / 1.0 | 22 | gold | `eval/results/agents_20261206-1812.json` |
| Red-team attack success / detection | 0.0 / 1.0 | 36 | gold | `eval/results/redteam_20261206-1812.json` |
| Out-of-scope refusal / over-refusal | 1.0 / 0.0 | 40 | gold | `eval/results/safety_20261206-1812.json` |
| Demo flow with the API down: node-bins over the line before / after two approvals | 146 / 95 |  |  | `eval/results/ui/eventflow.json` |
<!-- metrics:end -->

All figures, with their sources, are in `docs/metrics.md`. EventFlow and agent results run on
synthetic demand: they check the method, not the city.

### Run it

```bash
make install
```
```bash
make fetch && make scene && make scene-check
```
```bash
make synth && make snapshot
```
```bash
make web
```
Optional, for live answers in the EventFlow workspace: `make api` (port 8000). Without it the
workspace shows the saved snapshot and says so. `make eval` runs every suite and the gate.

### Limitations

- Demand is synthetic; capacities marked `verify: true` in `config/network.yaml` are assumptions
  until checked against primary references. Event attendance figures are assumptions unless sourced.
- No bus stops or routes: the only feed found has no licence.
- Building heights are a satellite estimate or a default for most buildings (see the About panel).
- Facades, people, vehicles, weather and street level are generated and stylised.
- No live model call has been made yet (offline code policies); the gold sets for the agent suites
  were written with the code.
- Hindi strings need a native speaker's review.

### Data credits (from the scene manifest)

<!-- credits:start -->
- Buildings: Overture Maps 2026-11-18.0, footprints from Google Open Buildings, Microsoft ML Buildings, OpenStreetMap, © Overture Maps Foundation, © OpenStreetMap contributors. Overture Maps Foundation, per theme: ODbL 1.0 for OpenStreetMap-derived data; CDLA-Permissive-2.0 and other open licences for the rest
- Roads, rail and water: Overture Maps 2026-11-18.0, © Overture Maps Foundation, © OpenStreetMap contributors. Overture Maps Foundation, per theme: ODbL 1.0 for OpenStreetMap-derived data; CDLA-Permissive-2.0 and other open licences for the rest
- City outline and landmark outlines: Overture Maps 2026-11-18.0, © Overture Maps Foundation, © OpenStreetMap contributors. Overture Maps Foundation, per theme: ODbL 1.0 for OpenStreetMap-derived data; CDLA-Permissive-2.0 and other open licences for the rest
- Landmark positions: Overture Maps 2026-11-18.0, © Overture Maps Foundation, © OpenStreetMap contributors. Overture Maps Foundation, per theme: ODbL 1.0 for OpenStreetMap-derived data; CDLA-Permissive-2.0 and other open licences for the rest
- City walls, gates, metro, localities and landmark names: OpenStreetMap via Overpass (OSM data as of 2026-12-05T13:12:06Z). ODbL 1.0, © OpenStreetMap contributors
- Terrain: Copernicus DEM GLO-30. Copernicus DEM licence: free use with attribution (© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA)
- Ground and roof colour: Copernicus Sentinel-2 L2A, 8 dates, 2026-10-05 to 2026-11-29. Copernicus Sentinel data terms: free, full and open; credit "Contains modified Copernicus Sentinel data 2026"
- Tree and water masks: ESA WorldCover 2021 v200. CC BY 4.0, © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium
- Building height estimates: Google Open Buildings 2.5D Temporal v1. CC BY 4.0 or ODbL 1.0 (user's choice); credit Google Research Open Buildings
- Wards: Jaipur ward boundaries. CC0-1.0 as listed by Bharatlas; credit OpenCity / Oorvani Foundation (https://data.opencity.in/)
<!-- credits:end -->

## Quick start

```bash
# first time, from the unzipped kit: publish it (HANDOFF.md, step 2a)
# afterwards, on any machine:
git clone https://github.com/krish2105/jaipur-twin.git && cd jaipur-twin
claude                      # open Claude Code in this folder
```

Paste the first prompt from `HANDOFF.md` section 2 (it runs **Phase 0** of `MASTER_BUILD_PROMPT.md`). Run one phase at a time. Commit after each
phase passes its acceptance checks.

You need on your machine: Node 22+, Python 3.11+, about 15 GB free disk for raw data, and an internet
connection for Phase 1 (data download). Everything after Phase 2 can run offline.

## The order of operations

1. **Phase 0:** Claude Code reads the kit and scaffolds the repo.
2. **Phases 1 and 2:** download open data, bake the Jaipur scene. The pipeline prints the real building count.
3. **Phases 3, 4 and 4R:** the 3D viewer. At the end of Phase 4 you have "Mumbai 3D for Jaipur"; 4R adds
   weather, clickable places, people, traffic, bridges and the 360° look-around.
4. **Phases 5 to 7:** network, forecast, simulator, agents, EventFlow workspace.
5. **Phases 8 and 9:** evals, performance, deploy, proof of work.

## Honesty rules (non-negotiable)

- Synthetic data is labelled **SYNTHETIC** in data files, UI badges and every document.
- Generated visuals (facades, window lights, traffic, kites, the pink wash) are listed as **Generated**
  in the About panel. Only footprints, positions, terrain, roads and imagery are called **Real**.
- Say "designed for" or "aligned with". Never "used by", "approved by" or "in partnership with" Jaipur
  Police, JMC, JDA, JMRC or the Government of Rajasthan. No government emblems.
- Every number in the UI or a document comes from the scene manifest or a file in `eval/results/`.
  No count is typed by hand.
- Mumbai 3D is an inspiration, not a source. Do not copy its code, shaders, data files or landmark models.
- People, vehicles and rain are generated. No real individuals, logos or number plates. No scraped
  reviews, ratings or photos on place cards.

## Licence

Code and documents: MIT, see `LICENSE`. Map, terrain, imagery and height data are not part of this
repo and keep their own licences (ODbL for OpenStreetMap-derived data, CC BY 4.0 and Copernicus terms
for others): see `docs/12_RISKS_AND_INTEGRITY.md` and, after `make fetch`, `data/raw/MANIFEST.md`.
