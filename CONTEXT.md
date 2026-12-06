# CONTEXT — read this first if you are new to the project

This file is for a person or an AI assistant (any account, any tool) picking up Jaipur Twin with no
memory of earlier conversations. It is self-contained. Everything else in the repo expands on it.

## What this is
**Jaipur Twin** is a browser-based 3D model of Jaipur, Rajasthan, built from open map data, with an
event crowd-and-mobility planner on top.

- **City layer:** every mapped building in a 36 × 36 km area, real terrain (the Aravalli ridges and
  forts), roads, landmarks, wards, metro, time of day, weather, clickable places, people, vehicles,
  a 360° look-around. A static site: no server.
- **EventFlow layer:** pick an event (a festival, a match, a procession), see a 15-minute forecast of
  where crowding and road pressure pass a comfort line, ask an agent team for three ranked plans,
  approve or reject, compare before and after. Numbers come from a tested simulator, never from a
  language model. A human approves everything.

## Where it comes from
Two reference projects, merged for Jaipur:
1. **Mumbai 3D** (`mumbai-3d.easemyhood.workers.dev`): someone else's city-scale three.js model.
   Studied from the outside for ideas only. **Its code and data must not be copied** (clean-room rule).
2. **EventFlow Twin** (`eventflow-twin.vercel.app`): the owner's team's Dubai Metro event-crowding
   prototype. Jaipur Twin follows its principles and document format.
Teardowns of both: `docs/00_RESEARCH_BRIEF.md`.

## Who
Owner: Krishna Mathur (GitHub `krish2105`). Based in Dubai; the subject is Jaipur.
The intended audience includes Rajasthan government bodies: see `docs/17_RAJASTHAN_GOV_BRIEF.md`,
especially its first section. The state already owns a survey-grade 3D model of Jaipur, so this
project is positioned as a crowd-rehearsal planner and a public open-data view, not as "the twin".

## State of the project
**Planning kit complete; Phases 0 to 4 done: data fetched, scene baked, and the 3D city streams in
the browser with sun and sky for any time of day, facades with lit windows, shadows, water, roads,
trees, traffic, the metro, walls, landmark models, labels in English and Hindi, and an About panel
read from the manifest. Phase 4R added weather and rain, clickable places, roads and bridges,
generated people and vehicles, metro stations with trains that stop, and the street-level
look-around. Phase 5 built the EventFlow model and API on synthetic demand and Phase 6 the agent
team (offline code policies by default), Phase 7 the planning workspace in the 3D twin, and
Phase 8 the proof (docs/metrics.md, accessibility). Deployment is prepared, not done. The
repo is public at `github.com/krish2105/jaipur-twin`.** See `STATUS.md`
for the checklist and `HANDOFF.md` for what to do next.

## How to work on it
1. Read `CLAUDE.md` (rules, stack, commands), then `STATUS.md`, then `HANDOFF.md`.
2. Build with `MASTER_BUILD_PROMPT.md`, one phase at a time. Each phase has acceptance checks.
3. Specifications are in `docs/` (numbered). Parameters are in `config/`. Do not hard-code what a
   config file already holds.
4. After each phase: update `STATUS.md`, append to `docs/14_DECISIONS.md`, commit.

## Rules that are easy to break (the full list is in CLAUDE.md)
1. **Real versus generated is always declared.** Footprints, terrain, roads, names are real.
   Facades, lights, rain, people, traffic are generated and listed as such in the About panel.
2. **Never invent a fact about Jaipur.** Dates, heights, capacities, counts need a `source_url`, or
   stay `null` with `verify: true`. Assumptions are marked `is_assumption: true`.
3. **Demand data is synthetic** and labelled SYNTHETIC everywhere. No open hourly ridership or
   footfall feed for Jaipur was found.
4. **No endorsement claims.** "Designed for", never "used by" or "approved by" any authority.
5. **No real people, logos, number plates, scraped reviews or photos** in generated content.
6. **Clean-room:** nothing fetched or copied from the Mumbai 3D site.
7. **Git commits carry no AI attribution.** No `Co-Authored-By` trailer, no "Generated with" line, no
   session link. Commits are authored as the repository owner. `.claude/settings.json` sets this for
   Claude Code; if you use another tool, follow the rule by hand.
8. **Nothing over 25 MiB** and no secrets in the repo.

## Things written from memory that must be verified before they are shown
- Landmark coordinates in `config/landmarks.yaml` (approximate seeds; the pipeline snaps them to the map).
- Place names in `config/pois.yaml` (matched against the map; unmatched names are dropped).
- Which ward delimitation the open ward file represents.
- Capacity thresholds in `config/network.yaml`.
- Every Hindi string (needs a native speaker).
- The building count: 856,246 raw footprints in the 36 x 36 km area (Phase 1 inventory); the baked
  scene holds 856,203 after cleaning. Show the manifest's number (`manifest.stats.total`).
- The open ward file covers only the former Greater Jaipur corporation, not the Walled City (found in Phase 1).
- The Walled City's own wall is barely mapped, so the scene has no Walled City outline (Phase 2),
  and the Walled City pink wash (Phase 4) shows nothing until an outline is sourced.
- About half the building heights are defaults (52.77 %) and most of the rest satellite estimates
  checked only on larger buildings: see `STATUS.md` (Phase 2).

## Map of the repo
```
CONTEXT.md  STATUS.md  HANDOFF.md     where things stand and what to do next
CLAUDE.md                             rules, stack, commands (Claude Code reads this automatically)
MASTER_BUILD_PROMPT.md                phased prompts with acceptance checks
docs/00 … 17, SOURCES.md              research, requirements, specs, risks, roadmap, government brief
config/*.yaml                         city extent, landmarks, places, events, network, interventions, agents, realism
eval/thresholds.yaml                  quality gate
.claude/settings.json                 no AI attribution on commits
.claude/skills/city-twin-realism/     project skill: the method for realism work
```

## If you only have five minutes
Read section 1 of `docs/17_RAJASTHAN_GOV_BRIEF.md`, the table in `STATUS.md`, and "Next action" in
`HANDOFF.md`.
