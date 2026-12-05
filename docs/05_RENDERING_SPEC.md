# 05 — Rendering spec (the engine)

`packages/engine`: TypeScript, three.js `WebGLRenderer` (WebGL2), web workers. No framework inside.
Clean-room: written from this document, not from any other site's code.

## 1. Structure
```
packages/engine/src/
  api.ts            the Engine interface (docs/02)
  manifest.ts       load + validate manifest.json, grid ↔ lon/lat polynomial
  scheduler.ts      which tiles to load, in what order, when to evict
  workers/chunk.worker.ts   fetch → decode JTC1 → triangulate → pack buffers (transferable)
  terrain.ts        height raster → displaced grid mesh, ground material
  buildings.ts      tile meshes, per-tile data texture, facade material
  far.ts            far LOD mesh
  sky.ts  sun.ts    sky dome, sun position, light rig, haze
  water.ts trees.ts roads.ts metro.ts
  labels.ts layers.ts landmarks.ts character.ts
  overlay.ts        EventFlow overlays (section 16)
  camera.ts         map controls, fly-to, WASD
  quality.ts        tiers and the automatic governor
  pick.ts
```

## 2. Boot sequence and loading stages
1. Fetch `scene/current.json`, then `manifest.json` (no cache on the first, immutable on the second).
2. Show the loading screen with real stage names, advanced by real progress:
   "Laying out the Aravalli terrain" → "Raising buildings from their footprints" → "Lighting the city".
3. First paint as early as possible: `sat_lo.jpg` on the terrain mesh + `far.bin`.
4. Then stream chunks by priority (section 4). The loading screen lifts when every tile in the first
   view is on screen, not when the whole city is loaded.

## 3. Terrain and ground
- Decode `height.png` (two-channel packing, docs/04 section 5) into a Float32 height field. Keep it in
  memory for building bases, camera collision and the readout.
- Mesh: a grid split into 9 × 9 patches matching the chunks. Vertex spacing 20 m near, 40 m and 80 m in
  distance rings with skirts to hide cracks. Region ring: one 80 m mesh around DETAIL.
- Ground material: satellite tile × AO × a soft detail noise near the camera (so 10 m pixels do not
  read as blocks). Masks drive water and tree placement, and darken paved areas slightly at night.
- Vertical scale is 1.0. Do not exaggerate the hills; the real ridges are dramatic enough.

## 4. Building streaming and meshing
**Scheduler.** Every 150 ms compute the wanted set: tiles inside the frustum and within the tier's
radius, ordered by `distance / (1 + buildingCount)` using the per-tile counts in the manifest (dense
tiles near the camera first). Request whole chunk files, at most 4 in flight. Cancel requests that left
the wanted set. Evict least-recently-seen tiles when over the tier's memory budget.

**Worker.** `fetch` → parse header → for each wanted tile decode the buildings block → triangulate
roofs with earcut (with holes) → build walls → write packed buffers → `postMessage` with transferables.
Pool size `min(4, hardwareConcurrency − 1)`, at least 1.

**Vertex layout (12 bytes).**
| Attribute | Type | Content |
|---|---|---|
| `position` | 3 × i16 | Decimetres from the tile origin (x, y above tile zmin, z) |
| `aN` | 2 × i8 | Wall normal x, z (roofs: 0, 0 and a flag) |
| `aU` | u16 | Distance along the wall edge in decimetres (for facade bays) |
| `aB` | u16 | Building index inside the tile |

Per-tile **data texture** (RGBA8, 2 texels per building): height, flags, roof colour, a random seed.
The shader reads it with `texelFetch` by `aB`. One draw call per tile.

**LOD per tile.**
| Level | Geometry | Used |
|---|---|---|
| L0 | Walls + triangulated roofs, facade shader | Near |
| L1 | Walls + roofs, flat tint (no facade pattern) | Mid |
| L2 | Far LOD boxes from `far.bin` | Beyond the streamed radius |

Cross-fade L0 ↔ L1 by distance in the shader (dithered) so there is no pop. Walls extend 3 m below
`base`. Cull bottom faces. Skip interior walls shared by two touching buildings only if it is free;
do not spend time on it in the first pass.

## 5. Camera, controls, readout
- Map-style controls: left-drag pan on the ground plane, wheel or pinch zoom toward the cursor,
  right-drag or Ctrl-drag rotate and tilt, two-finger twist on touch, **WASD** fly with Q / E for height,
  Shift for speed. Pitch clamped 5° to 85°. The camera never goes below terrain + 2 m.
- `flyTo`: eased arc, 1.2 to 2.5 s depending on distance, cancelled by any user input.
- Readout, updated at most 5 times a second: nearest locality label · ward containing the ground point
  under the screen centre; latitude and longitude to 4 decimals; eye height above ground in metres.
- Deep link: `#lat,lon,eye,bearing,pitch,time,layers` kept in the URL (replaceState, throttled).
- Reduced motion: no auto-orbit, fly-to becomes a cut.

## 6. Quality tiers and the governor
| Tier | Streamed radius | L0 radius | Shadows | Trees | Traffic | Post | Pixel ratio cap |
|---|---|---|---|---|---|---|---|
| Lite | 2 km | 0 (L1 only) | off | off | off | none | 1.0 |
| Low | 3 km | 0.6 km | off | sparse | off | none | 1.25 |
| Medium | 5 km | 1.0 km | off | normal | on | tone map | 1.5 |
| High | 7 km | 1.5 km | 1 map, 2048 | normal | on | tone map, night bloom | 2.0 |
| Ultra | 10 km | 2.5 km | 1 map, 4096 | dense | on | all + SSAO | 2.0 |

**Auto** starts at Medium on desktop, Lite on phones (coarse pointer or small screen), then measures a
rolling 2-second frame time: under 14 ms for 6 s → step up; over 22 ms for 2 s → step down. Show the
current tier in the selector ("Auto · High"). The user can always override.

## 7. Sun, sky, atmosphere
- Sun position from the standard solar position equations for latitude 26.90, longitude 75.80, the
  manifest's `sun_date`, and the slider time in IST (UTC+05:30, no daylight saving). Solar noon in Jaipur
  is later than 12:00 IST because the city is west of the IST meridian: compute it, do not hard-code it.
  **Test:** sunrise and sunset for the chosen date match a published almanac for Jaipur within 3 minutes.
- Presets set the time: Sunrise = sunrise + 20 min, Midday = solar noon, Golden hour = sunset − 45 min,
  Night = 21:00.
- Light rig: one directional sun (colour and intensity from elevation), hemisphere fill from the sky
  colour, a dim moon-blue fill at night. Sky: analytic sky dome (three.js `Sky` or equivalent) with the
  same sun vector; stars fade in below −6° elevation.
- Haze: distance and height fog applied in every material (not post-fog), warm and dusty by day (Jaipur
  air is hazy in the dry months), cool at night. Density per preset in `tokens`.
- Tone mapping: ACES filmic, exposure animated with sun elevation. Output sRGB.

## 8. Facade shader and night lights
All of this is **generated** and listed as such.
- Floors every `floor_height_m` up the wall, bays every 2.8 to 3.6 m along `aU` (varied by building seed).
  A window rectangle inside each cell; sill, lintel and a parapet band at the top.
- Variants by class: residential (punched windows), commercial (ribbon glazing), industrial (blank with
  a roller door rhythm), civic / religious (taller bays), heritage and `in_walled_city`
  (plaster wall with arched openings and a white trim line).
- Anti-aliasing: fade the pattern to its average colour using screen-space derivatives so distant walls
  do not shimmer. L1 uses the average colour only.
- Night: a window is lit when `hash(seed, floor, bay) < litFraction(time, class)`. Warm and cool whites
  mixed 80 / 20. Lit fraction falls through the night. Street glow: additive tint on the paved mask
  along roads. Bloom only at High and above, only below 0° sun elevation.
- Roofs: the baked roof colour, slightly desaturated, with a parapet edge darkening.

## 9. Ambient occlusion and shadows
- Ground AO: the baked `ao` tiles (always on, all tiers). Wall AO: darken the bottom 3 m of walls.
- Shadows (High, Ultra): one directional shadow map fitted to the L0 radius around the camera target,
  texel-snapped to avoid shimmer, updated when the sun moves or the camera target moves more than 5 % of
  the radius. Soft PCF. No shadows from L1 or far geometry; AO carries the distance.

## 10. Water and trees
- Water from `water.json` polygons at the terrain level: fresnel tint, sky reflection colour, slow
  generated ripples (no wave motion when reduced motion is on). Man Sagar carries the Jal Mahal model.
- Trees: instanced low-poly blobs scattered by a deterministic blue-noise pattern where the tree mask
  exceeds a threshold, density per tier, never inside a building footprint (test against the tile's
  buildings), only within the L0 radius. Beyond that the satellite colour is enough.

## 11. Roads, traffic, metro
- Roads: ribbons draped on the terrain from the roads blocks, width from the data, casing by class.
  Bridges and flyovers lifted by `level`. Only within the streamed radius; far roads come from `far.bin`.
- Traffic (**generated, illustrative**): instanced quads moving along road polylines in the vertex
  shader, density from road class × a time-of-day curve, headlights and tail lights at night. Label it
  "illustrative" in About. In EventFlow mode the density on network links follows the simulator instead.
- Metro: the Pink Line as a viaduct with piers where `grade = elevated`, a dashed ground line where
  underground, station boxes at the 11 stations, instanced trains paced by the configured headway.
  The Orange Line drawn dashed with an "under construction" tag, only where geometry is mapped.

## 12. Labels and layers
- Labels are HTML or SDF text projected each frame, culled by rank against zoom and by screen-space
  collision (higher rank wins), fading in and out. English or Hindi from `labels.json`; fall back to
  English when the Hindi name is empty. Hindi set in a Devanagari font with line-height 1.6.
- Layers: **Labels**, **Wards** (outlines + ward names; tap for the ward number and name),
  **Walled City** (wall line, gates, chowkri names), **Metro**, **Region** (zoom out to the region ring).
  Boundaries are drawn as screen-space-width lines draped on the terrain.

## 13. Landmarks and Jaipur character
- Landmark models: GLB with meshopt compression, at most 20k triangles each, placed on the snapped
  footprint from `landmarks.json`. Loaded lazily near the camera or on fly-to. Until loaded, the
  extruded footprint stands in.
- **MUST set:** Hawa Mahal, City Palace (Chandra Mahal), Jantar Mantar, Amer Fort, Jaigarh Fort,
  Nahargarh Fort, Jal Mahal, Albert Hall Museum, Birla Mandir, Patrika Gate, Sawai Mansingh Stadium,
  the main city gates.
- **Walled City pink wash:** inside the wall polygon, wall colour is pulled toward the terracotta pink
  token (strength in `tokens`). Roofs keep their satellite colour.
- **City wall and gates:** a crenellated wall mesh extruded along the mapped wall lines, gates as models.
- **Fort ramparts:** the same wall treatment along mapped fort walls on the ridges (Amer, Jaigarh,
  Nahargarh), following the terrain.
All three are generated on real alignments and are listed under Generated.

## 14. Date presets (generated atmosphere)
| Preset | Effect | Notes |
|---|---|---|
| Normal day | none | default |
| Makar Sankranti (14 Jan) | Hundreds of instanced kites drifting over the old city in daylight | Off at night, off when reduced motion is on |
| Diwali night | String lights along bazaar frontages and on the MUST landmarks, higher lit-window fraction in the Walled City | Forces time to evening when chosen |

## 15. Performance budgets
| Budget | Target |
|---|---|
| First-view transfer (app + manifest + first paint data) | ≤ 3 MB compressed |
| Walled City view fully loaded | ≤ 12 MB compressed |
| All building chunks | ≤ 40 MB on disk, no file over 25 MiB |
| Frame rate | 60 fps desktop GPU at High; 30 fps mid-range phone at Lite |
| GPU memory | ≤ 400 MB at High, ≤ 150 MB at Lite (estimated from buffers and textures) |
| Draw calls | ≤ 400 at High |
| Main-thread work per tile upload | ≤ 4 ms (upload buffers the worker already packed) |
| Time to first building on screen | ≤ 2.5 s on a 20 Mbit/s connection |

Measure with the Playwright probe (`make ui-test`): scripted camera path, frame times, transferred
bytes, `renderer.info`. Results in `eval/results/ui/`. Report measured numbers only.

Failure modes to design for: WebGL context loss (rebuild from the cache, do not reload the page),
no WebGL2 (show a static poster and a clear message), low memory on phones (evict harder, drop a tier).

## 16. EventFlow overlays and picking
Driven by `engine.setOverlay(frame)`; one frame per 15-minute bin, interpolated between bins.
- **Node columns:** a glass cylinder for capacity, a solid bar for demand, a ring at the comfort line,
  a pulse when over it. State shown by colour **and** pattern (hatched when over the line).
- **Pedestrian ribbons** on bazaar segments: width fixed, fill by density band (level of service A to F),
  arrows when a one-way loop is active.
- **Road pressure:** link colour by volume / capacity band with a dash pattern for the worst band.
- **Procession:** the route as a line, a moving head marker, rolling closure shading ahead and behind.
- **Venue beacon** and labelled gates. **Closures and diversions** as barrier icons at junctions.
- Picking: ray against node columns and ribbons first, then roofs of near tiles (point-in-polygon on
  the decoded footprints). A pick emits `{ kind, id }` to the shell.

## 17. Realism pass
Weather and rain, wetness, clickable places, people, vehicles, buses, metro stations, bridges and the
street-level look-around are specified in `docs/16_REALISM_SPEC.md` and built in Phase 4R. They plug
into this engine as modules (`weather.ts`, `wetness.ts`, `rain.ts`, `places.ts`, `people.ts`,
`vehicles.ts`, `transit.ts`, `bridges.ts`, `lookaround.ts`) and obey the same tiers and budgets.
The Engine interface gains: `setWeather(preset)`, `setPlaceGroups(ids[])`, `search(text)`,
`lookAround(target)`, `exitLookAround()`, `exportPanorama()`.
