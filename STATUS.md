# STATUS

Last updated: 5 December 2026 (Phase 1 session, stopped part-way at the owner's request).
Update this file at the end of every working session.

## Summary
**Phase 0 is done. Phase 1 (fetch open data) is in progress: the scripts are written and tested, and
about half of the data has been downloaded.** The repo is on GitHub at
`github.com/krish2105/jaipur-twin`. Next: finish Phase 1 with `make fetch` (it resumes), then Phase 2.

The Jaipur building count is **still unknown**: the Overture building download was stopped before it
finished.

## Build status
| # | Phase | Outcome | Status |
|---|---|---|---|
| — | Publish the public repo | `github.com/krish2105/jaipur-twin` | **Done** (5 Dec 2026) |
| 0 | Orient and scaffold | Repo skeleton, Makefile, CI, blank page with wordmark | **Done** |
| 1 | Fetch open data | `data/raw/` + manifest; **real building count for Jaipur** | **In progress.** Details below |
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
Code: `scripts/scene/` (see its README), run by `make fetch`. Decisions #29–#36 in `docs/14`.
Raw data lives in `data/raw/` on the machine that fetched it and is **never in the repo**. A clone on
another machine starts with no data and downloads everything.

| Step | Dataset | State on the owner's machine |
|---|---|---|
| 1 | Overture Maps, release 2026-11-18.0 (pinned), REGION box | **Not finished.** Only `building_part` (8 rows) arrived. `building`, `segment`, `water`, `land_use`, `land_cover`, `division`, `division_area`, `division_boundary`, `place` remain. The download was slow on this connection |
| 2 | OpenStreetMap extras via Overpass, DETAIL box | Done: walls and gates, metro, localities, heritage and tourism names |
| 3 | Copernicus DEM GLO-30 | Done: 4 tiles |
| 3 | ESA WorldCover 2021 v200 | Done: clipped to REGION |
| 3 | Sentinel-2 L2A | **Not finished.** Eight dates are chosen and pinned in `data/raw/s2/selection.json` (5, 10, 20, 22 Oct; 4, 11, 24, 29 Nov 2026). No imagery downloaded yet |
| 3 | Open Buildings 2.5D Temporal 2023, `building_height` | Done: DETAIL at 4 m, from the public bucket. **No Earth Engine account needed** |
| 4 | Ward boundaries | Done: 150 polygons, via Bharatlas (OpenCity blocks automated downloads) |
| 4 | Bus GTFS (and metro GTFS) | Done. No licence stated: reference only, never redistributed |
| 5 | `data/raw/MANIFEST.md` | Written for the 14 files present. **Incomplete** until steps 1 and 3 finish |
| 6 | Inventory | **Partial:** `eval/results/scene_inventory_20261205-0722.json` lists `buildings`, `segments` and `places` as missing inputs |

### Phase 1 acceptance: not met yet
| Check | Result |
|---|---|
| `make fetch` is re-runnable and skips files already present | Built that way and unit-tested (record + file = skip). **A full second run has not been timed or observed** |
| `MANIFEST.md` complete | No. 14 of the expected files |
| Printed counts saved to `eval/results/scene_inventory_<ts>.json` | Partly. Building count, height share and road km are missing |
| `make test`, `make lint` | Pass |

### What the data already shows (source: `eval/results/scene_inventory_20261205-0722.json`)
- **The ward file is the pre-merger Greater Jaipur corporation only.** All 150 polygons are labelled
  "Greater Jaipur" and cover 278.53 sq km. The seeds for Hawa Mahal, City Palace and Badi Chaupar fall
  in no ward. **The Wards layer will have a hole over the Walled City** unless a file for the former
  Heritage corporation is found. Label the layer "Greater Jaipur wards, pre-merger" until then.
- **Orange Line geometry is partly mapped:** 15.45 km of track tagged under construction (this figure
  includes a Pink Line extension way) and 14.33 km tagged proposed. Draw only these, labelled.
- Pink Line: 26.3 km of operational track mapped (both directions counted).
- City walls: 53 ways, 27.25 km. City gates: 22, but **only 5 carry a name** (Ajmeri Gate, Bhairav
  Gate, Chand Pol, Man Gate, Suraj Pol). Risk for Phase 2: `must` landmarks such as Sanganeri Gate
  and Tripolia Gate may not snap from this layer and will need another named feature.
- Named localities inside DETAIL: 374, of which 95 have a Hindi name.
- Height raster: covers DETAIL fully (see `data/raw/MANIFEST.md` for its statistics).

### To finish Phase 1
1. `make install` (now installs the `scene` extra), then `make fetch`. It skips what is present and
   downloads the rest: the Overture themes and the eight Sentinel-2 mosaics.
2. Check the output: `MANIFEST.md` lists every file; the inventory has no missing inputs and prints
   the building count, the share with a mapped height or floor count, and road km by class.
3. Run `make fetch` once more and confirm every line says `skip`.
4. `git add -f data/raw/MANIFEST.md`, commit the new inventory file, update this file.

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
- Jaipur building count and height-source split (Phase 1 inventory, then Phase 2).
- Real values for metro headway and train capacity, lane capacity, pedestrian thresholds
  (`config/network.yaml`). The metro GTFS now in `data/raw/gtfs/` is a first thing to check against.
- 2027 festival dates (`config/events.yaml` → `to_verify`).
- Which place categories exist in the Jaipur extract (`config/pois.yaml`), once `place` is fetched.
- Every landmark coordinate and every curated place name: seeds only until the map confirms them.
- No landmark has a sourced height yet (`curated_heights` is empty).

## Blockers
None. Phase 1 needs only internet and disk space; no account or key.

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
