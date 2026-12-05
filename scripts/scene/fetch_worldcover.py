"""D6: ESA WorldCover 2021 v200, clipped to REGION with windowed reads of the cloud-optimised tiles.

Only the pixels inside the box are read from the 3-degree tiles; values are not resampled.
"""

from __future__ import annotations

import math

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.windows import Window, from_bounds

from scripts.scene.common import (
    RAW,
    BBox,
    Record,
    extent_bbox,
    fmt_bbox,
    is_done,
    rel,
    today_ist,
    write_record,
)

OUT = RAW / "worldcover"
BUCKET = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map"
PIXELS_PER_DEGREE = 12000  # 1/12000 degree, about 10 m


def tile_names(bbox: BBox) -> list[str]:
    """WorldCover tiles are 3 x 3 degrees, named by their south-west corner."""
    w, s, e, n = bbox
    names = []
    for lat in range(math.floor(s / 3) * 3, math.floor(n / 3) * 3 + 1, 3):
        for lon in range(math.floor(w / 3) * 3, math.floor(e / 3) * 3 + 1, 3):
            ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}"
            ew = f"{'E' if lon >= 0 else 'W'}{abs(lon):03d}"
            names.append(f"ESA_WorldCover_10m_2021_v200_{ns}{ew}_Map")
    return names


def snapped(bbox: BBox) -> tuple[float, float, int, int]:
    """West, north, width, height of the output grid, snapped outward to the source pixel grid."""
    w, s, e, n = bbox
    col0, col1 = math.floor(w * PIXELS_PER_DEGREE), math.ceil(e * PIXELS_PER_DEGREE)
    row0, row1 = math.floor(s * PIXELS_PER_DEGREE), math.ceil(n * PIXELS_PER_DEGREE)
    return col0 / PIXELS_PER_DEGREE, row1 / PIXELS_PER_DEGREE, col1 - col0, row1 - row0


def main() -> int:
    bbox = extent_bbox("region")
    dest = OUT / "worldcover_2021_v200_region.tif"
    key = "worldcover_region"
    if is_done(key, [dest]):
        print(f"skip  {rel(dest)}")
        return 0
    west, north, width, height = snapped(bbox)
    res = 1 / PIXELS_PER_DEGREE
    east, south = west + width * res, north - height * res
    mosaic = np.zeros((height, width), dtype=np.uint8)  # 0 = no data in WorldCover
    urls = []
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        for name in tile_names(bbox):
            url = f"{BUCKET}/{name}.tif"
            with rasterio.open(url) as ds:
                left, right = max(west, ds.bounds.left), min(east, ds.bounds.right)
                bottom, top = max(south, ds.bounds.bottom), min(north, ds.bounds.top)
                if left >= right or bottom >= top:
                    continue
                window = (
                    from_bounds(left, bottom, right, top, ds.transform)
                    .round_offsets()
                    .round_lengths()
                )
                data = ds.read(1, window=window)
                col = round((left - west) / res)
                row = round((north - top) / res)
                mosaic[row : row + data.shape[0], col : col + data.shape[1]] = data
                colormap = ds.colormap(1)
                urls.append(url)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    profile = {
        "driver": "GTiff",
        "dtype": "uint8",
        "count": 1,
        "width": width,
        "height": height,
        "crs": "EPSG:4326",
        "transform": from_origin(west, north, res, res),
        "nodata": 0,
        "compress": "deflate",
        "tiled": True,
        "blockxsize": 512,
        "blockysize": 512,
    }
    with rasterio.open(part, "w", **profile) as out:
        out.write(mosaic, 1, window=Window(0, 0, width, height))
        out.write_colormap(1, colormap)
    part.replace(dest)
    classes = {int(v): int(c) for v, c in zip(*np.unique(mosaic, return_counts=True), strict=True)}
    write_record(
        Record(
            key=key,
            file=rel(dest),
            dataset="ESA WorldCover 2021 v200 (10 m land cover)",
            source_url="; ".join(urls),
            downloaded=today_ist(),
            coverage=f"REGION box {fmt_bbox(bbox)}, clipped from the 3-degree tiles",
            count=f"{width} x {height} pixels; pixels per class code {classes}",
            licence="CC BY 4.0, © ESA WorldCover project 2021 / Contains modified Copernicus "
            "Sentinel data (2021) processed by ESA WorldCover consortium",
        )
    )
    print(f"done  {rel(dest)}  {width} x {height}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
