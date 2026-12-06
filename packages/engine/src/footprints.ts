/**
 * Which streamed buildings stand on a landmark's mapped outline (docs/05 section 13). Runs in the
 * chunk worker for every tile: a building whose centre lies inside a `replace` outline is dropped
 * (the hero model stands there instead); inside a `dress` outline (a palace or fort compound) it
 * is kept and drawn with the heritage facade. Heights of the buildings found are reported, so a
 * hero model takes its height from the same height ladder as every other building.
 *
 * Pure functions, no three.js: they run in the worker and in tests.
 */

import type { TileBuildings } from './jtc1';

export type LandmarkMode = 'replace' | 'dress';

export interface LandmarkOutline {
  id: string;
  mode: LandmarkMode;
  /** Outer ring in scene metres (x east, z = -north), not closed. */
  ring: number[];
  /** x0, z0, x1, z1 */
  box: [number, number, number, number];
}

export interface LandmarkHit {
  id: string;
  buildings: number;
  /** Tallest building found, metres above its base. */
  maxHeightM: number;
  /** Lowest base found, metres above the manifest's zmin. */
  minBaseM: number;
}

export function boxOf(ring: number[]): [number, number, number, number] {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]!);
    x1 = Math.max(x1, ring[i]!);
    z0 = Math.min(z0, ring[i + 1]!);
    z1 = Math.max(z1, ring[i + 1]!);
  }
  return [x0, z0, x1, z1];
}

/** Even-odd point in polygon, ring as flat x, z pairs. */
export function insideRing(x: number, z: number, ring: number[]): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2]!;
    const zi = ring[i * 2 + 1]!;
    const xj = ring[j * 2]!;
    const zj = ring[j * 2 + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Test every building of a tile against the outlines. `originX`, `originZ`: the tile's
 * south-west corner in scene metres; `unit`: metres per planar unit of the file.
 */
export function landmarkPass(
  tile: TileBuildings,
  originX: number,
  originZ: number,
  unit: number,
  outlines: LandmarkOutline[],
): { hidden: Uint8Array; heritage: Uint8Array; hits: LandmarkHit[] } {
  const hidden = new Uint8Array(tile.n);
  const heritage = new Uint8Array(tile.n);
  const hits = new Map<string, LandmarkHit>();
  if (!outlines.length || !tile.n) return { hidden, heritage, hits: [] };
  let c = 0;
  let ring = 0;
  for (let i = 0; i < tile.n; i++) {
    const rings = tile.ringCount[i] ?? 1;
    const length = tile.ringLength[ring] ?? 0;
    let sx = 0;
    let sz = 0;
    for (let k = 0; k < length; k++) {
      sx += tile.coords[c + k * 2] ?? 0;
      sz += tile.coords[c + k * 2 + 1] ?? 0;
    }
    for (let k = 0; k < rings; k++) c += (tile.ringLength[ring + k] ?? 0) * 2;
    ring += rings;
    if (!length) continue;
    const x = originX + (sx / length) * unit;
    const z = originZ + (sz / length) * unit;
    for (const o of outlines) {
      if (x < o.box[0] || x > o.box[2] || z < o.box[1] || z > o.box[3] || !insideRing(x, z, o.ring)) continue;
      if (o.mode === 'replace') hidden[i] = 1;
      else heritage[i] = 1;
      const hit = hits.get(o.id) ?? { id: o.id, buildings: 0, maxHeightM: 0, minBaseM: Infinity };
      hit.buildings++;
      hit.maxHeightM = Math.max(hit.maxHeightM, (tile.heightDm[i] ?? 0) / 10);
      hit.minBaseM = Math.min(hit.minBaseM, (tile.baseDm[i] ?? 0) / 10);
      hits.set(o.id, hit);
      break;
    }
  }
  return { hidden, heritage, hits: [...hits.values()] };
}

/** Spacing of the jittered grid of tree candidates, metres (docs/05 section 10). */
export const TREE_SPACING_M = 7;
/** A tree's crown must clear every footprint by this much (the smallest crown radius drawn). */
export const CROWN_M = 2;
const CROWN_PROBES: [number, number][] = [[0, 0], [CROWN_M, 0], [-CROWN_M, 0], [0, CROWN_M], [0, -CROWN_M]];

/**
 * Tree candidates for a tile: a jittered grid (a cheap blue noise), seeded by the tile, with every
 * point inside a building footprint dropped. Returns x, z (metres from the tile's south-west
 * corner, scene axes) and a random value per point. The tree mask is applied on the main thread.
 */
export function treeCandidates(tile: TileBuildings, unit: number, tileM: number, seed: number, spacing = TREE_SPACING_M): Float32Array {
  // A coarse grid of building indexes by bounding box, so each point tests a few footprints.
  const cell = 25;
  const n = Math.ceil(tileM / cell) + 2;
  const grid: number[][] = Array.from({ length: n * n }, () => []);
  const rings: { start: number; length: number; box: [number, number, number, number] }[] = [];
  let c = 0;
  let ring = 0;
  for (let i = 0; i < tile.n; i++) {
    const count = tile.ringCount[i] ?? 1;
    const length = tile.ringLength[ring] ?? 0;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (let k = 0; k < length; k++) {
      const x = (tile.coords[c + k * 2] ?? 0) * unit;
      const z = (tile.coords[c + k * 2 + 1] ?? 0) * unit;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    }
    rings.push({ start: c, length, box: [x0, z0, x1, z1] });
    for (let k = 0; k < count; k++) c += (tile.ringLength[ring + k] ?? 0) * 2;
    ring += count;
    const gx0 = Math.max(0, Math.floor(x0 / cell) + 1);
    const gx1 = Math.min(n - 1, Math.floor(x1 / cell) + 1);
    const gz0 = Math.max(0, Math.floor(-z1 / cell) + 1);
    const gz1 = Math.min(n - 1, Math.floor(-z0 / cell) + 1);
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) grid[gz * n + gx]!.push(i);
  }
  let s = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const out: number[] = [];
  const steps = Math.floor(tileM / spacing);
  for (let j = 0; j < steps; j++) {
    for (let i = 0; i < steps; i++) {
      const x = (i + 0.15 + random() * 0.7) * spacing;
      const z = -(j + 0.15 + random() * 0.7) * spacing;
      const r = random();
      const list = grid[(Math.floor(-z / cell) + 1) * n + Math.floor(x / cell) + 1] ?? [];
      let blocked = false;
      for (const b of list) {
        const info = rings[b]!;
        if (x < info.box[0] - CROWN_M || x > info.box[2] + CROWN_M || z < info.box[1] - CROWN_M || z > info.box[3] + CROWN_M) continue;
        // The trunk and a crown's reach on four sides must all stand outside the footprint.
        for (const [ox, oz] of CROWN_PROBES) {
          const px = x + ox;
          const pz = z + oz;
          let inside = false;
          for (let a = 0, p = info.length - 1; a < info.length; p = a++) {
            const xa = (tile.coords[info.start + a * 2] ?? 0) * unit;
            const za = (tile.coords[info.start + a * 2 + 1] ?? 0) * unit;
            const xp = (tile.coords[info.start + p * 2] ?? 0) * unit;
            const zp = (tile.coords[info.start + p * 2 + 1] ?? 0) * unit;
            if (za > pz !== zp > pz && px < ((xp - xa) * (pz - za)) / (zp - za) + xa) inside = !inside;
          }
          if (inside) {
            blocked = true;
            break;
          }
        }
        if (blocked) break;
      }
      if (!blocked) out.push(x, z, r);
    }
  }
  return new Float32Array(out);
}

/** A tile's footprints with a coarse grid index: "is this point inside a building?" in a few
 * tests. Coordinates are metres from the tile's south-west corner (scene axes). */
export class FootprintIndex {
  private readonly cell = 25;
  private readonly n: number;
  private readonly grid: number[][];
  private readonly rings: { start: number; length: number; box: [number, number, number, number] }[] = [];

  constructor(private readonly tile: TileBuildings, private readonly unit: number, tileM: number) {
    this.n = Math.ceil(tileM / this.cell) + 4;
    this.grid = Array.from({ length: this.n * this.n }, () => []);
    let c = 0;
    let ring = 0;
    for (let i = 0; i < tile.n; i++) {
      const count = tile.ringCount[i] ?? 1;
      const length = tile.ringLength[ring] ?? 0;
      let x0 = Infinity;
      let z0 = Infinity;
      let x1 = -Infinity;
      let z1 = -Infinity;
      for (let k = 0; k < length; k++) {
        const x = (tile.coords[c + k * 2] ?? 0) * unit;
        const z = (tile.coords[c + k * 2 + 1] ?? 0) * unit;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
      }
      this.rings.push({ start: c, length, box: [x0, z0, x1, z1] });
      for (let k = 0; k < count; k++) c += (tile.ringLength[ring + k] ?? 0) * 2;
      ring += count;
      for (let gz = this.cellOf(-z1); gz <= this.cellOf(-z0); gz++) {
        for (let gx = this.cellOf(x0); gx <= this.cellOf(x1); gx++) this.grid[gz * this.n + gx]!.push(i);
      }
    }
  }

  private cellOf(v: number): number {
    return Math.min(this.n - 1, Math.max(0, Math.floor(v / this.cell) + 2));
  }

  contains(x: number, z: number): boolean {
    for (const b of this.grid[this.cellOf(-z) * this.n + this.cellOf(x)] ?? []) {
      const info = this.rings[b]!;
      if (x < info.box[0] || x > info.box[2] || z < info.box[1] || z > info.box[3]) continue;
      let inside = false;
      for (let a = 0, p = info.length - 1; a < info.length; p = a++) {
        const xa = (this.tile.coords[info.start + a * 2] ?? 0) * this.unit;
        const za = (this.tile.coords[info.start + a * 2 + 1] ?? 0) * this.unit;
        const xp = (this.tile.coords[info.start + p * 2] ?? 0) * this.unit;
        const zp = (this.tile.coords[info.start + p * 2 + 1] ?? 0) * this.unit;
        if (za > z !== zp > z && x < ((xp - xa) * (z - za)) / (zp - za) + xa) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  }
}
