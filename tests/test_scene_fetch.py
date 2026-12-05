"""Pure parts of the Phase 1 fetch scripts. No test here touches the network."""

import threading
from pathlib import Path

import numpy as np
import pytest
import shapely
from pyproj import Transformer

from scripts.scene import (
    common,
    fetch_dem,
    fetch_ob25d,
    fetch_osm_extras,
    fetch_overture,
    fetch_s2,
    fetch_worldcover,
    inventory,
    write_manifest,
)

DETAIL = common.extent_bbox("detail")
REGION = common.extent_bbox("region")


def record(key: str = "k", file: str = "a/b.tif", **changes: str) -> common.Record:
    fields = {
        "key": key,
        "file": file,
        "dataset": "Test set",
        "source_url": "https://example.org/x",
        "downloaded": "2026-12-05",
        "coverage": "box",
        "count": "4 rows",
        "licence": "CC0",
    }
    return common.Record(**{**fields, **changes})


# ---- common ----


def test_extent_boxes_match_the_approximate_boxes_in_the_config() -> None:
    approx = common.load_city()["extent"]
    for box, key in ((DETAIL, "detail_bbox_approx"), (REGION, "region_bbox_approx")):
        assert box == pytest.approx(approx[key], abs=0.003)


def test_region_contains_detail_and_a_margin_grows_the_box() -> None:
    assert REGION[0] < DETAIL[0] and REGION[1] < DETAIL[1]
    assert REGION[2] > DETAIL[2] and REGION[3] > DETAIL[3]
    wider = common.extent_bbox("detail", margin_m=500)
    assert wider[0] < DETAIL[0] and wider[3] > DETAIL[3]


def test_grid_origin_maps_to_zero() -> None:
    origin = common.load_city()["grid"]["origin"]
    x, y = Transformer.from_crs(4326, common.grid_crs(), always_xy=True).transform(
        origin["lon"], origin["lat"]
    )
    assert (x, y) == pytest.approx((0.0, 0.0), abs=1e-6)


def test_record_round_trip_and_skip_rule(tmp_path: Path) -> None:
    data = tmp_path / "file.bin"
    assert not common.is_done("k", [data], tmp_path)
    common.write_record(record(), tmp_path)
    assert not common.is_done("k", [data], tmp_path)  # record without its file is not done
    data.write_bytes(b"x")
    assert common.is_done("k", [data], tmp_path)
    assert common.read_records(tmp_path) == [record()]


# ---- manifest ----


def test_manifest_has_one_row_per_record_sorted_by_file(tmp_path: Path) -> None:
    text = write_manifest.render([record("b", "z.tif"), record("a", "a.tif")], tmp_path)
    rows = [line for line in text.splitlines() if line.startswith("| `")]
    assert [row.split("`")[1] for row in rows] == ["a.tif", "z.tif"]
    assert "missing" in rows[0]  # the file is not on disk in this test


def test_manifest_lists_files_that_have_no_record_of_their_own(tmp_path: Path) -> None:
    """Phase 1 acceptance: every file in data/raw/ is listed, sidecar files included."""
    for name in ("a/b.tif", "s2/selection.json", "a/odd.bin", "_records/k.json", ".gitkeep"):
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")
    (tmp_path / "MANIFEST.md").write_text("old", encoding="utf-8")
    text = write_manifest.render([record("k", "a/b.tif")], tmp_path)
    listed = [line.split("`")[1] for line in text.splitlines() if line.startswith("| `")]
    assert listed == ["a/b.tif", "a/odd.bin", "s2/selection.json"]
    assert "Sentinel-2" in next(line for line in text.splitlines() if "selection.json" in line)
    assert "no record" in next(line for line in text.splitlines() if "odd.bin" in line)


def test_manifest_escapes_pipes_in_free_text(tmp_path: Path) -> None:
    text = write_manifest.render([record(note="a | b")], tmp_path)
    assert "a \\| b" in text


# ---- overture ----


def test_latest_release_reads_the_catalog_field() -> None:
    assert fetch_overture.latest_release({"latest": "2026-11-18.0", "links": []}) == "2026-11-18.0"


def test_latest_release_falls_back_to_the_flagged_child_link() -> None:
    catalog = {
        "links": [
            {"rel": "child", "href": "https://stac.example/2026-10-21.0/catalog.json"},
            {
                "rel": "child",
                "href": "https://stac.example/2026-11-18.0/catalog.json",
                "latest": True,
            },
        ]
    }
    assert fetch_overture.latest_release(catalog) == "2026-11-18.0"


def test_latest_release_refuses_to_guess() -> None:
    with pytest.raises(ValueError):
        fetch_overture.latest_release({"links": []})


def test_overture_types_cover_the_phase_list() -> None:
    assert {
        "building",
        "building_part",
        "segment",
        "water",
        "land_use",
        "land_cover",
        "place",
    } <= set(fetch_overture.TYPES)
    assert any(t.startswith("division") for t in fetch_overture.TYPES)


# ---- tiles and queries ----


def test_dem_tiles_are_the_four_named_in_the_data_sources_doc() -> None:
    names = fetch_dem.tile_names(REGION)
    assert sorted(
        n.replace("Copernicus_DSM_COG_10_", "").replace("_00", "").replace("_DEM", "")
        for n in names
    ) == [
        "N26_E075",
        "N26_E076",
        "N27_E075",
        "N27_E076",
    ]


def test_worldcover_tiles_are_the_two_three_degree_tiles() -> None:
    assert sorted(n.split("_")[-2] for n in fetch_worldcover.tile_names(REGION)) == [
        "N24E075",
        "N27E075",
    ]


def test_worldcover_grid_snaps_outward() -> None:
    west, north, width, height = fetch_worldcover.snapped(REGION)
    res = 1 / fetch_worldcover.PIXELS_PER_DEGREE
    assert west <= REGION[0] and north >= REGION[3]
    assert west + width * res >= REGION[2] and north - height * res <= REGION[1]


def test_overpass_query_orders_the_box_south_west_north_east() -> None:
    query = fetch_osm_extras.build_query(
        'node["place"]({b});', "center tags", (75.0, 26.0, 76.0, 27.0)
    )
    assert "(26.000000,75.000000,27.000000,76.000000)" in query
    assert query.startswith("[out:json]") and query.endswith("out center tags;")


def test_overpass_endpoint_from_the_environment_goes_first(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OVERPASS_URL", "https://overpass.example/api/interpreter")
    urls = fetch_osm_extras.endpoints()
    assert urls[0] == "https://overpass.example/api/interpreter"
    assert len(urls) == len(set(urls))


# ---- sentinel-2 ----


def scene(day: str, cloud: float, box: tuple[float, float, float, float]) -> dict:
    return {
        "properties": {"datetime": f"{day}T05:41:27Z", "eo:cloud_cover": cloud},
        "geometry": shapely.geometry.mapping(shapely.geometry.box(*box)),
    }


def test_pick_dates_keeps_only_fully_covering_dates_clearest_first() -> None:
    wide = (74.0, 26.0, 77.0, 28.0)
    half = (74.0, 26.0, 75.8, 28.0)  # stops in the middle of the city
    items = [
        scene("2026-10-05", 0.4, wide),
        scene("2026-10-20", 0.0, wide),
        scene("2026-10-08", 0.0, half),
        scene("2026-11-11", 0.0, wide),
        scene("2026-11-14", 0.1, half),
        scene("2026-11-14", 0.7, (75.7, 26.0, 77.0, 28.0)),
    ]
    picked = fetch_s2.pick_dates(items, DETAIL, REGION, scenes_max=3)
    # equal cloud: the more recent date first; the split date counts by its cloudiest tile
    assert picked == ["2026-11-11", "2026-10-20", "2026-10-05"]


def test_pick_dates_can_return_fewer_than_asked() -> None:
    assert fetch_s2.pick_dates([], DETAIL, REGION, scenes_max=8) == []


def test_utm_box_snaps_outward_to_the_resolution() -> None:
    left, bottom, right, top = fetch_s2.utm_box(DETAIL, 32643, 40)
    assert all(value % 40 == 0 for value in (left, bottom, right, top))
    assert right - left >= 36_000 and top - bottom >= 36_000


def test_dates_are_fetched_three_at_a_time() -> None:
    together = threading.Barrier(3, timeout=5)  # breaks unless three run at the same moment
    seen: list[str] = []

    def one(day: str) -> None:
        together.wait()
        seen.append(day)

    fetch_s2.fetch_dates(["a", "b", "c", "d", "e", "f"], one)
    assert sorted(seen) == ["a", "b", "c", "d", "e", "f"]


def test_a_failed_date_is_raised_after_the_others_finish() -> None:
    seen: list[str] = []

    def one(day: str) -> None:
        if day == "a":
            raise RuntimeError("boom")
        seen.append(day)

    with pytest.raises(RuntimeError, match="boom"):
        fetch_s2.fetch_dates(["a", "b", "c", "d"], one)
    assert sorted(seen) == ["b", "c", "d"]


# ---- open buildings 2.5D ----


def test_jaipur_is_in_utm_zone_43_north() -> None:
    assert fetch_ob25d.utm_epsg(75.80, 26.90) == 32643


MANIFEST = {
    "uriPrefix": "gs://open-buildings-temporal-data/v1/geotiffs/3",
    "bands": [
        {"id": "building_fractional_count"},
        {"id": "building_height", "tilesetBandIndex": 1},
        {"id": "building_presence", "tilesetBandIndex": 2},
    ],
    "tilesets": [
        {
            "id": "a0",
            "sources": [
                {
                    "uris": ["96dc_2023_06_30/tile_a.tif"],
                    "dimensions": {"width": 25000, "height": 25000},
                    "affineTransform": {
                        "scaleX": 0.5,
                        "translateX": 580820.0,
                        "scaleY": -0.5,
                        "translateY": 2987044.0,
                    },
                },
                {
                    "uris": ["96dc_2023_06_30/tile_far.tif"],
                    "dimensions": {"width": 25000, "height": 25000},
                    "affineTransform": {
                        "scaleX": 0.5,
                        "translateX": 100000.0,
                        "scaleY": -0.5,
                        "translateY": 2000000.0,
                    },
                },
            ],
        }
    ],
}


def test_height_band_is_the_second_band() -> None:
    assert fetch_ob25d.band_index(MANIFEST, "building_height") == 2
    assert fetch_ob25d.band_index(MANIFEST, "building_fractional_count") == 1


def test_only_tiles_that_overlap_the_box_are_read() -> None:
    hits = fetch_ob25d.tiles_in(MANIFEST, (561000.0, 2957000.0, 598000.0, 2994000.0))
    assert [hit["url"] for hit in hits] == [
        "https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/396dc_2023_06_30/tile_a.tif"
    ]


def test_height_grid_sits_on_the_four_metre_lattice_and_covers_detail() -> None:
    left, top, width, height = fetch_ob25d.target_grid(DETAIL, 32643)
    assert left % 4 == 0 and top % 4 == 0
    assert width * 4 >= 36_000 and height * 4 >= 36_000


# ---- inventory ----

EXTENT = (-18000.0, -18000.0, 18000.0, 18000.0)


def test_inside_includes_the_south_west_edge_only() -> None:
    xs = np.array([-18000.0, 0.0, 18000.0, 17999.9])
    ys = np.array([-18000.0, 0.0, 0.0, 17999.9])
    assert inventory.inside(xs, ys, EXTENT).tolist() == [True, True, False, True]


def test_road_length_is_clipped_to_the_extent_and_grouped_by_class() -> None:
    lines = np.array(
        [
            shapely.LineString([(17000, 0), (19000, 0)]),  # 1 km inside, 1 km outside
            shapely.LineString([(0, 0), (0, 3000)]),
            shapely.LineString([(30000, 0), (31000, 0)]),  # wholly outside
        ]
    )
    classes = np.array(["primary", "residential", "primary"], dtype=object)
    assert inventory.km_by_class(lines, classes, EXTENT) == {"primary": 1.0, "residential": 3.0}


def test_locality_stats_counts_named_places_inside_and_hindi_names() -> None:
    transformer = inventory.to_grid()
    elements = [
        {
            "type": "node",
            "lat": 26.90,
            "lon": 75.80,
            "tags": {"place": "suburb", "name": "A", "name:hi": "अ"},
        },
        {
            "type": "way",
            "center": {"lat": 26.91, "lon": 75.81},
            "tags": {"place": "neighbourhood", "name": "B"},
        },
        {"type": "node", "lat": 26.92, "lon": 75.82, "tags": {"place": "suburb"}},  # no name
        {"type": "node", "lat": 28.00, "lon": 77.00, "tags": {"place": "city", "name": "Far"}},
    ]
    stats = inventory.locality_stats(elements, EXTENT, transformer)
    assert stats["named_localities"] == 2
    assert stats["named_localities_with_name_hi"] == 1
    assert stats["named_localities_by_place"] == {"suburb": 1, "neighbourhood": 1}


def test_way_length_on_the_grid() -> None:
    transformer = inventory.to_grid()
    way = {"type": "way", "geometry": [{"lat": 26.90, "lon": 75.80}, {"lat": 26.90, "lon": 75.81}]}
    assert inventory.way_km(way, transformer) == pytest.approx(0.993, abs=0.01)
    assert inventory.way_km({"type": "way"}, transformer) == 0.0


def test_landmark_query_names_skip_camera_targets_and_keep_hindi() -> None:
    landmarks = [
        {"names": ["Hawa Mahal", "Palace of Winds"], "name_hi": "हवा महल"},
        {"names": ["Whole city"], "snap": False},
    ]
    expected = ["Hawa Mahal", "Palace of Winds", "हवा महल"]
    assert fetch_osm_extras.landmark_names(landmarks) == expected


def test_landmark_query_is_exact_and_refuses_regex_characters() -> None:
    statements = fetch_osm_extras.landmark_statements(["Amer Fort", "Jal Mahal"])
    assert '"^(Amer Fort|Jal Mahal)$",i' in statements
    with pytest.raises(ValueError):
        fetch_osm_extras.landmark_statements(["Amer (Fort)"])


def test_landmark_query_digest_changes_with_the_names() -> None:
    assert fetch_osm_extras.names_digest(["a"]) != fetch_osm_extras.names_digest(["a", "b"])
