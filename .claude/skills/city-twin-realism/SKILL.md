---
name: city-twin-realism
description: Make a browser 3D city twin feel real and stay honest - weather, light rain, wet streets, clickable places, generated people and traffic, transit, bridges, 360 look-around.
---

# City twin realism

Use this skill when the task is to make a browser-based 3D city (three.js, baked open-data scene) look
and feel more real: weather, rain, wet roads, day and night, clickable landmarks and places, people,
vehicles, buses, metro, bridges and flyovers, street-level or 360° views, hero landmarks.

In the Jaipur Twin repo the full specification is `docs/16_REALISM_SPEC.md`, with parameters in
`config/realism.yaml` and `config/pois.yaml`. Read those first. This skill is the method.

## The one rule

Every visible thing is either **real** (from a credited dataset) or **generated** (listed as generated
in the About panel). Before adding anything, decide which, and write the About line in the same change.
If you cannot say which, do not ship it.

Corollaries:
- Never depict real individuals. People are generic, generated figures.
- No logos, brand names, slogans or number plates on generated content.
- No ratings, reviews, prices, opening hours or photos taken from commercial map services.
- No official classification (a "5-star" hotel, a "heritage" grade) without a source for that place.
- No rankings ("best", "top", "famous").
- Sensitive sites get no detail beyond what the open map already shows.

## Set expectations before building

Open data gives footprints, heights, roads, names and 10 m imagery. It does not give facades,
signboards or street furniture. So the honest target is:

| Level | Result | Needs |
|---|---|---|
| L1 | Correct shapes, light, facades, landmarks | Open data |
| L2 | Weather, wet streets, clickable places, people, traffic, transit, bridges, look-around | Open data + generated detail |
| L3 | Photoreal hero spots (splats, photo spheres) | The owner's own captures, with permission |

If asked for "ultra-realistic everywhere", say plainly that L2 everywhere plus L3 at a few hero spots
is what is achievable, and why. Do not promise photoreal street level from open data.

## Order of work (highest value per hour first)

1. **Light and atmosphere.** Sun, sky, haze, tone mapping, baked ground AO. Nothing else reads until
   this is right.
2. **Weather presets** as one parameter set: sun, sky, fog, shadow softness, wetness, rain on or off.
   Cross-fade between presets; never snap.
3. **Wetness** as one global uniform consumed by ground, road and roof materials: darker albedo,
   lower roughness, puddles where the surface is paved and flat, sky-colour reflection, ripples.
4. **Rain streaks**: instanced quads in a camera-following box, recycled, wind-tilted, depth-faded.
   Light rain is subtle. If it looks like a snowstorm, halve the count and the opacity.
5. **Clickable places**: bake by chunk, link places to footprints, cards with a source line.
6. **Bridges and flyovers** from bridge and level flags: deck, ramps eased to terrain, piers, parapets.
7. **Transit**: metro stations and trains at timetable headway; buses along route shapes.
8. **Vehicles**: instanced, lane-following, local mix, lights at night and in rain.
9. **People**: instanced figures with vertex-animation textures, impostors at distance, density from
   land use and hour in explore mode, from the simulator in planning mode.
10. **Look-around**: eye-height camera on the road graph, 360° drag, step to the next node, panorama
    export with a "generated view" watermark.
11. **Hero spots at L3**, only if captures and permissions exist.

Stop after each step and look at the scene at four times of day and in rain before continuing.

## Techniques that work in a browser

- **One draw call per kind.** Instancing for rain, people, vehicles, trees, piers, street lights.
- **No skeletons at runtime.** Bake walk, idle and sit cycles to vertex-animation textures and animate
  in the vertex shader with a per-instance phase and speed.
- **Three levels for crowds:** mesh near, camera-facing impostor mid, density tint far.
- **Shared state, not per-object logic:** time of day, weather, wetness and wind are global uniforms.
- **Derive, do not store:** trees from a land-cover mask, people from density fields, puddles from
  masks and noise. Deterministic seeds so two visits look the same.
- **Budgets per quality tier** for every instanced system, with zero at the lowest tier. Read them
  from config. An automatic governor steps tiers by measured frame time.
- **Everything reacts to weather:** headlights, slower traffic, umbrellas, fewer pedestrians. One
  switch drives the visuals and, where a simulation exists, its rain what-if.
- **Reduced motion** turns off rain animation, ripples, auto-orbit and gyroscope.

## Clickable places checklist

- Use the dataset's current schema and list the category values actually present in the extract
  before writing match rules. Schemas change between releases.
- Filter by confidence and operating status. Show the confidence band on the card.
- Rank and cap per tile so icons never bury the scene. Most categories off by default.
- Highlight the footprint on hover. Open the card on click within 150 ms. Close on Escape.
- Card fields come only from the open dataset or from text written for the project.
- Curated lists are names to match, never coordinates to trust. A seed that does not match the map is
  reported and dropped.

## Look-around checklist

- Camera never passes through walls or below terrain plus eye height.
- Raise the near-field detail budget only in this mode, and drop it on exit.
- Provide a way back to the map view and show a mini-map with heading.
- Gyroscope is opt-in and asks permission.
- Exported panoramas carry a watermark stating they are generated, not photographs.

## L3 hero spots

- Splats or photo spheres only from captures the owner made or has a licence for.
- Get the custodian's permission for monuments. Follow national drone rules; many city centres and all
  airport surroundings are restricted.
- Remove identifiable people and number plates before publishing.
- Size budget per spot, load on approach, always keep a mesh fallback.
- Vendor photoreal 3D tiles usually cannot be cached or baked into an offline scene. Treat them as a
  comparison view at most, after reading the terms.

## Before you call it done

- Rain at dusk in the densest street: wet road, lights reflected, umbrellas, labels readable, frame
  rate within the tier target on the target phone.
- Thirty test clicks across categories open correct cards with source lines.
- Three bridges and three roads return the names the map has.
- A full 360° look-around at three places, five steps walked, a panorama exported.
- A newcomer can tell real from generated using the About panel alone.
- Search the generated content for logos, plates and real names. There are none.
- Measured numbers (fps, bytes, counts) are written to the results folder, not estimated.
