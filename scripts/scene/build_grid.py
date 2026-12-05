"""The local metric grid and its polynomial link to lon/lat (docs/04_SCENE_PIPELINE.md section 2).

Grid axes: gx east, gy north, metres, transverse Mercator on the origin in config/city.yaml.
Scene axes: x = gx, z = -gy, y up. The browser converts grid -> lon/lat with two cubic
polynomials whose coefficients go into manifest.json, so it needs no projection library.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from pyproj import Transformer

from scripts.scene.common import extent_m, grid_crs, load_city

# Monomials u^i v^j of total degree <= 3, by degree: 1, u, v, u2, uv, v2, u3, u2v, uv2, v3.
TERMS: tuple[tuple[int, int], ...] = tuple(
    (i, degree - i) for degree in range(4) for i in range(degree, -1, -1)
)
SCALE_M = 54_000.0  # u = gx / SCALE_M, v = gy / SCALE_M: keeps the fit well conditioned
FIT_SAMPLES = 121  # per side, over REGION


def to_grid() -> Transformer:
    return Transformer.from_crs(4326, grid_crs(), always_xy=True)


def to_lonlat() -> Transformer:
    return Transformer.from_crs(grid_crs(), 4326, always_xy=True)


def design(gx: np.ndarray, gy: np.ndarray, scale: float = SCALE_M) -> np.ndarray:
    u, v = np.asarray(gx, float) / scale, np.asarray(gy, float) / scale
    return np.column_stack([u**i * v**j for i, j in TERMS])


def fit_lonlat(city: dict[str, Any] | None = None) -> dict[str, Any]:
    """Least-squares cubic fit of lon and lat on a regular sample of REGION."""
    city = city or load_city()
    origin = city["grid"]["origin"]
    x0, y0, x1, y1 = extent_m("region", city)
    gx, gy = np.meshgrid(np.linspace(x0, x1, FIT_SAMPLES), np.linspace(y0, y1, FIT_SAMPLES))
    gx, gy = gx.ravel(), gy.ravel()
    lon, lat = to_lonlat().transform(gx, gy)
    matrix = design(gx, gy)
    lon_c = np.linalg.lstsq(matrix, np.asarray(lon) - origin["lon"], rcond=None)[0]
    lat_c = np.linalg.lstsq(matrix, np.asarray(lat) - origin["lat"], rcond=None)[0]
    return {
        "lon": [float(c) for c in lon_c],
        "lat": [float(c) for c in lat_c],
        "offset": {"lon": origin["lon"], "lat": origin["lat"]},
        "scale_m": SCALE_M,
        "terms": [list(term) for term in TERMS],
        "how": "lon = offset.lon + sum(lon[k] * u^i * v^j) with (i, j) = terms[k], "
        "u = x / scale_m, v = -z / scale_m; lat the same with lat[]",
    }


def eval_lonlat(coeffs: dict[str, Any], gx: np.ndarray, gy: np.ndarray) -> tuple[np.ndarray, ...]:
    """Grid metres -> lon, lat with the fitted polynomials (what the browser does)."""
    terms = [tuple(term) for term in coeffs["terms"]]
    u, v = np.asarray(gx, float) / coeffs["scale_m"], np.asarray(gy, float) / coeffs["scale_m"]
    basis = np.column_stack([u**i * v**j for i, j in terms])
    lon = coeffs["offset"]["lon"] + basis @ np.asarray(coeffs["lon"])
    lat = coeffs["offset"]["lat"] + basis @ np.asarray(coeffs["lat"])
    return lon, lat


def roundtrip_error_m(
    coeffs: dict[str, Any],
    extent: tuple[float, float, float, float],
    n: int = 10_000,
    seed: int = 7,
) -> float:
    """Largest distance, in metres, between a random grid point and the point you get by going to
    lon/lat with the polynomials and back to the grid with the exact projection."""
    rng = np.random.default_rng(seed)
    x0, y0, x1, y1 = extent
    gx, gy = rng.uniform(x0, x1, n), rng.uniform(y0, y1, n)
    lon, lat = eval_lonlat(coeffs, gx, gy)
    back_x, back_y = to_grid().transform(lon, lat)
    return float(np.hypot(np.asarray(back_x) - gx, np.asarray(back_y) - gy).max())


def main() -> int:
    coeffs = fit_lonlat()
    for which in ("detail", "region"):
        print(f"grid round-trip, {which}: {roundtrip_error_m(coeffs, extent_m(which)):.4f} m max")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
