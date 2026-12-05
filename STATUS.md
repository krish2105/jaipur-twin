# STATUS

Last updated: 5 December 2026 (Phase 1 finished).
Update this file at the end of every working session.

## Summary
**Phases 0 and 1 are done.** All raw data is downloaded on the owner's machine and the Phase 1
acceptance checks pass. The repo is on GitHub at `github.com/krish2105/jaipur-twin`.
Next: Phase 2 (bake the scene).

**Jaipur building count inside DETAIL (36 x 36 km): 8,56,246** (856,246), from Overture release
2026-11-18.0 (source: `eval/results/scene_inventory_20261205-1815.json`). This counts raw
footprints. Phase 2 cleans them, so the manifest's total will differ and is the one the UI shows.

## Build status
| # | Phase | Outcome | Status |
|---|---|---|---|
| — | Publish the public repo | `github.com/krish2105/jaipur-twin` | **Done** (5 Dec 2026) |
| 0 | Orient and scaffold | Repo skeleton, Makefile, CI, blank page with wordmark | **Done** |
| 1 | Fetch open data | `data/raw/` + manifest; **real building count for Jaipur** | **Done** (5 Dec 2026) |
| 2 | Bake the scene | Chunks, rasters, manifest under `apps/web/public/scene/<hash>/` | Not started |
| 3 | Viewer core | Streaming city at 60 fps desktop, 30 fps phone | Not started |
| 4 | Look, light, Jaipur character | Public-quality 3D Jaipur with About panel | Not started |
| 4R | Realism pass | Weather and rain, clickable places, people, vehicles, buses, bridges, look-around | Not started |
| 5 | Network, forecast, simulator | API with tested invariants | Not started |
| 6 | Agent team | Verified plans, red-team and safety gates | Not started |
| 7 | EventFlow workspace | Full demo flow, offline | Not started |
| 8 | Proof | `docs/metrics.md`, gate passing | Not started |
| 9 | Deploy | Public URL | Not started |

## Phase 1 in detail
Code: `scripts/scene/` (see its README), run by `make fetch`. Decisions #29-#36 and #38-#39 in
`docs/14`. Raw data (1.4 GB) lives in `data/raw/` on the machine that fetched it and is **never in
the repo**, apart from `MANIFEST.md`. A clone on another machine downloads everything.

### Acceptance
| Check | Result |
|---|---|
| `make fetch` is re-runnable and skips files already present | **Pass.** A second run printed 39 `skip` lines and no `done` line |
| `MANIFEST.md` lists every file | **Pass.** 39 data files and 4 supporting files, 43 on disk (the per-file records in `_records/` are the manifest's own input) |
| Inventory has no missing inputs and is saved | **Pass.** `eval/results/scene_inventory_20261205-1815.json`, `missing_inputs: []` |
| `make test`, `make lint` | Pass |

Extra checks, run once and not part of the test suite: every raw file opens and reads to the end; a
count by bounding-box centre without the local grid gives 856,474 buildings (0.03 % from the
inventory) and the same 198 with a height or floor count; no duplicate building ids.

### What the data shows (source: the inventory file above)
| Measure, inside DETAIL | Value |
|---|---|
| Buildings | 856,246 |
| Primary source of the footprint | Google Open Buildings 679,465; Microsoft ML Buildings 131,933; OpenStreetMap 44,848 |
| With a mapped height | 31 |
| With a floor count | 194 |
| With either | 198 (0.023 %) |
| Roads | 16,011.59 km, of which residential 10,849.73, tertiary 1,747.35, service 1,236.73, unknown class 794.09, motorway to tertiary together 2,549.04 |
| Named localities | 374, of which 95 have a Hindi name |
| Ward polygons | 150, none invalid, 278.53 sq km |
| Places | 73,682, of which 31,230 with confidence 0.6 or more |
| Metro track | 26.3 km operational, 15.45 km under construction, 14.33 km proposed |

- **Almost no building has a mapped height.** The height ladder in Phase 2 will rest on the
  satellite estimate and the default. How many footprints the satellite raster can serve is not yet
  measured. Report that split plainly.
- Road lengths count each mapped line, so a dual carriageway counts twice.
- **The ward file is the pre-merger Greater Jaipur corporation only.** The seeds for Hawa Mahal,
  City Palace and Badi Chaupar fall in no ward. **The Wards layer will have a hole over the Walled
  City** unless a file for the former Heritage corporation is found. Label the layer "Greater Jaipur
  wards, pre-merger" until then.
- **Orange Line geometry is partly mapped.** The 15.45 km tagged under construction includes a Pink
  Line extension way. Draw only what is mapped, labelled.
- City walls: 53 ways, 27.25 km. City gates: 22, but **only 5 carry a name** (Ajmeri Gate, Bhairav
  Gate, Chand Pol, Man Gate, Suraj Pol). Risk for Phase 2: `must` landmarks such as Sanganeri Gate
  and Tripolia Gate may not snap from this layer and will need another named feature.
- Metro station names in OpenStreetMap are uneven (for example "Manasarovar" and "Mansarovar Metro
  Station" both appear). Check them against the operator's list before labelling.
- Imagery: eight Sentinel-2 dates, 5 Oct to 29 Nov 2026, each with no missing pixels in either box.

## Earlier work
| Item | Where | Notes |
|---|---|---|
| Research, requirements, specs, risks, roadmap, government brief | `docs/00`–`docs/17`, `docs/SOURCES.md` | Planning kit |
| Configs with sources and verify flags | `config/` | One cross-reference does not resolve: "Proposed changes" 1 |
| Phased build prompt | `MASTER_BUILD_PROMPT.md` | Phases 0–9 plus 4R |
| Phase 0 scaffold | `apps/web`, `packages/engine`, `apps/api/jaipurtwin`, `eval/`, `tests/`, `Makefile`, `tasks.py`, CI | Blank page with the wordmark, `/healthz`, typed engine interface, stub targets |

`make scene`, `scene-check`, `synth`, `eval`, `eval-fast`, `ui-test` and `snapshot` still print
"not implemented" and exit 3. `python -m eval.gate` fails by design until the suites exist.

## Proposed changes (not implemented: the owner decides)
1. **Zones that do not exist.** `config/interventions.yaml` lets `pedestrianise_zone` use
   `johari_axis` and `tripolia_axis`; `config/network.yaml` defines only `walled_city`. Define the
   two zones or drop them from the enum. `tests/test_config.py` holds an expected-failure test for it.
2. **Offline rule against its priority.** `CLAUDE.md` rule 1 says the City layer works offline after
   first load, but the service worker (N-12) is a SHOULD in Phase 9. Promote N-12 to MUST and build
   it in Phase 4, or soften rule 1.
3. **Phase 6 cannot pass its own gate as written.** Its prompt omits the `critic` suite that
   `eval/thresholds.yaml` requires. Add `critic` (and the advisory `incidents`).
4. **How the phone frame rate is measured.** Phase 3 accepts "30 fps on a mid-range phone" from an
   emulated phone on a desktop GPU; `docs/12` says a real phone. Name the device or the profile.
5. **Where baked scenes live.** `.gitignore` leaves `apps/web/public/scene/` undecided. Decide before
   Phase 2: ignore the directory and publish scenes from CI or a release, keeping `current.json`.
6. **Small wording fixes.** Rule 9 forbids committing anything in `data/raw/`, yet `MANIFEST.md`
   there is meant to be tracked; rule 10's field list lacks `is_synthetic`, which `docs/11` requires.
7. **Repo map.** Add `contract/`, `tests/`, `make install` and `make lint` to `CLAUDE.md`.
8. **Wards (new, from Phase 1).** Find boundaries for the former Heritage corporation, or relabel the
   Wards layer. `docs/03` D9 and `docs/06` section 5 assume one 150-ward file covers the city; the
   open file does not.
9. **Docs to correct (new).** `docs/03` D5 and `HANDOFF.md` say an Earth Engine project is needed; it
   is not. `docs/03` D9 points at OpenCity, which refuses automated downloads.

## Open questions for the owner
1. Both layers, or the 3D city only? (The kit assumes both; Phases 0–4R alone give the city.)
2. ~~Licence for the public repo?~~ Decided 5 Dec 2026: MIT (`LICENSE`, `docs/14` #37).
3. Is there an Indian entity or Rajasthan-based partner for the government route (`docs/17` section 6)?
4. Will anyone capture hero landmarks for L3 realism, and with whose permission?
5. Who is the native Hindi reviewer?

## Known unknowns (resolve during the build)
- Height-source split (Phase 2). The raw building count is known; the baked total is not.
- Real values for metro headway and train capacity, lane capacity, pedestrian thresholds
  (`config/network.yaml`). The metro GTFS now in `data/raw/gtfs/` is a first thing to check against.
- 2027 festival dates (`config/events.yaml` → `to_verify`).
- Which place categories exist in the Jaipur extract (`config/pois.yaml`): `place` is now fetched,
  categories not yet listed.
- Every landmark coordinate and every curated place name: seeds only until the map confirms them.
- No landmark has a sourced height yet (`curated_heights` is empty).

## Blockers
None.

Notes for the owner's machine:
- A global gitignore hides `data/raw/` completely, so `data/raw/.gitkeep` and `data/raw/MANIFEST.md`
  were added with `git add -f`.
- The CI workflow ran for the first time on the push of 5 Dec 2026: both jobs passed
  (Python lint and tests; TypeScript lint, tests and build).

## Session log
| Date | What happened |
|---|---|
| 2026-12-05 | Kit written; realism spec, government brief, handoff files and project skill added |
| 2026-12-05 | Phase 0: kit read in full; repo initialised and the kit committed; scaffold built; acceptance checks passed; seven plan changes proposed, none applied |
| 2026-12-05 | Phase 1 started: all fetch scripts, manifest and inventory written with tests; DEM, WorldCover, heights, OSM extras, wards and GTFS downloaded; Overture and Sentinel-2 unfinished. Stopped at the owner's request. Repo published to GitHub |
| 2026-12-05 | Phase 1 finished: Overture and Sentinel-2 downloaded (imagery now three dates at a time); manifest lists supporting files; acceptance checks passed; 856,246 buildings in DETAIL |
