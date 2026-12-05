/**
 * Metro (docs/05 section 11): drawn only where metro.json maps it.
 * - Operational, elevated: a viaduct deck on piers (generated section on the mapped alignment).
 * - Operational, at grade: a track bed on the ground.
 * - Operational, underground: a dashed line on the ground.
 * - Under construction (any grade): a dashed orange line, tagged "under construction".
 * - Proposed: not drawn (a plan is not a structure); About counts its length.
 * Stations: a box on the viaduct where the nearest mapped line is elevated, else an entrance.
 * Stations mapped twice within 60 m are drawn once.
 */

import { subdivide } from './roads';
import { SolidBuilder } from './solids';

export interface MetroLine {
  id: string;
  status: 'operational' | 'under_construction' | 'proposed' | string;
  grade: 'elevated' | 'at_grade' | 'underground' | string;
  name: string;
  /** [x, z] scene metres. */
  line: number[][];
}

export interface MetroStation {
  id: string;
  name: string;
  name_hi?: string;
  status: string;
  position: [number, number];
}

/** Generated viaduct section, metres (a drawing choice, listed under Generated). */
export const VIADUCT = { deck: 12, width: 8.6, thickness: 1.8, pierEvery: 32, pier: 2.2, parapet: 1.1 } as const;
const SAME_STATION_M = 60;

export interface MetroPlan {
  viaduct: SolidBuilder;
  /** Polylines (x, z pairs) for each line style. */
  atGrade: number[][];
  underground: number[][];
  construction: number[][];
  stations: { name: string; nameHi: string; x: number; z: number; status: string; elevated: boolean; angle: number }[];
}

function flat(line: number[][]): number[] {
  return line.flatMap(([x, z]) => [x ?? 0, z ?? 0]);
}

/** Nearest mapped line piece to a point: its grade and direction. */
function nearestPiece(lines: MetroLine[], x: number, z: number): { grade: string; angle: number; d: number } {
  let best = { grade: 'at_grade', angle: 0, d: Infinity };
  for (const l of lines) {
    if (l.status === 'proposed') continue;
    for (let i = 0; i + 1 < l.line.length; i++) {
      const [ax = 0, az = 0] = l.line[i]!;
      const [bx = 0, bz = 0] = l.line[i + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d < best.d) best = { grade: l.grade, angle: Math.atan2(dz, dx), d };
    }
  }
  return best;
}

export function planMetro(lines: MetroLine[], stations: MetroStation[]): MetroPlan {
  const viaduct = new SolidBuilder();
  const plan: MetroPlan = { viaduct, atGrade: [], underground: [], construction: [], stations: [] };
  for (const l of lines) {
    const pts = flat(l.line);
    if (l.status === 'proposed' || pts.length < 4) continue;
    if (l.status !== 'operational') {
      plan.construction.push(pts);
      continue;
    }
    if (l.grade === 'underground') plan.underground.push(pts);
    else if (l.grade === 'elevated') addViaduct(viaduct, pts);
    else plan.atGrade.push(pts);
  }
  for (const s of stations) {
    const [x, z] = s.position;
    if (plan.stations.some((o) => Math.hypot(o.x - x, o.z - z) < SAME_STATION_M)) continue;
    const near = nearestPiece(lines, x, z);
    const elevated = near.grade === 'elevated' && near.d < 80 && s.status === 'operational';
    plan.stations.push({ name: s.name, nameHi: s.name_hi ?? '', x, z, status: s.status, elevated, angle: near.angle });
    if (elevated) {
      viaduct.paint('#d9cfc2', 3).box(x, z, near.angle, 120, 21, VIADUCT.deck - 1, VIADUCT.deck + 7);
      viaduct.paint('#c2185b').box(x, z, near.angle, 124, 24, VIADUCT.deck + 7, VIADUCT.deck + 7.8);
      for (const k of [-45, -15, 15, 45]) {
        const ox = Math.cos(near.angle) * k;
        const oz = Math.sin(near.angle) * k;
        viaduct.paint('#bdb4a8').box(x + ox, z + oz, near.angle, 3, 14, -2, VIADUCT.deck - 1);
      }
    } else {
      viaduct.paint('#d9cfc2', 3).box(x, z, near.angle, 14, 8, -1, 4);
      viaduct.paint('#c2185b').box(x, z, near.angle, 15, 9, 4, 4.6);
    }
  }
  return plan;
}

/** Deck, parapets and piers along an elevated polyline (draped: y above the ground). */
function addViaduct(b: SolidBuilder, points: number[]): void {
  const pts = subdivide(points, 8);
  const half = VIADUCT.width / 2;
  const y0 = VIADUCT.deck - VIADUCT.thickness;
  const y1 = VIADUCT.deck;
  let along = 0;
  let nextPier = VIADUCT.pierEvery / 2;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const ox = ((bz - az) / len) * half;
    const oz = (-(bx - ax) / len) * half;
    const L = (x: number, z: number, y: number) => [x + ox, y, z + oz];
    const R = (x: number, z: number, y: number) => [x - ox, y, z - oz];
    b.paint('#cfc6ba');
    b.quad(R(ax, az, y1), R(bx, bz, y1), L(bx, bz, y1), L(ax, az, y1));
    b.quad(L(ax, az, y0), L(bx, bz, y0), R(bx, bz, y0), R(ax, az, y0));
    b.paint('#bdb4a8');
    b.quad(R(ax, az, y0), R(bx, bz, y0), R(bx, bz, y1 + VIADUCT.parapet), R(ax, az, y1 + VIADUCT.parapet));
    b.quad(L(bx, bz, y0), L(ax, az, y0), L(ax, az, y1 + VIADUCT.parapet), L(bx, bz, y1 + VIADUCT.parapet));
    b.paint('#c2185b');
    b.quad(R(ax, az, y1 + VIADUCT.parapet - 0.25), R(bx, bz, y1 + VIADUCT.parapet - 0.25), R(bx, bz, y1 + VIADUCT.parapet), R(ax, az, y1 + VIADUCT.parapet));
    along += len;
    while (along >= nextPier) {
      const t = 1 - (along - nextPier) / len;
      const px = ax + (bx - ax) * t;
      const pz = az + (bz - az) * t;
      b.paint('#bdb4a8').box(px, pz, Math.atan2(bz - az, bx - ax), VIADUCT.pier, VIADUCT.pier, -3, y0);
      b.box(px, pz, Math.atan2(bz - az, bx - ax), VIADUCT.pier * 1.4, VIADUCT.width * 0.8, y0 - 1.2, y0);
      nextPier += VIADUCT.pierEvery;
    }
  }
}

/** A polyline with cumulative lengths, for moving things along it. */
export interface Track {
  points: number[];
  along: number[];
  length: number;
  elevated: boolean;
}

export function trackOf(line: number[][], elevated: boolean): Track {
  const points = line.flatMap(([x, z]) => [x ?? 0, z ?? 0]);
  const along = [0];
  for (let i = 2; i < points.length; i += 2) along.push(along[along.length - 1]! + Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!));
  return { points, along, length: along[along.length - 1] ?? 0, elevated };
}

/** Point and heading at distance `s` along a track (clamped to its ends). */
export function pointAt(track: Track, s: number): { x: number; z: number; angle: number } {
  const d = Math.min(Math.max(s, 0), track.length);
  let i = 1;
  while (i < track.along.length - 1 && track.along[i]! < d) i++;
  const a0 = track.along[i - 1]!;
  const a1 = track.along[i]!;
  const t = a1 > a0 ? (d - a0) / (a1 - a0) : 0;
  const ax = track.points[(i - 1) * 2]!;
  const az = track.points[(i - 1) * 2 + 1]!;
  const bx = track.points[i * 2]!;
  const bz = track.points[i * 2 + 1]!;
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, angle: Math.atan2(bz - az, bx - ax) };
}

/** Generated train timing: speed and car layout (a drawing choice, listed under Generated). */
export const TRAIN = { speed: 9.5, cars: 4, carLength: 21, gap: 1 } as const;

/**
 * Where the head of each train on a track is at `seconds`: trains enter one every `headwayS`
 * seconds and run the track at TRAIN.speed. Returns distances along the track of heads in view.
 */
export function trainHeads(track: Track, seconds: number, headwayS: number, phase = 0): number[] {
  const spacing = TRAIN.speed * headwayS;
  const length = TRAIN.cars * (TRAIN.carLength + TRAIN.gap);
  const out: number[] = [];
  const s0 = (seconds * TRAIN.speed + phase) % spacing;
  for (let s = s0; s < track.length + length; s += spacing) out.push(s);
  return out;
}
