/**
 * Where generated vehicles park and people walk, per tile, in the chunk worker (docs/16 sections
 * 4 and 5). Pure functions over a tile's roads block. Every slot is 8 floats, like the traffic
 * slots of roads.ts: the piece's ends (ax, az, bx, bz, metres from the tile's south-west corner),
 * an offset across the road (its sign picks the side and direction), a phase, a speed in m/s (0:
 * parked, standing or sitting) and a code + a random fraction.
 * Nothing here is data about real people or vehicles: positions follow the mapped roads; numbers,
 * kinds and times are generated and labelled as such in About.
 */

import type { FootprintIndex } from './footprints';
import { ROAD_BRIDGE, ROAD_TUNNEL, type TileRoads } from './jtc1';

/** Places that change the generated density near them, scene metres (x, z pairs). */
export interface SlotContext {
  bazaars: number[];
  stations: number[];
}

/** Illustrative place types for the hour-by-hour density (config/realism.yaml explore_density). */
export const PLACE_TYPES = ['bazaar', 'park', 'office', 'transit'] as const;

const BAZAAR_M = 260;
const STATION_M = 240;
// Road class codes (manifest.road_classes): primary 2 ... living_street 7, pedestrian 9, footway 11.
const PARKING_CLASSES = new Set([2, 3, 4, 5, 6, 7, 9]);
const WALKING_CLASSES = new Set([2, 3, 4, 5, 6, 7, 9, 11, 12]);

function near(points: number[], x: number, z: number, radius: number): boolean {
  for (let i = 0; i < points.length; i += 2) if (Math.hypot(points[i]! - x, points[i + 1]! - z) < radius) return true;
  return false;
}

function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

interface Piece {
  cls: number;
  width: number;
  pts: number[];
}

function pieces(roads: TileRoads, unit: number, wanted: Set<number>): Piece[] {
  const out: Piece[] = [];
  let c = 0;
  for (let i = 0; i < roads.n; i++) {
    const count = roads.pointCount[i] ?? 0;
    const start = c;
    c += count * 2;
    const cls = roads.cls[i] ?? 255;
    if (!wanted.has(cls) || (roads.flags[i] ?? 0) & (ROAD_BRIDGE | ROAD_TUNNEL)) continue;
    const pts: number[] = [];
    for (let k = 0; k < count; k++) pts.push((roads.coords[start + k * 2] ?? 0) * unit, (roads.coords[start + k * 2 + 1] ?? 0) * unit);
    out.push({ cls, width: Math.max(2, (roads.width[i] ?? 20) * 0.2), pts });
  }
  return out;
}

/** Parked two-wheelers and cars along both kerbs of the streets near the mapped bazaars. */
export function parkedSlots(roads: TileRoads, unit: number, originX: number, originZ: number, ctx: SlotContext, seed: number): Float32Array {
  const rnd = random(seed * 7 + 1);
  const out: number[] = [];
  for (const p of pieces(roads, unit, PARKING_CLASSES)) {
    for (let k = 0; k + 3 < p.pts.length; k += 2) {
      const [ax, az, bx, bz] = [p.pts[k]!, p.pts[k + 1]!, p.pts[k + 2]!, p.pts[k + 3]!];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 12 || !near(ctx.bazaars, originX + (ax + bx) / 2, originZ + (az + bz) / 2, BAZAAR_M)) continue;
      const n = Math.floor(len / 3.2);
      for (const side of [1, -1]) {
        for (let j = 0; j < n; j++) {
          if (rnd() > 0.6) continue;
          out.push(ax, az, bx, bz, side * Math.max(0.6, p.width / 2 - 0.7), (j + 0.5) / n, 0, p.cls + rnd() * 0.99);
        }
      }
    }
  }
  return new Float32Array(out);
}

/**
 * People along the pavements (or the edge of a narrow lane), never inside a footprint: walking
 * slots on both sides, plus standing and sitting ones near the bazaars. The code is the place
 * type (PLACE_TYPES index) whose hourly curve sets how many are out.
 */
export function peopleSlots(
  roads: TileRoads,
  unit: number,
  originX: number,
  originZ: number,
  ctx: SlotContext,
  footprints: FootprintIndex | null,
  walkSpeed: [number, number],
  seed: number,
): Float32Array {
  const rnd = random(seed * 13 + 5);
  const out: number[] = [];
  for (const p of pieces(roads, unit, WALKING_CLASSES)) {
    for (let k = 0; k + 3 < p.pts.length; k += 2) {
      const [ax, az, bx, bz] = [p.pts[k]!, p.pts[k + 1]!, p.pts[k + 2]!, p.pts[k + 3]!];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 8) continue;
      const mx = originX + (ax + bx) / 2;
      const mz = originZ + (az + bz) / 2;
      const bazaar = p.cls === 9 || near(ctx.bazaars, mx, mz, BAZAAR_M);
      const type = bazaar ? 0 : near(ctx.stations, mx, mz, STATION_M) ? 3 : p.cls >= 6 ? 1 : 2;
      const perKm = bazaar ? 140 : type === 3 ? 90 : p.cls >= 11 ? 40 : 28;
      const offset = p.width >= 8 ? p.width / 2 + 1.1 : Math.max(0.5, p.width / 2 - 0.5);
      const nx = (bz - az) / len;
      const nz = -(bx - ax) / len;
      for (const side of [1, -1]) {
        const n = Math.max(0, Math.round((len / 1000) * perKm * (0.6 + rnd() * 0.8)));
        for (let j = 0; j < n; j++) {
          const still = bazaar && rnd() < 0.3;
          const phase = rnd();
          // Never inside a footprint: test the ends and the middle of its path (or its spot).
          const tests = still ? [phase] : [0, 0.5, 1];
          let blocked = false;
          for (const t of tests) {
            const x = ax + (bx - ax) * t + nx * offset * side;
            const z = az + (bz - az) * t + nz * offset * side;
            if (footprints?.contains(x, z)) blocked = true;
          }
          if (blocked) continue;
          const speed = still ? 0 : walkSpeed[0] + rnd() * (walkSpeed[1] - walkSpeed[0]);
          out.push(ax, az, bx, bz, side * offset, phase, speed, type + rnd() * 0.99);
        }
      }
    }
  }
  return new Float32Array(out);
}
