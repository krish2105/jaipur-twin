# 16 — Realism spec

Everything that takes the city from "a good 3D map" to "it feels like Jaipur": weather, wet streets,
clickable places, people, vehicles, buses, metro, bridges, and a 360° look-around.
Build this after Phase 4, as **Phase 4R** in `MASTER_BUILD_PROMPT.md`. Parameters live in
`config/realism.yaml` and `config/pois.yaml`. The project skill `.claude/skills/city-twin-realism/`
carries the working method.

## 0. What "realistic" can honestly mean here

| Level | What you get | Needs |
|---|---|---|
| L1 (Phase 4) | Real footprints, heights, terrain, light, facades, landmarks | Open data only |
| **L2 (this document)** | Weather, wet streets, places you can click, moving people and vehicles, buses, metro, bridges, street-level look-around | Open data + generated detail |
| L3 (optional) | Photoreal hero landmarks (Gaussian splats or photo spheres) | **Your own captures** with permission |

Open data gives footprints and 10 m imagery. It does not give real facades, signboards or street
furniture. So L2 is a convincing, stylised city with **real positions and generated surfaces**.
Photoreal street level everywhere is not achievable from open data, and the About panel says so.
Do not promise it in a pitch. Promise L2 everywhere and L3 at a handful of hero spots.

Rule for every item below: it is either **real** (from a dataset, credited) or **generated**
(listed under Generated in About). There is no third category.

## 1. Weather

Presets in `config/realism.yaml`: `clear`, `haze`, `overcast`, `light_rain`. Later: `heavy_rain`, `dust`.
A weather control sits beside the time presets. Switching cross-fades over 8 seconds.

| Component | Clear | Haze | Overcast | Light rain |
|---|---|---|---|---|
| Sun intensity | 1.0 | 0.8 | 0.35 | 0.25 |
| Sky | analytic blue | pale, warm | grey dome, soft cloud layer | darker grey, moving cloud layer |
| Fog density | low | high, warm | medium, neutral | medium-high, cool |
| Shadows | sharp | soft | very soft | almost none |
| Wetness | 0 | 0 | 0 | ramps 0 → 0.8 over 60 s |
| Rain streaks | — | — | — | on |

**Rain streaks.** Instanced thin quads in a box that follows the camera (about 60 × 40 × 60 m),
recycled as they fall, tilted by a wind vector, lit by the sky colour, faded by depth. Count by tier
(0 at Lite, 2,000 Low, 5,000 Medium, 9,000 High and above). No streaks under roofs in look-around
mode (test against the building under the camera). Light rain is thin and bright against dark
backgrounds, almost invisible against the sky: that is what real rain looks like, do not overdraw it.

**Wet surfaces.** One global `wetness` uniform, 0 to 1, used by ground, road and roof materials:
- albedo darkens (× 0.7 at full wetness), roughness drops, a thin specular sheen appears;
- **puddles** where `paved mask × flatness × noise` passes a threshold that rises with wetness;
  puddles reflect the sky colour and, at night, a vertical smear of nearby lights (cheap: sample
  the emissive buffer with a vertical blur at High and above; plain sky colour below);
- ripple rings in puddles and lakes (animated normal map), off under reduced motion.
After rain stops, wetness decays over 3 minutes of scene time.

**Splashes.** Small sprite splashes on paved ground within 25 m of the camera, look-around mode only.

**Everything reacts.** Headlights on, traffic 20 % slower, a share of pedestrians carry umbrellas,
fewer people outdoors, kites off. In EventFlow the same switch drives the model's rain what-if
(lower walking speed, higher car and cab share), so what you see and what the numbers say agree.

**Context.** Jaipur's rain falls mostly in the monsoon, July to September. Teej is a monsoon
festival, so light rain belongs on that scenario.

## 2. Light refinements
Moving cloud shadows on clear and haze days (a scrolling noise mask on the sun term). A proper blue
hour between sunset and night. Monument floodlighting at night on the hero landmarks (generated).
Window light warmer in the Walled City than in the new city (generated, subtle).

## 3. Places you can click

### 3.1 What is clickable
| Type | Source | Card shows |
|---|---|---|
| Hero landmarks | `config/landmarks.yaml`, snapped to the map | Name (EN / HI), two-line description written for this project, year or period only if sourced, nearest metro, "Look around" button |
| Buildings | The scene | Height, where the height came from, class, any place inside it |
| Places: sights, hotels, restaurants and cafes, malls and markets, hospitals and clinics, schools and colleges, places of worship, government offices, parks, cinemas, banks and ATMs, fuel | Overture **places** | Name, category, address, phone and website when present, source and confidence |
| Roads | Overture segments | Name, class, lanes when mapped, one-way, length of the named stretch |
| Bridges, flyovers, underpasses, rail overbridges | Segments flagged bridge or tunnel | Name, type, length, the road it carries |
| Metro stations and lines | Map + `config/network.yaml` | Station name, line, elevated or underground, status |
| Bus stops and routes | Bus GTFS (unofficial) | Stop name, routes serving it |
| Wards, gates, bazaars, chaupars | Boundaries and labels | Name, number, kind |

### 3.2 Place data rules
- Read Overture places with the current schema: `basic_category` and `taxonomy.hierarchy`. The old
  `categories` field was removed in the September 2026 release.
- Keep a place when `confidence ≥ 0.6` and `operating_status` is open (thresholds in `config/pois.yaml`).
  Show the confidence band on the card. Machine-collected places contain errors: say so in Limits.
- Link each place to the building footprint that contains it, so clicking the building opens the card.
- **No scraped content.** No ratings, reviews, prices, opening hours or photos from commercial map
  services. Only what the open dataset carries. Link out to the place's own website when it has one.
- **Star ratings are official classifications.** Do not label a hotel "5-star" from a category or a
  guess. `config/pois.yaml` has a short seed list of luxury hotels; each needs its classification
  confirmed from the Ministry of Tourism's approved-hotels list (or the hotel's own published
  classification) before the "5-star" tag is shown. Until then the tag is "Luxury hotel".
- The same applies to "best", "top" or "famous": do not rank places.
- Sensitive sites (cantonment, airport airside, police and court internals): show only what the open
  map already shows, add no extra detail, no interior labels.

### 3.3 Baking and budgets
`pois_{cx}_{cy}.json` per 4 km chunk: `[id, x, z, category, rank, name, name_hi, building_index?]`
plus a details file fetched on click. Budget 60 KB compressed per chunk; cap by rank per tile.
Rank: hero landmark > hospital, metro, major sight > hotel, mall > everything else.

### 3.4 Interface
- Category chips: **Sights · Hotels · Food · Shopping · Health · Transit · Education · Worship · Parks**.
  Off by default except Sights and Transit, so the scene is not buried in icons.
- Icons are simple shapes with a letter or glyph, collision-culled, ranked by zoom.
- Hover or tap highlights the footprint. Click opens the card. `Esc` or the close button dismisses.
- Search box: name search over labels, landmarks and places (prefix index baked at build time).
- Every card has a small "Source" line. A card never shows a number without one.

## 4. People

**Generated figures, never real individuals.** No faces or bodies from photographs. No attempt to
depict actual persons. The About panel says "People shown are illustrative."

- **Models:** 8 low-poly body variants (about 400 triangles), clothing palettes drawn from everyday
  Jaipur dress. Generic and respectful: no caricature, no religious or caste markers used as costume.
  Variants with an umbrella for rain; seated and standing idles for bazaars and parks.
- **Animation:** baked vertex-animation textures (walk, idle, sit), played in the vertex shader.
  One instanced draw per variant. No skeletons at runtime.
- **Levels of detail:** 3D figures within 150 m; camera-facing impostors to 600 m; beyond that a soft
  density tint on pavements. Budgets: 0 at Lite, 300 Low, 1,200 Medium, 3,000 High, 6,000 Ultra.
- **Where they walk:** along road edges offset to the pavement side, across pedestrian areas, inside
  parks and chaupars. Never inside footprints. Paths follow the road graph with small random offsets.
- **How many:** in Explore mode, an illustrative density from land use, nearby places and time of day
  (busy bazaars at 19:00, empty offices at night). In EventFlow mode, density on network nodes and
  ribbons follows the **simulator's** numbers, so a red ribbon is visibly crowded.

## 5. Vehicles
Instanced low-poly models: two-wheeler with rider, auto-rickshaw, e-rickshaw, hatchback, SUV, city bus,
light truck. No logos, no real number plates. The mix is set in `config/realism.yaml` (two-wheelers
dominate; the shares are assumptions until a count is sourced). Lane following on the road graph,
slowing for density, no signal simulation. Headlights and tail lights at night and in rain. Parked
two-wheelers and cars along bazaar edges, which is also what narrows the walking width in the model.

## 6. Buses
Bus stops and route shapes from the GTFS feed. Buses run each route at its timetabled frequency,
dwell at stops, and appear on the stop's card ("routes serving this stop"). Generic livery, no
operator logo. The feed is unofficial and unlicensed (docs/03 D12): it informs the model, the raw
feed is not redistributed, and the card credits its origin.

## 7. Metro
Station models with platforms, stairs and a roof for the eight elevated Pink Line stations; entrance
pavilions for the three underground ones. Trains run at the configured headway, slow into stations,
dwell and leave. Clicking a station opens its card and, in EventFlow, its load chart. The Orange Line
shows construction markers only where geometry is mapped.

## 8. Bridges, flyovers, underpasses
From segments flagged as bridge or tunnel and their `level`:
- deck at the mapped level with ramps eased down to terrain at both ends;
- piers every 25 to 30 m, parapets and railings, street lights on the deck;
- underpasses as cuts with retaining walls; rail overbridges where a road crosses the railway;
- railway lines with ballast and overhead line masts; platforms at Jaipur Junction.
Each structure is clickable (name, type, length). Names come from the map; unnamed ones are labelled
by the road they carry.

## 9. Look-around (360°)

**Orbit 360.** From any card, "Orbit" circles the camera once around the place at a framed distance.
Drag to take over.

**Street-level look-around.** "Look around" on a card, or double-click a road:
1. The camera drops to eye height (1.7 m) at the nearest road point.
2. Drag to look in any direction, full 360° horizontally, ±80° vertically. Field of view 70°.
3. Click or tap ahead to walk along the road graph to the next node. Arrow keys work too.
4. On phones, an optional gyroscope mode (ask permission; off by default).
5. A mini-map shows position and heading. "Back to the map" returns to the previous camera.

Near-field detail budget rises in this mode: L0 radius 300 m at full facade detail, street furniture
instances (street lights, trees, benches, generic signboards without brand names, parked vehicles,
handcarts), people and vehicles at the higher budget, rain splashes.

**Panorama export.** Render a cubemap at the eye point and write an equirectangular PNG
(4096 × 2048). Watermark: "Generated view · Jaipur Twin · not a photograph".

**Honest limit.** From open data, street level is stylised. Two optional ways to add real imagery:
- **Photo spheres at hero spots:** your own 360° photographs, shown as "portals" marked
  "Photograph, <date>". Blur faces and number plates before publishing.
- **Open street-level imagery:** link out to open imagery services where coverage exists. Check the
  licence and attribution terms before embedding anything.

## 10. Hero landmarks at L3 (optional)
- **Gaussian splats** from your own video or drone captures of the hero landmarks. three.js r186 added
  a native `GaussianSplat` object (its glTF plugin states it needs `WebGPURenderer`); the Spark
  library renders splats on WebGL2. Decide by a spike on the target phone. Budget 8 MB per landmark,
  loaded on approach, mesh model as fallback.
- **Capture rules:** permission from the site's custodian (Archaeological Survey of India or the
  state's Department of Archaeology and Museums, or the trust that owns it); drone flights only in
  permitted zones under the national drone rules (the airport sits inside the city); no identifiable
  people in the published capture.
- **Commercial photoreal 3D tiles** from a map vendor are a possible comparison view, not part of the
  core build: they need a key and billing, their terms do not allow baking tiles into a static
  offline scene, and coverage of Jaipur is unconfirmed.

## 11. Small things that sell the place
Rooftop water tanks and stair heads on houses (generated from footprint size and class). Parapet
edges. Shopfront bands with shutters and awnings at street level in bazaars. Floodlit monuments.
Trees varied in size and tone. Dust-coloured ground outside the built-up area. Peacocks are tempting;
resist until everything above is done.

## 12. Tier table
| Feature | Lite | Low | Medium | High | Ultra |
|---|---|---|---|---|---|
| Weather sky, fog, light | ✓ | ✓ | ✓ | ✓ | ✓ |
| Wetness, puddles | tint only | ✓ | ✓ | ✓ + light smear | ✓ + light smear |
| Rain streaks | — | 2,000 | 5,000 | 9,000 | 9,000 |
| People | — | 300 | 1,200 | 3,000 | 6,000 |
| Vehicles | — | 150 | 600 | 1,500 | 3,000 |
| Buses, metro trains | — | ✓ | ✓ | ✓ | ✓ |
| Bridges and flyovers | deck only | ✓ | ✓ | ✓ | ✓ |
| Place icons and cards | ✓ | ✓ | ✓ | ✓ | ✓ |
| Look-around | ✓ (reduced) | ✓ | ✓ | ✓ | ✓ |
| Street furniture | — | — | ✓ | ✓ | ✓ |
| Splats at hero spots | — | — | — | optional | optional |

## 13. Acceptance
- Light rain at 19:00 in Johari Bazaar: wet road with light smear, umbrellas, slower traffic, readable
  labels, frame rate within the tier's target.
- Click any of 30 test places (10 landmarks, 5 hospitals, 5 hotels, 5 malls, 5 restaurants): the card
  opens within 150 ms with a source line; the footprint highlights.
- Click three flyovers and three roads: correct names from the map.
- Look-around at Hawa Mahal, Badi Chaupar and SMS Stadium: full 360° drag, walk five steps, export a
  panorama, return to the map.
- A person who has not seen the project is asked "what on screen is real data and what is generated?"
  and can answer from the About panel.
- No real person, logo, brand name or number plate anywhere in the generated content.

## 14. About panel additions
**Generated:** rain, puddles and reflections; people; vehicles and their mix; bus and train movement
(from timetables, not live); street furniture; shopfronts; rooftop tanks; monument lighting; cloud
shadows.
**Real:** place names, categories and addresses (Overture, with confidence); road and bridge names;
bus stops and routes (unofficial feed); station positions.
**Limits:** places are machine-collected and can be wrong or out of date; street level is stylised;
hotel classifications are shown only when confirmed.
