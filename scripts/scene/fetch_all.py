"""`make fetch`: every download step in order, then the manifest and the scene inventory.

Re-runnable: each step skips files it already has. A step that fails is reported and the rest
still run, so one unreachable server does not hide what the others returned. The exit status is 1
when any step failed.
"""

from __future__ import annotations

import traceback
from collections.abc import Callable

from scripts.scene import (
    fetch_boundaries_transit,
    fetch_dem,
    fetch_ob25d,
    fetch_osm_extras,
    fetch_overture,
    fetch_s2,
    fetch_worldcover,
    inventory,
    write_manifest,
)

STEPS: tuple[tuple[str, Callable[[], int]], ...] = (
    ("Overture Maps (D1)", lambda: fetch_overture.main([])),
    ("OpenStreetMap extras (D2)", fetch_osm_extras.main),
    ("Copernicus DEM (D3)", fetch_dem.main),
    ("ESA WorldCover (D6)", fetch_worldcover.main),
    ("Sentinel-2 (D4)", fetch_s2.main),
    ("Open Buildings 2.5D heights (D5)", fetch_ob25d.main),
    ("Wards and GTFS (D9, D12)", fetch_boundaries_transit.main),
)


def main() -> int:
    failed = []
    for name, step in STEPS:
        print(f"\n== {name}", flush=True)
        try:
            if step() != 0:
                failed.append(name)
        except Exception:  # noqa: BLE001 - report and carry on with the other sources
            traceback.print_exc()
            failed.append(name)
    print("\n== Manifest and inventory", flush=True)
    write_manifest.main()
    inventory.main()
    if failed:
        print("\nFAILED steps: " + "; ".join(failed))
        return 1
    print("\nAll fetch steps finished.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
