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

Entries 40-50 were made in Phase 2 (5 Dec 2026).

**#40 Baked scenes stay out of git (owner's choice).** `apps/web/public/scene/` and the contact
sheets in `eval/results/scene/` are ignored. A scene is baked on the machine that holds `data/raw/`
and goes to the host at deploy (Phase 9). Why: about 46 MiB per bake, a new folder each time, and
files derived from ODbL data would be published by a public repo. The `scene_<ts>.json` results
file is committed. Change if: a clone must open the city without fetching and baking.

**#41 JTC1 details left open by docs/04 are fixed in `scripts/scene/jtc1.py`.** The header's
reserved u16 holds the planar quantum in centimetres; vertices are scene-axis offsets (x, z) from
the tile's south-west corner; tile `t = ty * 4 + tx`; road flags add bit 4 "optional" (service,
track: the Lite tier may skip them, written last in each tile) and bit 5 "under construction".
Written into docs/04 section 6 for the Phase 3 decoder.

**#42 `far.bin` holds 9 x 9 tiles of 4 km at a 0.5 m quantum, not one 36 km tile.** One tile does
not fit the i16 first vertex; per-chunk tiles also let the browser drop a far tile once its chunk
has loaded.

**#43 Landmark snapping: exact names, outline first, own name before aliases.** A Phase 2 Overpass
query fetches the features that carry a landmark's name, with outlines (`osm/landmark_features`,
refetched when the name list changes). Transit stops named after a place never count; gates snap
to mapped city gates; only building-like kinds borrow the building under a point. A name list may
gain the spelling the map uses, with the evidence in a comment: Jaigarh Fort is "Jaighar Fort" in
OpenStreetMap (node 542960968). Seeds were not moved.

**#44 No Walled City outline: not drawn by hand.** The open map holds only short pieces of the old
city wall and no Walled City area (checked with an Overpass area query on 5 Dec 2026). The polygon
is `null`, no building carries the Walled City flag, and the manifest says so. The derivation from
the wall stays in the code. Change if: the wall is mapped in OpenStreetMap or an outline with a
licence and a source is found.

**#45 (replaced by #51) The satellite height rule is kept as specified, though it leaves most
buildings at a default.** Inset 2 m and at least 4 pixels of 4 m reject 79 % of Jaipur's footprints (median
58.7 m2) for too few pixels. Measured alternatives are in STATUS.md; the thresholds are in
`config/city.yaml` and the owner decides.

**#46 Road widths for the classes in the extract.** `config/city.yaml` gains default widths for
unclassified, unknown, track, footway, path, steps, cycleway and rail (assumptions), and
`optional_classes: [service, track]`.

**#47 The eval gate compares thresholds.** A true/false threshold must match exactly; a name with
"max" is an upper bound; any other number is a lower bound; a missing metric fails. The gate still
fails overall while later suites have no results.

**#48 Pillow 13.0.0 and mapbox-earcut 2.1.0 join the `scene` extra; no SciPy.** Pillow writes the
PNG and JPEG files; earcut checks that every footprint triangulates. The 3 x 3 median and the AO
are plain NumPy.

**#49 Imagery: median of clear pixels, one stretch.** Sentinel-2 scene classes 0, 1, 3, 8, 9 and
10 (no data, defective, cloud shadow, cloud, cirrus) are left out of the per-pixel median. One
stretch for DETAIL and REGION: black and white points at the 0.5th and 99.5th percentiles of the
DETAIL median, the sRGB curve, saturation x 1.15. The values go into `manifest.sat.stretch`.

**#50 A "heritage" building class from landmarks.** Buildings at least half inside the outline of
a monument, fort or gate landmark get the heritage class; Overture has no class for them.

Entry 51 was made after Phase 2, when the owner asked to finish the open items (5 Dec 2026).

**#51 Satellite heights: shrink the footprint by 1 m and need 2 pixels (was 2 m and 4).** Measured
on the bake's own data (`eval/results/height_rule_20261205-1901.json`): against the buildings with
a mapped height or floor count, the error barely moves (median absolute error 3.26 m against
3.17 m, mean 4.39 m against 4.56 m; the default heights score 4.20 m and 11.58 m on the same set);
on buildings both rules accept, the estimate moves by 0.1 m at the median and 0.56 m at the 90th
percentile; satellite coverage rises from 19.7 % to 47.2 %. The reference set is small (168
buildings) and leans to larger buildings, so small houses remain the least checked. The looser
settings (no shrink, one pixel) gain more coverage but drift further; kept as the next option.

Entries 52-60 were made in Phase 3 (5 Dec 2026).

**#52 Phase 3 packages, each released at least three weeks earlier:** earcut 3.2.4 (engine, roofs),
zustand 5.1.0 (shell state), @playwright/test 1.65.1 (probe). three.js stays at 0.187.0, still the
latest release. The probe drives the Chrome installed on the machine (`channel: 'chrome'`), so no
browser is downloaded and frame rates come from the real GPU.

**#53 Terrain heights are read in the vertex shader.** The 20 m height raster is a float texture;
three shared grid geometries (20, 40 and 80 m, with skirts) serve all 81 patches, chosen per patch
by distance. The region ring is one 240 m mesh with a hole over DETAIL, sunk 1.5 m. The renderer
uses a reversed depth buffer, so one camera spans 1 m to 220 km without depth fighting.

**#54 Building memory budgets per tier live in config/city.yaml** (`quality_tiers.*.buildings_mb`:
80, 120, 180, 260, 340 MB), chosen to keep the docs/05 section 15 totals. The bake copies
`quality_tiers` and `budgets` into the manifest; the engine reads them there.

**#55 The far skyline hides itself tile by tile.** A 36 x 36 texture marks the tiles whose real
buildings are on the GPU; the far material discards fragments over them. No double buildings once a
tile has loaded, and no hole while it loads.

**#56 What the Auto governor measures.** GPU time from EXT_disjoint_timer_query_webgl2 when the
browser offers it, else main-thread render time; a frame interval over 22 ms always counts as slow.
Plain frame intervals cannot be used for stepping up: vsync holds them at 16.7 ms.

**#57 Deep links: `#lat,lon,eye,bearing,pitch`.** lat/lon is the ground point at the screen
centre, eye the camera's height above that point in metres. Time and layers join in Phase 4.

**#58 Shaders compile as GLSL ES 3.00 through ShaderMaterial without `glslVersion: GLSL3`.** With
that flag three.js r187 does not declare the fragment output; without it the shaders still get
`#version 300 es`, `texelFetch` and integer maths.

**#59 Cross-language fixtures.** `python -m scripts.scene.write_jtc1_fixture` writes a chunk file and
the grid polynomial with exactly projected points into `packages/engine/src/__fixtures__/`; the
TypeScript decoder and grid maths are tested against them.

**#60 The phone figure is an emulation.** The probe runs a 390 x 844 touch viewport with the CPU
slowed 4x on this Mac's GPU. It is not a mid-range phone, and every report says so (STATUS proposed
change 4 stays open).

## Phase 4 (6 Dec 2026)

**#61 Terrain arrives in two steps; height, masks and AO are tiled per chunk.** The first view
cost 5.07 MB before the first frame on a production build at 20 Mbit/s (the whole 20 m height
raster and the region rasters loaded first). Now the first paint takes `height_lo.png` (DETAIL at
80 m, 0.2 MB), `sat_lo.jpg` and `far.bin`; the 20 m heights (`h_{cx}_{cy}.png`), masks and AO
come one 4 km chunk at a time near the camera, nearest first; the region rasters load after the
first view. AO moved from 6 m to 8 m so a 4 km tile is a whole number of pixels; the region
height from 80 m to 240 m, the spacing of its mesh. Re-encoding the old raster could not reach the
budget (lossless WebP 1.57 MB, a 0.5 m step 1.18 MB).

**#62 The "first view" budget is the first paint.** docs/05 section 15 says "app + manifest +
first paint data": measured to the first frame that draws terrain and the far skyline. The
Walled City view fully loaded is the separate 12 MB budget, now in `eval/thresholds.yaml`. Both
are measured on the production build behind a 20 Mbit/s, 40 ms link with gzip for `.js`, `.css`,
`.json` and `.bin` (`apps/web/scripts/serve.mjs`, docs/15 section 1), cold cache.

**#63 Until the first building is on screen, at most two chunk files are in flight.** On a slow
link four parallel requests share the line and all finish late; two gets the nearest chunk in
first. Four again afterwards.

**#64 One light model for every material, driven by the sun.** The NOAA solar equations give the
sun for the manifest's date and the slider's IST time; sunrise, sunset and solar noon match the
published almanac for Jaipur within 3 minutes on three dates (`config/city.yaml sun.almanac`,
timeanddate.com, tested). Sky, haze, sun colour, ambient and exposure are keyframed by sun
elevation (`look.ts`). Haze is integrated along each view ray with height, in every material.
ACES tone mapping is applied in every material on every tier (it costs nothing there); at
night on High and Ultra the scene renders to a half-float target for bloom and is tone-mapped
once in the output pass.

**#65 The time slider changes the hour, not the date.** The sun date stays the manifest's
`sun_date` (Makar Sankranti 2027, #14). The Diwali preset only moves the clock to 75 minutes after
sunset; About says so.

**#66 Default opening time: the Golden hour preset.** A deep link with a time (`#...,HHMM,layers`)
overrides it.

**#67 Hero landmarks are built in code, not Blender.** The Blender connector was not used. Each
model is generated at load time from the landmark's mapped outline in `landmarks.json`, so a
re-bake moves it with the map, no binary model is committed, and the triangle count is a test
(all under 20,000). Gates, Hawa Mahal, Jal Mahal, Albert Hall, Birla Mandir and the stadium
*replace* the extruded buildings under their outline (dropped in the chunk worker); the City Palace,
Jantar Mantar and Amer Fort compounds keep their real buildings, drawn with the heritage facade,
and gain a battlemented wall along the outline. Heights come from the tallest building the height
ladder put on the outline; when that is only the ladder's 3.2 or 6.4 m default, a drawing height
is used. Landmarks with no mapped outline (Chandpole Gate, Jaigarh, Nahargarh) get no model; About
lists them.

**#68 The Walled City pink wash is built but shows nothing.** The shader tints buildings that the
bake flags as inside the Walled City outline; with no sourced outline (#44, proposed change 11)
none is flagged. The Diwali lights and the kites use the mapped bazaar points instead of an
outline.

**#69 Metro as mapped, proposed lines not drawn.** Operational elevated track gets a generated
viaduct (12 m deck, piers every 32 m), at-grade a track line, underground a dashed line; under
construction is a dashed orange line with a tag; proposed is only counted in About. Stations
mapped twice within 60 m are drawn once. Trains: four cars, one per headway from
`config/network.yaml` (an assumption), carried in the manifest as `metro_service`.

**#70 Trees from the land-cover mask, placed in the worker.** A jittered 7 m grid per tile; a
candidate whose trunk or 2 m crown touches a footprint is dropped in the chunk worker, which holds
the footprints; the main thread keeps those over the WorldCover tree class at the tier's share.

**#71 Shadows: one RGBA8 depth map, re-rendered only when needed.** 2048 at High, 4096 at Ultra,
fitted to the facade radius around the view target and snapped to whole texels. Depth is packed
into colour so every WebGL 2 device can render it. Re-rendered when the sun moves, the target moves
over 5 % of the radius, or tiles or models arrive. Draped solids (walls) do not cast.

**#72 About text lives in `config/about.yaml`, in English and Hindi.** The bake fills each
placeholder with its own numbers and writes both languages into `manifest.about`; the panel only
displays them. The Hindi needs a native reviewer before public use.

## Phase 4R, Session A (6 Dec 2026)

**#73 Places follow the taxonomy that is actually in the extract.** The match lists in
`config/pois.yaml` were rewritten from the 2026-11-18.0 places inside DETAIL
(`eval/results/scene/places_taxonomy.json`). Overture leaves `operating_status` empty for 73,605
of 73,688 Jaipur places, so a place is kept unless it is marked closed (keeping only "open" would
keep 82). Military sites and police stations are not baked. A place joins the first group, in
config order, that lists one of its categories; rank is by kind, never by quality.

**#74 Icons per chunk, details per 1 km tile, cards in two steps.** Icons (`pois_{cx}_{cy}.json`,
capped at 120 per tile, largest 36.9 KB gzip) load with the chunks near the camera. Details
(`poi_details_{cx}_{cy}_{t}.json`) load per tile on click: per chunk they reached 235 KB gzip. A
card opens at once with what the icon or the search hit knows (name, group, source line) and fills
in when the details arrive.

**#75 Places link to their building, or the nearest within 10 m.** Many places are geocoded to
the street front; a point outside every footprint links to the nearest one within 10 m.

**#76 Curated names match by name only, strictly.** Exact name first, then the seed inside a
longer name (fewest extra words), then a shorter name only when it carries 60 % of the seed's
distinctive words. Loose matches ("Trident Jaipur" to a place called "Jaipur") were the reason.
Unmatched seeds are reported in `eval/results/scene/unmatched_pois.json` and dropped.

**#77 No star classifications.** Matched luxury hotels show "Luxury hotel (classification not
confirmed)" until a classification source is added per hotel.

**#78 Bus stops and routes are not shown.** Overture has 44 bus stations and no stops for Jaipur;
the only stop and route feed found (GTFS, docs/03 D12) has no licence. Metro stations come from the
map's metro data as Transit places; Overture copies named "... metro station" within 150 m are
dropped in their favour.

**#79 Weather is one parameter set and one wetness.** Presets from `config/realism.yaml`
(carried in the manifest), cross-faded over 8 s, combined each frame with the sun's look: dimmer
sun, greyer sky and cloud layer, thicker or cooler haze, softer shadows, more exposure under cloud.
Wetness rises over 60 s of rain and dries over 3 minutes. Reactions: head lights on and traffic
20 % slower in rain (a traffic clock, so slowing never jumps), kites grounded. Cloud shadows move
over the ground on clear and haze days.

**#80 Wet streets without a reflection pass.** Darker albedo, a sky-coloured Fresnel sheen,
puddles where paving x flatness x noise passes a threshold that falls with wetness, ripple rings
in rain. The night "light smear" is a streaked warm reflection along the view direction at High
and Ultra, not a blur of the real emissive buffer (docs/16 allows plain sky colour below High).

**#81 Rain streaks are wrapped in the vertex shader.** A box of 60 x 40 x 60 m follows the eye;
each streak's position is taken modulo the box, so nothing is recycled on the CPU. Count by tier
from config; off under reduced motion.

**#82 Picking draws one pixel again.** Buildings, road ribbons, bridges, bridge structures and
landmark models write their kind, tile and index as a colour into a 1 x 1 target; terrain writes
nothing but hides what is behind a hill. Exact for every shape the shaders move (draped roads,
decks), which a CPU ray test would not be.

**#83 Road and bridge names are baked per chunk; structures are told apart by what they cross.**
`roads_{cx}_{cy}.json` lists each named or structural piece by its index in the chunk's roads
block, with the name from the map and the mapped segment length. A road bridge crossing a railway
is a rail overbridge, crossing water a bridge, otherwise a flyover; tunnels are underpasses.

**#84 Bridge structures follow the deck formula.** Deck sides, 1.1 m parapets and piers every
28 m (config: 25 to 30) are computed in the vertex shader from the same deck height as the bridge
ribbon, with ramps eased over 120 m (config `bridges.ramp_ease_m`); a pier folds away where the
deck is less than 2.5 m above the ground.

**#85 Vehicles and people are picked nearest-first on the CPU, drawn in a few instanced meshes.**
Each tile's worker output carries vehicle and people slots; every 400 ms (or after 12 to 25 m of
camera movement) the nearest shown slots up to the tier budget (config `budgets_by_tier`) go to
six vehicle meshes (one per type) and two people meshes (mesh near, impostor far). Eight draws in
all, the budget is exact, and no vertex work is spent on types an instance does not show. A
per-tile mesh holding all six models would have cost about 2,000 vertices per slot per frame.

**#86 Parked vehicles take at most 30 % of the vehicle budget.** Parked slots (both kerbs within
260 m of a mapped bazaar label) are dense and always nearest at street level; without a cap they
filled the whole budget and the streets stopped moving. Parked ones are two-wheelers (70 %) and
cars, two-wheelers at an angle to the kerb. The vehicle mix itself is the config assumption.

**#87 People: one figure, eight variants, a baked vertex-animation texture.** Walk, walk with
umbrella, idle, idle with umbrella and sit are baked once at start from a 12-bone box figure
(about 300 triangles with umbrella and step) into a float texture; the vertex shader reads two
frames by `gl_VertexID` and blends them. Variants are three ways of dressing at adult and child
heights; no head coverings, marks or symbols. Impostors are a camera-facing quad with the
silhouette painted in the fragment shader. Hourly density per place type (bazaar, park, office,
transit) is the config curve; in rain 40 % fewer are out and 35 % carry umbrellas (config).

**#88 Metro trains run both ways and dwell at stations.** Each operational elevated or at-grade
track runs a timetable of legs (accelerate at 0.9 m/s², up to 16 m/s, brake) between the mapped
operational stations within 80 m of it, standing `transit.metro_dwell_s` (30 s) with the train's
middle at the station, entering every headway. Directions sit 1.9 m either side of the centre
line. Stations got a generated elevated model (concourse, side platforms, canopy, stairs) or two
entrance pavilions for underground stations.

**#89 Look-around walks a graph built from the mapped centrelines on demand.** Entering asks the
workers for the street lines of the tiles within 1 km, joins points within 1.5 m (junctions, tile
seams) and cuts lines into pieces of at most 12 m. A step takes the link best aligned with the
heading (within 75°) and goes straight on to at least 8 m or the next junction. The camera stays
on the mapped road, 1.7 m above the terrain, so it never enters a building or the ground. Far
labels and place icons are hidden at street level, and the wet-street smear is cut to 0.3.

**#90 Panoramas come from a cube render, tone-mapped in the unroll pass.** A 1024 px half-float
cube is rendered at the eye, unrolled to 4096 x 2048 with the screen's ACES tone mapping and sRGB,
read back and stamped four times with "Generated view · Jaipur Twin · not a photograph" (config).
DOM labels and post-processing bloom are not in the image.

**#91 Network nodes are snapped by name with the scene's own candidates; four names stay out.**
`scripts/build_network.py` reuses the landmark candidates of the scene bake (OSM extras, Overture
places and buildings) and the road loader. Each kind trusts its own sources first (stations from
the OSM metro layer, gates from the gates layer) and old-city kinds must lie within 2.5 km of Hawa
Mahal. Ghat Gate, the walled-city Surajpole Gate (mapped only as a bus stop; the "Suraj Pol" gate
in the map is at Galta, 7.4 km away) and Sireh Deori Bazaar are not in the map under any spelling:
they are listed under `not_in_map` with the date checked, not placed by guess. (Ramganj Chaupar was
listed too, wrongly: see #112.)
Map spellings were added where they exist (Mansarovar Metro Station, Kishanpole Bazar Road,
Chandpol Bazaar, Jaipur Delhi Road, Jan Path).

**#92 Zones are node lists while the Walled City outline is unmapped.** `walled_city`,
`johari_axis` and `tripolia_axis` name their gates, squares, bazaars and stations in
config/network.yaml. This also settles the Phase 0 report's open item (interventions named zones
the network lacked); the strict expected failure in tests/test_config.py is removed.

**#93 Event traffic spreads over nearby road links by distance, not over routed paths.** No
origin zones exist in the profiles, so a venue's vehicles load every road link within 4 km with
weight exp(-d / 1.5 km), divided by the number of approach corridors near it. An assumption in
config/network.yaml (`road_decay_m`, `road_reach_m`); replace with routing from origin zones when
they are defined.

**#94 Car parks are mapped points; their spaces are an assumption.** Overture has 31 parking
places and no parking areas in DETAIL, so a car park node is the mapped lots near its anchors x
120 spaces (assumption). No parking is mapped near Clarks Amer: that node has 0 spaces and every
event car there overflows onto the nearby roads. Background demand is 2.5 cars a day per space.

**#95 Pedestrian flow is staged along paths with shared capacity.** Each bin, flows move stage by
stage along their paths; at a node the demand (arrivals plus the carried queue) is served up to
the remaining capacity, shared in proportion. Occupancy = demand - served x (1 - r), with r the
share of a bin spent crossing the node (capped at 1). That keeps every node monotone in its own
capacity and every node monotone in attendance, which hypothesis checks.

**#96 A procession closes its roads at any attendance.** Found by the property test: with no
spectators the overlay skipped the procession, so its closures vanished and one spectator brought
them back (a band got better with more people). The procession now always runs.

**#97 The synthetic panel is scaled to the two sourced totals only.** Metro boardings to 60,000 a
day (the assumed shapes were 2.9 % low) and Amer Fort to 6,270 visits a day (33 % high, partly
because the panel is tourist season and the source a yearly average). The panel is regenerated by
`make synth` and not committed.

**#98 LightGBM stays backtested, not served.** On the test week it reaches MASE 0.70 against the
quantile background's 0.68 (seasonal-naive 0.92), so the background is served (docs/07 7.3).

**#99 The agents run offline on code policies unless a model is configured.** Each persona has a
code policy (docs/08 "with no key and no recording, code policies produce the proposals").
`DEMO_MODE=live` calls Claude through one interface (`agents/llm.py`): model from `LLM_MODEL`,
default `claude-opus-5-5`, fast `claude-haiku-5-5` (checked 6 Dec 2026), structured outputs with
a JSON schema, effort `low`, the server-side refusal fallback on, and no `temperature` (that
model rejects it). `RECORD_AGENTS=1` writes answers to `data/demo_cache/llm/` for replay. No live
call was made while building: there is no key in this environment.

**#100 Specialists cannot touch numbers or constraints.** A model's bundles are cut to the
specialist's own measure types and to 2 bundles of 2 measures, then the bounds check runs;
constraints come only from the typed fields (forbid, protect, cost cap). Free text is wrapped as
data and screened for instruction-like wording, which is logged as a finding and never followed.

**#101 C1 counts fewer node-bins over the line when there is no crowding to relieve.** docs/08 C1
asks for a drop in `excess_person_minutes`. When the baseline has under one person-minute over the
comfort line (JLF Day 1: the problems are roads and parking), an option passes C1 if it reduces
`over_line_node_bins` instead; otherwise nothing could ever pass. Ranking is unchanged (docs/07).

**#102 The composer combines repairable options on a replan.** Measures from earlier options whose
only failings are C1 (no relief) or C4 (a long wait) are merged into one option, because another
measure can make good what one lacks (Diwali: a one-way loop leaves a wait at the stations that the
late metro removes). C2, C3, C5 and C6 failures are not combined away.

**#103 Signs and volunteers also move standing spectators.** A `wayfinding_redirect` moves its
share of the people standing at the node (a procession's spectators), not only those passing.
The streets specialist targets nodes on the danger line first. With 50,000 assumed spectators the
Teej route still breaches the danger line under every bounded option; the team hands over.

**#104 The verifier re-checks every number against tool figures and inputs.** Numbers are read in
Indian or Western grouping (run ids ignored); a text with a number that is not a simulator figure,
a plan input or the event's own date is replaced by the template built from figures, as is a text
with an endorsement claim in either language. The `agents` suite seeds model answers with an
invented number to prove it.

**#105 Stress cases are simulator inputs.** Attendance x1.10 and x1.25, metro share -0.02 and
+0.03 (moved to or from the car share), heat (pedestrian capacity x0.95) and rain (x0.85, roads
x0.85), the busiest gate closed for an hour at its peak, the busiest station without trains for 45
minutes. An option holds a case when it still relieves the baseline under the same case and no
node reaches the danger line; it is fragile below half (config/agents.yaml).

**#106 The gold sets were written with the code.** The 20 scenarios, 36 injection cases and 40
safety questions in `eval/gold/` were written in the same session as the patterns they test, and
one pattern bug they exposed was fixed ("track a specific person"). Scores of 1.0 there show the
mechanism works, not that it generalises; eval/gold/README.md asks for cases written by someone
else.

**#107 The workspace works from a recorded snapshot when the API is down.** `make snapshot` calls
the real API in-process (DEMO_MODE=offline) for the five demo scenarios and saves every answer the
workspace needs, including the re-simulation for every combination of the top options, to
`apps/web/public/cache/` (5.4 MB, regenerated, not committed). The client tries the live API with a
2.5 s timeout and falls back to the saved answer, saying "Showing saved results". Offline
approvals stay in the browser. Custom attendance needs the live service.

**#108 Overlays are rebuilt per scenario, recoloured per bin.** The engine builds the columns,
ribbons, arrows, procession and beacon once per scenario and only changes uniforms as the bin
moves, so scrubbing costs no geometry. Over the line is hatched, the danger line cross-hatched, a
closed road dashed, and every state also appears as text in the inspector and the table views.

**#109 TypeScript types for the API are generated from the contract.** `scripts/write_contract.py`
writes `contract/openapi.json` and `apps/web/src/eventflow/contract.gen.ts` (requests and
envelopes); a test fails when either is stale. The `data` bodies are free-form in the contract and
are described by hand in `eventflow/types.ts`, with docs/API_EXAMPLES.md as the reference.

**#110 The comfort-line choice is applied in the browser.** The level-of-service band (C, D or E)
re-judges the pedestrian nodes against the thresholds the API returns (`/nodes` pedestrian table);
it does not re-run the simulation, so queues and waits stay those of band D (the model's line).

**#111 Traveller advice reads the planner's forecast and draws no route.** The quietest 30 minutes
to arrive and to leave are the windows with the lowest summed load at the access nodes within
2.5 km of the venue; the access point is the one with the most headroom near the start, and the
walk is straight-line distance x 1.3 at the network's free walking speed. Labelled synthetic.

**#112 Correction: Ramganj Chaupar is in the map.** Phase 5 listed it as not in the map; the search
compared "ramganj chaupar" with the mapped "Ram Ganj Chaupar" (an Overture place) and missed the
space. Found in Phase 7 from a place label on screen. It is a node again (107 in all), and the
synthetic panel, every eval and the snapshot were regenerated. Three names remain not in the map.

**#113 One focus rule for every control.** The keyboard walk found 13 of 36 controls (the new
workspace and the mode switch) with no visible focus. A single `:focus-visible` outline in
`app.css` now covers buttons, inputs, selects, links, summaries and the canvas, so a new panel
cannot forget it.

**#114 The README's numbers are generated.** `scripts/report_metrics.py` writes `docs/metrics.md`
and `docs/metrics.json` from the newest result files and fills the README's results table and data
credits between markers; every row names its file. Hand-written prose in the README carries no
measured figure.

**#115 A static production build has no live API unless one is configured.** Without
`VITE_API_URL` the workspace reads the saved snapshot straight away (the page says so), so a
public deploy never tries `localhost`. `make deploy-prep` builds, removes every scene but the
current one from `dist/` (the folder holds old bakes), and checks file sizes and count. The
content security policy allows only the site's own origin.

**#116 Workers compatibility date 2026-11-01.** The local Workers runtime refused the deploy
preview with today's date ("in the future" for the installed runtime). A month back is safe for a
static-assets Worker, which uses no runtime APIs. `.claude/launch.json` gains `deploy-preview`
(`wrangler dev` on port 8787), which serves the exact `dist/` that `make deploy-prep` checked.

**#117 The planning views own the screen edges.** Found in the deploy preview at 800 px: the
saved-results notice sat over the mode switch, and switching to EventFlow from street level left
the look-around mini-map over the title card with no Back button. The notice now sits at the top
of the left panel, loading and error messages are centred on the map, and the engine refuses
look-around outside Explore (`setLookAroundAllowed`), leaving it when the mode changes.

**#118 The live site is on Vercel, by the owner's choice (7 Dec 2026).** Cloudflare was not logged
in; the owner asked for Vercel, where the CLI already was. The deploy is Vercel's prebuilt output
(Build Output API v3) made by `make deploy-vercel` from the same checked `dist/`, with header
routes generated from `_headers` (one source) and no `index.html` fallback. The project is linked
from this machine and its GitHub connection, which `vercel link` adds by itself, was removed: the
scene data is not in git, so a Git build could only fail or replace the site with a broken one.
The Cloudflare config stays as an alternative. Fixed on the way: `/scene/*` also matched
`/scene/current.json`, and Cloudflare joins the values of every matching rule, so the scene
pointer would have been sent as both no-cache and immutable; the rule is now `/scene/*/*`.

**#119 Panels are placed from measured edges, and a probe fails on any overlap.** The owner's
screenshot at about 810 px showed the look-around mini-map on the title card, the street bar on
the dock, the readout under the dock and the places bar hiding Detail, About and the language
buttons. A new probe (`e2e/layout.spec.ts`) found the same kind of fault in 24 of 35 views from
390 px to 1600 px. The cause: fixed offsets (places bar at 104 px, rail at 206 px, street bar
150 px up) while the top controls wrap onto one to three rows and the dock grows as it narrows.
`src/hudLayout.ts` now measures the title card, controls, places bar, readout, camera buttons and
dock or timeline (resize and mount observers, no per-frame work) and sets `--*-bottom` variables
that `app.css` and `workspace.css` place every other panel with. Between 761 and 1199 px the dock
and street bar take the lane between the readout and the camera buttons; on phones the controls
sit beside the title card, the camera buttons below them, and the card and street bar rise from
the dock. The engine no longer positions its mini-map; the page does, through `.jt-minimap`. The
probe checks 56 views (seven sizes; Explore, a place card, street level, EventFlow with options,
Travelling; and three of them in Hindi) and writes `eval/results/ui/layout.json`. It runs on the
production build: the first redeploy showed the dock still shifted at 768-1024 px because the
minifier dropped `translate: none` from a rule that also set `transform: none`, which the
unminified dev server never showed. Both panels now use `translate` only.

**#120 A phone at street level gives the street the screen.** At 390x844 the street showed in
21.4% of the screen behind nine panels. At street level on a phone (760 px and below) the title
card, search, camera buttons, layer controls and the map hint now wait behind "Back to map": they
only act on the map. The dock keeps the time slider and the weather (rain is the point of the
street view) and drops the landmark chips and the time and date presets; the place readout and a
104 px mini-map share the top line; the street bar is one line of smaller buttons. The notice and
the "generated, stylised view" label stay. Result: five panels and 70.9% street on an emulated
touch phone (68.6% in English and 68.0% in Hindi in the probe, which has no touch and so shows
the longer keyboard hint). On a touch screen
the hint says "tap where you want to go" instead of naming keys, and a tap may drift 10 px (a
mouse click 5 px) before it counts as a drag. `e2e/layout.spec.ts` fails if a phone at street
level shows under 60% street or any of the map-only panels.
