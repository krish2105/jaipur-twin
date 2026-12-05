/**
 * City and fort walls (docs/05 section 13, J-02, J-03): a wall with battlements extruded along
 * every mapped wall line in boundaries.json, draped so it follows the ridges without gaps. The
 * alignment is real (OpenStreetMap); the wall's section and battlements are generated. Heights
 * here are a drawing choice, not measurements, and About says so.
 */

import { subdivide } from './roads';
import { SolidBuilder } from './solids';

/** Generated wall section, metres. */
export const WALL = { height: 7, thickness: 2.6, skirt: 4, merlonWidth: 1.2, merlonHeight: 1.3, merlonPitch: 2.6, step: 6 } as const;

/** Add one wall along a polyline (x, z pairs, scene metres) to `b` (a draped builder). */
export function addWall(b: SolidBuilder, points: number[], merlons = true): void {
  const pts = subdivide(points, WALL.step);
  const n = pts.length / 2;
  if (n < 2) return;
  const half = WALL.thickness / 2;
  const top = WALL.height;
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 2]!;
    const az = pts[i * 2 + 1]!;
    const bx = pts[i * 2 + 2]!;
    const bz = pts[i * 2 + 3]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    // Offsets to the two faces (left and right of the direction of travel).
    const ox = ((bz - az) / len) * half;
    const oz = (-(bx - ax) / len) * half;
    const L = (x: number, z: number, y: number) => [x + ox, y, z + oz];
    const R = (x: number, z: number, y: number) => [x - ox, y, z - oz];
    b.quad(R(ax, az, -WALL.skirt), R(bx, bz, -WALL.skirt), R(bx, bz, top), R(ax, az, top), len, top + WALL.skirt);
    b.quad(L(bx, bz, -WALL.skirt), L(ax, az, -WALL.skirt), L(ax, az, top), L(bx, bz, top), len, top + WALL.skirt);
    b.quad(R(ax, az, top), R(bx, bz, top), L(bx, bz, top), L(ax, az, top));
    if (!merlons) continue;
    // Battlements: merlons every merlonPitch metres along the top.
    const count = Math.floor(len / WALL.merlonPitch);
    for (let k = 0; k < count; k++) {
      const t0 = (k * WALL.merlonPitch) / len;
      const t1 = Math.min(1, (k * WALL.merlonPitch + WALL.merlonWidth) / len);
      const x0 = ax + (bx - ax) * t0;
      const z0 = az + (bz - az) * t0;
      const x1 = ax + (bx - ax) * t1;
      const z1 = az + (bz - az) * t1;
      const y0 = top;
      const y1 = top + WALL.merlonHeight;
      b.quad(R(x0, z0, y0), R(x1, z1, y0), R(x1, z1, y1), R(x0, z0, y1));
      b.quad(L(x1, z1, y0), L(x0, z0, y0), L(x0, z0, y1), L(x1, z1, y1));
      b.quad(L(x0, z0, y0), R(x0, z0, y0), R(x0, z0, y1), L(x0, z0, y1));
      b.quad(R(x1, z1, y0), L(x1, z1, y0), L(x1, z1, y1), R(x1, z1, y1));
      b.quad(R(x0, z0, y1), R(x1, z1, y1), L(x1, z1, y1), L(x0, z0, y1));
    }
  }
}

/** Every wall line as one builder (sandstone, weathered pink). */
export function buildWalls(lines: number[][][], merlons = true): SolidBuilder {
  const b = new SolidBuilder().paint('#b59a80');
  for (const line of lines) addWall(b, line.flatMap(([x, z]) => [x ?? 0, z ?? 0]), merlons);
  return b;
}
