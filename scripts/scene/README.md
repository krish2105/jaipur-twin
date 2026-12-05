# scripts/scene: the offline bake

Written from `docs/03_DATA_SOURCES.md` and `docs/04_SCENE_PIPELINE.md` only (clean-room rule,
`CLAUDE.md` rule 8). Extents, sizes and thresholds come from `config/city.yaml`.

## Phase 1: fetch (`make fetch`, done)
`fetch_all.py` runs every step, then writes `data/raw/MANIFEST.md` and the scene inventory.
Re-runnable: a file with a record in `data/raw/_records/` is skipped. A failed step is reported,
the others still run, and the exit status is 1. Sentinel-2 dates are read three at a time.
`MANIFEST.md` has one row per recorded data file, then a short table of the supporting files.

| Script | Dataset | Output in `data/raw/` |
|---|---|---|
| `fetch_overture.py` | D1 Overture Maps, REGION box, release pinned in `overture/RELEASE` | `overture/<type>.parquet` |
| `fetch_osm_extras.py` | D2 OpenStreetMap via Overpass, DETAIL box; plus (Phase 2) the features carrying a landmark's name, with outlines | `osm/<layer>.json` |
| `fetch_dem.py` | D3 Copernicus DEM GLO-30, whole 1-degree tiles | `dem/*.tif` |
| `fetch_worldcover.py` | D6 ESA WorldCover 2021 v200, clipped to REGION | `worldcover/*.tif` |
| `fetch_s2.py` | D4 Sentinel-2 L2A, one mosaic per date: DETAIL at 10 m, REGION at 40 m | `s2/*.tif`, `s2/selection.json` |
| `fetch_ob25d.py` | D5 Open Buildings 2.5D Temporal 2023, `building_height`, DETAIL at 4 m | `ob25d/*.tif` |
| `fetch_boundaries_transit.py` | D9 wards, D12 bus and metro GTFS | `wards/`, `gtfs/` |
| `write_manifest.py` | | `MANIFEST.md` |
| `inventory.py` | Counts inside DETAIL | `eval/results/scene_inventory_<ts>.json` |

Requests carry a generic client name and no personal details. No Earth Engine account is needed:
the height tiles are read from the dataset's public Cloud Storage bucket.

## Phase 2: bake (`make scene`, then `make scene-check`)
`build_scene.py` runs the steps in order into a temporary folder, writes `manifest.json` (with the
About text from `config/about.yaml`, filled with the bake's numbers), names the
folder after a SHA-256 over its files and moves it to `apps/web/public/scene/<hash>/`, then writes
`scene/current.json`. About two minutes on an M4 Pro. Scene folders are not committed (docs/14 #40).

| Module | Does | Writes |
|---|---|---|
| `build_grid.py` | Cubic lon/lat polynomials for the grid, round-trip error | `manifest.lonlat` |
| `build_rasters.py` | Terrain (smoothed where flat, two-channel PNG) as an 80 m first-paint raster and 20 m tiles per chunk, Sentinel-2 median and stretch, masks and ambient occlusion per chunk | `height_lo.png`, `h_*.png`, `region_h.png`, `sat_*.jpg`, `sat_lo.jpg`, `region_sat.jpg`, `masks_*.png`, `ao_*.png` |
| `build_boundaries.py` | City outline, wards, city walls; the Walled City outline when the wall encloses it | `boundaries.json` |
| `build_heights.py` | Clean footprints, height ladder, base on the terrain, roof colour | (in memory) |
| `build_landmarks.py` | Snap the seeds in `config/landmarks.yaml`; a `must` that does not snap fails the bake | `landmarks.json` |
| `build_chunks.py` | Roads and rail (cut at bridges and tiles), JTC1 chunks, water, metro | `c_{cx}_{cy}.bin`, `water.json`, `metro.json` |
| `build_far_lod.py` | Skyline rectangles and major roads | `far.bin` |
| `build_labels.py` | Localities, wards, landmarks, gates, bazaars, water, metro stations | `labels.json` |
| `jtc1.py` | The chunk format: encoder and reference decoder | |
| `write_jtc1_fixture.py` | Fixtures for the TypeScript engine tests (a chunk file, the grid polynomial) | `packages/engine/src/__fixtures__/` |
| `geo.py` | Shared geometry helpers (OSM elements, Overture reads, scene JSON) | |
| `validate_scene.py` | Decodes every chunk and checks counts, sizes, landmarks, labels, wards, credits, triangulation | `eval/results/scene_<ts>.json`, `eval/results/scene/contact_<hash>.png` |
