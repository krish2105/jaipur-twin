"""D3: Copernicus DEM GLO-30: the 1-degree tiles that cover REGION, from AWS open data."""

from __future__ import annotations

import math

import rasterio

from scripts.scene.common import (
    RAW,
    BBox,
    Record,
    download,
    extent_bbox,
    is_done,
    rel,
    session,
    today_ist,
    write_record,
)

OUT = RAW / "dem"
BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"


def tile_names(bbox: BBox) -> list[str]:
    """GLO-30 tile ids, named by south-west corner, for every 1-degree cell the box touches."""
    w, s, e, n = bbox
    names = []
    for lat in range(math.floor(s), math.floor(n) + 1):
        for lon in range(math.floor(w), math.floor(e) + 1):
            ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}_00"
            ew = f"{'E' if lon >= 0 else 'W'}{abs(lon):03d}_00"
            names.append(f"Copernicus_DSM_COG_10_{ns}_{ew}_DEM")
    return names


def main() -> int:
    http = session()
    for name in tile_names(extent_bbox("region")):
        dest = OUT / f"{name}.tif"
        key = f"dem_{name}"
        if is_done(key, [dest]):
            print(f"skip  {rel(dest)}")
            continue
        url = f"{BUCKET}/{name}/{name}.tif"
        download(url, dest, http)
        with rasterio.open(dest) as ds:
            width, height, bounds = ds.width, ds.height, ds.bounds
        write_record(
            Record(
                key=key,
                file=rel(dest),
                dataset="Copernicus DEM GLO-30 (surface model, 1 arc-second)",
                source_url=url,
                downloaded=today_ist(),
                coverage=f"{bounds.left:.0f}..{bounds.right:.0f} E, "
                f"{bounds.bottom:.0f}..{bounds.top:.0f} N",
                count=f"{width} x {height} pixels",
                licence="Copernicus DEM licence: free use with attribution "
                "(© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, "
                "provided under COPERNICUS by the European Union and ESA)",
                note="A surface model: buildings and trees are in the heights (docs/04 section 5)",
            )
        )
        print(f"done  {rel(dest)}  {width} x {height}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
