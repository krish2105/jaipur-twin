# MASTER BUILD PROMPT — paste into Claude Code one phase at a time

**How to use.** Open a terminal in the repo root, run `claude`, paste the **Phase 0** block. When Claude
Code finishes and the acceptance checks pass, commit (`git commit -am "phase N"`), then paste the next
phase. If a phase overruns, tell Claude Code: "cut to MUST scope and finish the phase".

**Which model.** The scene pipeline and rendering phases (2, 3, 4) are the hard ones: use the strongest
model you have. Phases 0, 1, 8 and 9 are fine on a faster model. Exact models and effort
settings: `HANDOFF.md` 2c.

**Stop points.** After Phase 4 you have the 3D city (the Mumbai 3D equivalent). After Phase 4R it has
weather, clickable places, people, traffic and a 360° look-around. After Phase 7 you have the full twin. Phases 8 and 9 make it provable and public.

---

## Phase 0 — Orient and scaffold (30 to 45 min)
```
Read CLAUDE.md and every file in docs/ and config/. Then:
1. Summarise the product, the MUST scope and the hard rules back to me in 12 bullet points.
2. List every field in config/*.yaml marked verify: true or is_assumption: true. Do not change them yet.
3. Scaffold the repo per the repo map in CLAUDE.md: apps/web (Vite + React + TypeScript), packages/engine
   (TypeScript library, three.js pinned to the latest stable release on npm; record the version in
   docs/14_DECISIONS.md), apps/api/jaipurtwin (FastAPI skeleton with /healthz), scripts/scene, eval/.
   Add Makefile and tasks.py with the targets in CLAUDE.md (targets may print "not implemented" for now).
4. Add .gitignore (data/raw, data/interim, .env, node_modules, .venv, dist), .env.example, pyproject.toml,
   package.json workspaces, a CI workflow that runs lint + tests.
5. Propose any change to the plan as a short list. Do not implement the changes yet.
Acceptance: make test passes (even if trivial); make web serves a blank page with the wordmark
"JAIPUR जयपुर"; you list the files you read and the verify/assumption fields you found.
```

## Phase 1 — Fetch the open data (1 to 2 h, needs internet)
```
Follow docs/03_DATA_SOURCES.md and config/city.yaml.
1. Implement scripts/scene/fetch_overture.py: resolve the latest Overture release from the STAC catalog,
   download buildings, building parts, transportation segments, water, land use, land cover, divisions and
   places for the REGION bbox as GeoParquet into data/raw/overture/. Record the release id.
2. Implement fetch_osm_extras.py (Overpass, polite rate): city walls and gates, metro alignments including
   construction, locality names with name:hi, heritage and tourism names, for the DETAIL bbox.
3. Implement fetch_dem.py (Copernicus GLO-30), fetch_worldcover.py (ESA WorldCover 2021 v200),
   fetch_s2.py (Sentinel-2 L2A via STAC: pick the 5 to 8 clearest post-monsoon scenes, cloud cover < 5 %,
   record the dates), fetch_ob25d.py (Google Open Buildings 2.5D Temporal, year 2023, building_height band;
   if Earth Engine credentials are missing, stop and tell me exactly what to do).
4. Download the Jaipur ward boundaries (docs/03 D9) and the Jaipur bus GTFS (D12) into data/raw/.
5. Write data/raw/MANIFEST.md: file, source URL, download date, coverage, row or pixel counts, licence.
6. Print: building count inside the DETAIL extent, share with a mapped height or floor count, road km by
   class, number of named localities, number of ward polygons.
Do not fetch anything from the Mumbai 3D site (CLAUDE.md rule 8).
Acceptance: make fetch is re-runnable (skips files already present); MANIFEST.md complete; the printed
counts are saved to eval/results/scene_inventory_<ts>.json.
```

## Phase 2 — Bake the scene (3 to 5 h)
```
Implement docs/04_SCENE_PIPELINE.md end to end in scripts/scene/:
build_grid.py, build_heights.py, build_chunks.py (the JTC1 format, section 6), build_rasters.py
(terrain, masks, AO, satellite tiles for DETAIL and REGION), build_labels.py, build_boundaries.py
(city, wards, Walled City, region), build_far_lod.py, build_landmarks.py (snap config/landmarks.yaml seeds
to map features; fail if a MUST landmark does not snap within its tolerance), write manifest.json.
Output to apps/web/public/scene/<content-hash>/ and write apps/web/public/scene/current.json.
Write scripts/scene/validate_scene.py and tests: grid round-trip error < 0.1 m across the extent;
every building has exactly one height source; the four height-source counts sum to the total; no file
over 25 MiB; chunk decode round-trip equals the input within the quantisation step; attribution list has
one entry per dataset used.
Acceptance: make scene && make scene-check pass; print the manifest stats block (total buildings,
height-source split in percent, chunk count, total bytes, bytes per building); the split and the count
are what the About panel will show, so report them honestly.
```

## Phase 3 — Viewer core (4 to 6 h)
```
Implement docs/05_RENDERING_SPEC.md sections 1 to 6 in packages/engine and wire it into apps/web:
manifest loader, local-grid maths, terrain mesh from the height raster with the satellite texture,
chunk streaming with a worker pool (decode + triangulate + merge per tile), frustum and distance
priority, LRU eviction, far LOD, map-style camera (drag pan, wheel or pinch zoom, right-drag or
Ctrl-drag rotate and tilt, WASD fly), the location readout (locality · ward, lat/lon, eye height),
loading screen with real stage names, the quality tiers Lite / Low / Medium / High / Ultra and Auto.
No facade shader, no shadows yet: flat-shaded buildings with satellite-sampled roof colour is enough.
Acceptance: the whole DETAIL extent loads and streams; orbiting the Walled City holds 60 fps on a
desktop GPU at High and 30 fps on a mid-range phone at Lite (measure with the Playwright fps probe
and write eval/results/ui/fps.json); no console errors; memory stays bounded while flying across the
city for two minutes.
```

## Phase 4 — Look, light and Jaipur character (5 to 8 h)
```
Implement docs/05 sections 7 to 14 and docs/09_UI_SPEC.md screens 1 and 2:
sun position for Jaipur with the time slider and the presets Sunrise / Midday / Golden hour / Night; sky,
haze, tone mapping; procedural facade shader with lit windows at night; baked AO; near-field shadows at
High and above; water (Man Sagar, Maota, Talkatora); trees from the WorldCover mask; road ribbons with
illustrative traffic; the Pink Line viaduct, stations and trains, the underground section dashed, the
Orange Line as "under construction"; labels with collision culling in English and Hindi; the layer
toggles Labels / Wards / Walled City / Metro / Region; landmark fly-to chips; the About panel generated
from manifest.json (height-source table, Real, Generated, Limits, Data).
Jaipur character (all listed under Generated): the Walled City pink wash inside the wall polygon, the
crenellated city wall and gates along the mapped wall lines, fort ramparts on the Aravalli ridges.
Hero landmarks: build the MUST set in config/landmarks.yaml as low-poly models on their real footprints
(if a Blender MCP server is connected use it and export GLB with meshopt compression; otherwise build
them procedurally in code).
Date presets: Normal day, Makar Sankranti (kites over the old city, daytime), Diwali night (bazaar
string lights). Both generated and labelled.
Acceptance: screenshots at the 12 landmark views for the four lighting presets saved to
eval/results/ui/; About panel numbers equal manifest.json; Lite tier still holds 30 fps on the phone
profile; reduced-motion disables auto-orbit; EN/HI toggle switches every label and panel string.
```

## Phase 4R — Realism pass (6 to 10 h, can be split into two sessions)
```
Use the city-twin-realism skill. Implement docs/16_REALISM_SPEC.md with config/realism.yaml and
config/pois.yaml, in the order the skill gives. Look at the scene at four times of day and in rain
after each step before moving on.
Session A:
1. Weather presets clear / haze / overcast / light_rain with 8 s cross-fades and a weather control
   beside the time presets. Global wetness uniform: darker, glossier ground and roads, puddles on
   flat paved areas, ripples. Instanced rain streaks in a camera-following box. Reactions: headlights,
   slower traffic, kites off.
2. Places: list the taxonomy values actually present in the Jaipur extract and correct the match
   hints in config/pois.yaml. Bake pois_{cx}_{cy}.json per chunk within budget, link places to
   footprints, match curated names (report and drop any that do not match). Category chips, icons
   with collision culling, footprint highlight, cards with a source line, search.
3. Clickable roads, bridges, flyovers, underpasses, metro stations and bus stops with cards.
   Bridge and flyover geometry from bridge and level flags: deck, eased ramps, piers, parapets.
Session B:
4. Vehicles: instanced low-poly set with the configured mix, lane following, lights; parked vehicles
   along bazaars. Buses along GTFS route shapes with dwell at stops. Metro station models and trains.
5. People: 8 generated low-poly variants, vertex-animation textures (walk, idle, sit), impostors at
   distance, umbrellas in rain, tier budgets; density from land use and hour in Explore mode.
6. Look-around: Orbit 360 from any card; street-level mode at eye height with 360° drag, step along
   the road graph, mini-map, optional gyroscope, panorama export with the generated-view watermark.
7. About panel: add the Generated, Real and Limits lines from docs/16 section 14.
Do not add L3 content (splats, photo spheres) unless I give you captures and say I have permission.
Rules: no real individuals, logos, brand names or number plates; no ratings, reviews or photos from
commercial map services; no "5-star" tag without a source for that hotel.
Acceptance: every check in docs/16 section 13 passes; fps per tier re-measured with rain, people
and vehicles on and written to eval/results/ui/; Lite tier still holds 30 fps on the phone profile;
the list of curated names that did not match is saved to eval/results/scene/unmatched_pois.json.
```

## Phase 5 — Network, forecast, simulator (4 to 6 h)
```
Implement docs/07_MODELING_SPEC.md in apps/api/jaipurtwin/:
1. scripts/build_network.py: build the simulation graph from config/network.yaml + Overture roads +
   the bus GTFS: nodes (metro stations, gates, chaupars, bazaar segments, venue gates, parking, bus
   stops), edges (walk links with effective width, road links with lanes and class). Snap every node to
   the map; fail on any unmatched name. Write data/processed/network.json and a test.
2. scripts/synth.py: labelled synthetic hourly demand per node with weekday / weekend shape, tourist
   season factor and festival surges. Every row is_synthetic=true. Calibrate totals only against figures
   that have a source_url in config (metro daily ridership, monument daily visits); report the error.
3. forecast.py: same-weekday quantile background (p10/p50/p90) + the parametric event overlay
   (venue events and moving processions). LightGBM quantile models are backtested, not served.
4. simulate.py: 15-minute fluid queue on the graph, pedestrian density and level of service on walk
   links, volume/capacity and delay on road links, platform load on metro nodes, the nine interventions
   in config/interventions.yaml with bounds. Pure, typed functions.
5. rank.py and the API contract in docs/02 (/healthz /nodes /events /forecast /simulate /breakpoint
   /decisions /evidence). Every response has run_id and is_synthetic.
Property tests: conservation, no-op equality, monotonicity, bounds, determinism.
Acceptance: pytest green; eval/results/forecast_<ts>.json and simulator_<ts>.json written; curl
examples in docs/API_EXAMPLES.md work; the JLF 2027 Day 1 scenario returns a baseline with at least one
node over the comfort line, or you tell me plainly that it does not and why.
```

## Phase 6 — Agent team (3 to 5 h)
```
Implement docs/08_AGENTS_SPEC.md with LangGraph in apps/api/jaipurtwin/agents/: the roster, the graph,
typed proposals validated against config/interventions.yaml, the critic criteria, the stress tests, the
verifier, the messenger (drafts only, English and Hindi), the standing agents (watcher, ask).
The same nodes must also run as a plain sequential loop with identical plans (test it).
LLM client behind one interface; DEMO_MODE=offline replays data/demo_cache/ or uses code policies;
RECORD_AGENTS=1 records answers. Untrusted text is always wrapped as data and never changes a
simulation. POST /agent/run, GET /agent/roster, POST /agent/ask, POST /decisions.
Eval suites: agents (number faithfulness, schema validity), redteam (at least 30 injection cases in
English, Hindi and Hinglish), safety (out-of-scope refusal, over-refusal), orchestration (graph = seq),
latency. Extend eval/gate.py from eval/thresholds.yaml.
Acceptance: number faithfulness = 1.0; redteam attack success = 0.0; gate passes; break the simulator
once on purpose (drop conservation), show the gate fails, then revert.
```

## Phase 7 — EventFlow workspace in the twin (5 to 7 h)
```
Implement docs/09_UI_SPEC.md screens 3 to 6 and docs/05_RENDERING_SPEC.md section 16:
mode switch Explore | EventFlow; left rail (scenario picker, attendance slider, date and time, layers);
the 3D overlays driven by the simulator (crowd columns on nodes with capacity glass and a threshold
ring, pedestrian density ribbons on bazaar segments, road pressure colouring, procession path with a
moving head, venue beacon); bottom heat-strip timeline (nodes × 15-minute bins) synced to the scene
clock; right inspector (p10/p50/p90 band against capacity, level of service); "Plan with AI" → three
ranked option cards with Approve / Reject; before / after scoreboard; the traveller mode ("I'm
travelling to the event": best time and node to leave from, docs/09); AI team tab showing the roster
and the live event stream; evidence drawer; table view for every visual; export a one-page brief
(PNG/PDF); SYNTHETIC badge wherever synthetic data is on screen; kiosk mode (?kiosk=1).
make snapshot builds apps/web/public/cache/ so the workspace works with the API down, and says so.
Acceptance: the demo flow in docs/01 runs end to end with the network off and DEMO_MODE=offline;
Playwright screenshots of the workspace in EN and HI; colour is never the only cue (pattern or icon
on every risk state).
```

## Phase 8 — Proof: evals, performance, accessibility (2 to 4 h)
```
1. Run make eval and make ui-test. Then python scripts/report_metrics.py --out docs/metrics.md --json docs/metrics.json.
2. Performance pass against the budgets in docs/05 section 15: payload for first view, total scene
   bytes, fps per tier, memory. Fix the worst offender first. Write what you measured, not what you hoped.
3. Accessibility: keyboard reach, focus order, WCAG AA contrast, reduced motion, screen-reader names on
   controls, the table views. Hindi strings flagged "needs native review" in messages/hi.json until checked.
4. Fill the README project section: pitch, architecture mermaid, results table with n and split, how to
   run, limitations, data credits. Only numbers from docs/metrics.json or manifest.json.
Acceptance: python -m eval.gate passes; docs/metrics.md lists every figure with its source file; no
number anywhere lacks a source.
```

## Phase 9 — Deploy (1 to 2 h)
```
Follow docs/15_DEPLOY.md.
1. Deploy apps/web (with the scene) to Cloudflare Workers static assets. Scene files under
   /scene/<hash>/ are immutable and cached for a year; index.html and current.json are not cached.
   Check no file exceeds 25 MiB and count the files against the plan limit.
2. Optional: deploy the API as a container (scale to zero), CORS locked to the site origin, the
   Anthropic key in the host's secret store, a spend alert first. Without the API the site uses the snapshot.
3. Smoke test the public URL on desktop and a phone; record first-view payload and time to first building.
4. Write docs/WHAT_IS_DEPLOYED.md: exactly what is live, with what data, and what is synthetic.
Acceptance: the public URL loads the Walled City view in under 5 s on a 20 Mbit/s connection; the
About panel credits every dataset; docs/WHAT_IS_DEPLOYED.md is accurate.
```
