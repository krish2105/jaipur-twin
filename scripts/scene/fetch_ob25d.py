"""D5: Google Open Buildings 2.5D Temporal, year 2023, band building_height, clipped to DETAIL.

Read from the dataset's public Cloud Storage bucket, so no Earth Engine account is needed. The
tiles are 0.5 m GeoTIFFs with overviews; this reads their own 4 m overview (the dataset's
effective resolution) for the DETAIL box and merges the tiles. Values are metres, not resampled
again here.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.windows import Window

from scripts.scene.common import (
    RAW,
    BBox,
    Record,
    extent_bbox,
    fmt_bbox,
    is_done,
    rel,
    session,
    today_ist,
    write_record,
)

OUT = RAW / "ob25d"
BUCKET = "open-buildings-temporal-data"
HTTP = f"https://storage.googleapis.com/{BUCKET}"
LIST_API = f"https://storage.googleapis.com/storage/v1/b/{BUCKET}/o"
YEAR = 2023
BAND = "building_height"
RES_M = 4  # the dataset's effective resolution; the tiles carry an overview at exactly this size
MARGIN_M = 200
NODATA = -99.0


def utm_epsg(lon: float, lat: float) -> int:
    """EPSG code of the WGS84 UTM zone that contains a point."""
    return (32600 if lat >= 0 else 32700) + int((lon + 180) // 6) + 1


def manifest_names(epsg: int, year: int) -> list[str]:
    """Names of the bucket's tile manifests for one UTM zone and year (paged listing)."""
    http, names, token = session(), [], None
    while True:
        params = {
            "prefix": "v1/manifests/",
            "fields": "items/name,nextPageToken",
            "maxResults": "1000",
        }
        if token:
            params["pageToken"] = token
        response = http.get(LIST_API, params=params, timeout=90)
        response.raise_for_status()
        page = response.json()
        names += [item["name"] for item in page.get("items", [])]
        token = page.get("nextPageToken")
        if not token:
            break
    return [name for name in names if f"_EPSG_{epsg}_{year}_" in name]


def tiles_in(
    manifest: dict[str, Any], bounds: tuple[float, float, float, float]
) -> list[dict[str, Any]]:
    """Tiles of one manifest that overlap `bounds` (left, bottom, right, top, in metres)."""
    left, bottom, right, top = bounds
    prefix = manifest["uriPrefix"].replace(f"gs://{BUCKET}", HTTP)
    hits = []
    for tileset in manifest["tilesets"]:
        for source in tileset["sources"]:
            t, size = source["affineTransform"], source["dimensions"]
            t_left, t_top = t["translateX"], t["translateY"]
            t_right = t_left + size["width"] * t["scaleX"]
            t_bottom = t_top + size["height"] * t["scaleY"]  # scaleY is negative
            if t_left < right and t_right > left and t_bottom < top and t_top > bottom:
                hits.append({"url": prefix + source["uris"][0], "left": t_left, "top": t_top})
    return hits


def band_index(manifest: dict[str, Any], band: str) -> int:
    """1-based band number of `band` in the tiles."""
    for position, entry in enumerate(manifest["bands"]):
        if entry["id"] == band:
            return int(entry.get("tilesetBandIndex", position)) + 1
    raise ValueError(f"band {band} is not in the manifest")


def target_grid(bbox: BBox, epsg: int) -> tuple[float, float, int, int]:
    """Left, top, width, height of the output grid: the box plus a margin, on the 4 m lattice."""
    w, s, e, n = bbox
    xs, ys = Transformer.from_crs(4326, epsg, always_xy=True).transform([w, e, w, e], [s, s, n, n])
    left = np.floor((min(xs) - MARGIN_M) / RES_M) * RES_M
    top = np.ceil((max(ys) + MARGIN_M) / RES_M) * RES_M
    right = np.ceil((max(xs) + MARGIN_M) / RES_M) * RES_M
    bottom = np.floor((min(ys) - MARGIN_M) / RES_M) * RES_M
    return float(left), float(top), round((right - left) / RES_M), round((top - bottom) / RES_M)


def read_tile(
    url: str, band: int, left: float, top: float, width: int, height: int, out: np.ndarray
) -> None:
    """Copy one tile's 4 m overview into `out` wherever `out` still has no data."""
    with rasterio.open(url) as full:
        factor = round(RES_M / full.res[0])
        level = full.overviews(band).index(factor)
    with rasterio.open(url, overview_level=level) as ds:
        col0 = round((ds.bounds.left - left) / RES_M)  # tile origin in output pixels
        row0 = round((top - ds.bounds.top) / RES_M)
        c0, c1 = max(col0, 0), min(col0 + ds.width, width)
        r0, r1 = max(row0, 0), min(row0 + ds.height, height)
        if c0 >= c1 or r0 >= r1:
            return
        data = ds.read(band, window=Window(c0 - col0, r0 - row0, c1 - c0, r1 - r0))
        target = out[r0:r1, c0:c1]
        np.copyto(target, data, where=(target == NODATA) & (data != NODATA))


def main() -> int:
    bbox = extent_bbox("detail")
    dest = OUT / f"{BAND}_{YEAR}_detail_{RES_M}m.tif"
    key = "ob25d_height_detail"
    if is_done(key, [dest]):
        print(f"skip  {rel(dest)}")
        return 0
    epsg = utm_epsg((bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2)
    left, top, width, height = target_grid(bbox, epsg)
    bounds = (left, top - height * RES_M, left + width * RES_M, top)
    http = session()
    out = np.full((height, width), NODATA, dtype=np.float32)
    used: list[str] = []
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="2"
    ):
        for name in manifest_names(epsg, YEAR):
            manifest = http.get(f"{HTTP}/{name}", timeout=120).json()
            band = band_index(manifest, BAND)
            for tile in tiles_in(manifest, bounds):
                read_tile(tile["url"], band, left, top, width, height, out)
                used.append(tile["url"].rsplit("/geotiffs/", 1)[1])
                print(f"  read {used[-1]}", flush=True)
    if not used:
        raise RuntimeError(f"no {YEAR} tiles found for EPSG:{epsg} over {fmt_bbox(bbox)}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    profile = {
        "driver": "GTiff",
        "dtype": "float32",
        "count": 1,
        "width": width,
        "height": height,
        "crs": f"EPSG:{epsg}",
        "transform": from_origin(left, top, RES_M, RES_M),
        "nodata": NODATA,
        "compress": "deflate",
        "predictor": 3,
        "tiled": True,
        "blockxsize": 512,
        "blockysize": 512,
    }
    with rasterio.open(part, "w", **profile) as ds:
        ds.write(out, 1)
        ds.set_band_description(1, f"{BAND} (metres), {YEAR}")
    part.replace(dest)
    valid = out != NODATA
    built = out[valid] > 0
    write_record(
        Record(
            key=key,
            file=rel(dest),
            dataset=f"Google Open Buildings 2.5D Temporal v1, {YEAR}, band {BAND}",
            source_url=f"gs://{BUCKET}/v1/ ({len(used)} tiles: {', '.join(used)})",
            downloaded=today_ist(),
            coverage=f"DETAIL box {fmt_bbox(bbox)} plus {MARGIN_M} m, EPSG:{epsg}, "
            f"{RES_M} m pixels",
            count=f"{width} x {height} pixels; {valid.mean():.2%} with data, "
            f"{built.mean():.2%} of those above 0 m; maximum {float(out[valid].max()):.1f} m",
            licence="CC BY 4.0 or ODbL 1.0 (user's choice); credit Google Research Open Buildings",
            note="The tiles' own 4 m overview, not resampled again. The estimate levels off near "
            "100 m (docs/03 D5)",
        )
    )
    print(f"done  {rel(dest)}  {width} x {height}, {len(used)} tiles")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
