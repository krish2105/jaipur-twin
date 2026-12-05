"""Count what the raw data holds inside DETAIL; save eval/results/scene_inventory_<ts>.json.

Phase 1, step 6: buildings in the DETAIL extent, the share with a mapped height or floor count,
road kilometres by class, named localities, ward polygons. Every number is measured from the files
in data/raw/; nothing here is typed by hand.
"""

from __future__ import annotations

import json
import subprocess
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import numpy as np
import pyarrow.compute as pc
import pyarrow.parquet as pq
import shapely
import yaml
from pyproj import Transformer

from scripts.scene.common import RAW, ROOT, extent_m, grid_crs, load_city

RESULTS = ROOT / "eval" / "results"
Extent4 = tuple[float, float, float, float]


def to_grid() -> Transformer:
    return Transformer.from_crs(4326, grid_crs(), always_xy=True)


def inside(xs: np.ndarray, ys: np.ndarray, extent: Extent4) -> np.ndarray:
    """Which grid points fall in the extent (west and south edges included, east and north not)."""
    x0, y0, x1, y1 = extent
    return (xs >= x0) & (xs < x1) & (ys >= y0) & (ys < y1)


def project(geoms: np.ndarray, transformer: Transformer) -> np.ndarray:
    """Lon/lat geometries moved onto the local metric grid."""
    return shapely.transform(
        geoms, lambda c: np.column_stack(transformer.transform(c[:, 0], c[:, 1]))
    )


def building_stats(path: Path, extent: Extent4, transformer: Transformer) -> dict[str, Any]:
    """Buildings whose centroid is in the extent: count, height attributes, source datasets."""
    total = height = floors = either = region_rows = 0
    datasets: Counter[str] = Counter()
    file = pq.ParquetFile(path)
    for batch in file.iter_batches(
        batch_size=200_000, columns=["geometry", "height", "num_floors", "sources"]
    ):
        region_rows += batch.num_rows
        centroids = shapely.centroid(
            shapely.from_wkb(batch.column("geometry").to_numpy(zero_copy_only=False))
        )
        xs, ys = transformer.transform(shapely.get_x(centroids), shapely.get_y(centroids))
        keep = inside(np.asarray(xs), np.asarray(ys), extent)
        has_height = pc.is_valid(batch.column("height")).to_numpy(zero_copy_only=False)
        has_floors = pc.is_valid(batch.column("num_floors")).to_numpy(zero_copy_only=False)
        first_source = pc.struct_field(pc.list_element(batch.column("sources"), 0), "dataset")
        names = np.array(first_source.to_pylist(), dtype=object)
        total += int(keep.sum())
        height += int((keep & has_height).sum())
        floors += int((keep & has_floors).sum())
        either += int((keep & (has_height | has_floors)).sum())
        datasets.update(str(name) for name in names[keep])
    return {
        "buildings_in_region_file": region_rows,
        "buildings_in_detail": total,
        "with_mapped_height": height,
        "with_floor_count": floors,
        "with_height_or_floors": either,
        "share_with_height_or_floors": round(either / total, 6) if total else None,
        "buildings_by_primary_source": dict(datasets.most_common()),
    }


def km_by_class(geoms: np.ndarray, classes: np.ndarray, extent: Extent4) -> dict[str, float]:
    """Length in km, per class, of grid-space lines clipped to the extent."""
    lengths = shapely.length(shapely.clip_by_rect(geoms, *extent))
    totals: dict[str, float] = {}
    for name in sorted({str(c) for c in classes}):
        km = float(lengths[classes == name].sum()) / 1000
        if km > 0:
            totals[name] = round(km, 2)
    return totals


def segment_stats(path: Path, extent: Extent4, transformer: Transformer) -> dict[str, Any]:
    table = pq.read_table(path, columns=["geometry", "subtype", "class"])
    geoms = project(
        shapely.from_wkb(table.column("geometry").to_numpy(zero_copy_only=False)), transformer
    )
    subtype = np.array(table.column("subtype").to_pylist(), dtype=object)
    classes = np.array(
        [c if c is not None else "unclassified" for c in table.column("class").to_pylist()],
        dtype=object,
    )
    roads, rail = subtype == "road", subtype == "rail"
    road_km = km_by_class(geoms[roads], classes[roads], extent)
    return {
        "road_km_by_class": road_km,
        "road_km_total": round(sum(road_km.values()), 2),
        "rail_km_by_class": km_by_class(geoms[rail], classes[rail], extent),
    }


def element_lonlat(element: dict[str, Any]) -> tuple[float, float] | None:
    """Position of an Overpass element: a node's own, or the centre Overpass computed."""
    if "lat" in element:
        return element["lon"], element["lat"]
    if "center" in element:
        return element["center"]["lon"], element["center"]["lat"]
    return None


def locality_stats(
    elements: list[dict[str, Any]], extent: Extent4, transformer: Transformer
) -> dict[str, Any]:
    """Named place features inside the extent, with how many carry a Hindi name."""
    named = with_hindi = 0
    kinds: Counter[str] = Counter()
    for element in elements:
        tags, position = element.get("tags", {}), element_lonlat(element)
        if not tags.get("name") or position is None:
            continue
        x, y = transformer.transform(*position)
        if not inside(np.array([x]), np.array([y]), extent)[0]:
            continue
        named += 1
        with_hindi += 1 if tags.get("name:hi") else 0
        kinds[tags["place"]] += 1
    return {
        "named_localities": named,
        "named_localities_with_name_hi": with_hindi,
        "named_localities_by_place": dict(kinds.most_common()),
    }


def way_km(element: dict[str, Any], transformer: Transformer) -> float:
    points = element.get("geometry") or []
    if len(points) < 2:
        return 0.0
    xs, ys = transformer.transform([p["lon"] for p in points], [p["lat"] for p in points])
    return float(shapely.length(shapely.linestrings(np.column_stack([xs, ys])))) / 1000


def metro_stats(elements: list[dict[str, Any]], transformer: Transformer) -> dict[str, Any]:
    """What the map holds for the metro: track length by status, stations, named lines."""
    km: Counter[str] = Counter()
    stations, lines = set(), set()
    for element in elements:
        tags = element.get("tags", {})
        railway = tags.get("railway")
        if element["type"] == "way" and railway in {
            "subway",
            "light_rail",
            "construction",
            "proposed",
        }:
            status = "operational" if railway in {"subway", "light_rail"} else railway
            km[status] += way_km(element, transformer)
        if tags.get("station") in {"subway", "light_rail"} and tags.get("name"):
            stations.add(tags["name"])
        if element["type"] == "relation" and tags.get("route") in {"subway", "light_rail"}:
            lines.add(tags.get("name") or tags.get("ref") or f"relation {element['id']}")
    return {
        "metro_track_km_by_status": {status: round(value, 2) for status, value in km.items()},
        "metro_station_names": sorted(stations),
        "metro_route_relations": sorted(lines),
    }


def wall_stats(elements: list[dict[str, Any]], transformer: Transformer) -> dict[str, Any]:
    walls = [
        e
        for e in elements
        if e["type"] == "way"
        and e.get("tags", {}).get("barrier") == "city_wall"
        or e.get("tags", {}).get("historic") in {"citywalls", "citywall"}
        and e["type"] == "way"
    ]
    gates = [e for e in elements if e.get("tags", {}).get("historic") == "city_gate"]
    return {
        "city_wall_ways": len(walls),
        "city_wall_km": round(sum(way_km(e, transformer) for e in walls), 2),
        "city_gates": len(gates),
        "city_gate_names": sorted({g["tags"]["name"] for g in gates if g["tags"].get("name")}),
    }


def ward_stats(path: Path, transformer: Transformer) -> dict[str, Any]:
    """Ward polygons, their total area, and whether they cover the old city's landmark seeds."""
    features = json.loads(path.read_text(encoding="utf-8"))["features"]
    polygons = project(
        shapely.from_geojson([json.dumps(f["geometry"]) for f in features]), transformer
    )
    with (ROOT / "config" / "landmarks.yaml").open(encoding="utf-8") as handle:
        landmarks = {lm["id"]: lm for lm in yaml.safe_load(handle)["landmarks"]}
    covered = {}
    for seed in (
        "hawa_mahal",
        "city_palace",
        "badi_chaupar",
        "albert_hall",
        "sms_stadium",
        "patrika_gate",
    ):
        x, y = transformer.transform(landmarks[seed]["lon"], landmarks[seed]["lat"])
        covered[seed] = bool(shapely.contains_xy(polygons, x, y).any())
    return {
        "ward_polygons": len(features),
        "ward_invalid_polygons": int((~shapely.is_valid(polygons)).sum()),
        "ward_area_km2": round(float(shapely.area(polygons).sum()) / 1e6, 2),
        "ward_property_keys": sorted({key for f in features for key in f["properties"]}),
        "landmark_seed_inside_a_ward": covered,
    }


def place_stats(path: Path, extent: Extent4, transformer: Transformer) -> dict[str, Any]:
    table = pq.read_table(path, columns=["geometry", "confidence"])
    points = shapely.from_wkb(table.column("geometry").to_numpy(zero_copy_only=False))
    xs, ys = transformer.transform(shapely.get_x(points), shapely.get_y(points))
    keep = inside(np.asarray(xs), np.asarray(ys), extent)
    confidence = np.array(table.column("confidence").to_pylist(), dtype=float)
    return {
        "places_in_detail": int(keep.sum()),
        "places_in_detail_confidence_ge_0_6": int((keep & (confidence >= 0.6)).sum()),
    }


def load_elements(name: str) -> list[dict[str, Any]]:
    return json.loads((RAW / "osm" / f"{name}.json").read_text(encoding="utf-8"))["elements"]


def git_sha() -> str:
    result = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True)
    return result.stdout.strip() or "unknown"


def dataset_version() -> dict[str, Any]:
    release = RAW / "overture" / "RELEASE"
    selection = RAW / "s2" / "selection.json"
    return {
        "overture_release": release.read_text(encoding="utf-8").strip()
        if release.exists()
        else None,
        "sentinel2_dates": json.loads(selection.read_text(encoding="utf-8"))["dates"]
        if selection.exists()
        else None,
    }


def collect() -> dict[str, Any]:
    """Every metric whose input file is present; a missing input is named under `missing`."""
    extent, transformer = extent_m("detail"), to_grid()
    sources = {
        "buildings": (
            RAW / "overture" / "building.parquet",
            lambda p: building_stats(p, extent, transformer),
        ),
        "segments": (
            RAW / "overture" / "segment.parquet",
            lambda p: segment_stats(p, extent, transformer),
        ),
        "places": (
            RAW / "overture" / "place.parquet",
            lambda p: place_stats(p, extent, transformer),
        ),
        "localities": (
            RAW / "osm" / "localities.json",
            lambda p: locality_stats(load_elements("localities"), extent, transformer),
        ),
        "metro": (
            RAW / "osm" / "metro.json",
            lambda p: metro_stats(load_elements("metro"), transformer),
        ),
        "walls": (
            RAW / "osm" / "walls_gates.json",
            lambda p: wall_stats(load_elements("walls_gates"), transformer),
        ),
        "wards": (RAW / "wards" / "wards_jaipur.geojson", lambda p: ward_stats(p, transformer)),
    }
    metrics: dict[str, Any] = {}
    missing = []
    for name, (path, measure) in sources.items():
        if path.exists():
            metrics.update(measure(path))
        else:
            missing.append(name)
    metrics["missing_inputs"] = missing
    return metrics


def main() -> int:
    metrics = collect()
    now = datetime.now(ZoneInfo(load_city()["city"]["timezone"]))
    result = {
        "suite": "scene_inventory",
        "git_sha": git_sha(),
        "timestamp": now.isoformat(timespec="seconds"),
        "models": [],
        "dataset_version": dataset_version(),
        "is_synthetic": False,
        "metrics": metrics,
        "n": metrics.get("buildings_in_detail"),
        "split": "DETAIL extent of config/city.yaml; features assigned by centroid or clipped",
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    out = RESULTS / f"scene_inventory_{now:%Y%m%d-%H%M}.json"
    out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("Scene inventory, DETAIL extent")
    for key in (
        "buildings_in_detail",
        "share_with_height_or_floors",
        "with_mapped_height",
        "with_floor_count",
        "buildings_by_primary_source",
        "road_km_total",
        "road_km_by_class",
        "named_localities",
        "named_localities_with_name_hi",
        "ward_polygons",
        "metro_track_km_by_status",
        "missing_inputs",
    ):
        if key in metrics:
            print(f"  {key}: {metrics[key]}")
    print(f"saved {out.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
