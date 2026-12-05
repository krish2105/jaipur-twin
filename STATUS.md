# STATUS

Last updated: 5 December 2026. Update this file at the end of every working session.

## Summary
Planning kit complete. **Not yet on GitHub, no application code yet.**
Next: publish the repo (`HANDOFF.md` 2a), then Phase 0 (scaffold).

## Done
| Item | Where | Notes |
|---|---|---|
| Teardown of Mumbai 3D (features, data, formats, sizes) | `docs/00` section 1 | Inspected from the outside; nothing copied |
| Teardown of EventFlow Twin (repo + the live site's screens) | `docs/00` section 2 | |
| Jaipur research: wards, metro, traffic, events, tourism, data availability | `docs/00` section 4, `docs/06`, `docs/SOURCES.md` | Secondary sources marked |
| Rajasthan government research: existing 3D City, crowd-management need, policy hooks, route | `docs/17` | Read section 1 before any pitch |
| Product requirements and full feature list | `docs/01`, `docs/10` | |
| Architecture, scene pipeline, chunk format, rendering spec | `docs/02`, `docs/04`, `docs/05` | Clean-room design |
| Realism spec: weather, rain, places, people, vehicles, buses, metro, bridges, look-around | `docs/16`, `config/realism.yaml`, `config/pois.yaml` | |
| Modelling, agents, UI, evals, risks, roadmap, deploy | `docs/07`–`docs/15` | |
| Configs with sources and verify flags | `config/` | Validated: YAML parses, cross-references resolve |
| Phased build prompt | `MASTER_BUILD_PROMPT.md` | Phases 0–9 plus 4R |
| Project skill for realism work | `.claude/skills/city-twin-realism/SKILL.md` | |
| Repo settings: no AI attribution on commits | `.claude/settings.json`, `CLAUDE.md` | |

## Remaining
| # | Phase | Outcome | Status |
|---|---|---|---|
| — | Publish the public repo | `github.com/krish2105/jaipur-twin`, first commit by the owner | **Owner to do** (`HANDOFF.md` 2a). The session that wrote the kit could not create repositories |
| 0 | Orient and scaffold | Repo skeleton, Makefile, CI, blank page with wordmark | Not started |
| 1 | Fetch open data | `data/raw/` + manifest; **real building count for Jaipur** | Not started. Needs internet and an Earth Engine project |
| 2 | Bake the scene | Chunks, rasters, manifest under `apps/web/public/scene/<hash>/` | Not started |
| 3 | Viewer core | Streaming city at 60 fps desktop, 30 fps phone | Not started |
| 4 | Look, light, Jaipur character | Public-quality 3D Jaipur with About panel | Not started |
| 4R | Realism pass | Weather and rain, clickable places, people, vehicles, buses, bridges, look-around | Not started |
| 5 | Network, forecast, simulator | API with tested invariants | Not started |
| 6 | Agent team | Verified plans, red-team and safety gates | Not started |
| 7 | EventFlow workspace | Full demo flow, offline | Not started |
| 8 | Proof | `docs/metrics.md`, gate passing | Not started |
| 9 | Deploy | Public URL | Not started |

## Open questions for the owner
1. Both layers, or the 3D city only? (The kit assumes both; Phases 0–4R alone give the city.)
2. Licence for the public repo? None is set, which means all rights reserved.
3. Is there an Indian entity or Rajasthan-based partner for the government route (`docs/17` section 6)?
4. Will anyone capture hero landmarks for L3 realism, and with whose permission?
5. Who is the native Hindi reviewer?

## Known unknowns (resolve during the build)
- Jaipur building count and height-source split (Phase 1 and 2 print them).
- Whether the open ward file is pre- or post-merger (Phase 1).
- Whether Orange Line geometry is mapped (Phase 1).
- Real values for metro headway and train capacity, lane capacity, pedestrian thresholds (`config/network.yaml`).
- 2027 festival dates (`config/events.yaml` → `to_verify`).
- Which place categories exist in the Jaipur extract (`config/pois.yaml`).

## Blockers
None for Phase 0 beyond publishing the repo. Phase 1 needs: internet access, about 15 GB disk, a Google Earth Engine project
for the height dataset.

## Session log
| Date | What happened |
|---|---|
| 2026-12-05 | Kit written; realism spec, government brief, handoff files and project skill added. Repo not yet created |
