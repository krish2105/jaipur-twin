# 10 — Feature list

Priority: **M** must, **S** should, **C** could. Phase refers to `MASTER_BUILD_PROMPT.md`.
"From" shows where the idea comes from: **A** = Mumbai 3D reference, **B** = EventFlow Twin reference,
**J** = new for Jaipur.

## City layer — scene
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| C-01 | Every mapped building in the 36 × 36 km extent, extruded from its real footprint | M | 2–3 | A | Count on screen equals `manifest.stats.total` |
| C-02 | Height ladder: curated → mapped → satellite → default, with the split published | M | 2 | A | Four counts sum to the total; About shows the percentages |
| C-03 | Real terrain: Aravalli ridges, forts on hills, buildings seated on slopes | M | 2–3 | A+J | No floating or buried buildings on the Nahargarh and Amer slopes (screenshot check) |
| C-04 | Satellite ground colour and per-building roof colour | M | 2–3 | A | Imagery dates listed in About |
| C-05 | Baked ground ambient occlusion | M | 2–3 | A | Old-city lanes read darker than bazaars |
| C-06 | Roads, flyovers, rail and metro alignments | M | 2, 4 | A | Classes drawn with correct relative widths |
| C-07 | Water bodies with shoreline (Man Sagar, Maota, Talkatora) | M | 4 | A | Jal Mahal stands in water |
| C-08 | Tree cover from land-cover data | S | 4 | A | Trees never inside a footprint |
| C-09 | Region ring: terrain and imagery for 108 × 108 km | M | 2–3 | A | Region toggle zooms out cleanly |
| C-10 | Far level of detail for the skyline | M | 2–3 | A | No visible hole beyond the streamed radius |
| C-11 | Streaming by 4 km chunks and 1 km tiles with a worker pool | M | 3 | A | Fly across the city without a main-thread stall over 50 ms |
| C-12 | Content-hashed, immutable scene files | M | 2, 9 | A | A re-bake changes the hash; old tabs keep working |

## City layer — light and life
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| L-01 | Time-of-day slider with an IST clock | M | 4 | A | Sunrise and sunset match an almanac within 3 minutes |
| L-02 | Presets: Sunrise, Midday, Golden hour, Night | M | 4 | A | One tap each |
| L-03 | Procedural facades with lit windows at night | M | 4 | A | No shimmer at distance |
| L-04 | Street glow and night bloom | S | 4 | A | Only at High and above |
| L-05 | Near-field shadows | S | 4 | A | High and Ultra only; no shimmer when orbiting |
| L-06 | Warm dust haze by day, cool at night | M | 4 | J | Forts fade with distance |
| L-07 | Illustrative traffic with head and tail lights | S | 4 | A | Labelled "illustrative" in About |
| L-08 | Metro trains running on the Pink Line | S | 4 | B | Paced by the configured headway |
| L-09 | Date preset: Makar Sankranti kites | S | 4 | J | Off at night and under reduced motion |
| L-10 | Date preset: Diwali night bazaar lights | S | 4 | J | Forces evening; listed as generated |

## City layer — Jaipur character
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| J-01 | Walled City pink wash inside the wall polygon | M | 4 | J | Visible edge at the wall line; roofs unchanged |
| J-02 | City wall and gates on mapped alignments | M | 4 | J | Gates clickable, named |
| J-03 | Fort ramparts following the ridges (Amer, Jaigarh, Nahargarh) | S | 4 | J | Walls follow terrain without gaps |
| J-04 | Hero landmark models on real footprints (MUST set, 12) | M | 4 | A | Each model within its footprint; under 20k triangles |
| J-05 | Second set of landmark models | C | later | J | — |
| J-06 | Chowkri and bazaar names in the Walled City layer | S | 4 | J | English and Hindi |

## City layer — navigation and interface
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| N-01 | Drag, zoom, rotate, tilt, WASD fly, touch gestures | M | 3 | A | Works with mouse, trackpad, touch, keyboard |
| N-02 | Landmark fly-to chips, plus Walled City / Whole city / Region | M | 4 | A | 15 chips |
| N-03 | Readout: locality · ward, lat/lon, eye height | M | 3 | A | Ward correct at 10 test points |
| N-04 | Layer toggles: Labels, Wards, Walled City, Metro, Region | M | 4 | A+J | Each independent |
| N-05 | Detail selector with Auto and five tiers | M | 3 | A | Auto steps up and down by measured frame time |
| N-06 | About panel generated from the manifest | M | 4 | A | No hand-typed number |
| N-07 | English / Hindi toggle | M | 4 | B+J | Every string switches without reload |
| N-08 | Loading screen with real stage names | M | 3 | A | Lifts when the first view is complete |
| N-09 | Shareable deep links (camera, time, layers) | S | 4 | J | Paste a link, get the same view |
| N-10 | Compass, north-up reset | M | 3 | A | — |
| N-11 | Phone layout, Lite tier | M | 3–4 | A | 30 fps on a mid-range phone |
| N-12 | Offline after first load (service worker) | S | 9 | B | Reload with the network off works |
| N-13 | Search for a locality or landmark | C | later | J | — |
| N-14 | Tap a building: height and where the height came from | S | 4 | J | Shows the height source for that building |
| N-15 | Measure distance tool; photo mode | C | later | J | — |

## City layer — realism pack (Phase 4R, docs/16)
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| R-01 | Weather presets: clear, haze, overcast, light rain, cross-faded | M | 4R | J | One tap each; 8 s fade |
| R-02 | Wet streets: darker, glossy, puddles, ripples, light smear at night | M | 4R | J | Visible at dusk in a bazaar |
| R-03 | Rain streaks and near-camera splashes | M | 4R | J | Subtle; off at Lite |
| R-04 | Weather reactions: headlights, slower traffic, umbrellas, fewer walkers | S | 4R | J | — |
| R-05 | Clickable places from open data: sights, hotels, food, shopping, health, education, worship, parks | M | 4R | J | 30 test clicks open correct cards with a source line |
| R-06 | Place groups as chips, icons with collision culling, search | M | 4R | J | Icons never bury the scene |
| R-07 | Place ↔ building link, footprint highlight | M | 4R | J | Clicking the building opens the place |
| R-08 | Curated name seeds for luxury hotels, malls, hospitals, extra sights | S | 4R | J | Unmatched names reported and dropped |
| R-09 | "5-star" tag only with a classification source | M | 4R | J | No unsourced tag on screen |
| R-10 | Clickable roads with name, class, lanes | M | 4R | J | — |
| R-11 | Bridges, flyovers, underpasses, rail overbridges as geometry, clickable | M | 4R | J | Decks, ramps, piers |
| R-12 | Metro station models, entrances, trains with dwell | M | 4R | B | — |
| R-13 | Bus stops and buses on GTFS routes | S | 4R | J | Stop card lists routes |
| R-14 | Vehicles: local mix, lane following, lights, parked vehicles | M | 4R | A+J | No plates, no logos |
| R-15 | People: generated figures, animated, impostors at distance | M | 4R | B+J | No real individuals |
| R-16 | Explore-mode crowd density by land use and hour (illustrative) | S | 4R | J | Labelled illustrative |
| R-17 | Orbit 360 from any card | M | 4R | B | — |
| R-18 | Street-level look-around: 360° drag, walk along roads, mini-map | M | 4R | J | Three places tested |
| R-19 | Panorama export with a generated-view watermark | S | 4R | J | 4096 × 2048 PNG |
| R-20 | Gyroscope look-around on phones (opt-in) | C | 4R | J | Asks permission |
| R-21 | Street furniture, shopfront bands, rooftop tanks | S | 4R | A+J | Generated, listed |
| R-22 | Monument floodlighting, cloud shadows, blue hour | S | 4R | J | — |
| R-23 | L3 hero spots: splats or photo spheres from own captures | C | later | J | Only with captures and permission |
| R-24 | Notice bar: illustrative content, not an official system | M | 4R | B | Always visible |

## EventFlow layer — model
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| E-01 | Network graph: metro stations, gates, chaupars, bazaar segments, venue gates, parking, roads | M | 5 | B+J | Zero unmatched names |
| E-02 | Labelled synthetic demand at 15-minute resolution | M | 5 | B | Every row `is_synthetic` |
| E-03 | Forecast with p10 / p50 / p90 and an event overlay | M | 5 | B | Deterministic run id |
| E-04 | Venue events (JLF, IPL) | M | 5 | B | Demo scenario runs |
| E-05 | Area festivals (Diwali evenings) | M | 5 | J | — |
| E-06 | Moving processions with rolling closures (Teej, Gangaur) | S | 5 | J | Head advances along the route |
| E-07 | Pedestrian density and level of service on streets | M | 5 | J | Property tests pass |
| E-08 | Road pressure with delay | M | 5 | B | Evening-peak speed near the published benchmark; gap reported |
| E-09 | Metro load factor per station | M | 5 | B | — |
| E-10 | Parking occupancy and overflow | S | 5 | J | — |
| E-11 | Nine typed, bounded interventions | M | 5 | B+J | Out-of-bounds proposals dropped |
| E-12 | Break point per node | S | 5 | B | To the nearest 100 people |
| E-13 | Incident what-ifs: rain, heat, metro fault, blocked gate, surge | S | 5 | B | Incident never makes things easier |
| E-14 | Hypothetical: Orange Line open | C | 5 | J | Labelled hypothetical everywhere |
| E-15 | Ingest path for real counts replacing synthetic rows per node | S | later | B | Flag flips per node |

## EventFlow layer — agents
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| A-01 | 18-agent team in 5 layers on LangGraph, with a sequential twin | M | 6 | B | Graph and sequential plans identical |
| A-02 | Critic criteria C1–C7 with replans | M | 6 | B | Rejections carry a reason |
| A-03 | Stress tests on kept options | M | 6 | B | — |
| A-04 | Verifier: every number traceable to a tool run | M | 6 | B | Faithfulness 1.0 |
| A-05 | Human approval with an append-only log | M | 6 | B | Nothing applied without a click |
| A-06 | Offline replay and code policies | M | 6 | B | Works with no key |
| A-07 | Messenger drafts in English and Hindi, never sent | S | 6 | B | — |
| A-08 | Watcher: 3-hour look-ahead alerts | S | 6 | B | — |
| A-09 | Ask the twin | S | 6 | B | Out-of-scope refused; in-scope answered |
| A-10 | Injection defence, logged findings | M | 6 | B | Attack success 0 |

## EventFlow layer — workspace
| ID | Feature | Pri | Phase | From | Done when |
|---|---|---|---|---|---|
| W-01 | Mode switch Explore · EventFlow | M | 7 | J | Workspace code lazy-loaded |
| W-02 | Scenario picker with presets and custom events | M | 7 | B | — |
| W-03 | 3D overlays: node columns, pedestrian ribbons, road pressure, procession | M | 7 | B+J | Colour plus pattern |
| W-04 | Heat-strip timeline synced to the scene clock | M | 7 | B | Scrub and play |
| W-05 | Inspector with band against capacity | M | 7 | B | — |
| W-06 | Option cards with Approve / Reject and a scoreboard | M | 7 | B | — |
| W-07 | AI team tab: roster and event stream | S | 7 | B | Diagram from the compiled graph |
| W-08 | Evidence drawer | M | 7 | B | Every metric names its file |
| W-09 | Table view for every visual | M | 7 | B | — |
| W-10 | Export a one-page brief | S | 7 | B | — |
| W-11 | SYNTHETIC badge | M | 7 | B | Present on every synthetic view and export |
| W-12 | Offline snapshot fallback with an on-screen notice | M | 7 | B | Works with the API down |
| W-13 | Kiosk mode with idle loop and guided tour | S | 7 | B | — |
| W-14 | Scenario deep links | S | 7 | J | — |
| W-15 | Entry choice: Explore · Planning an event · Travelling to an event | M | 7 | B | Three large buttons |
| W-16 | Traveller mode: best time and gate / station / parking to use | S | 7 | B | Reads the planner's forecast; SYNTHETIC badge |
| W-17 | Break-point card with a sensitivity table | S | 7 | B | — |
| W-18 | KPI tiles: peak load, over-line node-periods, service level now, plans applied | M | 7 | B | — |
| W-19 | Camera presets in the workspace: Overview, Node close-up, Top-down, Fly-through, Auto-orbit | S | 7 | B | — |
| W-20 | Text size and high-contrast controls | M | 7 | B | — |
| W-21 | Weather condition in the scenario drives both the model and the scene | S | 7 | B+J | Rain what-if shows rain |

## Later ideas (C)
Shadow study for a date; low points from the terrain as a waterlogging hint; heat view (trees against
paved); a guided heritage walk; ward fact cards from open civic data; a time-lapse of the city's growth
using the yearly layers of the height dataset (2016 to 2023).
