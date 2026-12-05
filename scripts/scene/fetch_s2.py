"""D4: Sentinel-2 L2A ground imagery through the Earth Search STAC API.

Picks the clearest post-monsoon dates that cover the whole of DETAIL and REGION, then reads only
the pixels needed from the cloud-optimised band files: red, green, blue and the scene
classification, at 10 m for DETAIL and from the 40 m overviews for REGION. One GeoTIFF per date
and extent, in the scenes' own UTM zone. Phase 2 takes the per-pixel median across dates.
Several dates are read at once: each read waits mostly on the network, so one at a time is slow.
"""

from __future__ import annotations

import json
from collections import defaultdict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from typing import Any

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.windows import from_bounds
from shapely.geometry import box, shape
from shapely.ops import unary_union

from scripts.scene.common import (
    RAW,
    BBox,
    Record,
    extent_bbox,
    fmt_bbox,
    is_done,
    load_city,
    rel,
    session,
    today_ist,
    write_record,
)

OUT = RAW / "s2"
STAC_SEARCH = "https://earth-search.aws.element84.com/v1/search"
COLLECTION = "sentinel-2-l2a"
BANDS = ("red", "green", "blue", "scl")  # B04, B03, B02, scene classification
SEASON = ((10, 1), (12, 31))  # post-monsoon, October to December (config/city.yaml imagery.season)
RES_M = {"detail": 10, "region": 40}
FULL_COVER = 0.999
WORKERS = 3  # dates fetched at the same time, as many as the Overture step uses


def search(bbox: BBox, year: int, max_cloud: float) -> list[dict[str, Any]]:
    """Every scene in the season of `year` that touches the box and is under the cloud limit."""
    (m0, d0), (m1, d1) = SEASON
    body: dict[str, Any] | None = {
        "collections": [COLLECTION],
        "bbox": list(bbox),
        "datetime": f"{date(year, m0, d0)}T00:00:00Z/{date(year, m1, d1)}T23:59:59Z",
        "limit": 200,
        "query": {"eo:cloud_cover": {"lt": max_cloud}},
    }
    http, url, items = session(), STAC_SEARCH, []
    while body is not None:
        response = http.post(url, json=body, timeout=90)
        response.raise_for_status()
        page = response.json()
        items += page["features"]
        nxt = next((link for link in page.get("links", []) if link["rel"] == "next"), None)
        body, url = (nxt.get("body"), nxt["href"]) if nxt else (None, url)
    return items


def pick_dates(
    items: list[dict[str, Any]], detail: BBox, region: BBox, scenes_max: int
) -> list[str]:
    """The clearest dates whose scenes cover both boxes completely, clearest first.

    A date's score is its cloudiest tile; ties go to the more recent date.
    """
    by_date: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in items:
        by_date[item["properties"]["datetime"][:10]].append(item)
    scored = []
    for day, day_items in by_date.items():
        footprint = unary_union([shape(item["geometry"]) for item in day_items])
        covers = all(
            footprint.intersection(box(*b)).area / box(*b).area >= FULL_COVER
            for b in (detail, region)
        )
        if covers:
            worst = max(item["properties"]["eo:cloud_cover"] for item in day_items)
            scored.append((worst, day))
    ordered = sorted(scored, key=lambda pair: (pair[0], -date.fromisoformat(pair[1]).toordinal()))
    return [day for _, day in ordered[:scenes_max]]


def utm_box(bbox: BBox, epsg: int, res: int) -> tuple[float, float, float, float]:
    """The box in the scenes' UTM zone, snapped outward to a multiple of `res` metres."""
    w, s, e, n = bbox
    to_utm = Transformer.from_crs(4326, epsg, always_xy=True)
    xs, ys = to_utm.transform([w, e, w, e], [s, s, n, n])
    snap_down = lambda v: float(np.floor(v / res) * res)  # noqa: E731
    snap_up = lambda v: float(np.ceil(v / res) * res)  # noqa: E731
    return snap_down(min(xs)), snap_down(min(ys)), snap_up(max(xs)), snap_up(max(ys))


def mosaic(
    items: list[dict[str, Any]], bounds: tuple[float, float, float, float], res: int
) -> np.ndarray:
    """Read the four bands for `bounds` from every scene of one date and merge them (0 = none)."""
    left, bottom, right, top = bounds
    width, height = round((right - left) / res), round((top - bottom) / res)
    out = np.zeros((len(BANDS), height, width), dtype=np.uint16)
    for item in items:
        for index, band in enumerate(BANDS):
            with rasterio.open(item["assets"][band]["href"]) as ds:
                x0, x1 = max(left, ds.bounds.left), min(right, ds.bounds.right)
                y0, y1 = max(bottom, ds.bounds.bottom), min(top, ds.bounds.top)
                if x0 >= x1 or y0 >= y1:
                    continue
                shape_out = (round((y1 - y0) / res), round((x1 - x0) / res))
                # The classification is categorical: never average it.
                how = (
                    Resampling.nearest if band == "scl" or ds.res[0] >= res else Resampling.average
                )
                data = ds.read(
                    1,
                    window=from_bounds(x0, y0, x1, y1, ds.transform),
                    out_shape=shape_out,
                    resampling=how,
                )
                row, col = round((top - y1) / res), round((x0 - left) / res)
                target = out[index, row : row + shape_out[0], col : col + shape_out[1]]
                np.copyto(target, data, where=target == 0)
    return out


def write_tif(dest, data: np.ndarray, bounds, res: int, epsg: int) -> None:
    part = dest.with_name(dest.name + ".part")
    profile = {
        "driver": "GTiff",
        "dtype": "uint16",
        "count": len(BANDS),
        "nodata": 0,
        "width": data.shape[2],
        "height": data.shape[1],
        "crs": f"EPSG:{epsg}",
        "transform": from_origin(bounds[0], bounds[3], res, res),
        "compress": "deflate",
        "predictor": 2,
        "tiled": True,
        "blockxsize": 512,
        "blockysize": 512,
    }
    with rasterio.open(part, "w", **profile) as out:
        out.write(data)
        out.descriptions = tuple(
            f"{band} (B{code})"
            for band, code in zip(BANDS, ("04", "03", "02", "-SCL"), strict=True)
        )
    part.replace(dest)


def fetch_date(day: str, selection: dict[str, Any], boxes: dict[str, BBox]) -> None:
    """Both extents of one date. Runs in a worker thread, so it opens its own GDAL environment."""
    day_items = [i for i in selection["items"] if i["date"] == day]
    epsgs = {i["epsg"] for i in day_items}
    if len(epsgs) != 1:
        raise RuntimeError(f"{day}: scenes span UTM zones {epsgs}; mosaicking needs one zone")
    epsg = epsgs.pop()
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="2"
    ):
        for extent, bbox in boxes.items():
            res = RES_M[extent]
            dest = OUT / f"s2_{day}_{extent}_{res}m.tif"
            key = f"s2_{day}_{extent}"
            if is_done(key, [dest]):
                print(f"skip  {rel(dest)}", flush=True)
                continue
            bounds = utm_box(bbox, epsg, res)
            data = mosaic(day_items, bounds, res)
            write_tif(dest, data, bounds, res, epsg)
            empty = float((data[0] == 0).mean())
            clouds = [round(i["cloud_cover_pct"], 3) for i in day_items]
            offsets = sorted({str(i["boa_offset_applied"]) for i in day_items})
            write_record(
                Record(
                    key=key,
                    file=rel(dest),
                    dataset=f"Copernicus Sentinel-2 L2A, {day}, bands B04 B03 B02 + SCL at {res} m",
                    source_url=f"{STAC_SEARCH} ({COLLECTION}); scenes "
                    + ", ".join(i["id"] for i in day_items),
                    downloaded=today_ist(),
                    coverage=f"{extent.upper()} box {fmt_bbox(bbox)}, EPSG:{epsg}",
                    count=f"{data.shape[2]} x {data.shape[1]} pixels x {len(BANDS)} bands; "
                    f"{empty:.2%} without data",
                    licence=f"Copernicus Sentinel data terms: free, full and open; credit "
                    f'"Contains modified Copernicus Sentinel data {day[:4]}"',
                    note=f"Scene cloud cover % per tile: {clouds}. Reflectance offset already "
                    f"applied by the host: {offsets}",
                )
            )
            print(f"done  {rel(dest)}  {data.shape[2]} x {data.shape[1]}", flush=True)


def fetch_dates(dates: list[str], one: Callable[[str], None], workers: int = WORKERS) -> None:
    """Run `one` for every date, `workers` at a time. A failure is raised once the rest finish."""
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(one, day) for day in dates]
    for future in futures:
        future.result()


def main() -> int:
    imagery = load_city()["imagery"]
    boxes = {"detail": extent_bbox("detail"), "region": extent_bbox("region")}
    selection_file = OUT / "selection.json"
    if selection_file.exists():
        selection = json.loads(selection_file.read_text(encoding="utf-8"))
    else:
        year, items, dates = date.fromisoformat(today_ist()).year, [], []
        # Use the newest season that offers enough clear, fully covering dates.
        for candidate in (year, year - 1, year - 2):
            items = search(boxes["region"], candidate, imagery["max_cloud_cover_pct"])
            dates = pick_dates(items, boxes["detail"], boxes["region"], imagery["scenes_max"])
            if len(dates) >= imagery["scenes_min"]:
                break
        else:
            raise RuntimeError(
                f"fewer than {imagery['scenes_min']} clear, fully covering dates found"
            )
        chosen = [i for i in items if i["properties"]["datetime"][:10] in dates]
        selection = {
            "dates": sorted(dates),
            "max_cloud_cover_pct": imagery["max_cloud_cover_pct"],
            "items": [
                {
                    "id": i["id"],
                    "date": i["properties"]["datetime"][:10],
                    "tile": i["properties"].get("grid:code"),
                    "cloud_cover_pct": i["properties"]["eo:cloud_cover"],
                    "platform": i["properties"].get("platform"),
                    "epsg": i["properties"].get("proj:epsg"),
                    "processing_baseline": i["properties"].get("s2:processing_baseline"),
                    "boa_offset_applied": i["properties"].get("earthsearch:boa_offset_applied"),
                    "assets": {band: {"href": i["assets"][band]["href"]} for band in BANDS},
                }
                for i in chosen
            ],
        }
        OUT.mkdir(parents=True, exist_ok=True)
        selection_file.write_text(json.dumps(selection, indent=2) + "\n", encoding="utf-8")
    print("Sentinel-2 dates:", ", ".join(selection["dates"]))

    fetch_dates(selection["dates"], lambda day: fetch_date(day, selection, boxes))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
