# STATUS

Last updated: 5 December 2026 (end of the Phase 0 session). Update this file at the end of every working session.

## Summary
**Phase 0 is done.** The repo is scaffolded and its acceptance checks passed on the owner's machine.
The repo exists locally (two commits, owner as the only author). **It is not on GitHub yet.**
Next: publish the repo (`HANDOFF.md` 2a), then Phase 1 (fetch open data).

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
| Configs with sources and verify flags | `config/` | YAML parses. One cross-reference does not resolve: see "Proposed changes" 1 |
| Phased build prompt | `MASTER_BUILD_PROMPT.md` | Phases 0–9 plus 4R |
| Project skill for realism work | `.claude/skills/city-twin-realism/SKILL.md` | |
| Repo settings: no AI attribution on commits | `.claude/settings.json`, `CLAUDE.md` | |
| **Phase 0: scaffold** | `apps/web`, `packages/engine`, `apps/api/jaipurtwin`, `scripts/scene`, `eval/`, `tests/`, `Makefile`, `tasks.py`, `.github/workflows/ci.yml` | Decisions #22–#28 in `docs/14` |

## Phase 0 acceptance (checked 5 Dec 2026)
| Check | Result |
|---|---|
| `make test` passes | Yes: pytest and both Vitest workspaces, exit 0. One test is an expected failure that tracks "Proposed changes" 1 |
| `make web` serves a blank page with the wordmark "JAIPUR जयपुर" | Yes: port 5173, checked in a browser at desktop and 375 px widths, Poppins loaded for both scripts, no console errors |
| Files read and verify / assumption fields listed | Yes, reported to the owner in the session |
| Also run | `make lint` (ruff, ESLint, `tsc`) and `make build` pass; `make api` answers `GET /healthz` |
| **Not checked** | The CI workflow has never run: there is no GitHub remote yet. Watch the first run after publishing |

What the scaffold is, honestly: a blank page, an API with one route, a typed engine interface with no
implementation, and stub targets. `make fetch`, `scene`, `scene-check`, `synth`, `eval`, `eval-fast`,
`ui-test` and `snapshot` print "not implemented" and exit 3. `python -m eval.gate` fails by design
until the suites exist.

## Remaining
| # | Phase | Outcome | Status |
|---|---|---|---|
| — | Publish the public repo | `github.com/krish2105/jaipur-twin` | **Owner to do** (`HANDOFF.md` 2a). Local repo is ready; nothing has been pushed |
| 0 | Orient and scaffold | Repo skeleton, Makefile, CI, blank page with wordmark | **Done** (CI not yet exercised) |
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

## Proposed changes (from Phase 0, not implemented: the owner decides)
1. **Zones that do not exist.** `config/interventions.yaml` lets `pedestrianise_zone` use
   `johari_axis` and `tripolia_axis`; `config/network.yaml` defines only `walled_city`. Define the
   two zones or drop them from the enum. `tests/test_config.py` holds an expected-failure test for it.
2. **Offline rule against its priority.** `CLAUDE.md` rule 1 says the City layer works offline after
   first load, but the service worker (N-12) is a SHOULD in Phase 9. Promote N-12 to MUST and build
   it in Phase 4, or soften rule 1.
3. **Phase 6 cannot pass its own gate as written.** Its prompt lists the suites agents, redteam,
   safety, orchestration and latency. `eval/thresholds.yaml` also requires `critic`. Add `critic`
   (and the advisory `incidents`) to the Phase 6 prompt.
4. **How the phone frame rate is measured.** Phase 3 accepts "30 fps on a mid-range phone" from the
   Playwright probe, which emulates a phone on a desktop GPU; `docs/12` says a real phone. Name the
   device or the throttling profile so the number means something.
5. **Where baked scenes live.** `.gitignore` leaves `apps/web/public/scene/` undecided. Tens of MB of
   binaries per bake will bloat git history: ignore the directory and publish scenes from CI or a
   release, keeping only `current.json` tracked. Decide before Phase 2.
6. **Small wording fixes.** Rule 9 forbids committing anything in `data/raw/`, yet `MANIFEST.md`
   there is meant to be tracked; rule 10's field list lacks `is_synthetic`, which `docs/11` requires.
7. **Repo map.** Add `contract/` (the OpenAPI file and generated TypeScript types named in `docs/02`)
   and the new `tests/` folder; add `make install` and `make lint` to the command list.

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
- Every landmark coordinate and every curated place name: seeds only until the map confirms them.
- No landmark has a sourced height yet (`curated_heights` is empty).

## Blockers
None for publishing. Phase 1 needs: internet access, about 15 GB disk, a Google Earth Engine project
id in `.env` (`EE_PROJECT`) for the height dataset. No `.env` exists yet: copy `.env.example`.

Note for this machine: a global gitignore hides `data/raw/` completely, so `data/raw/.gitkeep` was
added with `git add -f`, and `data/raw/MANIFEST.md` will need the same in Phase 1.

## Session log
| Date | What happened |
|---|---|
| 2026-12-05 | Kit written; realism spec, government brief, handoff files and project skill added. Repo not yet created |
| 2026-12-05 | Phase 0: kit read in full; repo initialised locally and the kit committed; scaffold built and committed; acceptance checks passed; seven plan changes proposed, none applied. Not pushed |
