"""Rasters for the scene (docs/04_SCENE_PIPELINE.md section 5): terrain, imagery, masks, AO.

Every raster is aligned to the local grid. Layout, used by every file: rows run north to south,
columns west to east; pixel (col, row) covers gx in [x0 + col*res, x0 + (col+1)*res] and gy in
[y1 - (row+1)*res, y1 - row*res], and its value belongs to the pixel centre. A tiled raster is
split into tiles {i}_{j}, i counted east from the west edge, j counted north from the south edge.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
import shapely
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import reproject
from rasterio.windows import Window

from scripts.scene.common import RAW, extent_m, grid_crs, load_city

# Scene classification classes kept for the imagery median. Dropped: 0 no data, 1 saturated or
# defective, 3 cloud shadow, 8 and 9 cloud, 10 thin cirrus.
SCL_KEEP = (2, 4, 5, 6, 7, 11)
WORLDCOVER_TREES = 10
WORLDCOVER_WATER = 80
FLAT_SLOPE_DEG = 4.0
AO_DIRECTIONS = 16
AO_REACH_M = 60.0
SATURATION_LIFT = 1.15


@dataclass(frozen=True)
class GridSpec:
    """A raster on the local grid: west edge, north edge, pixel size, width, height."""

    x0: float
    y1: float
    res: float
    width: int
    height: int

    @classmethod
    def over(cls, extent: tuple[float, float, float, float], res: float) -> GridSpec:
        x0, y0, x1, y1 = extent
        return cls(x0, y1, res, round((x1 - x0) / res), round((y1 - y0) / res))

    @property
    def transform(self):
        return from_origin(self.x0, self.y1, self.res, self.res)

    @property
    def shape(self) -> tuple[int, int]:
        return self.height, self.width

    def pixel(self, gx: np.ndarray, gy: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Fractional (col, row) of grid points, measured between pixel centres."""
        return (np.asarray(gx) - self.x0) / self.res - 0.5, (
            self.y1 - np.asarray(gy)
        ) / self.res - 0.5


def bilinear(field: np.ndarray, spec: GridSpec, gx: np.ndarray, gy: np.ndarray) -> np.ndarray:
    """Sample a field at grid points between pixel centres; points beyond the edge take the edge."""
    col, row = spec.pixel(gx, gy)
    col = np.clip(col, 0, spec.width - 1)
    row = np.clip(row, 0, spec.height - 1)
    c0 = np.minimum(np.floor(col).astype(np.int64), spec.width - 2)
    r0 = np.minimum(np.floor(row).astype(np.int64), spec.height - 2)
    fc, fr = col - c0, row - r0
    top = field[r0, c0] * (1 - fc) + field[r0, c0 + 1] * fc
    bottom = field[r0 + 1, c0] * (1 - fc) + field[r0 + 1, c0 + 1] * fc
    return top * (1 - fr) + bottom * fr


def near_tiles(city: dict[str, Any]) -> int:
    """Tiles per side for the rasters loaded near the camera (height, masks, AO): one per chunk."""
    detail = extent_m("detail", city)
    return round((detail[2] - detail[0]) / city["rasters"]["near_tile_m"])


def tiles(spec: GridSpec, n: int) -> list[tuple[int, int, slice, slice]]:
    """(i, j, row slice, col slice) for an n x n split; j counts north from the south edge."""
    th, tw = spec.height // n, spec.width // n
    out = []
    for j in range(n):
        for i in range(n):
            rows = slice(spec.height - (j + 1) * th, spec.height - j * th)
            out.append((i, j, rows, slice(i * tw, (i + 1) * tw)))
    return out


# ---- terrain ----


def warp_to_grid(
    sources: list[Path], spec: GridSpec, resampling: Resampling, band: int = 1
) -> np.ndarray:
    """Reproject one band of several files (any CRS) onto the grid; NaN where nothing covers."""
    out = np.full(spec.shape, np.nan, dtype=np.float32)
    for path in sources:
        with rasterio.open(path) as ds:
            part = np.full(spec.shape, np.nan, dtype=np.float32)
            reproject(
                source=rasterio.band(ds, band),
                destination=part,
                src_nodata=ds.nodata,
                dst_transform=spec.transform,
                dst_crs=grid_crs().to_wkt(),
                dst_nodata=np.nan,
                resampling=resampling,
            )
            np.copyto(out, part, where=np.isnan(out) & ~np.isnan(part))
    return out


def median3(field: np.ndarray) -> np.ndarray:
    padded = np.pad(field, 1, mode="edge")
    h, w = field.shape
    stack = [padded[r : r + h, c : c + w] for r in range(3) for c in range(3)]
    return np.median(np.stack(stack), axis=0).astype(field.dtype)


def slope_deg(field: np.ndarray, res: float) -> np.ndarray:
    dzdy, dzdx = np.gradient(field.astype(np.float64), res)
    return np.degrees(np.arctan(np.hypot(dzdx, dzdy)))


def smooth_flat(field: np.ndarray, res: float, limit_deg: float = FLAT_SLOPE_DEG) -> np.ndarray:
    """3 x 3 median where the slope is under `limit_deg`; ridges are left as they are."""
    return np.where(slope_deg(field, res) < limit_deg, median3(field), field).astype(np.float32)


def pack_elevation(field: np.ndarray, zmin: float, step: float) -> np.ndarray:
    """v = round((z - zmin) / step); R = v >> 8, G = v & 255, B = 0 (docs/04 section 5)."""
    v = np.rint((field - zmin) / step)
    if np.isnan(v).any() or v.min() < 0 or v.max() > 65535:
        raise ValueError("elevation does not fit the two-channel packing")
    v = v.astype(np.uint32)
    return np.dstack(
        [(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), np.zeros_like(v, np.uint8)]
    )


def unpack_elevation(rgb: np.ndarray, zmin: float, step: float) -> np.ndarray:
    v = rgb[..., 0].astype(np.uint32) << 8 | rgb[..., 1].astype(np.uint32)
    return (zmin + v * step).astype(np.float32)


@dataclass
class Terrain:
    detail: np.ndarray  # metres, as the browser will decode it (quantised)
    detail_spec: GridSpec
    region: np.ndarray
    region_spec: GridSpec
    zmin: float
    step: float


def build_terrain(out: Path, city: dict[str, Any] | None = None) -> Terrain:
    city = city or load_city()
    rasters = city["rasters"]
    step = float(rasters["elevation_step_m"])
    dem = sorted((RAW / "dem").glob("*.tif"))
    detail_spec = GridSpec.over(extent_m("detail", city), rasters["height_res_m"])
    region_spec = GridSpec.over(extent_m("region", city), rasters["region_height_res_m"])
    detail = warp_to_grid(dem, detail_spec, Resampling.bilinear)
    region = warp_to_grid(dem, region_spec, Resampling.average)
    if np.isnan(detail).any() or np.isnan(region).any():
        raise RuntimeError("the DEM tiles do not cover the whole REGION")
    detail = smooth_flat(detail, detail_spec.res)
    region = smooth_flat(region, region_spec.res)
    zmin = float(np.floor(min(detail.min(), region.min())))
    k = round(rasters["height_lo_res_m"] / detail_spec.res)
    lo = detail.reshape(detail.shape[0] // k, k, detail.shape[1] // k, k).mean(axis=(1, 3))
    save = {"region_h.png": region, "height_lo.png": lo}
    for i, j, rows, cols in tiles(detail_spec, near_tiles(city)):
        save[f"h_{i}_{j}.png"] = detail[rows, cols]
    for name, field in save.items():
        Image.fromarray(pack_elevation(field, zmin, step), "RGB").save(out / name, optimize=True)
    return Terrain(
        unpack_elevation(pack_elevation(detail, zmin, step), zmin, step),
        detail_spec,
        unpack_elevation(pack_elevation(region, zmin, step), zmin, step),
        region_spec,
        zmin,
        step,
    )


# ---- imagery ----


def s2_files(extent: str) -> list[Path]:
    selection = json.loads((RAW / "s2" / "selection.json").read_text(encoding="utf-8"))
    res = {"detail": 10, "region": 40}[extent]
    return [RAW / "s2" / f"s2_{day}_{extent}_{res}m.tif" for day in selection["dates"]]


def s2_median(paths: list[Path], strip: int = 512) -> tuple[np.ndarray, Any, Any]:
    """Per-pixel median reflectance of bands B04, B03, B02 across dates, clouds left out.

    Returns (3, H, W) float32 reflectance, the files' transform and CRS (all dates share them).
    Where no date is clear, the median of every date with data is used instead.
    """
    sets = [rasterio.open(path) for path in paths]
    try:
        first = sets[0]
        for ds in sets[1:]:
            if ds.transform != first.transform or ds.shape != first.shape:
                raise RuntimeError("Sentinel-2 mosaics of one extent must share a grid")
        out = np.zeros((3, *first.shape), dtype=np.float32)
        for r0 in range(0, first.height, strip):
            window = Window(0, r0, first.width, min(strip, first.height - r0))
            data = np.stack([ds.read([1, 2, 3, 4], window=window) for ds in sets])  # (d, 4, h, w)
            rgb, scl = data[:, :3].astype(np.float32), data[:, 3]
            present = rgb[:, 0] > 0
            clear = np.isin(scl, SCL_KEEP) & present
            with np.errstate(all="ignore"):
                for band in range(3):
                    values = np.where(clear, rgb[:, band], np.nan)
                    med = np.nanmedian(values, axis=0)
                    fallback = np.nanmedian(np.where(present, rgb[:, band], np.nan), axis=0)
                    out[band, r0 : r0 + window.height] = np.where(np.isnan(med), fallback, med)
        return np.nan_to_num(out) / 10_000.0, first.transform, first.crs
    finally:
        for ds in sets:
            ds.close()


def reflectance_to_grid(
    median: np.ndarray, transform: Any, crs: Any, spec: GridSpec, resampling: Resampling
) -> np.ndarray:
    out = np.zeros((3, *spec.shape), dtype=np.float32)
    reproject(
        source=median,
        destination=out,
        src_transform=transform,
        src_crs=crs,
        dst_transform=spec.transform,
        dst_crs=grid_crs().to_wkt(),
        resampling=resampling,
    )
    return out


def choose_stretch(reflectance: np.ndarray) -> dict[str, float]:
    """One stretch for the whole city, chosen on DETAIL: black and white points from the darkest
    and brightest half percent, so Jaipur's pale ground keeps its detail."""
    low = float(np.percentile(reflectance.min(axis=0), 0.5))
    high = float(np.percentile(reflectance.max(axis=0), 99.5))
    return {"black": round(low, 5), "white": round(high, 5), "saturation": SATURATION_LIFT}


def srgb_encode(linear: np.ndarray) -> np.ndarray:
    return np.where(linear <= 0.0031308, 12.92 * linear, 1.055 * np.power(linear, 1 / 2.4) - 0.055)


def apply_stretch(reflectance: np.ndarray, stretch: dict[str, float]) -> np.ndarray:
    """(3, H, W) reflectance -> (H, W, 3) sRGB bytes: linear stretch, sRGB curve, saturation."""
    scaled = np.clip((reflectance - stretch["black"]) / (stretch["white"] - stretch["black"]), 0, 1)
    rgb = srgb_encode(np.moveaxis(scaled, 0, -1))
    luma = rgb @ np.array([0.2126, 0.7152, 0.0722])
    rgb = luma[..., None] + (rgb - luma[..., None]) * stretch["saturation"]
    return np.rint(np.clip(rgb, 0, 1) * 255).astype(np.uint8)


def block_mean(image: np.ndarray, factor: int) -> np.ndarray:
    h, w = image.shape[0] // factor, image.shape[1] // factor
    trimmed = image[: h * factor, : w * factor].astype(np.float32)
    shape = (h, factor, w, factor) + image.shape[2:]
    return np.rint(trimmed.reshape(shape).mean(axis=(1, 3))).astype(image.dtype)


@dataclass
class Imagery:
    detail: np.ndarray  # (H, W, 3) uint8 at 10 m, the same pixels as the sat tiles
    detail_spec: GridSpec
    stretch: dict[str, float]
    dates: list[str]


def build_imagery(out: Path, city: dict[str, Any] | None = None) -> Imagery:
    city = city or load_city()
    rasters = city["rasters"]
    n = round(
        (extent_m("detail", city)[2] - extent_m("detail", city)[0]) / rasters["raster_tile_m"]
    )
    detail_spec = GridSpec.over(extent_m("detail", city), rasters["sat_res_m"])
    median, transform, crs = s2_median(s2_files("detail"))
    reflect = reflectance_to_grid(median, transform, crs, detail_spec, Resampling.bilinear)
    stretch = choose_stretch(reflect)
    detail = apply_stretch(reflect, stretch)
    for i, j, rows, cols in tiles(detail_spec, n):
        Image.fromarray(detail[rows, cols], "RGB").save(out / f"sat_{i}_{j}.jpg", quality=85)
    lo = block_mean(detail, round(rasters["sat_lo_res_m"] / rasters["sat_res_m"]))
    Image.fromarray(lo, "RGB").save(out / "sat_lo.jpg", quality=85)

    region_spec = GridSpec.over(extent_m("region", city), rasters["region_sat_res_m"])
    median, transform, crs = s2_median(s2_files("region"))
    region = apply_stretch(
        reflectance_to_grid(median, transform, crs, region_spec, Resampling.average), stretch
    )
    Image.fromarray(region, "RGB").save(out / "region_sat.jpg", quality=80)
    selection = json.loads((RAW / "s2" / "selection.json").read_text(encoding="utf-8"))
    return Imagery(detail, detail_spec, stretch, selection["dates"])


# ---- masks ----


def worldcover_classes(spec: GridSpec) -> np.ndarray:
    out = np.zeros(spec.shape, dtype=np.uint8)
    with rasterio.open(RAW / "worldcover" / "worldcover_2021_v200_region.tif") as ds:
        reproject(
            source=rasterio.band(ds, 1),
            destination=out,
            dst_transform=spec.transform,
            dst_crs=grid_crs().to_wkt(),
            resampling=Resampling.nearest,
        )
    return out


def coverage(geoms: np.ndarray, spec: GridSpec, oversample: int) -> np.ndarray:
    """Share of each pixel covered by polygons, 0-255, from an oversampled burn."""
    if len(geoms) == 0:
        return np.zeros(spec.shape, dtype=np.uint8)
    fine = GridSpec(
        spec.x0, spec.y1, spec.res / oversample, spec.width * oversample, spec.height * oversample
    )
    burnt = rasterize(
        ((g, 1) for g in geoms),
        out_shape=fine.shape,
        transform=fine.transform,
        fill=0,
        dtype="uint8",
    )
    return np.rint(block_mean(burnt * 255.0, oversample)).astype(np.uint8)


def build_masks(
    out: Path,
    water: np.ndarray,
    road_areas: np.ndarray,
    city: dict[str, Any] | None = None,
    oversample: int = 4,
) -> dict[str, float]:
    """masks_{i}_{j}.png: R water, G tree cover, B paved road surface. Returns cover shares."""
    city = city or load_city()
    rasters = city["rasters"]
    spec = GridSpec.over(extent_m("detail", city), rasters["masks_res_m"])
    n = near_tiles(city)
    classes = worldcover_classes(spec)
    water_tree, road_tree = shapely.STRtree(water), shapely.STRtree(road_areas)
    shares = {"water": 0.0, "trees": 0.0, "roads": 0.0}
    for i, j, rows, cols in tiles(spec, n):
        tile = GridSpec(
            spec.x0 + cols.start * spec.res,
            spec.y1 - rows.start * spec.res,
            spec.res,
            cols.stop - cols.start,
            rows.stop - rows.start,
        )
        box = shapely.box(
            tile.x0, tile.y1 - tile.height * tile.res, tile.x0 + tile.width * tile.res, tile.y1
        )
        wc = classes[rows, cols]
        r = np.maximum(
            coverage(water[water_tree.query(box)], tile, oversample),
            np.where(wc == WORLDCOVER_WATER, 255, 0).astype(np.uint8),
        )
        g = np.where(wc == WORLDCOVER_TREES, 255, 0).astype(np.uint8)
        b = coverage(road_areas[road_tree.query(box)], tile, oversample)
        Image.fromarray(np.dstack([r, g, b]), "RGB").save(out / f"masks_{i}_{j}.png", optimize=True)
        for key, channel in (("water", r), ("trees", g), ("roads", b)):
            shares[key] += float(channel.mean()) / 255 / (n * n)
    return {key: round(value, 4) for key, value in shares.items()}


# ---- ambient occlusion ----


def horizon_ao(
    heights: np.ndarray, res: float, apron: int, reach_m: float = AO_REACH_M
) -> np.ndarray:
    """Ground ambient occlusion from building heights: in each of 16 directions, the steepest
    building top within `reach_m`; AO = 1 - mean(sin(horizon angle)). `heights` carries an apron
    of `apron` pixels on every side, which the result leaves out."""
    h, w = heights.shape[0] - 2 * apron, heights.shape[1] - 2 * apron
    steps = int(reach_m // res)
    occlusion = np.zeros((h, w), dtype=np.float32)
    for k in range(AO_DIRECTIONS):
        angle = 2 * np.pi * k / AO_DIRECTIONS
        dx, dy = np.cos(angle), np.sin(angle)
        best = np.zeros((h, w), dtype=np.float32)
        for s in range(1, steps + 1):
            oc, orow = int(round(dx * s)), int(round(-dy * s))
            if max(abs(oc), abs(orow)) > apron:
                continue
            distance = res * float(np.hypot(oc, orow))
            shifted = heights[apron + orow : apron + orow + h, apron + oc : apron + oc + w]
            np.maximum(best, shifted / distance, out=best)
        occlusion += best / np.sqrt(1 + best * best)
    return 1 - occlusion / AO_DIRECTIONS


def build_ao(
    out: Path, footprints: np.ndarray, heights_m: np.ndarray, city: dict[str, Any] | None = None
) -> dict[str, float]:
    """ao_{i}_{j}.png, 8-bit grey, 255 = open sky."""
    city = city or load_city()
    rasters = city["rasters"]
    spec = GridSpec.over(extent_m("detail", city), rasters["ao_res_m"])
    n = near_tiles(city)
    if spec.width % n:
        raise ValueError("ao_res_m must divide near_tile_m into whole pixels")
    apron = int(np.ceil(AO_REACH_M / spec.res))
    tree = shapely.STRtree(footprints)
    means = []
    for i, j, rows, cols in tiles(spec, n):
        padded = GridSpec(
            spec.x0 + (cols.start - apron) * spec.res,
            spec.y1 - (rows.start - apron) * spec.res,
            spec.res,
            cols.stop - cols.start + 2 * apron,
            rows.stop - rows.start + 2 * apron,
        )
        box = shapely.box(
            padded.x0,
            padded.y1 - padded.height * spec.res,
            padded.x0 + padded.width * spec.res,
            padded.y1,
        )
        hits = tree.query(box)
        field = np.zeros(padded.shape, dtype=np.float32)
        if len(hits):
            field = rasterize(
                zip(footprints[hits], heights_m[hits], strict=True),
                out_shape=padded.shape,
                transform=padded.transform,
                fill=0,
                dtype="float32",
            )
        ao = horizon_ao(field, spec.res, apron)
        grey = np.rint(np.clip(ao, 0, 1) * 255).astype(np.uint8)
        Image.fromarray(grey, "L").save(out / f"ao_{i}_{j}.png", optimize=True)
        means.append(float(ao.mean()))
    return {"ao_mean": round(float(np.mean(means)), 4)}
