# scripts/scene: the offline bake

Empty in Phase 0. The scripts arrive in the phases below, written from `docs/03_DATA_SOURCES.md`
and `docs/04_SCENE_PIPELINE.md` only (clean-room rule, `CLAUDE.md` rule 8).

| Phase | Scripts | Run by |
|---|---|---|
| 1 | `fetch_overture.py`, `fetch_osm_extras.py`, `fetch_dem.py`, `fetch_worldcover.py`, `fetch_s2.py`, `fetch_ob25d.py` | `make fetch` |
| 2 | `build_grid.py`, `build_heights.py`, `build_chunks.py`, `build_rasters.py`, `build_labels.py`, `build_boundaries.py`, `build_far_lod.py`, `build_landmarks.py` | `make scene` |
| 2 | `validate_scene.py` | `make scene-check` |

Extents, sizes and thresholds come from `config/city.yaml`. Nothing is hard-coded here.
