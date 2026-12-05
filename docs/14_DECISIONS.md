# 14 — Decision log

One short entry per non-trivial choice: what, why, what would change it. Newest at the bottom.
Entries 1–21 were made while writing this kit (5 Dec 2026). Append from 22.

**#1 One product, two layers.** City (static 3D) and EventFlow (planning) share one scene and one
engine. Why: the brief was "the same for Jaipur" for both references; the City layer is useful alone and
can ship first. Change if: the team only wants one of the two.

**#2 Pre-baked static scene, not live tiles.** Why: the reference shows a whole city in ~23 MB of
building data; no tile server, no API keys, offline-capable, cacheable forever. Change if: the city
must update daily.

**#3 Overture Maps as the base, not raw OSM.** Why: it merges OpenStreetMap with machine-derived
footprints, which matters where Jaipur is thinly mapped; one download path; versioned releases.
OSM extras via Overpass only for tags Overture does not carry (city walls, gates, `name:hi`).

**#4 Height ladder with a published split.** curated → mapped → satellite → default. Why: honest and
proven by the reference. Jaipur is low-rise, so the satellite estimate's ceiling (about 100 m) matters
for very few buildings.

**#5 Extent 36 × 36 km detail, 108 × 108 km region, origin 26.90 N 75.80 E.** Why: covers Amer and
Kukas to Sitapura, both industrial edges, and divides evenly into 4 km chunks and 12 km raster tiles.
Change in `config/city.yaml` only.

**#6 Own chunk format (JTC1).** Structure-of-arrays, decimetre quantisation, varint deltas, 16 tiles
per 4 km chunk, transfer compression by the host. Why: target 25–40 bytes per building; the client can
decode a tile without touching the rest. Change if: measured size or decode time misses budget.

**#7 Elevation packed in two 8-bit channels.** Why: browsers do not reliably expose 16-bit PNG data.

**#8 three.js with WebGLRenderer, not WebGPURenderer, for the first release.** Why: widest device
support; a May 2026 forum measurement found WebGPURenderer slower on the CPU for many-mesh scenes.
Pin the latest stable three.js at scaffold time and record the version here. Change if: a measured
test on our scene shows WebGPU ahead on the target phone.

**#9 Framework-free engine, React shell.** Why: the render loop must not pass through React; the shell
needs components, i18n and a workspace.

**#10 Vite, not Next.js.** Why: the site is static and client-rendered; no server rendering is needed.
The reference twin used Next.js; that is fine too. Change if: the team prefers to stay on its
existing Next.js setup.

**#11 Streets-first network model.** Why: Jaipur's event crowding is in bazaars, at gates and on roads;
the metro is one line. Nodes include gates, chaupars and bazaar segments with pedestrian level of
service, alongside metro stations and road links.

**#12 Synthetic demand, labelled, calibrated only to sourced totals.** Why: no open hourly data was
found. Honest by construction.

**#13 Hindi as the second language.** Devanagari, left to right, Poppins for the wordmark (one family
covers Latin and Devanagari), IBM Plex Sans + IBM Plex Sans Devanagari for body.

**#14 Sun date 14 January.** Why: Makar Sankranti, clear winter light, and Day 1 of JLF 2027. The
reference also fixes one date (15 January). A date picker is a later feature.

**#15 Realism ladder: L2 everywhere, L3 only at hero spots.** Why: open data has no facades or street
furniture, so photoreal street level is not achievable without captures. Promise what can be delivered.

**#16 Places from Overture, not from commercial map services.** Why: open licence, bakeable, offline.
Cost: errors and gaps, handled with a confidence filter and a source line on every card.

**#17 People and vehicles are generated.** No real individuals, logos or number plates. Vertex-animation
textures and instancing, impostors at distance. Why: privacy, performance, honesty.

**#18 Weather is one global parameter set.** Sun, sky, fog, wetness, rain. The same switch drives the
EventFlow rain what-if. Why: one source of truth for what is seen and what is computed.

**#19 Position against the state's existing 3D City.** Jaipur Twin is pitched as a crowd-rehearsal
planner and a public open-data view, not as "the digital twin of Jaipur" (docs/17).

**#20 No AI attribution in git history.** Owner's instruction. `.claude/settings.json` sets
`attribution.commit` and `attribution.pr` to empty strings and `attribution.sessionUrl` to false.

**#21 Public repo, no licence yet.** Owner to choose. Until then the repo is readable, not reusable.

---
<!-- Append new decisions below as "#22 ..." -->

Entries 22–28 were made in Phase 0 (5 Dec 2026).

**#22 three.js pinned to 0.187.0 (r187).** The latest stable release on npm on 5 Dec 2026
(`npm view three version`); docs/00 saw r186 in September. Exact version, no range, with
`@types/three` at the same release; an engine test fails if the pin and the installed release differ.
Change by: editing `packages/engine/package.json` on purpose, never by a lockfile drift.

**#23 TypeScript 6.0.3, not 7.0.2.** Why: `typescript-eslint` 8.74 supports TypeScript below 6.1, so
7.x would leave the repo without type-aware lint. Change when: the lint tooling supports 7.
Rest of the web toolchain as resolved that day: Vite 8.4.1, React 19.3.1, Vitest 5.1.2, ESLint 10.16.0.

**#24 `make` delegates to `tasks.py`.** One list of targets for macOS, Linux and Windows; a test keeps
the Makefile and `tasks.py` in step. A target that is not built yet prints "not implemented" with its
phase and exits 3. Why: a check that did nothing must not look like a pass (`make scene && deploy`
stays safe).

**#25 Python with uv and a committed `uv.lock`; floor 3.11.** Only the packages Phase 0 imports are
declared (FastAPI, Pydantic, PyYAML, Uvicorn; dev: pytest, ruff, httpx2). Each later phase adds its own
extra (`scene`, `model`, `agents`) when it first installs and tests those packages. Why: no untested
pins. CI runs on 3.11; the local `.venv` here is 3.12.

**#26 The engine is consumed as TypeScript source.** `packages/engine` exports `src/index.ts` through
the npm workspace and Vite bundles it; no separate engine build. Change if: the engine is ever
published or build times suffer.

**#27 The eval gate cannot pass yet.** `python -m eval.gate` reports missing results for required
suites and exits 1; threshold comparison arrives with the suites (Phases 2, 5, 6, 8). Why: the same
reason as #24.

**#28 The repo was initialised inside the kit folder by the Phase 0 session.** First commit is the
untouched kit, second is the scaffold, both under the owner's git identity, no trailers. Not pushed:
creating the public GitHub repo stays with the owner (HANDOFF 2a).

Entries 29–36 were made in Phase 1 (5 Dec 2026).

**#29 Building heights come from the dataset's public bucket, not Earth Engine.** Open Buildings 2.5D
Temporal is published as GeoTIFF tiles in `gs://open-buildings-temporal-data/v1/`, readable without an
account. `fetch_ob25d.py` reads each tile's own 4 m overview (the dataset's effective resolution) for
DETAIL. Why: no credentials, nothing for the owner to set up, `make fetch` runs unattended.
`EE_PROJECT` is no longer needed. Change if: the bucket is withdrawn (then add the Earth Engine path).

**#30 Clip on the server side where the format allows it.** WorldCover, Sentinel-2 and the height tiles
are cloud-optimised, so only the pixels inside REGION or DETAIL are read. The DEM is taken as four
whole tiles. Why: a slow link, and politeness to open-data hosts.

**#31 Sentinel-2: store one mosaic per date, take the median in Phase 2.** Bands B04, B03, B02 plus
the scene classification; DETAIL at 10 m, REGION at 40 m from the overviews. Date rule: the newest
October–December season with at least `scenes_min` dates whose scenes cover DETAIL and REGION
completely with every tile under `max_cloud_cover_pct`; ranked by the cloudiest tile, newest first on
ties, capped at `scenes_max`. The choice is pinned in `data/raw/s2/selection.json`.

**#32 The Overture release is pinned at first fetch** in `data/raw/overture/RELEASE`. Why: a re-run must
skip what is present, not chase a newer release halfway through. `--refresh` resolves the latest again.

**#33 Wards come from Bharatlas, not OpenCity directly.** OpenCity answers automated clients with 403
and that is not worked around. Bharatlas republishes the same file, lists it as CC0 and welcomes
automated use. The record keeps the upstream link.

**#34 Overpass with fallback endpoints.** `OVERPASS_URL` first, then two public mirrors, one query per
layer with a pause. Each record names the endpoint that answered and the OSM data timestamp, because
mirrors can lag.

**#35 The Jaipur Metro GTFS is fetched beside the bus GTFS.** Same repository, same handling: no
licence stated, reference only, never redistributed. Why: it is a source to check the assumed metro
headway and service hours against (`config/network.yaml`).

**#36 `make fetch` reports a failed source and carries on.** Exit status 1 if any step failed; the
manifest and inventory are still written for what arrived, and the inventory names missing inputs.

**#37 MIT licence (owner's choice, 5 Dec 2026).** Replaces #21. Covers this project's code and
documents. It does not relicense third-party data: OpenStreetMap and Overture stay ODbL and their
own terms, and credits follow `docs/12`. Baked scene files derived from ODbL data carry ODbL duties
whatever the code licence says: settle how scenes are published before Phase 2 ships one.

Entries 38-39 were made while finishing Phase 1 (5 Dec 2026).

**#38 Sentinel-2 dates are fetched three at a time.** Why: one date at a time took about 10 minutes
on this connection (file times 16:01 to 16:11); with three workers the last six dates took about 26
minutes. A single observation, not a benchmark. A failed date is raised after the others finish.
Change if: the host starts refusing parallel reads.

**#39 `MANIFEST.md` lists supporting files in a second table.** The release pin, the imagery
selection, the ward layer record and the GTFS publisher's README have no data record, and Phase 1
asks for every file. Any file with neither a record nor a known purpose is listed as unexpected, so
a stray download is visible. The per-file records in `_records/` are the manifest's input and are
not listed.
