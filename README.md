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
| `docs/15_DEPLOY.md` | Cloudflare static deploy, optional API deploy, cache rules | Phase 9 |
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
Proof and deployment (Phases 8 and 9) are next. See `STATUS.md`. Run `make install`, then `make test` and `make web`.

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
