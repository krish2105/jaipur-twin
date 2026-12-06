"""Phase 2 bake: pure parts, on small synthetic inputs. Nothing here reads data/raw/."""

from __future__ import annotations

import numpy as np
import pytest

from scripts.scene import build_grid, jtc1
from scripts.scene.common import extent_m

# ---- grid ----


@pytest.fixture(scope="module")
def lonlat() -> dict:
    return build_grid.fit_lonlat()


def test_grid_round_trip_under_a_decimetre_in_detail(lonlat: dict) -> None:
    assert build_grid.roundtrip_error_m(lonlat, extent_m("detail")) < 0.1


def test_grid_round_trip_under_five_metres_in_region(lonlat: dict) -> None:
    assert build_grid.roundtrip_error_m(lonlat, extent_m("region")) < 5.0


def test_polynomial_has_ten_terms_and_the_origin_maps_to_the_offset(lonlat: dict) -> None:
    assert len(lonlat["lon"]) == len(lonlat["lat"]) == len(lonlat["terms"]) == 10
    lon, lat = build_grid.eval_lonlat(lonlat, np.array([0.0]), np.array([0.0]))
    assert (lon[0], lat[0]) == pytest.approx((75.80, 26.90), abs=1e-7)  # about 1 cm


# ---- JTC1 ----


def test_zigzag_round_trip_including_extremes() -> None:
    values = np.array([0, -1, 1, -2, 2, 32767, -32768, 10_000_000, -10_000_000])
    assert [jtc1.unzigzag(int(z)) for z in jtc1.zigzag(values)] == values.tolist()


def test_varint_bytes_match_leb128() -> None:
    packed = jtc1.pack_tokens(np.array([0, 127, 128, 300, 16384]), np.full(5, jtc1.VARINT))
    assert packed == bytes([0x00, 0x7F, 0x80, 0x01, 0xAC, 0x02, 0x80, 0x80, 0x01])


def square(x: float, z: float, size: float) -> np.ndarray:
    """Counter-clockwise seen from above: in (x, z) with z pointing south that is clockwise."""
    return np.array([[x, z], [x, z - size], [x + size, z - size], [x + size, z]])


def test_buildings_block_round_trip_with_holes() -> None:
    outer_a = square(12.3, -4.5, 50.0)
    hole_a = square(20.0, -20.0, 10.0)[::-1]
    outer_b = np.array([[900.0, -900.0], [990.0, -990.0], [999.9, -900.0]])
    rings = [outer_a, hole_a, outer_b]
    q = np.rint(np.vstack(rings) / 0.1).astype(np.int64)
    block = jtc1.encode_buildings(
        height_dm=np.array([125, 64]),
        base_dm=np.array([4321, 0]),
        flags=np.array([2 | (5 << jtc1.CLASS_SHIFT) | jtc1.WALLED_CITY, 3]),
        roof=jtc1.rgb565(np.array([[200, 120, 90], [10, 20, 30]])),
        ring_counts=np.array([2, 1]),
        ring_lengths=np.array([4, 4, 3]),
        qcoords=q,
    )
    tile = jtc1.decode_buildings(block)
    assert tile.height_dm.tolist() == [125, 64]
    assert tile.base_dm.tolist() == [4321, 0]
    assert tile.flags[0] & jtc1.HAS_HOLES and not tile.flags[1] & jtc1.HAS_HOLES
    assert (tile.flags[0] >> jtc1.CLASS_SHIFT) & 7 == 5
    decoded = [ring * 0.1 for building in tile.rings for ring in building]
    for got, want in zip(decoded, rings, strict=True):
        assert np.abs(got - want).max() <= 0.05 + 1e-9


def test_roads_block_round_trip_and_signed_level() -> None:
    lines = [
        np.array([[0.0, 0.0], [100.0, -50.0], [-20.0, -999.9]]),
        np.array([[5, -5], [6, -6.0]]),
    ]
    q = np.rint(np.vstack(lines) / 0.1).astype(np.int64)
    block = jtc1.encode_roads(
        cls=np.array([3, 15]),
        width=np.array([70, 10]),
        flags=np.array([jtc1.ROAD_BRIDGE, jtc1.ROAD_OPTIONAL]),
        level=np.array([1, -1]),
        point_counts=np.array([3, 2]),
        qcoords=q,
    )
    roads = jtc1.decode_roads(block)
    assert roads.cls.tolist() == [3, 15] and roads.level.tolist() == [1, -1]
    assert roads.flags.tolist() == [jtc1.ROAD_BRIDGE, jtc1.ROAD_OPTIONAL]
    for got, want in zip(roads.lines, lines, strict=True):
        assert np.abs(got * 0.1 - want).max() <= 0.05 + 1e-9


def test_file_round_trip_keeps_empty_tiles_empty() -> None:
    q = np.rint(square(1, -1, 5) / 0.1).astype(np.int64)
    block = jtc1.encode_buildings(
        np.array([30]),
        np.array([0]),
        np.array([3]),
        np.array([0]),
        np.array([1]),
        np.array([4]),
        q,
    )
    data = jtc1.encode_file(4, 7, [(b"", b"")] * 5 + [(block, b"")] + [(b"", b"")] * 10)
    header, tiles = jtc1.decode_file(data)
    assert (header.cx, header.cy, header.tile_count, header.quantum_cm) == (4, 7, 16, 10)
    assert [i for i, (b, r) in enumerate(tiles) if b is not None or r is not None] == [5]


def test_first_vertex_out_of_i16_range_is_refused() -> None:
    with pytest.raises(ValueError):
        jtc1.vertex_tokens(np.array([[40000, 0], [40001, 0], [40001, 1]]), np.array([3]))


def test_ring_shorter_than_three_is_refused() -> None:
    with pytest.raises(ValueError):
        jtc1.encode_buildings(
            np.array([1]),
            np.array([1]),
            np.array([3]),
            np.array([0]),
            np.array([1]),
            np.array([2]),
            np.array([[0, 0], [1, 1]]),
        )


def test_rgb565_round_trip_is_close() -> None:
    rgb = np.array([[255, 255, 255], [0, 0, 0], [201, 122, 87]])
    back = jtc1.rgb565_to_rgb(jtc1.rgb565(rgb))
    assert np.abs(back.astype(int) - rgb).max() <= 4


# ---- rasters ----

from scripts.scene import build_chunks, build_heights, build_landmarks, build_rasters  # noqa: E402
from scripts.scene.build_boundaries import enclosed_outline  # noqa: E402
from scripts.scene.build_scene import credits  # noqa: E402
from scripts.scene.common import Record  # noqa: E402


def test_elevation_packing_round_trips_to_a_decimetre() -> None:
    z = np.array([[251.04, 600.0], [1234.56, 251.0]], dtype=np.float32)
    back = build_rasters.unpack_elevation(build_rasters.pack_elevation(z, 251.0, 0.1), 251.0, 0.1)
    assert np.abs(back - z).max() <= 0.05 + 1e-4


def test_elevation_packing_refuses_values_below_zmin() -> None:
    with pytest.raises(ValueError):
        build_rasters.pack_elevation(np.array([[100.0]]), 200.0, 0.1)


def test_flat_ground_is_smoothed_and_ridges_are_not() -> None:
    flat = np.full((7, 7), 400.0, dtype=np.float32)
    flat[3, 3] = 403.0  # a 3 m bump on flat ground: one building in the surface model
    assert build_rasters.smooth_flat(flat, 20.0)[3, 3] == 400.0
    ridge = np.tile(np.arange(7, dtype=np.float32) * 20.0, (7, 1))  # 45 degree slope
    assert np.array_equal(build_rasters.smooth_flat(ridge, 20.0), ridge)


def test_bilinear_reads_pixel_centres_exactly() -> None:
    spec = build_rasters.GridSpec(0.0, 40.0, 20.0, 2, 2)
    field = np.array([[1.0, 2.0], [3.0, 4.0]])
    assert build_rasters.bilinear(
        field, spec, np.array([10.0, 30.0]), np.array([30.0, 10.0])
    ).tolist() == [1.0, 4.0]
    assert build_rasters.bilinear(field, spec, np.array([20.0]), np.array([20.0]))[0] == 2.5


def test_narrow_lane_is_darker_than_a_broad_bazaar() -> None:
    res, apron = 2.0, 30  # 30 pixels of 2 m: the full 60 m reach
    lane = np.zeros((100, 100), dtype=np.float32)
    lane[:, 30:48] = 12.0
    lane[:, 51:70] = 12.0  # a 6 m lane at columns 48-50
    broad = np.zeros((100, 100), dtype=np.float32)
    broad[:, 0:35] = 12.0
    broad[:, 65:100] = 12.0  # a 60 m wide bazaar at columns 35-64
    in_lane = build_rasters.horizon_ao(lane, res, apron)[20, 49 - apron]
    in_bazaar = build_rasters.horizon_ao(broad, res, apron)[20, 50 - apron]
    assert in_lane < in_bazaar < 1.0


# ---- buildings ----

CFG = {
    "floor_height_m": 3.2,
    "roof_allowance_m": 1.0,
    "small_area_m2": 60,
    "default_height_m": {"small": 3.2, "other": 6.4},
    "clamp_m": [2.5, 150],
    "satellite": {"min_pixels": 4, "min_height_m": 2.5},
}


def test_every_building_gets_exactly_one_source_in_ladder_order() -> None:
    nan = np.nan
    height, source = build_heights.height_ladder(
        curated_m=np.array([300.0, nan, nan, nan, nan, nan]),
        mapped_height=np.array([10.0, 12.0, nan, nan, nan, nan]),
        floors=np.array([nan, 5.0, 4.0, nan, nan, nan]),
        sat_value=np.array([9.0, 9.0, 9.0, 9.0, 2.0, 9.0]),
        sat_pixels=np.array([10, 10, 10, 10, 10, 3]),
        area_m2=np.array([100.0, 100.0, 100.0, 100.0, 40.0, 100.0]),
        cfg=CFG,
    )
    assert source.tolist() == [0, 1, 1, 2, 3, 3]
    assert height.tolist() == pytest.approx([300.0, 12.0, 13.8, 9.0, 3.2, 6.4])
    assert np.bincount(source, minlength=4).sum() == 6


def test_heights_are_clamped_unless_curated() -> None:
    height, _ = build_heights.height_ladder(
        np.array([np.nan]),
        np.array([400.0]),
        np.array([np.nan]),
        np.array([np.nan]),
        np.array([0]),
        np.array([100.0]),
        CFG,
    )
    assert height[0] == 150.0


def test_zonal_quantile_matches_numpy_per_label() -> None:
    rng = np.random.default_rng(3)
    labels = rng.integers(0, 4, size=(30, 30))
    values = rng.normal(size=(30, 30))
    got, count = build_heights.zonal_quantile(labels, values, 3, 0.75)
    for k in (1, 2, 3):
        assert count[k - 1] == (labels == k).sum()
        assert got[k - 1] == pytest.approx(np.percentile(values[labels == k], 75))


def test_polygon_parts_split_multipolygons_and_drop_lines() -> None:
    import shapely

    geoms = np.array(
        [
            shapely.box(0, 0, 1, 1),
            shapely.MultiPolygon([shapely.box(5, 5, 6, 6), shapely.box(8, 8, 9, 9)]),
            shapely.LineString([(0, 0), (1, 1)]),
        ],
        dtype=object,
    )
    parts, origin = build_heights.polygon_parts(geoms)
    assert origin.tolist() == [0, 1, 1]


# ---- landmarks ----


def test_names_match_across_case_accents_brackets_and_a_leading_the() -> None:
    assert build_landmarks.normalise("The City Palace") == "city palace"
    assert build_landmarks.normalise("Jaipur International Airport (JAI)") == (
        "jaipur international airport"
    )
    assert build_landmarks.normalise("Chāndpol  Gate!") == "chandpol gate"
    assert build_landmarks.normalise("हवा महल") == "हवा महल"


def cand(source: str, name: str, geom) -> build_landmarks.Candidate:
    return build_landmarks.Candidate(
        source, name, (build_landmarks.normalise(name),), name, None, geom
    )


def test_snap_prefers_outlines_then_the_own_name_then_distance() -> None:
    import shapely

    seed = shapely.Point(0, 0)
    near_point = cand("osm_landmark", "Patrika Gate", shapely.Point(5, 0))
    alias_area = cand("osm_landmark", "Jawahar Circle", shapely.box(-300, -300, 300, 300))
    own_area = cand("osm_landmark", "Patrika Gate", shapely.box(80, 0, 120, 10))
    names = ["patrika gate", "jawahar circle"]
    best = build_landmarks.snap(seed, names, 600, [near_point, alias_area, own_area]).best
    assert best is own_area
    assert build_landmarks.snap(seed, names, 50, [near_point, own_area]).best is near_point
    assert build_landmarks.snap(seed, names, 3, [near_point]) is None


def test_bus_stops_named_after_a_place_are_not_candidates() -> None:
    assert build_landmarks.is_transit_stop({"highway": "bus_stop"})
    assert build_landmarks.is_transit_stop({"public_transport": "platform"})
    assert not build_landmarks.is_transit_stop(
        {"railway": "station", "public_transport": "station"}
    )


# ---- walls ----


def test_wall_with_gaps_encloses_the_seeds_once_the_gaps_close() -> None:
    import shapely

    walls = shapely.MultiLineString(
        [[(0, 0), (480, 0)], [(520, 0), (1000, 0), (1000, 1000)], [(1000, 1000), (0, 1000), (0, 0)]]
    )  # a 40 m gate gap
    seeds = np.array([[500.0, 500.0], [200.0, 800.0]])
    outline, gap = enclosed_outline(walls, seeds, gaps=(10, 25, 40))
    assert gap == 25
    assert abs(outline.area - 1_000_000) < 0.02 * 1_000_000


def test_open_wall_raises() -> None:
    import shapely

    with pytest.raises(RuntimeError):
        enclosed_outline(
            shapely.LineString([(0, 0), (1000, 0)]), np.array([[500.0, 500.0]]), gaps=(10, 20)
        )


# ---- roads and tiles ----


def test_a_partial_bridge_splits_the_segment() -> None:
    import shapely

    line = shapely.LineString([(0, 0), (100, 0)])
    pieces = build_chunks.split_by_rules(line, [(0.25, 0.5, {"is_bridge"})])
    assert [(round(p.length), a, b) for p, a, b in pieces] == [
        (25, 0.0, 0.25),
        (25, 0.25, 0.5),
        (50, 0.5, 1.0),
    ]


def test_oneway_only_from_an_unconditional_backward_ban() -> None:
    ban = {"access_type": "denied", "when": {"heading": "backward"}}
    assert build_chunks.is_oneway([ban])
    assert not build_chunks.is_oneway([{**ban, "when": {"heading": "backward", "mode": ["bus"]}}])
    assert not build_chunks.is_oneway([{**ban, "between": [0.0, 0.5]}])


def test_building_tiles_round_trip_through_the_file_format() -> None:
    import shapely

    grid = build_chunks.TileGrid(-2000.0, -2000.0, 1000.0, 2, 2, 2, 0.1)
    geoms = shapely.orient_polygons(
        np.array(
            [
                shapely.box(-1990, -1990, -1950, -1960),  # tile (0, 0)
                shapely.Polygon(
                    shapely.box(100, 100, 200, 180).exterior,
                    [shapely.box(120, 120, 140, 140).exterior],
                ),  # tile (2, 2), a hole
                shapely.box(500.01, 500.01, 500.03, 500.02),  # collapses when quantised: dropped
            ]
        ),
        exterior_cw=False,
    )
    encoded = build_chunks.encode_building_tiles(
        geoms,
        np.array([10.0, 20.0, 5.0]),
        np.array([300.0, 310.0, 300.0]),
        np.array([2, 3, 3]),
        np.zeros((3, 3), np.uint8),
        grid,
        zmin=250.0,
    )
    assert encoded.kept.tolist() == [True, True, False]
    assert sorted(encoded.counts) == [(0, 0, 0), (1, 1, 0)]
    tile = jtc1.decode_buildings(encoded.blocks[(1, 1, 0)])
    assert tile.height_dm.tolist() == [200] and tile.base_dm.tolist() == [600]
    outer, hole = tile.rings[0]
    # Tile (2, 2) starts at (0, 0): x = 100..200 m, z = -100..-180 m.
    assert outer[:, 0].min() == 1000 and outer[:, 1].min() == -1800
    assert len(hole) == 4


# ---- credits ----


def rec(key: str, dataset: str = "Data, x", licence: str = "CC0") -> Record:
    return Record(
        key, f"{key}.bin", dataset, "https://example.org", "2026-12-05", "box", "1 row", licence
    )


def test_every_record_is_credited_or_listed_as_unused() -> None:
    lines, unused = credits(
        [rec("overture_building"), rec("dem_a", "Copernicus DEM (x)"), rec("gtfs_jaipur_bus")]
    )
    assert [line["records"] for line in lines] == [["overture_building"], ["dem_a"]]
    assert unused == [{"record": "gtfs_jaipur_bus", "why": pytest.approx(unused[0]["why"])}]


def test_an_unknown_record_stops_the_bake() -> None:
    with pytest.raises(RuntimeError):
        credits([rec("brand_new_dataset")])


# ---- Phase 4: About text, near tiles, Indian grouping ----


def test_indian_grouping() -> None:
    from scripts.scene.build_scene import indian

    assert indian(856203) == "8,56,203"
    assert indian(594244) == "5,94,244"
    assert indian(999) == "999"
    assert indian(1000) == "1,000"


def test_near_tiles_are_one_per_chunk() -> None:
    city = {
        "extent": {"detail_m": [-18000, -18000, 18000, 18000]},
        "rasters": {"near_tile_m": 4000},
    }
    city.update(
        {k: v for k, v in build_rasters.load_city().items() if k not in city}  # grid origin etc.
    )
    assert build_rasters.near_tiles(city) == 9


def _about_values(walled: bool, heroes: list[dict]) -> dict:
    from scripts.scene.build_scene import about_values

    stats = {"total": 1000, "curated": 0, "mapped": 10, "satellite": 490, "default": 500}
    boundary = {
        "ward_polygons": 150,
        "walled_city_outline": walled,
        "walled_city_gap_closed_m": 200,
    }
    metro = {"metro_km_by_status": {"operational": 26.3, "under_construction": 15.45}}
    landmarks = {"snapped": 31, "with_footprint": 23}
    return about_values(
        stats, ["2026-10-05", "2026-11-29"], boundary, metro, landmarks, heroes, "2027-01-14"
    )


def test_about_text_fills_every_placeholder_in_both_languages() -> None:
    from scripts.scene.build_scene import about_text

    heroes = [
        {
            "name": "Jaigarh Fort",
            "name_hi": "जयगढ़ किला",
            "model": "hero",
            "must": True,
            "snapped": True,
        }
    ]
    text = about_text(_about_values(False, heroes))
    for key in ("real", "generated", "limits"):
        assert text[key], key
        for entry in text[key]:
            assert entry["en"] and entry["hi"]
            assert "{" not in entry["en"] and "{" not in entry["hi"]
    limits = " ".join(e["en"] for e in text["limits"])
    assert "49.0 %" in limits  # satellite share computed, not typed
    assert "Walled City outline is not mapped" in limits
    assert "Jaigarh Fort" in limits
    assert any("जयगढ़ किला" in e["hi"] for e in text["limits"])
    assert "1,000" in text["real"][0]["en"]


def test_about_text_keeps_only_the_entries_whose_condition_holds() -> None:
    from scripts.scene.build_scene import about_text

    text = about_text(_about_values(True, []))
    limits = " ".join(e["en"] for e in text["limits"])
    assert "derived from the mapped wall" in limits
    assert "not mapped" not in limits
    assert "get no model" not in limits


def test_about_says_people_vehicles_trains_and_street_level_are_generated() -> None:
    """docs/16 section 14: the vehicle mix, dwell and rain reactions come from config, not typed."""
    from scripts.scene.build_scene import about_text, life_values

    values = life_values()
    assert values["vehicle_mix_pct"].count("/") == 5
    text = about_text(_about_values(True, []))
    generated = " ".join(e["en"] for e in text["generated"])
    limits = " ".join(e["en"] for e in text["limits"])
    real = " ".join(e["en"] for e in text["real"])
    assert f"({values['vehicle_mix_pct']} %)" in generated
    assert "never real individuals" in generated
    assert "No number plates, logos or brand names" in generated
    assert f"{values['metro_dwell_s']} s at each mapped station" in generated
    assert "not a photograph" in generated
    assert "Street level is stylised" in limits
    assert "Street-level positions" in real


# ---- Phase 4R: places, road names, structures ----


def test_places_join_the_first_group_that_lists_one_of_their_categories() -> None:
    from scripts.scene import build_places as bp

    cfg = bp.load_pois()
    groups, exclude = cfg["groups"], set(cfg["filters"]["exclude_categories"])
    assert bp.group_of({"health_care", "hospital"}, groups, exclude) == "health"
    assert bp.group_of({"shopping", "pharmacy_and_drug_store"}, groups, exclude) == "health"
    assert bp.group_of({"lodging", "hotel"}, groups, exclude) == "hotels"
    assert bp.group_of({"community_and_government", "military_site"}, groups, exclude) is None
    assert bp.group_of({"services_and_business"}, groups, exclude) is None
    assert bp.rank_of({"hospital"}, cfg["rank"]) == 1
    assert bp.rank_of({"hotel"}, cfg["rank"]) == 2
    assert bp.rank_of({"restaurant"}, cfg["rank"]) == 3


def test_curated_names_match_by_name_only_and_never_loosely() -> None:
    from scripts.scene.build_places import match_quality

    assert match_quality("Rambagh Palace", "Rambagh Palace") == 3
    assert match_quality("GT Central", "GT Central Mall") == 2
    assert match_quality("Trident Jaipur", "Jaipur") == 0
    assert match_quality("CK Birla Hospital", "Birla Hospital") == 0
    assert match_quality("Jaipur Marriott Hotel", "Marriott") == 0


def test_curated_seeds_that_do_not_match_are_reported_not_placed() -> None:
    from scripts.scene import build_places as bp

    place = bp.Place(
        "", "o1", "Rambagh Palace", "", 0, 0, "hotels", 2, "hotel", 0.9, "meta", "", "", ""
    )
    cfg = {
        "curated": {
            "luxury_hotels": {
                "tag_until_confirmed": "Luxury hotel",
                "names": ["Rambagh Palace", "Nowhere Hotel"],
            }
        }
    }
    report = bp.match_curated([place], cfg, set())
    assert report["luxury_hotels"]["unmatched"] == ["Nowhere Hotel"]
    assert place.tag == "Luxury hotel" and place.rank == 1
    assert "star" not in place.tag.lower()


def test_bridge_pieces_are_told_apart_by_what_they_cross() -> None:
    import shapely

    from scripts.scene import build_chunks, jtc1

    code = build_chunks.CLASS_CODE
    geoms = np.array(
        [
            shapely.LineString([(0, 0), (100, 0)]),  # road bridge over the rail line below
            shapely.LineString([(50, -50), (50, 50)]),  # the rail line
            shapely.LineString([(0, 500), (100, 500)]),  # road bridge over water
            shapely.LineString([(0, 900), (100, 900)]),  # road bridge over nothing mapped
            shapely.LineString([(0, 1200), (100, 1200)]),  # tunnel
        ],
        dtype=object,
    )
    roads = build_chunks.Roads(
        geoms,
        np.array(
            [code["primary"], code["rail"], code["primary"], code["primary"], code["primary"]],
            np.uint8,
        ),
        np.full(5, 10, np.float32),
        np.array(
            [jtc1.ROAD_BRIDGE, 0, jtc1.ROAD_BRIDGE, jtc1.ROAD_BRIDGE, jtc1.ROAD_TUNNEL], np.uint8
        ),
        np.zeros(5, np.int8),
        np.array(["A", None, "B", "C", "D"], dtype=object),
    )
    water = np.array([shapely.box(40, 480, 60, 520)], dtype=object)
    kinds = [build_chunks.STRUCTURES[k] for k in build_chunks.structure_kinds(roads, water)]
    assert kinds == ["rail_overbridge", "", "bridge", "flyover", "underpass"]
