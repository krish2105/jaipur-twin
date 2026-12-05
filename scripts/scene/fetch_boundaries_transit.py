"""D9 and D12: Jaipur ward boundaries and the unofficial Jaipur transit GTFS feeds.

Wards come from Bharatlas, which republishes the OpenCity file and welcomes automated clients;
OpenCity itself answers automated requests with 403, so it is not fetched here.
The GTFS feeds state no licence: they inform the model and are never redistributed (docs/03 D12).
"""

from __future__ import annotations

import io
import json
import zipfile

from scripts.scene.common import (
    RAW,
    Record,
    download,
    is_done,
    rel,
    session,
    today_ist,
    write_record,
)

WARDS_API = "https://bharatlas.com/api/v1/layers/wards_jaipur"
GTFS_BASE = "https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/rajasthan"
GTFS_FEEDS = {
    "bus": (
        "jaipur/bus.zip",
        "Jaipur city buses (from Chalo's public scheduler, built by reclaim.city)",
    ),
    "metro": (
        "jaipur/metro.zip",
        "Jaipur Metro (operator timetables and OpenStreetMap, built by reclaim.city)",
    ),
}
GTFS_LICENCE = (
    "No licence stated by the source. Reference only: do not redistribute, credit the source, "
    "remove on request"
)


def fetch_wards() -> None:
    dest = RAW / "wards" / "wards_jaipur.geojson"
    meta = RAW / "wards" / "wards_jaipur.layer.json"
    key = "wards_jaipur"
    if is_done(key, [dest, meta]):
        print(f"skip  {rel(dest)}")
        return
    http = session()
    response = http.get(WARDS_API, timeout=60)
    response.raise_for_status()
    layer = response.json()["data"]
    meta.parent.mkdir(parents=True, exist_ok=True)
    meta.write_text(json.dumps(layer, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    url = layer["downloads"]["geojson"]["url"]
    download(url, dest, http)
    features = json.loads(dest.read_text(encoding="utf-8"))["features"]
    primary = layer["attribution"]["primary"]
    upstream = layer["level_meta"]["source_url"]
    write_record(
        Record(
            key=key,
            file=rel(dest),
            dataset=f"Jaipur ward boundaries ({layer['level_meta']['label']})",
            source_url=f"{url} (layer record {WARDS_API}; upstream {upstream})",
            downloaded=today_ist(),
            coverage="Jaipur municipal wards",
            count=f"{len(features)} features",
            licence=f"{layer['licence']} as listed by Bharatlas; "
            f"credit {primary['name']} ({primary['url']})",
            note="Which delimitation this file shows is checked in the scene inventory; "
            "label the layer with it (docs/03 D9)",
        )
    )
    print(f"done  {rel(dest)}  {len(features)} features")


def gtfs_counts(content: bytes) -> dict[str, int]:
    """Rows (without the header) in the main GTFS tables of a feed."""
    counts = {}
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        for table in ("routes", "stops", "trips", "shapes", "stop_times"):
            name = f"{table}.txt"
            if name in archive.namelist():
                counts[table] = max(sum(1 for _ in archive.open(name)) - 1, 0)
    return counts


def fetch_gtfs() -> None:
    http = session()
    readme = RAW / "gtfs" / "SOURCE_README.md"
    for feed, (path, description) in GTFS_FEEDS.items():
        dest = RAW / "gtfs" / f"jaipur_{feed}.zip"
        key = f"gtfs_jaipur_{feed}"
        if is_done(key, [dest]):
            print(f"skip  {rel(dest)}")
            continue
        url = f"{GTFS_BASE}/{path}"
        download(url, dest, http)
        if not readme.exists():
            download(f"{GTFS_BASE}/README.md", readme, http)
        counts = gtfs_counts(dest.read_bytes())
        write_record(
            Record(
                key=key,
                file=rel(dest),
                dataset=f"Unofficial GTFS: {description}",
                source_url=url,
                downloaded=today_ist(),
                coverage="Jaipur",
                count=", ".join(f"{n} {table}" for table, n in counts.items()),
                licence=GTFS_LICENCE,
                note="Provenance as stated by the publisher is kept in gtfs/SOURCE_README.md",
            )
        )
        print(f"done  {rel(dest)}  {counts}")


def main() -> int:
    fetch_wards()
    fetch_gtfs()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
