# 04 — Scene pipeline (the offline bake)

The pipeline turns raw open data into a compact, static scene the browser can stream. It runs on a
laptop. Nothing here runs in production. This is a clean-room design: it follows the *ideas* observed
in the Mumbai reference (docs/00 section 1.5) with its own formats.

```
data/raw/  ──fetch──▶  data/interim/  ──build──▶  apps/web/public/scene/<hash>/
```

## 1. Extents (from `config/city.yaml`)
| Name | Size | Contents |
|---|---|---|
| **DETAIL** | 36 × 36 km centred on the origin (26.90° N, 75.80° E) | Every building, roads, 20 m terrain, 10 m imagery |
| **REGION** | 108 × 108 km, same centre | Terrain at 80 m and imagery at 60 m only |

DETAIL reaches Kukas and Amer in the north, Sitapura in the south, the Ajmer Road side in the west and
the Agra Road side in the east. Adjust the extent in `config/city.yaml` only, never in code.

## 2. The local grid (`build_grid.py`)
- Projection: transverse Mercator centred on the origin, scale factor 1, WGS84
  (`+proj=tmerc +lat_0=26.90 +lon_0=75.80 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m`).
- Grid axes: `gx` east, `gy` north, metres. Scene axes: `x = gx`, `z = −gy`, `y` = height.
- Fit two degree-3 polynomials (lon and lat as functions of gx, gy) and write the coefficients to the
  manifest so the client converts without a projection library.
- **Test:** forward then inverse error under 0.1 m at 10,000 random points in DETAIL and under 5 m in REGION.

## 3. Buildings (`build_heights.py`)
Input: Overture `building` (+ `building_part` where a building has parts) clipped to DETAIL.

Cleaning, in order:
1. Reproject to the grid. Drop geometries under 6 m² and anything that is not a valid polygon after `make_valid`.
2. Where a building has parts with their own heights, use the parts and drop the parent outline.
3. Simplify with tolerance 0.4 m, preserving topology. Cap a ring at 64 vertices (re-simplify with a
   larger tolerance until it fits).
4. Keep holes only when the hole is over 25 m² (Jaipur's havelis and palaces have real courtyards).
5. Assign each building to the 1 km tile that contains its centroid.

### The height ladder
Each building gets exactly one height and one source code.

| Code | Source | Rule |
|---|---|---|
| 0 `curated` | `config/landmarks.yaml` with a `source_url` | Matched to the footprint by the landmark snapping step |
| 1 `mapped` | Overture `height`, else `num_floors` | `height` in metres as given. Floors: `floors × floor_height_m + roof_allowance_m` (3.2 and 1.0 in `city.yaml`, both assumptions) |
| 2 `satellite` | Open Buildings 2.5D Temporal 2023 | 75th percentile of height pixels inside the footprint shrunk by `inset_m`; accepted when at least `min_pixels` pixels and value ≥ 2.5 m. Written as 2 m and 4 pixels; set to 1 m and 2 pixels in Phase 2 on measured evidence (docs/14 #51) |
| 3 `default` | none of the above | 3.2 m when footprint under 60 m², else 6.4 m |

Clamp to 2.5 to 150 m unless curated. Count buildings per code and write the counts to
`manifest.stats`. **The four counts must sum to the total. That table is shown to users.**

Per building also compute: `base` (lowest terrain value under the footprint), `class`
(residential / commercial / industrial / civic / religious / heritage / other from Overture `subtype`
and `class`), `in_walled_city` (centroid inside the Walled City polygon), `roof_rgb` (median Sentinel-2
colour inside the footprint, or the nearest pixel for small footprints).

## 4. Roads, rail, water (`build_chunks.py`, `build_rasters.py`)
- Roads from Overture transportation segments: keep class, name, lanes when present, bridge / tunnel
  flags, level. Width = lanes × 3.3 m when lanes are mapped, else the class default in `city.yaml`.
  Simplify at 0.5 m. Drop service and track classes outside the Lite-tier budget at build time into a
  separate optional section.
- Metro from Overture rail subtype + OSM extras: polylines with `status` (operational /
  under_construction), `grade` (elevated / underground / at_grade), plus stations. Written to `metro.json`.
- Water polygons (Man Sagar, Maota, Talkatora, Ramgarh bed and others) rasterised into the masks and
  kept as vector outlines in `water.json` for a clean shoreline.

## 5. Rasters (`build_rasters.py`)
All rasters are aligned to the grid and tiled so no texture exceeds 2048 px on a side.

| File | Resolution | Tiling | Encoding |
|---|---|---|---|
| `h_{i}_{j}.png` | 20 m | 9 × 9 tiles of 200 px, one per chunk (Phase 4) | Elevation packed in two 8-bit channels: `v = round((elev − zmin) / 0.1)`, `R = v >> 8`, `G = v & 255`. `zmin` in the manifest |
| `height_lo.png` | 80 m | 1 × 1 (450 × 450) | As above: the first paint, mean of the 20 m values (Phase 4) |
| `masks_{i}_{j}.png` | 10 m | 9 × 9 tiles of 400 px, one per chunk (Phase 4) | RGB, no alpha: R water, G tree cover, B paved / road |
| `ao_{i}_{j}.png` | 8 m (was 6) | 9 × 9 tiles of 500 px, one per chunk (Phase 4) | 8-bit grey: ambient occlusion of the ground from building heights |
| `sat_{i}_{j}.jpg` | 10 m | 3 × 3 tiles of 1200 px | JPEG quality 85, sRGB |
| `sat_lo.jpg` | 40 m | 1 × 1 (900 × 900) | First-paint ground |
| `region_h.png` | 240 m (was 80) | 1 × 1 (450 × 450) | As the height tiles; loaded after the first view |
| `region_sat.jpg` | 60 m | 1 × 1 (1800 × 1800) | JPEG quality 80; loaded after the first view |

Phase 4 changed the tiling so the first view loads only what it draws (`docs/14` #61): the
manifest's `height` block names `lo`, `lo_res`, `tile`, `nx`, `ny`; `masks` and `ao` give their
per-chunk `tile` size. The single `height.png` is no longer written.

Notes that save a day of debugging:
- **Do not use 16-bit PNG for elevation.** Browsers hand 8-bit data to canvas and WebGL. Pack into two
  channels as above and decode with `createImageBitmap(blob, { colorSpaceConversion: 'none',
  premultiplyAlpha: 'none' })`, or decode the PNG in a worker.
- **GLO-30 is a surface model.** In flat built-up areas it carries building bumps of a few metres.
  Smooth with a 3 × 3 median where slope is under 4°, leave the ridges untouched. Then every building's
  `base` is the minimum under its footprint and walls extend 3 m below `base` so nothing floats on slopes.
- **Imagery:** per-pixel median of the chosen Sentinel-2 scenes (bands B04, B03, B02), a single global
  stretch chosen once for Jaipur's pale ground, mild saturation lift. Write the scene dates to
  `manifest.imagery_dates`. Do not sharpen: 10 m data blurs up close and the About panel says so.
- **AO:** for each ground pixel, sample building heights in 16 directions out to 60 m; darker where
  enclosed. Narrow old-city lanes should read darker than broad bazaars. This one texture does most of
  the work of making the ground look "grounded".

## 6. Building chunk format `JTC1`
One file per 4 km chunk that contains anything: `c_{cx}_{cy}.bin`. Each chunk holds sixteen 1 km tiles.
Little-endian. Served with Brotli or gzip by the host (do not compress inside the file).

```
Header (16 bytes)
  char[4] magic = "JTC1"
  u16 version = 1
  u16 flags
  i16 cx, i16 cy                     chunk indices, (0,0) is the south-west chunk
  u16 tileCount = 16
  u16 reserved
Tile directory (16 entries × 16 bytes)
  u32 bldOffset, u32 bldBytes        buildings block (0,0 when empty)
  u32 roadOffset, u32 roadBytes      roads block (0,0 when empty)

Buildings block (structure of arrays, in this order)
  u32 n                              buildings in the tile
  u32 nv                             total outer + hole vertices
  u8  ringVerts[n]                   vertices in the outer ring (3..64)
  u16 height[n]                      decimetres above base
  u16 base[n]                        decimetres above manifest.zmin
  u8  flags[n]                       bits 0-1 height source, bits 2-4 class, bit 5 in Walled City,
                                     bit 6 has holes, bit 7 reserved
  u16 roof[n]                        RGB565
  [for each building with bit 6]     u8 holeCount, then u8 holeVerts[holeCount]
  vertices                           per ring: first vertex i16 x, i16 z in decimetres from the tile's
                                     south-west corner; following vertices as zig-zag varint deltas
                                     (dx, dz) in decimetres. Rings are not closed. Outer ring
                                     counter-clockwise seen from above, holes clockwise.

Roads block
  u32 n
  per road: u8 class, u8 widthDm/2, u8 flags (bridge, tunnel, oneway, pedestrian), i8 level,
            u16 nPts, first point i16 x, i16 z, then zig-zag varint deltas
```

Target size: 25 to 40 bytes per building before transfer compression. The Mumbai reference measured
about 38. Report the real figure in `manifest.stats.bytes_per_building`.

**Tests:** decode(encode(x)) equals x within 0.1 m; every ring has at least 3 vertices; no chunk file
over 25 MiB; building totals in the files equal `manifest.stats.total`.

### As built in Phase 2 (5 Dec 2026): what a decoder must know
The reference encoder and decoder are `scripts/scene/jtc1.py`. Points the layout above left open:
- **Header `reserved` is `quantum_cm`**: the planar unit in centimetres. 10 (decimetres) in chunks,
  50 in `far.bin`. Heights and bases stay decimetres.
- **Coordinates are scene-axis offsets** from the tile's south-west corner: first value `x - x_sw`
  (0 to +10000 inside a tile), second `z - z_sw` with scene `z = -north`, so 0 to -10000 inside a
  tile. A building can reach past its tile (it belongs to the tile holding its centroid).
- **Tile order:** `t = ty * 4 + tx`, `tx` counted east and `ty` north from the chunk's south-west
  corner. Chunk `(cx, cy)` covers grid `x0 + 4000 cx`, `y0 + 4000 cy`.
- **Ring orientation:** outer rings counter-clockwise seen from above, that is counter-clockwise in
  (east, north) and clockwise in raw (x, z). Holes the other way.
- **Building class codes** (flags bits 2-4): `manifest.building_classes`, in order other,
  residential, commercial, industrial, civic, religious, heritage. Source codes (bits 0-1):
  `manifest.height_sources`.
- **Road class codes:** `manifest.road_classes`. Road flags: bit 0 bridge, 1 tunnel, 2 one-way,
  3 pedestrian, 4 optional (service and track: the "separate optional section"; they come after
  the others in each tile, so the Lite tier can stop reading), 5 under construction. Width byte
  counts 0.2 m units. A segment that is a bridge, tunnel or other level for only part of its
  length is cut at those points. Metro track is not in the roads block: it is in `metro.json`.
- Measured: about 21 bytes per building (`manifest.stats.bytes_per_building`), under the 25-40 target.

## 7. Far LOD (`build_far_lod.py`)
`far.bin`, same format, one tile for the whole of DETAIL: buildings at least 15 m tall or with a
footprint over 2,000 m², reduced to their oriented bounding rectangle, plus motorway / trunk / primary
roads. This is what the camera sees beyond the streamed tiles, and all the Lite tier draws far away.

As built: header flag bit 0 set, and **9 x 9 tiles of 4 km** (`t = cy * 9 + cx`, one per chunk) at
a 0.5 m quantum instead of one 36 km tile. One tile would overflow the i16 first vertex at any useful
quantum, and per-chunk tiles let the browser hide a chunk's far version once the chunk has loaded.

## 8. Labels and boundaries (`build_labels.py`, `build_boundaries.py`)
`labels.json`: `{ n, h, x, z, k, r }` = English name, Hindi name, grid position, kind, rank.
Kinds: `locality`, `ward`, `landmark`, `bazaar`, `gate`, `hill`, `water`, `metro`.
Hindi names come from `name:hi`; when missing, leave `h` empty rather than transliterate by machine.

`boundaries.json`: `city` (outer ring), `wards` (150 polygons with number and name),
`walled_city` (wall line and closed polygon), `region` (only if sourced). Simplify at 2 m.

As built: the open map has **no closed Walled City wall** (only short pieces near two gates; the
27 km of mapped city wall are the hill walls above Nahargarh) and no Walled City area. So
`walled_city.polygon` is `null`, no building has the Walled City flag, and the limit is stated in
the manifest. The code derives the outline automatically once the wall is mapped. No hill names were
fetched, so there are no `hill` labels yet.

## 9. Landmarks (`build_landmarks.py`)
For each entry in `config/landmarks.yaml`:
1. Search Overture / OSM features within `snap_tolerance_m` of the seed for a name match
   (English or Hindi, case and diacritic insensitive).
2. Take the matched footprint (or the union of its parts): write its ring, centroid, principal axis
   angle, length and width to `landmarks.json`.
3. A `must: true` landmark that does not snap **fails the build**. Fix the seed or the name, do not skip.
4. If `height_m` has a `source_url`, apply it as curated height to the matched footprint.

The engine places each hand-built model on the snapped footprint (position, rotation, scale to length
and width), so models sit exactly where the real building stands.

As built: candidates come from Overture (named buildings, land use, water, places in landmark-like
categories) and OpenStreetMap (a Phase 2 fetch of features carrying a landmark's name, with outlines,
plus the heritage, gate, metro and locality layers). Ranking: outline over line over point, then the
landmark's own name over its aliases (list order), then source, then distance. Bus stops and
platforms named after a place never count. A gate matched to a point moves to the mapped city gate
within 75 m; a monument, temple, civic building, venue or transport building matched to a point
takes the building under it (within 15 m). `axis_deg` is the long axis, degrees from east toward
north. The full rule is in the docstring of `build_landmarks.py`.

## 10. Manifest (`manifest.json`)
```jsonc
{
  "version": 1,
  "city": "jaipur",
  "origin": { "lat": 26.90, "lon": 75.80 },
  "extent": [-18000, -18000, 18000, 18000],
  "chunk": 4000, "tile": 1000, "ncx": 9, "ncy": 9, "chunkExt": "bin",
  "zmin": 0, "zstep": 0.1,
  "height": { "lo": "height_lo.png", "lo_res": 80, "res": 20, "w": 1800, "h": 1800, "tile": 200, "nx": 9, "ny": 9 },
  "masks": { "res": 10, "tile": 1200, "nx": 3, "ny": 3 },
  "ao":    { "res": 6,  "tile": 2000, "nx": 3, "ny": 3 },
  "sat":   { "res": 10, "tile": 1200, "nx": 3, "ny": 3, "lo": "sat_lo.jpg" },
  "region": { "extent": [-54000, -54000, 54000, 54000],
              "sat": { "file": "region_sat.jpg", "res": 60 },
              "height": { "file": "region_h.png", "res": 80, "w": 1350, "h": 1350 } },
  "chunks": [ { "cx": 4, "cy": 4, "bytes": 0, "n": [/* 16 building counts */], "r": [/* 16 road counts */] } ],
  "far": { "file": "far.bin", "buildings": 0, "roads": 0 },
  "stats": { "total": 0, "curated": 0, "mapped": 0, "satellite": 0, "default": 0,
             "bytes_total": 0, "bytes_per_building": 0 },
  "lonlat": { "lon": [/* 10 coefficients */], "lat": [/* 10 coefficients */] },
  "files": { "labels": "labels.json", "boundaries": "boundaries.json", "landmarks": "landmarks.json",
             "metro": "metro.json", "water": "water.json" },
  "sun_date": "2027-01-14",
  "imagery_dates": [],
  "sources": [],
  "limits": [],
  "generated": [],
  "build": { "git_sha": "", "built_at": "", "overture_release": "", "pipeline_version": 1 }
}
```
Zeros and empty arrays above are placeholders the pipeline fills. `sources`, `limits` and `generated`
are plain-language strings printed by the About panel.

## 11. Output and hashing
Write everything to a temporary directory, compute a SHA-256 over the sorted file hashes, name the
directory with the first 10 hex characters, move it to `apps/web/public/scene/<hash>/`, then write
`apps/web/public/scene/current.json` = `{ "hash": "<hash>", "built_at": "..." }`. Old hashes can stay
until the next deploy so open tabs keep working.

## 12. `validate_scene.py` (run by `make scene-check`)
- Grid round-trip test passes.
- `stats.curated + mapped + satellite + default == stats.total` and equals the sum over chunk files.
- No file over 25 MiB. Total file count reported against the host plan limit.
- Every `must` landmark snapped. Every label inside REGION. Wards: 150 polygons, no self-intersections.
- `sources` has an entry for each dataset in `data/raw/MANIFEST.md` that fed the bake.
- A contact sheet (`eval/results/scene/contact_<hash>.png`): terrain hillshade, building density,
  height-source map, AO, imagery. Look at it before opening the viewer.

## 13. What to expect
The Mumbai reference placed 5,94,244 buildings in 32 × 48 km. Jaipur's count is unknown until Phase 1
prints it: do not write a number into the UI, the README or a pitch before the manifest exists.
