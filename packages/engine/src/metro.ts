/**
 * Metro (docs/05 section 11): drawn only where metro.json maps it.
 * - Operational, elevated: a viaduct deck on piers (generated section on the mapped alignment).
 * - Operational, at grade: a track bed on the ground.
 * - Operational, underground: a dashed line on the ground.
 * - Under construction (any grade): a dashed orange line, tagged "under construction".
 * - Proposed: not drawn (a plan is not a structure); About counts its length.
 * Stations (docs/16 section 6): on the viaduct where the nearest mapped line is elevated, a
 * station of the common elevated kind (concourse under the deck, two side platforms, a canopy on
 * columns, stairs down to the street on both sides); where it is underground, two entrance
 * pavilions; at grade, platforms beside the track. The shapes are generated, not surveyed.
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
    if (elevated) elevatedStation(viaduct, x, z, near.angle);
    else if (near.grade === 'underground' || s.status !== 'operational') entrances(viaduct, x, z, near.angle);
    else groundStation(viaduct, x, z, near.angle);
  }
  return plan;
}

/** Generated station sizes, metres (a drawing choice, listed under Generated). */
export const STATION = { platformLength: 120, platformWidth: 3.2, canopy: 6, concourse: [6, 8.6] } as const;

function along(x: number, z: number, angle: number, a: number, c: number): [number, number] {
  // a metres along the line, c metres across it (to the right of its direction).
  return [x + Math.cos(angle) * a - Math.sin(angle) * c, z + Math.sin(angle) * a + Math.cos(angle) * c];
}

function elevatedStation(b: SolidBuilder, x: number, z: number, angle: number): void {
  const deck = VIADUCT.deck;
  const L = STATION.platformLength;
  const edge = VIADUCT.width / 2 + STATION.platformWidth / 2;
  // Concourse under the deck and the wide piers that carry it.
  b.paint('#d9cfc2', 3).box(x, z, angle, 84, 24, STATION.concourse[0], STATION.concourse[1]);
  b.paint('#c2185b').box(x, z, angle, 85, 24.4, STATION.concourse[1] - 0.5, STATION.concourse[1]);
  for (const k of [-36, -12, 12, 36]) {
    const [px, pz] = along(x, z, angle, k, 0);
    b.paint('#bdb4a8').box(px, pz, angle, 3, 14, -2, STATION.concourse[0]);
  }
  for (const side of [-1, 1]) {
    // Side platform, its edge strip and the canopy columns.
    const [px, pz] = along(x, z, angle, 0, side * edge);
    b.paint('#cbbfae').box(px, pz, angle, L, STATION.platformWidth, deck - VIADUCT.thickness, deck + 1.05);
    const [ex, ez] = along(x, z, angle, 0, side * (VIADUCT.width / 2 + 0.3));
    b.paint('#d8b53a').box(ex, ez, angle, L, 0.45, deck + 1.05, deck + 1.1);
    for (let a = -L / 2 + 6; a <= L / 2 - 6; a += 15) {
      const [cx, cz] = along(x, z, angle, a, side * (edge + 1.2));
      b.paint('#e9e2d8').box(cx, cz, angle, 0.5, 0.5, deck + 1.05, deck + STATION.canopy);
    }
    // Back wall of the platform with windows.
    const [wx, wz] = along(x, z, angle, 0, side * (edge + STATION.platformWidth / 2 + 0.2));
    b.paint('#d9cfc2', 3).box(wx, wz, angle, L, 0.4, deck + 1.05, deck + 3.2);
    // Stairs from the street to the concourse, one flight each side.
    for (let k = 0; k < 8; k++) {
      const [sx, sz] = along(x, z, angle, 44 + k * 2.4, side * 13.6);
      b.paint('#cbbfae').box(sx, sz, angle, 2.4, 2.6, 0, STATION.concourse[1] - 0.6 - k * 0.95);
    }
  }
  // Canopy roof with a pink fascia over both platforms.
  b.paint('#ece6dd').box(x, z, angle, L + 4, VIADUCT.width + 2 * STATION.platformWidth + 4, deck + STATION.canopy, deck + STATION.canopy + 0.5);
  for (const side of [-1, 1]) {
    const [fx, fz] = along(x, z, angle, 0, side * (VIADUCT.width / 2 + STATION.platformWidth + 2));
    b.paint('#c2185b').box(fx, fz, angle, L + 4, 0.3, deck + STATION.canopy - 0.4, deck + STATION.canopy + 0.6);
  }
}

function entrances(b: SolidBuilder, x: number, z: number, angle: number): void {
  for (const k of [-22, 22]) {
    const [ex, ez] = along(x, z, angle, k, 9);
    b.paint('#d9cfc2', 3).box(ex, ez, angle, 9, 5, -0.5, 3.2);
    b.paint('#ece6dd').box(ex, ez, angle, 10, 6, 3.2, 3.7);
    b.paint('#c2185b').box(ex, ez, angle, 10.2, 6.2, 2.9, 3.25);
  }
}

function groundStation(b: SolidBuilder, x: number, z: number, angle: number): void {
  for (const side of [-1, 1]) {
    const [px, pz] = along(x, z, angle, 0, side * 4.6);
    b.paint('#cbbfae').box(px, pz, angle, STATION.platformLength, STATION.platformWidth, -0.5, 1.05);
    b.paint('#ece6dd').box(px, pz, angle, STATION.platformLength, STATION.platformWidth + 1, 5.5, 6);
  }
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

/** Generated train timing and car layout (a drawing choice, listed under Generated): top speed,
 * acceleration and braking in m/s and m/s². The dwell comes from config (transit.metro_dwell_s). */
export const TRAIN = { speed: 9.5, top: 16, accel: 0.9, cars: 4, carLength: 21, gap: 1 } as const;

/** One piece of a run: moving from s0 over L metres, or standing at s0 (L = 0). */
export interface RunPiece {
  t0: number;
  t1: number;
  s0: number;
  L: number;
}

/** Time to cover a leg of L metres from rest to rest. */
function legTime(L: number): number {
  const v = TRAIN.top;
  const a = TRAIN.accel;
  return L >= (v * v) / a ? L / v + v / a : 2 * Math.sqrt(L / a);
}

/** Distance covered after t seconds into a leg of L metres (accelerate, cruise, brake). */
function legDistance(L: number, t: number): number {
  const a = TRAIN.accel;
  const v = Math.min(TRAIN.top, Math.sqrt(a * L));
  const ta = v / a;
  const T = legTime(L);
  if (t <= 0) return 0;
  if (t >= T) return L;
  if (t < ta) return 0.5 * a * t * t;
  if (t > T - ta) return L - 0.5 * a * (T - t) * (T - t);
  return 0.5 * a * ta * ta + v * (t - ta);
}

/**
 * A train's run along a track: from the start (head at 0) to beyond the end (the last car gone),
 * stopping with its middle at each station for `dwellS` seconds. `stops` are distances along the
 * track. Pure, for tests.
 */
export function trainRun(length: number, stops: number[], dwellS: number): RunPiece[] {
  const half = (TRAIN.cars * (TRAIN.carLength + TRAIN.gap)) / 2;
  const heads = [...stops].sort((a, b) => a - b).map((s) => s + half).filter((s) => s > 0 && s < length + half);
  const marks = [0, ...heads, length + half * 2];
  const out: RunPiece[] = [];
  let t = 0;
  for (let i = 0; i + 1 < marks.length; i++) {
    const L = marks[i + 1]! - marks[i]!;
    if (L <= 0) continue;
    const T = legTime(L);
    out.push({ t0: t, t1: t + T, s0: marks[i]!, L });
    t += T;
    if (i + 1 < marks.length - 1) {
      out.push({ t0: t, t1: t + dwellS, s0: marks[i + 1]!, L: 0 });
      t += dwellS;
    }
  }
  return out;
}

/** Head position along the track `t` seconds into a run, or null before or after it. */
export function runDistance(run: RunPiece[], t: number): number | null {
  if (!run.length || t < 0 || t > run[run.length - 1]!.t1) return null;
  for (const p of run) if (t <= p.t1) return p.L ? p.s0 + legDistance(p.L, t - p.t0) : p.s0;
  return null;
}

/** Distances along a track of the stations within `maxM` of it. */
export function stopsOn(track: Track, stations: { x: number; z: number }[], maxM = 80): number[] {
  const out: number[] = [];
  for (const st of stations) {
    let best = { d: Infinity, s: 0 };
    for (let i = 0; i + 3 < track.points.length; i += 2) {
      const [ax, az, bx, bz] = [track.points[i]!, track.points[i + 1]!, track.points[i + 2]!, track.points[i + 3]!];
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((st.x - ax) * dx + (st.z - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(ax + dx * t - st.x, az + dz * t - st.z);
      if (d < best.d) best = { d, s: track.along[i / 2]! + t * Math.hypot(dx, dz) };
    }
    if (best.d <= maxM) out.push(best.s);
  }
  return out;
}

/** The track run the other way. */
export function reversed(track: Track): Track {
  const pts: number[][] = [];
  for (let i = track.points.length - 2; i >= 0; i -= 2) pts.push([track.points[i]!, track.points[i + 1]!]);
  return trackOf(pts, track.elevated);
}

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
