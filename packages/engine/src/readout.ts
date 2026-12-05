/**
 * The location readout (docs/05 section 5): nearest locality and the ward under a ground point.
 * Locality names come from labels.json (kind "locality"), wards from boundaries.json.
 */

export interface Label {
  n: string;
  h: string;
  x: number;
  z: number;
  k: string;
  r: number;
}

export interface Place {
  name: string;
  nameHi: string;
  x: number;
  z: number;
}

/** A polygon: outer ring then holes, each ring a list of scene [x, z] points (not closed). */
export type Polygon = number[][][];

export interface Ward {
  number: number;
  name: string;
  polygons: Polygon[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const LOCALITY_REACH_M = 3000;

export function localitiesFrom(labels: readonly Label[]): Place[] {
  return labels.filter((l) => l.k === 'locality').map((l) => ({ name: l.n, nameHi: l.h, x: l.x, z: l.z }));
}

export function wardsFrom(items: readonly { number: number; name: string; polygons: Polygon[] }[]): Ward[] {
  return items.map((w) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const polygon of w.polygons) {
      for (const [x = 0, z = 0] of polygon[0] ?? []) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
    }
    return { number: w.number, name: w.name, polygons: w.polygons, minX, maxX, minZ, maxZ };
  });
}

export function nearestPlace(places: readonly Place[], x: number, z: number, reach = LOCALITY_REACH_M): Place | null {
  let best: Place | null = null;
  let bestD = reach;
  for (const p of places) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

function insideRing(ring: readonly number[][], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi = 0, zi = 0] = ring[i] ?? [];
    const [xj = 0, zj = 0] = ring[j] ?? [];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function insidePolygon(polygon: Polygon, x: number, z: number): boolean {
  const [outer, ...holes] = polygon;
  if (!outer || !insideRing(outer, x, z)) return false;
  return !holes.some((hole) => insideRing(hole, x, z));
}

export function wardAt(wards: readonly Ward[], x: number, z: number): Ward | null {
  for (const w of wards) {
    if (x < w.minX || x > w.maxX || z < w.minZ || z > w.maxZ) continue;
    if (w.polygons.some((p) => insidePolygon(p, x, z))) return w;
  }
  return null;
}
