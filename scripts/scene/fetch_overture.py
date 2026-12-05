"""D1: Overture Maps themes for the REGION box, as GeoParquet (docs/03_DATA_SOURCES.md).

The latest release is resolved from the STAC catalog on the first run and pinned in
data/raw/overture/RELEASE, so later runs skip what is present instead of chasing a newer release.
Pass --refresh to resolve the latest release again.
"""

from __future__ import annotations

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq

from scripts.scene.common import (
    RAW,
    Record,
    extent_bbox,
    fmt_bbox,
    is_done,
    rel,
    session,
    today_ist,
    write_record,
)

STAC_CATALOG = "https://stac.overturemaps.org/catalog.json"
OUT = RAW / "overture"
RELEASE_FILE = OUT / "RELEASE"

# Overture feature types for the phase: buildings, parts, transportation segments, water,
# land use, land cover, divisions (three types) and places.
TYPES = (
    "building",
    "building_part",
    "segment",
    "water",
    "land_use",
    "land_cover",
    "division",
    "division_area",
    "division_boundary",
    "place",
)

LICENCE = (
    "Overture Maps Foundation, per theme: ODbL 1.0 for OpenStreetMap-derived data; "
    "CDLA-Permissive-2.0 and other open licences for the rest. Keep the `sources` column"
)


def latest_release(catalog: dict[str, Any]) -> str:
    """The release id the STAC catalog marks as latest."""
    if catalog.get("latest"):
        return str(catalog["latest"])
    for link in catalog.get("links", []):
        if link.get("rel") == "child" and link.get("latest"):
            return str(link["href"]).rstrip("/").split("/")[-2]
    raise ValueError("the Overture STAC catalog does not name a latest release")


def pinned_release(refresh: bool = False) -> str:
    if RELEASE_FILE.exists() and not refresh:
        return RELEASE_FILE.read_text(encoding="utf-8").strip()
    response = session().get(STAC_CATALOG, timeout=60)
    response.raise_for_status()
    release = latest_release(response.json())
    OUT.mkdir(parents=True, exist_ok=True)
    RELEASE_FILE.write_text(release + "\n", encoding="utf-8")
    return release


def fetch_type(overture_type: str, release: str, bbox: tuple[float, float, float, float]) -> str:
    dest = OUT / f"{overture_type}.parquet"
    key = f"overture_{overture_type}"
    if is_done(key, [dest]):
        return f"skip  {rel(dest)}"
    part = dest.with_name(dest.name + ".part")
    cli = Path(sys.executable).parent / "overturemaps"
    subprocess.run(
        [
            str(cli),
            "download",
            "--bbox",
            ",".join(f"{v:.6f}" for v in bbox),
            "-f",
            "geoparquet",
            "--type",
            overture_type,
            "-r",
            release,
            "-o",
            str(part),
        ],
        check=True,
    )
    os.replace(part, dest)
    part.with_name(part.name + ".state").unlink(missing_ok=True)
    rows = pq.ParquetFile(dest).metadata.num_rows
    write_record(
        Record(
            key=key,
            file=rel(dest),
            dataset=f"Overture Maps {release}, type `{overture_type}`",
            source_url=f"s3://overturemaps-us-west-2/release/{release}/ (catalog {STAC_CATALOG})",
            downloaded=today_ist(),
            coverage=f"REGION box {fmt_bbox(bbox)}; features whose bounding box touches it",
            count=f"{rows} rows",
            licence=LICENCE,
        )
    )
    return f"done  {rel(dest)}  {rows} rows"


def main(argv: list[str] | None = None) -> int:
    refresh = "--refresh" in (argv if argv is not None else sys.argv[1:])
    release = pinned_release(refresh)
    bbox = extent_bbox("region")
    print(f"Overture release {release}, REGION box {fmt_bbox(bbox)}")
    with ThreadPoolExecutor(max_workers=3) as pool:
        for line in pool.map(lambda t: fetch_type(t, release, bbox), TYPES):
            print(line, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
