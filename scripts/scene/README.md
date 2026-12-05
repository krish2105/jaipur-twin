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
| `fetch_osm_extras.py` | D2 OpenStreetMap via Overpass, DETAIL box | `osm/<layer>.json` |
| `fetch_dem.py` | D3 Copernicus DEM GLO-30, whole 1-degree tiles | `dem/*.tif` |
| `fetch_worldcover.py` | D6 ESA WorldCover 2021 v200, clipped to REGION | `worldcover/*.tif` |
| `fetch_s2.py` | D4 Sentinel-2 L2A, one mosaic per date: DETAIL at 10 m, REGION at 40 m | `s2/*.tif`, `s2/selection.json` |
| `fetch_ob25d.py` | D5 Open Buildings 2.5D Temporal 2023, `building_height`, DETAIL at 4 m | `ob25d/*.tif` |
| `fetch_boundaries_transit.py` | D9 wards, D12 bus and metro GTFS | `wards/`, `gtfs/` |
| `write_manifest.py` | | `MANIFEST.md` |
| `inventory.py` | Counts inside DETAIL | `eval/results/scene_inventory_<ts>.json` |

Requests carry a generic client name and no personal details. No Earth Engine account is needed:
the height tiles are read from the dataset's public Cloud Storage bucket.

## Phase 2: bake (`make scene`, not built yet)
`build_grid.py`, `build_heights.py`, `build_chunks.py`, `build_rasters.py`, `build_labels.py`,
`build_boundaries.py`, `build_far_lod.py`, `build_landmarks.py`, then `validate_scene.py`
(`make scene-check`).
