# 00 — Research brief

Researched 5 December 2026. Links for every claim are in `docs/SOURCES.md`. Re-check anything dated
before you quote it publicly.

How each reference was read:

- **Mumbai 3D** was opened in a browser and inspected from the outside: visible UI, the About panel,
  the list of files the page requests, and the public `manifest.json`. Its code was not read or copied.
- **EventFlow Twin's live site** (`eventflow-twin.vercel.app`) blocks automated readers. Its screens
  are described in section 2.6 from two screenshots supplied by the owner on 5 Dec 2026. The
  architecture comes from the project's GitHub repository (`Yashpetkar7/eventflow-twin`, last commit
  18 Nov 2026).

---

## 1. Reference A — Mumbai 3D

### 1.1 What it is
An interactive 3D model of Greater Mumbai that runs entirely in the browser as a static site.
Headline on the page: "Greater Mumbai · 5,94,244 buildings placed from the map".

### 1.2 What the user sees
| Area | Content |
|---|---|
| Top-left card | Wordmark "MUMBAI मुंबई", the building count, one outbound link |
| Top-right bar | Compass, toggles **Labels / Wards / Region**, detail selector (**Auto**, Lite, Low, Medium, High, Ultra), **About** |
| Centre | Hint: drag to move, pinch or scroll to zoom, right-drag or Ctrl-drag to turn, WASD to fly |
| Bottom-left card | Locality and ward under the camera, latitude / longitude, eye height in metres |
| Bottom dock | Fly-to chips (Marine Drive, Gateway of India, CSMT, Sea Link, Worli, Haji Ali, BKC, Dharavi, Airport, Powai Lake, National Park, Pagoda, Atal Setu, Whole city, Metro region), a time slider with an IST clock, presets Sunrise / Midday / Golden hour / Night |
| Loading screen | Wordmark, progress bar, real stage names ("Laying out terrain and coastline", "Raising buildings from their footprints") |
| In the scene | Extruded buildings with facades, lit windows and street lights at night, ward outlines and names, locality names, landmark pins, a stadium, water, trees |

### 1.3 The About panel (the part worth copying as an idea)
It tells the visitor exactly what is real and what is generated.

- **Where heights come from** (shares of all buildings): published tower heights 0.0 %, mapped height or
  floor count 2.0 %, estimated from satellite 71.9 %, default for small structures 26.1 %.
- 235 towers of 150 m and up use published heights from Wikipedia, matched to footprints. 12,073 more
  carry a height or floor count in the map. The rest use Google Open Buildings 2.5D.
- **Real:** footprints and positions; terrain, coastline, creeks, lakes; roads, flyovers, bridges, rail
  and metro alignments; ground and roof colour from satellite imagery; tree and mangrove cover; sun
  position for one fixed date (15 January).
- **Generated:** window and facade patterns, room interiors, rooftop tanks, tree shapes, wave motion,
  traffic, street and window lights, and five hand-built landmark models on their real footprints.
- **Limits:** the satellite height estimate levels off near 100 m, so unmapped towers between about
  100 m and 150 m read too short; ground imagery is 10 m per pixel, so streets blur up close.

### 1.4 Data it credits
| Layer | Dataset |
|---|---|
| Buildings, roads, rail, water, boundaries | Overture Maps Foundation release 2026-10-21.0 (includes OpenStreetMap, Google Open Buildings, Microsoft ML Buildings) |
| Terrain | Copernicus DEM GLO-30 |
| Ground imagery | Copernicus Sentinel-2 L2A, median of seven dates |
| Height estimates | Google Open Buildings 2.5D Temporal (2023), CC BY 4.0 |
| Tallest towers | Wikipedia list of tallest buildings in Mumbai |
| Tree and mangrove cover | ESA WorldCover 2021 v200 |
| Metropolitan boundary | OpenStreetMap relation |

### 1.5 How it is built (observed from requests and the manifest)
- **Renderer:** three.js 0.170.0 loaded as ES modules from a CDN. Modules requested: MapControls,
  OrbitControls, EffectComposer, RenderPass, UnrealBloomPass, ShaderPass, OutputPass, Sky,
  LineSegments2 / LineMaterial. No framework.
- **Code:** one `main.js` plus one `worker.js` started four times (a worker pool).
- **Hosting:** Cloudflare Workers, with code under `/a/<hash>/` and data under `/d/<hash>/`
  (content-hashed, so both can be cached forever).
- **Fonts:** Josefin Sans (wordmark), IBM Plex Sans, IBM Plex Mono.
- **Scene data is pre-baked.** One `manifest.json` describes everything:

| Manifest field | Value | Meaning |
|---|---|---|
| `origin` | lat 19.07, lon 72.88 | Centre of a local metric grid |
| `extent` | −16000, −24000, 16000, 24000 | Detailed area: 32 × 48 km, in metres |
| `chunk` / `tile` | 4000 / 1000 | 4 km chunk files, each split into sixteen 1 km tiles |
| `ncx` × `ncy` | 8 × 12 | Grid of chunks; 77 of 96 contain buildings |
| `chunks[].n/s/m/r` | 16 counts each | Per-tile counts, so the client can prioritise before download. `n` sums to the 5,94,244 buildings; the meaning of `s`, `m`, `r` was not confirmed |
| `height` | 20 m per pixel, 1600 × 2400 | Terrain raster as a PNG |
| `masks` | 12.5 m per pixel | Water / vegetation / paved masks as a PNG |
| `sat` | 10 m per pixel, 2 × 3 tiles of 1600 px | Satellite ground texture as JPEGs |
| `region` | 100 × 112 km, imagery at 40 m, terrain at 80 m | The surrounding metro region, terrain and imagery only |
| `sky` | 75 chunks, 41,920 buildings, 4,838 roads | Read as a far level of detail (tall buildings and main roads only); inferred from the counts, not confirmed |
| `stats` | total 6,00,704; satellite 4,31,690; default 1,56,706; measured 5,442; floors 6,631; published 235 | Feeds the About panel |
| `labels` | 976 entries with a kind (ward, locality, ...) | Label layer |
| `landmarks` | 11 entries with footprint ring, angle, length, width | Hand-built models are placed on real footprints |
| `lonlat` | polynomial coefficients | Grid metres → lon/lat for the readout |

- **Size:** the 77 building chunks total 22.6 MB for 5,94,244 buildings: about **38 bytes per building**.
  Other files: `ao.png` (baked ambient occlusion), `sat_lo.jpg`, region tiles.

### 1.6 Lessons for Jaipur
1. Bake everything offline into a compact, chunked, content-hashed format. The site is then static.
2. Ship a manifest with per-tile counts so the client decides what to load first.
3. Use a height ladder (published → mapped → satellite → default) and **publish the split**.
4. A separate far LOD and a region ring make the city feel placed in its landscape.
5. Be explicit about real versus generated. It is the reason the model is trusted.

---

## 2. Reference B — EventFlow Twin (Dubai)

### 2.1 What it is
From its README: an agentic-AI digital twin that forecasts metro-station crowding and road pressure
around large events on Dubai's Sheikh Zayed Road / Trade Centre corridor, and recommends interventions
that a human planner approves. Built by three students as an exhibit prototype, English and Arabic,
designed to run fully offline.

### 2.2 Product
- **Users:** event mobility planner, operations duty manager, booth visitor.
- **Core flow:** pick an event (venue, date, hours, attendance) → hourly crowding forecast per station
  with a p10 to p90 band → station-hours over a comfort line (load factor above 0.85) highlighted on a
  3D map and a heat-strip timeline → "Plan interventions" → three ranked options with predicted effect,
  cost proxy and rationale → Approve / Reject → re-simulation with a before / after scoreboard →
  evidence panel (backtest accuracy, data sources, SYNTHETIC badges, approval log).
- Also: break-point view (the crowd size at which a station tips over), incident what-ifs (train fault,
  rain, heat, crowd surge), a duty-shift "watcher", a touch kiosk mode, table views, an exportable brief.

### 2.3 Architecture
| Part | Technology | Role |
|---|---|---|
| Forecast | Python | Same-weekday quantile background + a parametric event overlay; LightGBM backtested, not served |
| Simulator | NumPy | 15-minute bins, timetable capacity per line and direction, seven typed and bounded interventions, fluid queue, conservation-tested |
| Agents | LangGraph | 18 agents: 16 in five layers plus 2 standing agents; models propose, route and explain; code simulates, checks, ranks and decides |
| API | FastAPI, Pydantic v2 | Stateless, versioned contract |
| Web | Next.js, react-three-fiber, zustand | 3D twin on a baked offline scene, workspace, kiosk, EN/AR with RTL |
| Eval | pytest suites + a gate | forecast, simulator, agents, red team, orchestration, safety, latency |

Agent layers: Command (supervisor) → Understand (intake, forecast, diagnosis) → Propose (four
specialists in parallel, composer) → Test and challenge (simulation, critic, stress test, ranker) →
Explain and govern (explainer, verifier, messenger), plus a watcher and an "ask the twin" agent.

### 2.4 Principles worth keeping
1. Numbers come from deterministic tools; a verifier rejects any text with a number that is not a tool
   output or an input.
2. Nothing is applied without a human Approve click; approvals are logged.
3. Synthetic data and assumptions are labelled everywhere.
4. No endorsement claims.
5. Every figure in a document traces to a file in `eval/results/`.
6. Offline first: recorded model answers, a cached API snapshot, a baked scene.

### 2.5 Its kit format
`CLAUDE.md`, `MASTER_BUILD_PROMPT.md` (phases with acceptance checks), numbered `docs/`, `config/*.yaml`,
`eval/thresholds.yaml`. This kit follows the same format so the team can work the same way.

### 2.6 What the live site shows (owner's screenshots, 5 Dec 2026)
**Planner workspace** ("Interactive digital twin demonstrator · Sheikh Zayed Road corridor"):
| Area | Content |
|---|---|
| Header | SYNTHETIC baseline badge, Guided demo, How it works, Touch kiosk, language toggle |
| Notice bar | "Public research demo ... Baseline demand is synthetic and scenario values are assumptions. Not an RTA system and not endorsed by RTA." |
| Left rail | Event cards (a sourced past event, a demo scenario, a hypothetical one, Custom event); Scenario / Settings; attendance slider; conditions Normal / Hot day / Rain; metro share shown as an assumption; 3D twin / Table switch; Clear approved plans |
| Scene | Clock and event card; four KPI tiles (corridor peak load, over-threshold station-hours, trains per hour now, plans applied); stations as stacked columns with a threshold ring and a "name · load %" label; landmark labels; legend with shape as well as colour; camera buttons (Overview, Station close-up, Top-down, Fly-through, Auto-orbit, Landmarks), recentre, zoom, full screen; data credits line |
| Timeline | Play button, scrubber, speed; heat strip of stations × hours |
| Right panel | Tabs Station · AI plan · AI team · Ask · My plan · Alerts · Report. Station card: load now, riders this hour, peak today, hours over threshold, load curve against the 85 % line. **Break point** card: "crosses the comfort line at about N visitors", headroom bar, and a sensitivity table by free space on arriving trains |
| Footer | Standing disclaimer: synthetic demand, assumptions, data credits, not endorsed |

**Visitor kiosk** ("Dubai metro · event crowd planner"):
- "What brings you here?" with two paths: **I'm planning the event** (see the crowd, ask the AI,
  approve a plan) and **I'm travelling to the event** (find the best time and station to leave from).
- "Show me in 60 seconds" guided demo. Text size, contrast and language controls. "Start again".
- **Looking around:** tapping a landmark opens a card with a short description and "Back to the
  corridor"; nearby landmark labels are tappable.

Ideas carried into Jaipur Twin from these screens: the traveller path, the break-point card with a
sensitivity table, shape-plus-colour legends, camera preset buttons, landmark cards, the standing
notice bar, text-size and contrast controls.

---

## 3. What changes for Jaipur

| Topic | Dubai / Mumbai reference | Jaipur |
|---|---|---|
| Crowding mode | Metro stations on one corridor | **Streets first.** Events crowd the Walled City bazaars, gates and chaupars, the roads to venues and the hill road to Amer. The metro is one 11.97 km line with 11 stations |
| Demand data | Open metro ridership (Dubai) | No open hourly ridership or footfall feed found. Demand is **synthetic and labelled**, calibrated only to published totals |
| Events | Fixed venues | Fixed venues (JLF, IPL) **and moving processions** (Teej, Gangaur) **and area-wide festivals** (Diwali evenings, Makar Sankranti) |
| Interventions | Extra trains, shuttles, staggered exit | Add what Jaipur Police already do: no-vehicle windows in the Walled City, one-way pedestrian loops, free e-rickshaw loops, junction diversions, park-and-ride |
| Terrain | Flat coast | **Aravalli ridges.** Nahargarh, Jaigarh and Amer sit on hills; terrain is a main character |
| Heights | Many towers; published list matters | Low-rise city. The satellite estimate (good to about 100 m) covers almost everything; a short curated list handles monuments and the few towers |
| Second language | Arabic (RTL) / Marathi wordmark | Hindi in Devanagari (left to right) |
| Character | Sea, Sea Link, skyline | The pink Walled City on its grid, city wall and gates, forts, Jal Mahal in its lake |
| Existing government twin | Not researched | **The state already owns "3D City Jaipur"**, a survey-grade model. See `docs/17` before pitching |

## 4. Jaipur findings that shape the build

**Governance and boundaries**
- The two municipal corporations (Heritage and Greater) were merged into a single Jaipur Municipal
  Corporation by an order of March 2025; the 250 old wards were to be reorganised into **150 wards**.
- Open ward polygons exist (OpenCity, 150 wards, KML; republished by Bharatlas as GeoJSON / Parquet).
  **Caution:** the OpenCity file is titled "Greater Jaipur Nagar Nigam Wards 2024". Verify whether it
  is the pre-merger Greater corporation or the post-merger city before labelling the layer.
- The JDA region was 2,940 sq km under Master Development Plan 2025 and was expanded in October 2025 to
  about 6,000 sq km (679 villages added), in 27 zones. Master Plan 2047 is not yet published as a draft.

**Metro**
- Pink Line: Mansarovar to Badi Chaupar, 11.97 km, 11 stations (8 elevated, 3 underground beneath the
  Walled City bazaars). Daily ridership: 55,068 (July 2024, Wikipedia); "around 60,000 a day (2026)"
  (Metro Rail News).
- Phase 2 (Orange Line): Prahladpura to Todi Mod, about 41 km, 36 stations, ₹13,037.66 crore; Union
  Cabinet approval 8 April 2026; foundation stone 4 July 2026; target September 2031. Sources differ on
  the station count (35 or 36): show it as "under construction" and cite the PIB release.
- Phase 1C (Badi Chaupar to Transport Nagar) and 1D (Mansarovar to Ajmer Road Chauraha): sources give
  different lengths for 1C (2.35, 2.85 and 3.41 km). Do not print a length without choosing a source.

**Traffic**
- TomTom Traffic Index 2025: average congestion 58.7 %, 29 min 16 s for 10 km, 17.5 km/h in rush hour,
  121 hours lost per year. Usable as a calibration target for the road model. TomTom data itself is not open.
- Camera and ITMS feeds (Abhay Command Centre, Smart City ICCC) are not open data. Do not imply access.

**Events (dates verified, see `config/events.yaml`)**
- Jaipur Literature Festival 2027: 14 to 18 January, Hotel Clarks Amer, JLN Marg. The 20th edition.
  Day 1 falls on Makar Sankranti, the city-wide kite festival: a ready-made headline scenario.
- Teej 2026: 15 August. Procession route from City Palace (Janani Deori) through Tripolia Gate, Tripolia
  Bazaar, Chhoti Chaupar and Gangauri Bazaar to Chaugan Stadium, with staged traffic diversions.
- Diwali 2026: 8 November (Dhanteras 6 November). In 2025, parts of the Walled City were no-vehicle
  zones from 6 pm on four evenings, with one-way routes and 100 free e-rickshaws from 6 to 11 pm.
- IPL at Sawai Mansingh Stadium: four home matches in 2026 (25 April, 1, 9 and 19 May). Capacity is
  quoted as "about 30,000" and as 24,000 depending on the source.
- Monuments (Rajasthan Economic Review 2025-26, via a secondary source): 2025 domestic visits Hawa Mahal
  18.24 lakh, Amber 18.15 lakh, Nahargarh 12.22 lakh, Jantar Mantar 11.63 lakh. Amer Fort averaged about
  6,270 visitors a day over the past year (May 2026 report).

**Data availability**
- Buildings, roads, water, boundaries: Overture Maps (latest release seen: 2026-10-21.0, schema v2.0.0).
- Heights: Open Buildings 2.5D Temporal covers South Asia, 2016 to 2023, 4 m effective resolution,
  CC BY 4.0 or ODbL.
- Buses: an unofficial Jaipur bus GTFS exists (60 routes, 903 stops, 1,421 trips; built from the Chalo
  public scheduler by reclaim.city; **no licence stated**). Treat as reference, not as redistributable data.
- Building count for Jaipur: **not known until the pipeline runs.** The sandbox used for this research
  could not reach the Overture bucket. Phase 1 prints the real number.

**Hosting and tooling**
- Cloudflare Workers static assets: 25 MiB per file; 20,000 files on the free plan, 1,00,000 on paid;
  requests to static assets are free.
- three.js: r186 was current in September 2026. `WebGPURenderer` is the project's focus, but a May 2026
  forum report measured it slower on the CPU than `WebGLRenderer` for many-mesh scenes. This kit starts
  on `WebGLRenderer` and records the choice in `docs/14_DECISIONS.md`.

**Privacy**
- India's Digital Personal Data Protection Rules, 2025 were notified on 14 November 2025, with a phased
  rollout. The twin stores no personal data: demand is aggregated per node and time bin. Keep it that way.

## 5. Related open projects (prior art, not sources)
- `jayprajapati009/mumbai-map`: South Mumbai in three.js from OpenStreetMap footprints, day / night and
  simulated traffic. Useful to see a smaller-scale approach.
- `krish2105/Jaipur-Traffic-Intelligence-Platform` (PRAVAAH): a Jaipur traffic concept whose seed profile
  reproduces the published TomTom measurements. Useful context for the road model.
