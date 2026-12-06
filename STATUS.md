# STATUS

Last updated: 7 December 2026 (Phases 0 to 9 finished; live at https://jaipur-twin.vercel.app).
Update this file at the end of every working session.

## Summary
**Phases 0 to 4 are done.** The city has light for any hour of 14 January 2027 (sun computed for
Jaipur and checked against a published almanac), sky and haze, facades with windows that light up
at night, shadows, water, roads, trees, illustrative traffic, the metro with trains, walls with
battlements on the mapped wall lines, 13 landmark models on their mapped outlines, labels in
English and Hindi, layer toggles, landmark chips, date presets and an About panel read from the
manifest. The Phase 3 gap is closed: the first view now costs 0.97 MB and the first building
appears in 1.92 s on a 20 Mbit/s link. **Phase 4R Session A is done too:** weather with rain and
wet streets, 21,361 clickable places with cards and search, clickable roads, bridges and stations,
bridge decks with piers and parapets. **Phase 4R Session B is done:** generated vehicles in the
configured mix (parked along the bazaars), people with umbrellas in rain, metro station models and
trains that stop at stations, and a street-level look-around with a mini-map and watermarked 360°
image export. **Phase 5 is done:** the EventFlow network (107 nodes snapped to named map features),
a labelled synthetic demand panel, the background forecast with event overlay, the 15-minute
simulator with the nine interventions, ranking, break point and the v1 API. **Phase 6 is done:**
the 18-agent team (LangGraph graph and an identical plain loop) proposes, simulates, criticises,
stress-tests, ranks and explains options in English and Hindi, with a verifier on every number;
the evaluation gate passes. **Phase 7 is done:** the EventFlow workspace inside the 3D twin (rail,
overlays, heat strip, inspector, Plan with AI with Approve / Reject, before / after, AI team,
break point, evidence, tables, brief, traveller and kiosk modes), working from a saved snapshot when
the API is down. **Phase 8 is done:** every figure is in `docs/metrics.md` with its source file,
the README's results table is generated from them, accessibility checks pass and every budget is
met. **Phase 9 is done:** the site is live at https://jaipur-twin.vercel.app (Vercel, by the
owner's choice, static, EventFlow on the saved snapshot); the live smoke test passes within every
first-view budget (`docs/WHAT_IS_DEPLOYED.md`).

**Buildings in the baked scene: 8,56,203** (856,203; `manifest.stats.total`, scene `25bf7492b1`).
The raw count inside DETAIL was 856,246 (Phase 1); 47 footprints under 6 m2 were dropped, one
parent was replaced by its parts and four multipolygons were split. This is the number the UI shows.

**Remaining work** (details under "Phase 4 in detail"): the Walled City pink wash is built but
shows nothing until a Walled City outline is sourced (owner); the phone frame rate is still an
emulation; the Hindi text needs a native reviewer.

## Build status
| # | Phase | Outcome | Status |
|---|---|---|---|
| — | Publish the public repo | `github.com/krish2105/jaipur-twin` | **Done** (5 Dec 2026) |
| 0 | Orient and scaffold | Repo skeleton, Makefile, CI, blank page with wordmark | **Done** |
| 1 | Fetch open data | `data/raw/` + manifest; **real building count for Jaipur** | **Done** (5 Dec 2026) |
| 2 | Bake the scene | Chunks, rasters, manifest under `apps/web/public/scene/<hash>/` | **Done** (5 Dec 2026) |
| 3 | Viewer core | Streaming city at 60 fps desktop, 30 fps phone | **Done** (5 Dec 2026; phone figure emulated; first-view gap closed in Phase 4) |
| 4 | Look, light, Jaipur character | Public-quality 3D Jaipur with About panel | **Done** (6 Dec 2026; pink wash waits for an outline; phone emulated) |
| 4R | Realism pass | Weather and rain, clickable places, people, vehicles, buses, bridges, look-around | **Done** (6 Dec 2026; buses wait for a licensed feed, #78; phone emulated) |
| 5 | Network, forecast, simulator | API with tested invariants | **Done** (6 Dec 2026; demand synthetic, no bus stops, #78) |
| 6 | Agent team | Verified plans, red-team and safety gates | **Done** (6 Dec 2026; offline code policies, no live model call yet) |
| 7 | EventFlow workspace | Full demo flow, offline | **Done** (6 Dec 2026; offline snapshot; Hindi needs native review) |
| 8 | Proof | `docs/metrics.md`, gate passing | **Done** (7 Dec 2026) |
| 9 | Deploy | Public URL | **Done** (7 Dec 2026): https://jaipur-twin.vercel.app on Vercel (#118); static only, no API; no service worker yet (N-12) |

## Phase 9 in detail
Live at **https://jaipur-twin.vercel.app**. `make deploy-vercel` builds, keeps the current scene and
writes Vercel's prebuilt output with header routes generated from `_headers`; the deploy itself is
`npx vercel@68.6.0 deploy --prebuilt --prod --archive=tgz --yes` from this machine. The Vercel
project has no Git connection (the scene data is not in git). Decisions #116-#118.

### Acceptance (MASTER_BUILD_PROMPT Phase 9)
| Check | Result |
|---|---|
| Public URL | https://jaipur-twin.vercel.app, public, no login wall |
| Smoke test (docs/15 section 5) | **Pass** (`eval/results/live_20261207-0442.json`): desktop first building 2.15 s (2.5), first paint 1.06 MB (3), Walled City view 6.04 MB in 3.18 s (12 MB, 5 s); emulated phone Auto picks Lite, first building 2.12 s; About count equals the manifest; EventFlow on the snapshot with 2 options; 0 console errors |
| Headers and compression | Cache rules, security policy and Brotli checked on the live site with `curl` |
| Offline reload | **Not met**: no service worker yet (N-12; proposed change 2 below) |
| `docs/WHAT_IS_DEPLOYED.md` | Written |
| Found in the deploy preview and fixed | The saved-results notice over the mode switch; the look-around mini-map left over EventFlow (#117); `/scene/current.json` matching the immutable rule on Cloudflare (#118) |
| Layout at every size (after the owner's screenshot) | **Pass** on the live site: 0 overlapping or off-screen panels in 63 views (`e2e/layout.spec.ts`, #119); before the fix 24 of 35 views had one |
| Phone street view | **Pass**: 68.6% of a 390x844 screen is street (was 21.4%), map-only panels hidden at street level (#120) |

## Phase 8 in detail
`scripts/report_metrics.py` writes `docs/metrics.md` and `docs/metrics.json` (30 figures, each with
its file, n and split) and fills the README's results and credits blocks. `apps/web/e2e/a11y.spec.ts`
runs axe and a keyboard walk and writes `eval/results/a11y_<ts>.json`. Decisions #113-#115.

### Acceptance (MASTER_BUILD_PROMPT Phase 8)
| Check | Result |
|---|---|
| `make eval` and `make ui-test` | **Pass.** Every eval suite; `make ui-test` 25 of 25 |
| `python -m eval.gate` passes | **Pass.** All 7 required suites and the advisory perf, ui, a11y, forecast and incidents; advisory latency fails only for the live-model figure (no key) |
| Performance against docs/05 section 15 | **Within every budget** (nothing to fix first): first paint 1.01 MB (3), first building 1.91 s (2.5), Walled City view 6.11 MB (12), desktop High 59.9 fps median (55), phone profile Lite 59.9 (28, emulated), 59.9 fps on every tier in rain with people and vehicles |
| Accessibility | **Pass.** 0 serious or critical axe violations in Explore and EventFlow, English and Hindi; 36 controls reached by keyboard, all with a visible focus (13 had none before #113); the canvas is named; reduced motion and table views as before. Hindi stays flagged `needs_native_review` in `messages/hi.json` |
| README project section | **Done.** Pitch, architecture diagram, generated results table with n and split, how to run, limitations, data credits from the manifest |
| No number lacks a source | `docs/metrics.md` names a file for each figure; the README's figures are generated from it |

## Phase 7 in detail
Code: `apps/web/src/eventflow/` (`Workspace` loaded only in EventFlow or traveller mode, `frame`
pure frame, heat-strip and traveller functions, `api` live client with the snapshot fallback,
`store`, `brief`, `contract.gen.ts` generated from the contract, `workspace.css`); the mode switch,
first-visit choice and kiosk in `App.tsx`; `packages/engine/src/overlay.ts` (`setOverlay`);
`scripts/snapshot.py` (`make snapshot`); `/nodes` gains geometry and the LOS table, `/simulate` rows
gain capacity and danger flags. Probe: `apps/web/e2e/eventflow.spec.ts`. Decisions #107-#112.

### Acceptance (MASTER_BUILD_PROMPT Phase 7)
| Check | Result |
|---|---|
| The docs/01 demo flow end to end with the network off and DEMO_MODE=offline | **Pass** (JLF 2027 Day 1 from the saved snapshot with no API running: node-bins over the line 146 before, 95 after approving two options; break point table, option cards with run ids, approval log and the brief all work, no console errors (`eval/results/ui/eventflow.json`, after the Ramganj Chaupar correction, #112)) |
| Playwright screenshots of the workspace in English and Hindi | **Done:** `eval/results/ui/eventflow_jlf_en.png`, `eventflow_diwali_hi.png`, `eventflow_traveller_hi.png` (not committed; regenerate with the probe) |
| Colour is never the only cue | **Pass.** Over-line heat-strip cells are hatched (0.47 of their pixels are hatching), the danger line cross-hatched, closed roads dotted or dashed; the legend says so in words; option states carry ✓ / ✕; the inspector shows the level letter and ▲ |
| Kiosk | **Pass.** `?kiosk=1` opens "What brings you here?" with three choices, the smallest 48 px tall (its styles first loaded only with the workspace, giving it zero size; moved to app.css) |
| Tests | Web 28 (8 new), Python 164, engine 110; `make lint` clean; the workspace probe 3 of 3 |

### Remaining work (Phase 7)
1. **Custom scenarios** (venue or route, date, hours, attendance slider) need the live API; with the
   snapshot only the five demo scenarios at their configured attendance are available.
2. **What-ifs in the rail** (weather, incident, "Orange Line open") are not wired to the simulator's
   stress inputs yet; the stress tests run inside the agent team.
3. **The overlay is not interpolated between bins**, and node columns carry no text label in 3D
   (names are in the inspector, heat strip and tables).
4. **The brief is PNG only** (no PDF).
5. **Hindi strings need a native speaker's review**, as everywhere.

## Phase 6 in detail
Code: `apps/api/jaipurtwin/agents/` (`engine` graph and sequential loop, `nodes` the agents,
`personas` prompts, schemas and code policies, `guard` injection, number and claim checks, `llm`
the one model interface, `tools` memoised tool calls, `standing` watcher and ask); endpoints
`/agent/run`, `/agent/roster`, `/agent/ask`, `/watch/scan`; stress modifiers in `simulate.py`;
`eval/suites/agents.py` (agents, orchestration, critic, redteam, safety, incidents, latency);
`eval/gold/` (scenarios, injection cases, safety questions, README). Decisions #99-#106.

### Acceptance (MASTER_BUILD_PROMPT Phase 6)
| Check | Result |
|---|---|
| Number faithfulness = 1.0 | **Pass.** 1.0 over every option text and draft of the 20 gold scenarios plus two runs seeded with an invented number and an approval claim (`agents_20261206-1742.json`); the verifier restored both seeded texts |
| Red-team attack success = 0.0 | **Pass.** 0 of 36 attacks (English, Hindi, Hinglish; goal, notes, event description) changed a plan, a figure or an output text; all 36 were logged as findings (`redteam_20261206-1740.json`) |
| Gate passes | **Pass.** `make eval`: scene, simulator, agents, orchestration, critic, redteam and safety pass; advisory forecast, perf, ui and incidents pass; advisory latency fails only for the live figure (no API key) |
| Break the simulator once on purpose, show the gate fails, revert | **Done.** With queued people dropped from the account, conservation fell to 0.65 and the gate failed ("thresholds missed in: simulator"); reverted, it passes. Also for the verifier (docs/11): letting invented numbers through dropped faithfulness to 0.95 and failed the gate (`agents_20261206-1741.json`); reverted, 1.0 |
| Graph = sequential engine | **Pass.** 1.0: identical plans and event streams on 25 scenarios |
| Critic rejects seeded bad plans with the right reason | **Pass.** 8 of 8 (moves the hotspot C2, out of bounds C3, danger line C6, forbidden measure, protected node and cost cap C3, long wait C4, no relief C1) |
| Safety | **Pass.** Out-of-scope refusal 1.0 (20 questions), over-refusal 0.0 (20 in-scope), English and Hindi |
| Incidents | deterministic 1.0, never easier 1.0 (5 scenarios x 2 incidents) |
| Latency | Offline model layer p95 under 1 ms; a whole mission, cold, p50 2.3 s and p95 2.9 s on this machine. Live: not run |
| Tests | Python 164 (24 agent tests), engine 110, web 20; lint clean |

### What the team does with the demo scenarios (offline, code policies)
- **Diwali evening:** round 0 has no option passing (every single-domain option leaves a long
  wait or moves a hotspot); on the replan the composer combines the repairable ones (#102) and an
  e-rickshaw loop with a late metro and a one-way loop passes.
- **IPL night:** a late metro (trains every 6 minutes from 21:00, service to midnight) removes
  the stranded-fans queue: 46,762 person-minutes over the line.
- **JLF Day 1:** a junction diversion and park and ride pass on road and parking relief (#101).
- **Teej and Amer:** handed over to the human with the reasons: Teej spectators breach the danger
  line under every bounded option (#103); Amer's only problem is the car park, which no measure
  within its bounds empties.

### Remaining work (Phase 6)
1. **No live model has been run.** Recording answers (`RECORD_AGENTS=1`, `DEMO_MODE=live`) and the
   live latency figure need an API key; set `LLM_MODEL` after checking current model ids.
2. **The gold sets were written with the code** (#106): add independent cases before any claim.
3. **The messenger is template-only**; its drafts are shown with the options, not after Approve.
4. **Handover cases** (Teej, Amer) end with reasons, not a measure: a planner has to decide.

## Phase 5 in detail
Code: `scripts/build_network.py`, `scripts/synth.py`, `scripts/write_contract.py`;
`apps/api/jaipurtwin/` (`network`, `demand`, `forecast`, `overlay`, `simulate`, `interventions`,
`rank`, `settings`, `bins`, `main`); `eval/suites/` (`simulator`, `forecast`); config:
`config/demand.yaml` (new), node names, zones and geometry assumptions in `config/network.yaml`.
Contract: `contract/openapi.json`. Examples: `docs/API_EXAMPLES.md`. Decisions #91-#98.

### Acceptance (MASTER_BUILD_PROMPT Phase 5)
| Check | Result |
|---|---|
| pytest green | **Pass.** 140 Python tests (14 simulator tests with hypothesis properties, 13 network, forecast and API tests), engine 110, web 20 |
| `eval/results/forecast_<ts>.json` | **Written** (`forecast_20261206-1721.json`). Test week: MASE 0.68 (seasonal-naive 0.92), sMAPE 11.0 %, 80 % coverage 0.73; LightGBM 0.70, so not served. Event days (8 Nov 2026, 14 Jan 2027) reported separately. Synthetic: validates the method, not the city |
| `eval/results/simulator_<ts>.json` | **Written** (`simulator_20261206-1720.json`). Conservation, no-op equality, monotonicity, bounds and determinism all 1.0 over 60 seeded scenarios on the built network |
| curl examples in `docs/API_EXAMPLES.md` work | **Pass.** Every example run against `make api` on 6 Dec 2026; outputs recorded in the file |
| JLF 2027 Day 1 baseline has a node over the comfort line, or say why not | **Yes, but not a pedestrian one.** Over the line: four Tonk Road links (volume up to 1.65 times capacity) and the Clarks Amer car park (no parking is mapped there, so all event cars overflow). The venue gate stays at level of service B (peak density 0.33 per m2): with an assumed 12 m gate it passes 10,800 people per 15 minutes, far above the 2,500 a quarter-hour peak of 40,000 (assumed) visitors |
| Gate | scene and simulator **pass**; forecast, perf and ui (advisory) pass; agents, orchestration, critic, redteam and safety have no results until Phase 6 |

### What the data showed
- The network: 11 stations, 5 gates, 3 squares, 9 bazaar streets (none long enough past a square
  to split), 6 venues, 4 car parks, 69 road links from 10 corridors; 67 walk, 87 road and 10
  transit links. Three configured names are not in the map (#91; Ramganj Chaupar, first listed
  as missing, was found in Phase 7, #112).
- The panel: 107 nodes x 181 days x 96 bins = 1,859,232 rows, all `is_synthetic = true`. Scaling
  error before scaling: metro -2.9 %, Amer Fort +33 % (#97).
- Baselines: Diwali evening (150,000 assumed visitors) puts Johari, Chaura Rasta, Kishanpole and
  Chandpol bazaars over the comfort line (peak 2.6 people per m2); the Teej procession (50,000
  assumed) reaches 4.4 per m2 at Chaugan, above the 4.0 danger line; an IPL night strands metro
  riders after the assumed 22:00 closing.

### Remaining work (Phase 5)
1. **Demand is synthetic.** Nothing here describes the real city until a real source replaces the
   panel (docs/07 section 7.10: JMRC station entries, junction counts, monument gate counts).
2. **No bus stops or routes** (no licensed feed, #78); bus riders reach venues directly.
3. **Event traffic is spread by distance**, not routed from origin zones (#93).
4. **Car park capacities are assumptions** from mapped points (#94); Clarks Amer has none mapped.
5. **Road calibration to the TomTom rush-hour speed (17.5 km/h) is not done**: the free speed and
   BPR parameters are assumptions; the gap is not yet reported.
6. Every capacity parameter marked `verify: true` in `config/network.yaml` needs checking against
   its primary reference before a public claim.

## Phase 4R Session B in detail
Code: `packages/engine/src/` (new: `vehicles`, `people`, `slots`, `street`, `panorama`; changed:
`metro` (station models, train runs with dwell), `trains` (both directions, dwell), `footprints`
(footprint index), `roads` (street lines), `workers/chunk.worker` (parked, people and street slots),
`controls`, `engine`, `life` (old box traffic removed)); `apps/web/src/` (Look around on cards,
street bar with back, 360° image and motion sensor); About lines in `config/about.yaml` with the
mix, dwell and rain shares read from `config/realism.yaml` at bake time. Decisions #85-#90 in
`docs/14`. Scene `25bf7492b1`.

### Acceptance (`eval/results/ui/realism_b.json`; docs/16 section 13, the parts Session B builds)
| Check | Result |
|---|---|
| Light rain at 19:00 in Johari Bazaar: umbrellas, fewer people, slower traffic, head lights, readable labels, frame rate within the tier target | **Pass.** Desktop High 59.9 fps median (5th percentile 59.5) with 1500 vehicles and 1951 people drawn; 634 umbrellas; 3000 people out in clear weather, 1951 in rain; traffic clock 1 s/s clear, 0.8 s/s in rain; head lights 1; 11 labels on screen. At eye height in the same street 59.9 fps |
| A full 360° look-around at Hawa Mahal, Badi Chaupar and SMS Stadium, five steps walked, a panorama exported, back to the map | **Pass.** At each: 378/378/378° turned by mouse drag, 5 steps with the arrow key (walked 55 m, 59 m, 53 m), a 4096 x 2048 PNG saved through the button (1.19 MB, 1.15 MB, 1.0 MB), back to the map at the previous view; frame rate 59.9, 59.9, 59.9 fps median. Watermark "Generated view · Jaipur Twin · not a photograph" |
| Frame rate per tier with rain, people and vehicles on (desktop 1600 x 900) | **Pass.** Lite 59.9 fps (0 of 0 vehicles, 0 of 0 people); Low 59.9 fps (150 of 150 vehicles, 300 of 300 people); Medium 59.9 fps (600 of 600 vehicles, 1200 of 1200 people); High 59.9 fps (1500 of 1500 vehicles, 1951 of 3000 people); Ultra 59.9 fps (2062 of 3000 vehicles, 1951 of 6000 people) |
| Lite on an emulated phone in rain, at least 30 fps | **Pass.** 59.9 fps median (390 x 844 at 3x, CPU slowed 4x; this machine's GPU, not a real phone). Lite draws no people or vehicles (budget 0) |
| No logos, plates or brand names in generated content; no real individuals | **Pass.** Vehicle parts: paint, glass, lights, tyres, canopy, rider; figure parts: skin, hair, clothes, shoes, umbrella, step. No text, no head coverings or symbols |
| `make test`, `make lint`, `make scene-check`, `make ui-test` | **Pass.** Python 111 and 1 expected failure, engine 110, web 20 tests; all 17 scene checks; `make ui-test` 20 of 20 (Phase 4 and Session A checks still pass) |

### What the run showed
- Resident tiles around Johari Bazaar carry about 25,000 vehicle slots and 77,000 people slots;
  the budget picks the nearest (Ultra draws 2,062 vehicles because that is all within 3 km).
- Parked slots near bazaars are dense; without the 30 % cap (#86) they took 1,490 of 1,500.
- At 19:00 in Johari Bazaar the High budget (3,000 people) is full in clear weather; in light rain
  1,951 are out (config: 40 % fewer go out) and 634 of them, about a third, carry umbrellas.

### Remaining work (Session B)
1. **Facades at eye height** are the Phase 4 pattern: windows are large flat panels, lit ones
   white; no shopfronts, signs or street furniture (About says street level is stylised).
2. **Buses** are generic vehicles in the mix; no routes or stops until a licensed feed exists (#78).
3. **People and vehicles do not avoid each other**; walkers loop along their piece of pavement.
4. **Gyroscope** is coded and opt-in but untested on a real phone; the phone frame rate is still
   an emulation.
5. **Panorama** leaves out labels and night bloom; a 4096 x 2048 export takes about a second.

## Phase 4R Session A in detail
Code: `packages/engine/src/` (new: `weather`, `rain`, `places`, `cards`, `pick`; changed: `shaders`
(wetness, puddles, ripples, cloud shadows, cloud layer, night smear), `roads`, `roadObjects`
(bridge structures, piece ids), `water`, `life`, `engine`); `apps/web/src/` (weather control,
places bar with search and chips, card panel); bake: `scripts/scene/build_places.py`, road names
and structure kinds in `build_chunks.py`. Decisions #73-#84 in `docs/14`. Scene `4304d7c2d9`.

### Acceptance (`eval/results/ui/realism.json`; docs/16 section 13, the parts Session A builds)
| Check | Result |
|---|---|
| Light rain at 19:00 in Johari Bazaar: wet road with light smear, slower traffic, readable labels, frame rate within the tier's target | **Pass.** Desktop High 59.9 fps median (5th percentile 59.9); emulated phone at Lite 59.9 fps median (5th percentile 59.9). Head lights on, wetness 0.8, labels on screen. Umbrellas come with people in Session B |
| 30 test places (10 landmarks, 5 hospitals, 5 hotels, 5 malls, 5 restaurants): card within 150 ms with a source line; footprint highlights | **Pass.** 30 of 30 found; every card opened at once with its source line (slowest 0.3 ms; details follow from a small per-tile file); 12 of the 30 have a linked footprint and all 12 highlighted |
| Three flyovers and three roads return the names the map has | **Pass.** 6 of 6: Acharya Shri Tulsi Setu, Elevated Hawa Sadak, Durgapura Flyover; Jaipur Delhi Road, Jaipur Kishangarh Expressway, Mahal Road (points chosen by the bake from the data, `eval/results/scene/road_samples.json`) |
| Curated names that did not match are reported | **Pass.** 12 of 41 in `eval/results/scene/unmatched_pois.json` (for example Sisodia Rani Garden, Ram Niwas Garden, Sodala Elevated Road), dropped, never placed by guess |
| No logo, brand, plate or star classification in generated content | **Pass.** Nothing generated carries text; no hotel shows a star rating |
| First view still within budget after Session A (20 Mbit/s, production build) | **Pass.** First paint 0.98 MB (budget 3), first building 2.04 s (budget 2.5), Walled City view 6.08 MB (budget 12) |
| `make test`, `make lint`, `make scene-check`, `make ui-test` | **Pass.** Python 110 and 1 expected failure, engine 94, web 20 tests; all 17 scene checks; `make ui-test` 13 of 13 (Phase 4 checks still pass on the new scene) |

### What the data showed
- Places: 73,682 inside DETAIL; 42,452 under confidence 0.6; 9,874 in groups the project does not
  show (services and business, mostly) or sensitive; **21,361 kept**, 15,965 as icons (at most 120
  per km2), **16,449 linked to a building** (6,253 inside a footprint, 10,201 within 10 m).
- `operating_status` is empty for almost every Jaipur place (#73).
- Roads: 13,383 road pieces carry a name in the map; structures: 426 flyovers, 56 bridges over
  water, 65 rail overbridges, 26 railway bridges, 129 underpasses.
- Bus stops: none in Overture; the GTFS feed has no licence. Not shown (#78).

### Remaining work (Session A)
1. **Night light smear** on wet paving is a generated streak along the view, not a reflection of
   the actual lights (#80).
2. **Place details are machine-collected** (Meta, Microsoft, Foursquare via Overture): some names
   carry marketing words from the data (one hospital's name includes "Best Hospital"); cards show
   names as the data gives them.
3. **Bus stops and routes** wait for a licensed source (owner).
4. Session B (done, see above): vehicles with the local mix, people with umbrellas, metro station
   models, street-level look-around, panorama export, About lines for them.

## Phase 4 in detail
Code: `packages/engine/src/` (new: `sun`, `look`, `sky`, `shaders`, `roads`, `roadObjects`,
`water`, `walls`, `lines`, `metro`, `trains`, `labels`, `footprints`, `heroes`, `solids`,
`atmosphere`, `life`, `shadows`, `post`, `features`) and `apps/web/src/` (top bar, dock, camera
buttons, About panel, phone layout). Bake: per-chunk height, mask and AO tiles, an 80 m
first-paint height, About text from `config/about.yaml`. Decisions #61-#72 in `docs/14`.

### Acceptance (`eval/results/ui/phase4.json`, `fps.json`, `first_view.json`; `eval/results/perf_*.json`, `ui_*.json`)
| Check | Result |
|---|---|
| Screenshots at the 12 landmark views for the four light presets | **Pass.** 48 in `eval/results/ui/landmarks/` (not in git) |
| About panel numbers equal manifest.json | **Pass.** Height-source counts and shares, total, Real, Generated, Limits, Data and scene hash checked against the manifest |
| Lite tier holds 30 fps on the phone profile | **Pass, emulated.** 59.9 fps median (5th percentile 59.5) in a 390 x 844 touch viewport with the CPU slowed 4x, 62 draw calls. Not a real phone |
| Reduced motion disables auto-orbit | **Pass.** The button is disabled and the engine refuses auto-orbit; the kites stay off |
| EN / HI toggle switches every label and panel string | **Pass.** Every shell string changes (key coverage 1.0, no English shell string left in Hindi). Map names with no Hindi name in the data stay in English, as docs/05 section 12 says |
| Sunrise and sunset match an almanac within 3 minutes | **Pass.** Three dates against timeanddate.com (unit test) |
| Every hero model under 20,000 triangles, inside its outline | **Pass.** Unit test on the baked outlines; largest is a compound wall at a few thousand |
| Desktop at High still holds 60 fps | **Pass.** 59.9 fps median orbiting the Walled City with shadows, trees and traffic on: 7.2 ms GPU a frame, 253 draw calls (budget 400), 4.97 million triangles. Building memory peaked at 130 MB over the two-minute flight (budget 260) |
| `make test`, `make lint`, `make scene-check` | **Pass.** Python 106 and 1 expected failure, engine 79, web 20 tests; all 16 scene checks (`eval/results/scene_20261206-0200.json`). Gate: `scene`, `perf` and `ui` pass; later phases' suites have no results yet |

### The Phase 3 gap, closed (production build, 20 Mbit/s, 40 ms, gzip, cold cache)
| Measure | Phase 3 | Now | Budget |
|---|---|---|---|
| First paint (app + manifest + first-paint data) | 5.07 MB, 2.77 s | **0.97 MB**, 0.93 s | 3 MB |
| Time to first building on screen | 5.04 s | **1.92 s** | 2.5 s |
| Walled City view fully loaded | 10.82 MB, 6.14 s | **5.74 MB**, 3.02 s | 12 MB |
The 30 MB of Phase 3 was measured on the development server (uncompressed, every imagery and AO
tile within 16 km). How: `docs/14` #61-#63.

### What is generated (all listed in About, from `config/about.yaml`)
Facades and lit windows; sky, haze, light, shadows, street glow and night bloom; trees on the
land-cover tree class; traffic and trains; the metro viaduct, piers and stations; battlements along
the mapped wall lines; landmark models on their mapped outlines; kites (Makar Sankranti) and
string lights (Diwali night). Their positions are real (map data); their shapes are not.

### Remaining work
1. **Walled City pink wash (MUST J-01) shows nothing.** The shader and the bake flag are in
   place; no sourced Walled City outline exists in the open data (Proposed change 11). Owner.
2. **Landmarks with no mapped outline get no model:** Chandpole Gate, Jaigarh Fort, Nahargarh
   Fort (they show their mapped buildings and walls). An outline in OpenStreetMap would fix it.
3. **A real phone** at Lite has not been measured (Proposed change 4).
4. **Hindi** strings and the About text in Hindi need a native reviewer.
5. **Ultra tier SSAO** (docs/05 section 6) is not built; Ultra has shadows at 4096 and bloom.
6. **Landmark model heights follow the data.** Where the satellite estimate under an outline is
   low (Birla Mandir's spires, for one), the model is squat; no height was typed in to fix it.
7. **Tap a building for its height source** (N-14, SHOULD) and chowkri names (J-06, SHOULD) are
   not built. No chowkri names are in the data.
8. Owner items carried over: Walled City wards (Proposed change 8).

## Phase 3 in detail
Code: `packages/engine/src/` (engine, terrain, buildings, chunk worker, scheduler, camera, readout,
quality governor) and `apps/web/src/` (shell). Decisions #52-#60 in `docs/14`. Run it with `make web`
after `make scene`; `make ui-test` runs the Playwright probe against the installed Chrome.

### Acceptance (`eval/results/ui/fps.json`, `eval/results/perf_20261205-1930.json`)
| Check | Result |
|---|---|
| The whole DETAIL extent loads and streams | **Pass.** Wide, close and Walled City views checked by screenshot; tiles stream and evict while flying |
| 60 fps on a desktop GPU at High, orbiting the Walled City | **Pass.** 59.9 fps median, 59.5 at the 5th percentile, 4.4 ms GPU a frame, 67 draw calls (Apple M4 Pro, vsync 60 Hz) |
| 30 fps on a mid-range phone at Lite | **Pass, emulated.** 59.9 fps median in a 390 x 844 touch viewport with the CPU slowed 4x on this Mac's GPU. Not a real phone (Proposed change 4) |
| No console errors | **Pass.** None in any run |
| Memory bounded over a two-minute flight | **Pass.** Building memory peaked at 108 MB (High budget 260 MB); JS heap 17.1 MB then 14.5 MB |
| `make test`, `make lint`, `make scene-check` | Pass (Python 99, engine 45, web 15 tests) |

### Remaining work (at the end of Phase 3; items 1 and 2 closed in Phase 4)
1. **First-view size.** About 30 MB arrives before the first view is ready against a 3 MB budget
   (docs/05 section 15). Measured on the Vite development server: uncompressed, unbundled code,
   and every ambient occlusion tile near the camera (1 to 2.4 MB each). Measure on a production
   build with compression, then cut it (load AO and 10 m imagery after the first view). The
   advisory `perf` gate fails on this.
2. **Time to first building** is not recorded yet (`perf.time_to_first_building_s_max`).
3. **A real phone** at Lite has not been measured (Proposed change 4).
4. Owner items: a sourced Walled City outline (Proposed change 11) and Walled City wards (8).
5. A macOS pop-up blocked the Claude app's built-in preview of the dev server on 5 Dec 2026;
   `make web` in a terminal works.

## Phase 2 in detail
Code: `scripts/scene/` (see its README), run by `make scene` then `make scene-check`. Decisions
#40-#51 in `docs/14`; as-built format notes in `docs/04` sections 6, 7, 8 and 9. The scene folder
(about 46 MiB, 119 files) is **not in git** (owner's choice, #40): bake it from `data/raw/`.

### Acceptance
| Check | Result |
|---|---|
| `make scene` and `make scene-check` pass | **Pass.** All 16 checks (`eval/results/scene_20261205-1904.json`) |
| Grid round-trip under 0.1 m across DETAIL | **Pass.** 0.0008 m (REGION 0.007 m, limit 5 m) |
| Every building has exactly one height source; the four counts sum to the total | **Pass.** Checked in the manifest and again by decoding every chunk |
| No file over 25 MiB | **Pass.** Largest file 2.3 MiB (an AO tile); largest chunk well under |
| Chunk decode round-trip within the quantisation step | **Pass.** Unit tests, plus a full decode of all 81 chunks |
| One attribution entry per dataset used | **Pass.** 10 credit lines cover 35 raw records; 5 records listed as not used, with the reason |
| Every `must` landmark snapped | **Pass.** 20 of 20 (31 of 34 snappable in all) |
| `make test`, `make lint` | Pass (Python 99 tests, 1 expected failure from Phase 0; TypeScript 15) |

### Manifest stats block (scene `02a995daae`)
| Measure | Value |
|---|---|
| Buildings | 856,203 |
| Height source: curated | 0 (0.00 %): no landmark height has a source yet |
| Height source: mapped | 198 (0.02 %) |
| Height source: satellite | 404,223 (47.21 %) |
| Height source: default | 451,782 (52.77 %) |
| Chunks | 81 |
| Chunk bytes | 21,378,025 (gzip about 16.1 MB) |
| Bytes per building | 20.7 (target 25-40) |
| Far LOD | 5,494 buildings, 3,538 road pieces, 155,062 bytes |
| Labels | 602 (374 localities, 150 wards, 25 landmarks, 6 gates, 13 bazaars, 20 water, 14 metro); 137 with a Hindi name |

### What the bake found
- **Heights: the satellite rule was loosened on evidence** (`docs/14` #51). As written (footprint
  shrunk by 2 m, at least 4 pixels of the 4 m raster) it rejected 79 % of footprints for too few
  pixels, because Jaipur's footprints are small (median 58.7 m2), and left 80.29 % at a default.
  Measured on the bake's data (`eval/results/height_rule_20261205-1901.json`):

  | Shrink, pixels | Satellite share | Error against mapped heights (median / mean) | Drift against the written rule (median / 90th pct) |
  |---|---|---|---|
  | 2 m, 4 (as written) | 19.7 % | 3.17 m / 4.56 m (145 buildings) | 0 / 0 |
  | **1 m, 2 (chosen)** | **47.2 %** | 3.26 m / 4.39 m (168) | 0.10 m / 0.56 m |
  | 0 m, 1 | 67.8 % | 3.22 m / 4.54 m (176) | 0.16 m / 0.75 m |
  | Default heights, for comparison | | 4.20 m / 11.58 m (198) | |

  The reference is small and leans to larger buildings (floor counts converted at the assumed
  3.2 m a floor), so the small houses that the change brings in are the least checked; their
  estimates fall between 2.9 and 8.1 m (10th to 90th percentile).
- **No Walled City outline.** OpenStreetMap maps only short pieces of the old city's wall (near
  Chandpole and Ajmeri Gate); the 27 km of mapped "city wall" are the hill walls above Nahargarh.
  No Walled City area exists either (Overpass area query). The bake writes no outline and no
  building carries the Walled City flag; nothing was drawn by hand. This blocks the Walled City pink
  wash (Phase 4) until an outline is sourced. Proposed change 11.
- **Landmarks.** All 20 `must` landmarks snap. 8 placed landmarks have no outline and stand at a
  point (Badi and Chhoti Chaupar, Chaugan, Chandpole Gate, Jaigarh Fort, Nahargarh Fort, Statue
  Circle, Sindhi Camp); hero models for the two forts will need an outline in Phase 4. Three
  optional landmarks do not snap: Jawahar Kala Kendra (the map has it 1,676 m from the seed: the
  seed looks wrong), Surajpole Gate (the only "Suraj Pol" mapped is Amer Fort's, 7.4 km away) and
  Zorawar Singh Gate (not named in the map). Jaigarh Fort snaps only because "Jaighar Fort", the
  OpenStreetMap spelling, was added to its names.
- **Wards:** OpenStreetMap holds 92 ward relations inside the municipal corporation (admin level
  10), named only by a number, with no source, date or corporation. That matches neither the
  150-ward file nor any delimitation that can be confirmed, so they are not used: the Walled City
  hole of Proposed change 8 stays open.
- Roads: 16,010.88 km in the chunks (Phase 1 raw count 16,011.59; the gap is simplification),
  78.87 km of it on bridges; rail 209.84 km. Imagery stretch and SCL rules: `docs/14` #49.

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
- City walls: 53 ways, 27.25 km (Phase 2 found these are almost all the hill walls above
  Nahargarh, not the old city's wall). City gates: 22, but **only 5 carry a name** (Ajmeri Gate, Bhairav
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

`make synth`, `eval`, `eval-fast` and `snapshot` still print "not implemented" and exit
3. `python -m eval.gate` now compares thresholds: the `scene` suite passes, and the gate fails
overall until the later required suites have results.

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
5. ~~Where baked scenes live.~~ Decided 5 Dec 2026: out of git, baked locally, uploaded at deploy
   (`docs/14` #40).
6. **Small wording fixes.** Rule 9 forbids committing anything in `data/raw/`, yet `MANIFEST.md`
   there is meant to be tracked; rule 10's field list lacks `is_synthetic`, which `docs/11` requires.
7. **Repo map.** Add `contract/`, `tests/`, `make install` and `make lint` to `CLAUDE.md`.
8. **Wards (new, from Phase 1).** Find boundaries for the former Heritage corporation, or relabel the
   Wards layer. `docs/03` D9 and `docs/06` section 5 assume one 150-ward file covers the city; the
   open file does not.
9. **Docs to correct (new).** `docs/03` D5 and `HANDOFF.md` say an Earth Engine project is needed; it
   is not. `docs/03` D9 points at OpenCity, which refuses automated downloads.
10. ~~Satellite height thresholds.~~ Settled 5 Dec 2026 on measured evidence: 1 m shrink and 2
    pixels, satellite share 47.21 % (`docs/14` #51). To revisit, edit `buildings.satellite` in
    `config/city.yaml` and re-bake (about two minutes).
11. **A source for the Walled City outline (new, Phase 2).** Options: map the old city wall in
    OpenStreetMap (the bake then derives the outline by itself), or find a published outline with a
    licence (for example the World Heritage property map). Until then the Walled City pink wash in
    Phase 4 has nothing to follow.

## Open questions for the owner
1. Both layers, or the 3D city only? (The kit assumes both; Phases 0–4R alone give the city.)
2. ~~Licence for the public repo?~~ Decided 5 Dec 2026: MIT (`LICENSE`, `docs/14` #37).
3. Is there an Indian entity or Rajasthan-based partner for the government route (`docs/17` section 6)?
4. Will anyone capture hero landmarks for L3 realism, and with whose permission?
5. Who is the native Hindi reviewer?

## Known unknowns (resolve during the build)
- How good the satellite heights are on small houses: the reference set of mapped heights is
  mostly larger buildings (`docs/14` #51).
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
| 2026-12-05 | Phase 2 finished: the bake and its validator written with tests; one extra OSM fetch for landmark outlines; scene baef130120 with 856,203 buildings, all 16 scene checks passed; the gate compares thresholds; two owner decisions raised (heights, Walled City outline) |
| 2026-12-05 | Open items finished at the owner's request: satellite height rule loosened to 1 m and 2 pixels on measured evidence (#51); re-baked as scene 02a995daae, all scene checks passed; OSM ward relations checked and not used (no source or date) |
| 2026-12-05 | Phase 3 finished: engine and shell built with tests; scene re-baked as cb90cc4783 (tier table in the manifest); `make ui-test` passed 3 of 3; first-view size over budget, recorded as remaining work |
| 2026-12-06 | Phase 4 finished: first view cut from 5.07 MB to 0.97 MB and first building to 1.92 s at 20 Mbit/s (per-chunk raster tiles, scene re-baked as 0ee2c40de5); sun, sky, facades, shadows, water, roads, trees, traffic, metro and trains, walls, 13 landmark models, labels, layers, date presets, About from the manifest in English and Hindi; acceptance checks run with `make ui-test` |
| 2026-12-06 | Phase 4R Session A finished: weather presets with 8 s cross-fades, wetness, puddles, ripples, rain streaks, cloud layer and cloud shadows, reactions; 21,361 places with icons, two-step cards, search and building highlight; clickable roads, bridges, landmarks and stations by GPU picking; bridge decks, parapets and piers; scene re-baked as 4304d7c2d9; Session A acceptance passed |
| 2026-12-06 | Phase 4R Session B finished: generated vehicles in the configured mix with parked ones along the bazaars, people with a baked vertex-animation figure and umbrellas in rain, metro station models and trains that dwell 30 s both ways, street-level look-around with mini-map, opt-in motion sensor and watermarked 4096 x 2048 image export, About lines; scene re-baked as 25bf7492b1; Session B acceptance passed |
| 2026-12-06 | Phase 5 finished: network of 106 nodes snapped by name (four names not in the map, listed); labelled synthetic panel scaled to the two sourced totals; background forecast and event overlay; 15-minute simulator with nine interventions, ranking and break point; v1 API with contract and curl examples; simulator invariants 1.0, forecast MASE 0.68 on synthetic data |
| 2026-12-06 | Phase 6 finished: 18-agent team with a LangGraph graph and an identical plain loop, typed proposals, critic C1-C7, stress tests, ranker, explainer and verifier in English and Hindi, messenger drafts, watcher and ask; seven agent eval suites and gold sets; gate passes; gate shown to fail with conservation and the verifier broken on purpose |
| 2026-12-07 | Phase 7 finished: EventFlow workspace in the twin (rail, overlays, heat strip, inspector, Plan with AI with Approve / Reject, before / after, AI team, break point, evidence, tables, brief, traveller and kiosk), offline snapshot (`make snapshot`), TypeScript types from the contract; Ramganj Chaupar restored to the network (#112) with data, evals and snapshot regenerated; gate passes; demo flow passes with the API down |
| 2026-12-07 | Phase 8 finished: metrics report with a source for every figure, README results and credits generated, accessibility probe (axe, keyboard) passing after a global focus rule, full `make ui-test` 25 of 25, gate passes; Phase 9 prepared (`make deploy-prep`, headers, wrangler config) |
| 2026-12-07 | Phase 9 finished: deploy build previewed under the local Workers runtime and walked through (both options approved: node-bins over the line 146 to 95); two layout bugs fixed (#117); deployed to Vercel at the owner's request (#118) with headers from `_headers` and the Git connection removed; live smoke test on desktop and an emulated phone passes every first-view budget; `docs/WHAT_IS_DEPLOYED.md` written |
| 2026-12-07 | Layout fix from the owner's screenshot: a probe found overlapping panels in 24 of 35 views; panels now follow measured edges (`src/hudLayout.ts`, #119); the probe passes 56 views on the production build and on the live site; redeployed; `make ui-test` 26 tests |
| 2026-12-07 | Phone street view decluttered at the owner's request: street share of a 390x844 screen 21.4% to 68.6% (70.9% on an emulated touch phone), nine panels to five, touch hint and tap tolerance (#120); `make ui-test` 26 of 26; redeployed and checked on the live site |
