/**
 * Terrain heights from the two-channel PNG (docs/04 section 5): v = R * 256 + G, z = zmin + v * step.
 * Pixel values belong to pixel centres; rows run north to south (docs/04 raster layout).
 */

export interface HeightField {
  data: Float32Array;
  w: number;
  h: number;
  res: number;
  /** West edge (grid gx) and north edge (grid gy) of the raster. */
  x0: number;
  y1: number;
  min: number;
  max: number;
}

export function unpackElevation(
  rgba: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  zmin: number,
  step: number,
): Float32Array {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    out[i] = zmin + ((rgba[i * 4] ?? 0) * 256 + (rgba[i * 4 + 1] ?? 0)) * step;
  }
  return out;
}

export function makeHeightField(
  data: Float32Array,
  w: number,
  h: number,
  res: number,
  x0: number,
  y1: number,
): HeightField {
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { data, w, h, res, x0, y1, min, max };
}

/** Bilinear height at scene (x, z), between pixel centres; beyond the edge the edge value. */
export function sampleHeight(f: HeightField, x: number, z: number): number {
  const gy = -z;
  const col = Math.min(Math.max((x - f.x0) / f.res - 0.5, 0), f.w - 1);
  const row = Math.min(Math.max((f.y1 - gy) / f.res - 0.5, 0), f.h - 1);
  const c0 = Math.min(Math.floor(col), f.w - 2);
  const r0 = Math.min(Math.floor(row), f.h - 2);
  const fc = col - c0;
  const fr = row - r0;
  const at = (r: number, c: number) => f.data[r * f.w + c] ?? 0;
  const top = at(r0, c0) * (1 - fc) + at(r0, c0 + 1) * fc;
  const bottom = at(r0 + 1, c0) * (1 - fc) + at(r0 + 1, c0 + 1) * fc;
  return top * (1 - fr) + bottom * fr;
}

/** Lowest and highest height over a grid-aligned square (scene x0, z of its south edge, size). */
export function rangeOver(f: HeightField, x: number, zSouth: number, size: number): { min: number; max: number } {
  const gySouth = -zSouth;
  const c0 = Math.max(0, Math.floor((x - f.x0) / f.res));
  const c1 = Math.min(f.w - 1, Math.ceil((x + size - f.x0) / f.res));
  const r0 = Math.max(0, Math.floor((f.y1 - (gySouth + size)) / f.res));
  const r1 = Math.min(f.h - 1, Math.ceil((f.y1 - gySouth) / f.res));
  let min = Infinity;
  let max = -Infinity;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const v = f.data[r * f.w + c] ?? 0;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  return { min, max };
}

/** Decode a PNG without colour management or premultiplication (browser only). */
export async function decodeImagePixels(
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<{ data: Uint8ClampedArray; w: number; h: number }> {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`could not load ${url}`);
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('2D canvas is not available');
  context.drawImage(bitmap, 0, 0);
  const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  bitmap.close();
  return { data: pixels, w: canvas.width, h: canvas.height };
}

/**
 * Fill a fine grid (w x h at `res`) from a coarse one covering the same area at `res * factor`,
 * bilinear between the coarse pixel centres. Used for the first paint before the 20 m tiles.
 */
export function upsample(coarse: Float32Array, cw: number, ch: number, factor: number): Float32Array {
  const w = cw * factor;
  const h = ch * factor;
  const out = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    const y = Math.min(Math.max((r + 0.5) / factor - 0.5, 0), ch - 1);
    const r0 = Math.min(Math.floor(y), ch - 2);
    const fy = y - r0;
    for (let c = 0; c < w; c++) {
      const x = Math.min(Math.max((c + 0.5) / factor - 0.5, 0), cw - 1);
      const c0 = Math.min(Math.floor(x), cw - 2);
      const fx = x - c0;
      const at = (rr: number, cc: number) => coarse[rr * cw + cc] ?? 0;
      const top = at(r0, c0) * (1 - fx) + at(r0, c0 + 1) * fx;
      const bottom = at(r0 + 1, c0) * (1 - fx) + at(r0 + 1, c0 + 1) * fx;
      out[r * w + c] = top * (1 - fy) + bottom * fy;
    }
  }
  return out;
}

/**
 * Copy a tile into the field. Tile (i, j): i counted east, j counted north from the south-west
 * (docs/04 raster layout), `size` pixels a side. Returns the first row and column it wrote.
 */
export function writeTile(f: HeightField, tile: Float32Array, i: number, j: number, size: number): { row: number; col: number } {
  const col = i * size;
  const row = f.h - (j + 1) * size;
  for (let r = 0; r < size; r++) {
    f.data.set(tile.subarray(r * size, (r + 1) * size), (row + r) * f.w + col);
  }
  for (const v of tile) {
    if (v < f.min) f.min = v;
    if (v > f.max) f.max = v;
  }
  return { row, col };
}
