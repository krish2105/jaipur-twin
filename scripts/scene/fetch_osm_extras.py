"""D2: OpenStreetMap extras that Overture does not carry cleanly, via Overpass, for DETAIL.

One query per layer, cached as raw Overpass JSON, with a pause between queries. The endpoint in
OVERPASS_URL is tried first, then the public mirrors below; the one that answered is recorded.
"""

from __future__ import annotations

import json
import os
import time

import requests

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

OUT = RAW / "osm"
PAUSE_S = 10
ENDPOINTS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)

# layer -> (Overpass statements with {b} for the bbox, output mode, what it is for)
LAYERS: dict[str, tuple[str, str, str]] = {
    "walls_gates": (
        'nwr["barrier"="city_wall"]({b});'
        'nwr["historic"~"^(citywalls|citywall|city_gate)$"]({b});'
        'nwr["barrier"="gate"]["historic"]({b});',
        "geom",
        "city walls and gates",
    ),
    "metro": (
        'nwr["railway"~"^(subway|light_rail)$"]({b});'
        'nwr["railway"~"^(construction|proposed)$"]["construction"~"subway|light_rail"]({b});'
        'nwr["railway"="proposed"]["proposed"~"subway|light_rail"]({b});'
        'nwr["station"~"^(subway|light_rail)$"]({b});'
        'nwr["railway"="subway_entrance"]({b});'
        'relation["route"~"^(subway|light_rail)$"]({b});',
        "geom",
        "metro alignments (operational and under construction), stations and entrances",
    ),
    "localities": (
        'nwr["place"~"^(city|town|suburb|quarter|neighbourhood|locality|village|hamlet)$"]({b});',
        "center tags",
        "locality names with name:hi where mapped",
    ),
    "heritage_tourism": (
        'nwr["tourism"~"^(attraction|museum|viewpoint|zoo|gallery|theme_park)$"]["name"]({b});'
        'nwr["historic"]["name"]({b});'
        'nwr["heritage"]["name"]({b});',
        "center tags",
        "heritage and tourism names",
    ),
}


def build_query(statements: str, out: str, bbox: tuple[float, float, float, float]) -> str:
    """Overpass QL for one layer. Overpass wants south,west,north,east."""
    w, s, e, n = bbox
    box = f"{s:.6f},{w:.6f},{n:.6f},{e:.6f}"
    return f"[out:json][timeout:180];({statements.replace('{b}', box)});out {out};"


def endpoints() -> list[str]:
    preferred = os.environ.get("OVERPASS_URL", "").strip()
    ordered = [preferred] if preferred else []
    return ordered + [url for url in ENDPOINTS if url not in ordered]


def run_query(query: str, http: requests.Session) -> tuple[dict, str]:
    """Try each endpoint in turn. Returns the parsed answer and the endpoint that gave it."""
    errors = []
    for url in endpoints():
        try:
            response = http.post(url, data={"data": query}, timeout=(20, 240))
            response.raise_for_status()
            data = response.json()
            if "elements" in data:
                return data, url
            errors.append(f"{url}: no elements in the answer")
        except (requests.RequestException, ValueError) as error:
            errors.append(f"{url}: {error}")
        time.sleep(PAUSE_S)
    raise RuntimeError("every Overpass endpoint failed:\n  " + "\n  ".join(errors))


def main() -> int:
    bbox = extent_bbox("detail")
    http = session()
    for layer, (statements, out, purpose) in LAYERS.items():
        dest = OUT / f"{layer}.json"
        key = f"osm_{layer}"
        if is_done(key, [dest]):
            print(f"skip  {rel(dest)}")
            continue
        data, endpoint = run_query(build_query(statements, out, bbox), http)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        osm_base = data.get("osm3s", {}).get("timestamp_osm_base", "unknown")
        write_record(
            Record(
                key=key,
                file=rel(dest),
                dataset=f"OpenStreetMap via Overpass: {purpose}",
                source_url=endpoint,
                downloaded=today_ist(),
                coverage=f"DETAIL box {fmt_bbox(bbox)}",
                count=f"{len(data['elements'])} elements",
                licence="ODbL 1.0, © OpenStreetMap contributors",
                note=f"OSM data as of {osm_base}",
            )
        )
        print(f"done  {rel(dest)}  {len(data['elements'])} elements  ({endpoint})", flush=True)
        time.sleep(PAUSE_S)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
