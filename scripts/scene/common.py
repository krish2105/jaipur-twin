"""Shared helpers for the fetch scripts: city config, the local grid, downloads, manifest records.

Every fetch script writes its files under data/raw/ and one JSON record per file under
data/raw/_records/. A file that already has a record is skipped, so `make fetch` can be re-run.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterable
from dataclasses import asdict, dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal
from zoneinfo import ZoneInfo

import requests
import yaml
from pyproj import CRS, Transformer

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
RECORDS = RAW / "_records"

# A generic client name: no personal or project details go to outside services.
USER_AGENT = "open-data-scene-pipeline/0.1 (python-requests)"

Extent = Literal["detail", "region"]
BBox = tuple[float, float, float, float]  # west, south, east, north in WGS84 degrees


@lru_cache(maxsize=1)
def load_city() -> dict[str, Any]:
    with (ROOT / "config" / "city.yaml").open(encoding="utf-8") as handle:
        return yaml.safe_load(handle)


def grid_crs(city: dict[str, Any] | None = None) -> CRS:
    """The local metric grid: transverse Mercator on the origin, scale 1 (docs/04 section 2)."""
    origin = (city or load_city())["grid"]["origin"]
    return CRS.from_proj4(
        f"+proj=tmerc +lat_0={origin['lat']} +lon_0={origin['lon']} +k=1 +x_0=0 +y_0=0 "
        "+datum=WGS84 +units=m +no_defs"
    )


def extent_m(
    which: Extent, city: dict[str, Any] | None = None
) -> tuple[float, float, float, float]:
    """The extent in grid metres: gx_min, gy_min, gx_max, gy_max."""
    x0, y0, x1, y1 = (city or load_city())["extent"][f"{which}_m"]
    return float(x0), float(y0), float(x1), float(y1)


def extent_bbox(which: Extent, margin_m: float = 0.0, city: dict[str, Any] | None = None) -> BBox:
    """The lon/lat box that encloses an extent, computed from the grid (edges are densified)."""
    x0, y0, x1, y1 = extent_m(which, city)
    x0, y0, x1, y1 = x0 - margin_m, y0 - margin_m, x1 + margin_m, y1 + margin_m
    steps = [i / 32 for i in range(33)]
    xs = [x0 + (x1 - x0) * t for t in steps]
    ys = [y0 + (y1 - y0) * t for t in steps]
    edge_x = xs + xs + [x0] * 33 + [x1] * 33
    edge_y = [y0] * 33 + [y1] * 33 + ys + ys
    to_lonlat = Transformer.from_crs(grid_crs(city), 4326, always_xy=True)
    lons, lats = to_lonlat.transform(edge_x, edge_y)
    return min(lons), min(lats), max(lons), max(lats)


def today_ist() -> str:
    """Today's date in Jaipur (Asia/Kolkata), ISO format."""
    return datetime.now(ZoneInfo(load_city()["city"]["timezone"])).date().isoformat()


def session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    return s


def download(url: str, dest: Path, http: requests.Session | None = None) -> int:
    """Stream `url` to `dest` through a .part file, so a broken download never looks complete."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    with (http or session()).get(url, stream=True, timeout=(20, 300)) as response:
        response.raise_for_status()
        with part.open("wb") as handle:
            for chunk in response.iter_content(chunk_size=1 << 20):
                handle.write(chunk)
    os.replace(part, dest)
    return dest.stat().st_size


@dataclass(frozen=True)
class Record:
    """One row of data/raw/MANIFEST.md."""

    key: str  # unique id, also the record's file name
    file: str  # path relative to data/raw/
    dataset: str
    source_url: str
    downloaded: str  # ISO date, Asia/Kolkata
    coverage: str
    count: str  # rows or pixels, with the unit
    licence: str
    note: str = ""


def record_path(key: str, records_dir: Path = RECORDS) -> Path:
    return records_dir / f"{key}.json"


def write_record(record: Record, records_dir: Path = RECORDS) -> None:
    records_dir.mkdir(parents=True, exist_ok=True)
    path = record_path(record.key, records_dir)
    path.write_text(
        json.dumps(asdict(record), indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def read_records(records_dir: Path = RECORDS) -> list[Record]:
    return [
        Record(**json.loads(path.read_text(encoding="utf-8")))
        for path in sorted(records_dir.glob("*.json"))
    ]


def is_done(key: str, files: Iterable[Path], records_dir: Path = RECORDS) -> bool:
    """True when the record exists and every file it describes is still on disk."""
    return record_path(key, records_dir).exists() and all(path.exists() for path in files)


def rel(path: Path) -> str:
    """A path relative to data/raw/, for records and log lines."""
    return path.relative_to(RAW).as_posix()


def fmt_bbox(bbox: BBox) -> str:
    w, s, e, n = bbox
    return f"{w:.4f},{s:.4f},{e:.4f},{n:.4f} (W,S,E,N)"
