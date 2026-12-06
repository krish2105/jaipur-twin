/**
 * Road ribbons (docs/05 section 11): flat strips built in the chunk worker from a tile's roads
 * block, draped on the terrain in the vertex shader (they follow the 20 m heights as they arrive).
 * Bridges are a separate strip whose deck runs straight between its two ends and rises by its
 * mapped level with eased ramps. Tunnels are not drawn. Widths come from the data (mapped width or
 * the class default, docs/04 section 4).
 *
 * Pure functions: they run in the worker and in tests.
 */

import { ROAD_BRIDGE, ROAD_OPTIONAL, ROAD_TUNNEL, type TileRoads } from './jtc1';

/** Ribbons are split so no piece is longer than this, so the strip can follow the terrain. */
export const DRAPE_STEP_M = 20;
const BRIDGE_STEP_M = 10;
const MITER_LIMIT = 2.5;

export interface RibbonMesh {
  /** x, y, z per vertex in metres from the tile's south-west corner; y: 0 for roads, the bridge
   * level for bridges. */
  position: Float32Array;
  /** class, flags, side (0 left, 255 right), width in 0.2 m units. */
  road: Uint8Array;
  /** Distance along the road piece, metres. */
  along: Float32Array;
  /** Bridges only: the piece's two ends (x0, z0, x1, z1) and its length. */
  span?: Float32Array;
  length?: Float32Array;
  /** Index of the road piece in the tile's roads block (for picking: name, class, card). */
  piece: Uint16Array;
  index: Uint32Array;
}

/** Deck sides, parapets and piers of the tile's bridges (docs/16 section 8). */
export interface StructureMesh {
  /** x, offset, z: metres from the tile's south-west corner; offset above the deck or ground. */
  position: Float32Array;
  normal: Float32Array;
  /** 0: the offset is above the deck; 1: above the ground (the foot of a pier). */
  mode: Uint8Array;
  span: Float32Array;
  along: Float32Array;
  length: Float32Array;
  level: Float32Array;
  piece: Uint16Array;
  index: Uint32Array;
}

export interface RoadMeshes {
  roads: RibbonMesh | null;
  bridges: RibbonMesh | null;
  structures?: StructureMesh | null;
  /** Per piece in block order: class, flags, width (0.2 m), level + 128; and length in metres. */
  pieces?: Uint8Array;
  lengths?: Float32Array;
}

interface Builder {
  position: number[];
  road: number[];
  along: number[];
  span: number[];
  length: number[];
  piece: number[];
  index: number[];
}

const builder = (): Builder => ({ position: [], road: [], along: [], span: [], length: [], piece: [], index: [] });

/** Points of a polyline with extra points so no piece is longer than `step`. */
export function subdivide(points: number[], step: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i]!;
    const az = points[i + 1]!;
    const bx = points[i + 2]!;
    const bz = points[i + 3]!;
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 0; k < n; k++) out.push(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
  }
  if (points.length >= 2) out.push(points[points.length - 2]!, points[points.length - 1]!);
  return out;
}

function ribbon(b: Builder, pts: number[], halfWidth: number, attrs: [number, number, number], lift: number, bridge: boolean, piece: number): void {
  const n = pts.length / 2;
  if (n < 2) return;
  const first = b.position.length / 3;
  let along = 0;
  const total = (() => {
    let t = 0;
    for (let i = 1; i < n; i++) t += Math.hypot(pts[i * 2]! - pts[i * 2 - 2]!, pts[i * 2 + 1]! - pts[i * 2 - 1]!);
    return t;
  })();
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2]!;
    const z = pts[i * 2 + 1]!;
    if (i > 0) along += Math.hypot(x - pts[i * 2 - 2]!, z - pts[i * 2 - 1]!);
    // Unit normals of the pieces before and after this point (left of the direction of travel).
    const normal = (a: number, c: number): [number, number] => {
      const dx = pts[c * 2]! - pts[a * 2]!;
      const dz = pts[c * 2 + 1]! - pts[a * 2 + 1]!;
      const len = Math.hypot(dx, dz) || 1;
      return [dz / len, -dx / len];
    };
    const before = i > 0 ? normal(i - 1, i) : normal(0, 1);
    const after = i < n - 1 ? normal(i, i + 1) : before;
    let mx = before[0] + after[0];
    let mz = before[1] + after[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) {
      mx = after[0];
      mz = after[1];
    } else {
      mx /= ml;
      mz /= ml;
    }
    const miter = Math.min(MITER_LIMIT, 1 / Math.max(0.2, mx * after[0] + mz * after[1]));
    for (const side of [0, 255]) {
      const s = side === 0 ? 1 : -1;
      b.position.push(x + mx * halfWidth * miter * s, lift, z + mz * halfWidth * miter * s);
      b.road.push(attrs[0], attrs[1], side, attrs[2]);
      b.along.push(along);
      b.piece.push(piece);
      if (bridge) {
        b.span.push(pts[0]!, pts[1]!, pts[(n - 1) * 2]!, pts[(n - 1) * 2 + 1]!);
        b.length.push(total);
      }
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = first + i * 2;
    b.index.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
}

function finish(b: Builder, bridge: boolean): RibbonMesh | null {
  if (!b.index.length) return null;
  return {
    position: new Float32Array(b.position),
    road: new Uint8Array(b.road),
    along: new Float32Array(b.along),
    ...(bridge ? { span: new Float32Array(b.span), length: new Float32Array(b.length) } : {}),
    piece: new Uint16Array(b.piece),
    index: new Uint32Array(b.index),
  };
}

/**
 * Ribbons for one tile's roads. `quantumCm`: the file's planar unit. `skipOptional` drops service
 * roads and tracks (the Lite tier, docs/04 section 4).
 */
export function buildRoadMeshes(roads: TileRoads, quantumCm: number, skipOptional = false): RoadMeshes {
  const unit = quantumCm / 100;
  const flat = builder();
  const bridges = builder();
  const structures = structureBuilder();
  const pieces = new Uint8Array(roads.n * 4);
  const lengths = new Float32Array(roads.n);
  let c = 0;
  for (let i = 0; i < roads.n; i++) {
    const count = roads.pointCount[i] ?? 0;
    const flags = roads.flags[i] ?? 0;
    const start = c;
    c += count * 2;
    pieces.set([roads.cls[i] ?? 0, flags, roads.width[i] ?? 0, (roads.level[i] ?? 0) + 128], i * 4);
    for (let k = 1; k < count; k++) {
      lengths[i]! += Math.hypot((roads.coords[start + k * 2] ?? 0) - (roads.coords[start + k * 2 - 2] ?? 0), (roads.coords[start + k * 2 + 1] ?? 0) - (roads.coords[start + k * 2 - 1] ?? 0)) * unit;
    }
    if (flags & ROAD_TUNNEL) continue;
    if (skipOptional && flags & ROAD_OPTIONAL) continue;
    const points: number[] = [];
    for (let k = 0; k < count; k++) points.push((roads.coords[start + k * 2] ?? 0) * unit, (roads.coords[start + k * 2 + 1] ?? 0) * unit);
    const width = Math.max(1, (roads.width[i] ?? 10) * 0.2);
    const attrs: [number, number, number] = [roads.cls[i] ?? 0, flags, roads.width[i] ?? 10];
    if (flags & ROAD_BRIDGE) {
      const pts = subdivide(points, BRIDGE_STEP_M);
      const level = Math.max(0, roads.level[i] ?? 0);
      ribbon(bridges, pts, width / 2, attrs, level, true, i);
      bridgeStructure(structures, pts, width / 2, level, i);
    } else {
      ribbon(flat, subdivide(points, DRAPE_STEP_M), width / 2, attrs, 0, false, i);
    }
  }
  return { roads: finish(flat, false), bridges: finish(bridges, true), structures: finishStructure(structures), pieces, lengths };
}

export function ribbonTransfer(mesh: RibbonMesh | StructureMesh | null | undefined): ArrayBuffer[] {
  if (!mesh) return [];
  return Object.values(mesh)
    .filter((a): a is ArrayBufferView => ArrayBuffer.isView(a))
    .map((a) => a.buffer as ArrayBuffer);
}

// ---- bridge structure (docs/16 section 8): deck sides, parapets, piers ----

/** Generated drawing values (config/realism.yaml bridges): pier spacing, parapet height. */
export const BRIDGE = { pierEvery: 28, parapet: 1.1, deckDepth: 1.3, pier: 1.6 } as const;

interface StructureBuilder {
  position: number[];
  normal: number[];
  mode: number[];
  span: number[];
  along: number[];
  length: number[];
  level: number[];
  piece: number[];
  index: number[];
}

function structureBuilder(): StructureBuilder {
  return { position: [], normal: [], mode: [], span: [], along: [], length: [], level: [], piece: [], index: [] };
}

function bridgeStructure(b: StructureBuilder, pts: number[], half: number, level: number, piece: number): void {
  const n = pts.length / 2;
  if (n < 2) return;
  const along = [0];
  for (let i = 1; i < n; i++) along.push(along[i - 1]! + Math.hypot(pts[i * 2]! - pts[i * 2 - 2]!, pts[i * 2 + 1]! - pts[i * 2 - 1]!));
  const total = along[n - 1]!;
  const span = [pts[0]!, pts[1]!, pts[(n - 1) * 2]!, pts[(n - 1) * 2 + 1]!];
  const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number, mode: number, s: number) => {
    b.position.push(x, y, z);
    b.normal.push(nx, ny, nz);
    b.mode.push(mode);
    b.span.push(...span);
    b.along.push(s);
    b.length.push(total);
    b.level.push(level);
    b.piece.push(piece);
    return b.position.length / 3 - 1;
  };
  const quad = (a: number, c: number, d: number, e: number) => b.index.push(a, c, d, a, d, e);
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 2]!;
    const az = pts[i * 2 + 1]!;
    const bx = pts[i * 2 + 2]!;
    const bz = pts[i * 2 + 3]!;
    const len = Math.hypot(bx - ax, bz - az) || 1;
    const nx = (bz - az) / len;
    const nz = -(bx - ax) / len;
    for (const side of [1, -1]) {
      const ox = nx * half * side;
      const oz = nz * half * side;
      // Deck side (fascia) below the deck edge, and the parapet above it.
      for (const [y0, y1] of [[-BRIDGE.deckDepth, 0], [0, BRIDGE.parapet]] as const) {
        const p = vertex(ax + ox, y0, az + oz, nx * side, 0, nz * side, 0, along[i]!);
        const q = vertex(bx + ox, y0, bz + oz, nx * side, 0, nz * side, 0, along[i + 1]!);
        const r = vertex(bx + ox, y1, bz + oz, nx * side, 0, nz * side, 0, along[i + 1]!);
        const t = vertex(ax + ox, y1, az + oz, nx * side, 0, nz * side, 0, along[i]!);
        quad(p, q, r, t);
      }
    }
  }
  // Piers every BRIDGE.pierEvery metres, from the ground to the underside of the deck.
  for (let s = BRIDGE.pierEvery / 2; s < total; s += BRIDGE.pierEvery) {
    let k = 1;
    while (k < n - 1 && along[k]! < s) k++;
    const t = (s - along[k - 1]!) / Math.max(1e-6, along[k]! - along[k - 1]!);
    const x = pts[(k - 1) * 2]! + (pts[k * 2]! - pts[(k - 1) * 2]!) * t;
    const z = pts[(k - 1) * 2 + 1]! + (pts[k * 2 + 1]! - pts[(k - 1) * 2 + 1]!) * t;
    const h = BRIDGE.pier / 2;
    const corners: [number, number][] = [[-h, -h], [h, -h], [h, h], [-h, h]];
    for (let c = 0; c < 4; c++) {
      const [x0, z0] = corners[c]!;
      const [x1, z1] = corners[(c + 1) % 4]!;
      const fx = (x0 + x1) / 2;
      const fz = (z0 + z1) / 2;
      const nl = Math.hypot(fx, fz) || 1;
      const p = vertex(x + x0, -1, z + z0, fx / nl, 0, fz / nl, 1, s);
      const q = vertex(x + x1, -1, z + z1, fx / nl, 0, fz / nl, 1, s);
      const r = vertex(x + x1, -BRIDGE.deckDepth, z + z1, fx / nl, 0, fz / nl, 0, s);
      const u = vertex(x + x0, -BRIDGE.deckDepth, z + z0, fx / nl, 0, fz / nl, 0, s);
      quad(p, q, r, u);
    }
  }
}

function finishStructure(b: StructureBuilder): StructureMesh | null {
  if (!b.index.length) return null;
  return {
    position: new Float32Array(b.position),
    normal: new Float32Array(b.normal),
    mode: new Uint8Array(b.mode),
    span: new Float32Array(b.span),
    along: new Float32Array(b.along),
    length: new Float32Array(b.length),
    level: new Float32Array(b.level),
    piece: new Uint16Array(b.piece),
    index: new Uint32Array(b.index),
  };
}

export function ribbonBytes(mesh: RibbonMesh | StructureMesh | null | undefined): number {
  if (!mesh) return 0;
  return Object.values(mesh).reduce((s: number, a) => s + (ArrayBuffer.isView(a) ? a.byteLength : 0), 0);
}

/** Vehicles per kilometre per lane at the busiest hour, by road class code (generated). */
export const TRAFFIC_PER_KM: Record<number, number> = { 0: 40, 1: 34, 2: 30, 3: 22, 4: 14, 5: 6 };
const MIN_SEGMENT_M = 20;

/**
 * Illustrative traffic (docs/05 section 11): one instance per vehicle slot on each straight piece
 * of the main roads. Per instance, 8 floats: the piece's ends (ax, az, bx, bz, metres from the
 * tile's south-west corner), the lane offset across the road (negative: the other direction), a
 * phase, a speed in m/s and class + a random fraction (the shader shows a share by time of day).
 * Not counts: generated, and labelled so in About.
 */
export function trafficInstances(roads: TileRoads, quantumCm: number): Float32Array {
  const unit = quantumCm / 100;
  const out: number[] = [];
  let c = 0;
  let seed = 12345;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < roads.n; i++) {
    const count = roads.pointCount[i] ?? 0;
    const start = c;
    c += count * 2;
    const cls = roads.cls[i] ?? 255;
    const flags = roads.flags[i] ?? 0;
    const perKm = TRAFFIC_PER_KM[cls];
    if (perKm === undefined || flags & (ROAD_TUNNEL | ROAD_BRIDGE)) continue;
    const width = Math.max(4, (roads.width[i] ?? 20) * 0.2);
    const oneway = (flags & 4) !== 0;
    const speed = cls <= 1 ? 13 : cls <= 3 ? 10 : 7;
    for (let k = 0; k + 1 < count; k++) {
      const ax = (roads.coords[start + k * 2] ?? 0) * unit;
      const az = (roads.coords[start + k * 2 + 1] ?? 0) * unit;
      const bx = (roads.coords[start + k * 2 + 2] ?? 0) * unit;
      const bz = (roads.coords[start + k * 2 + 3] ?? 0) * unit;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < MIN_SEGMENT_M) continue;
      for (const dir of oneway ? [1] : [1, -1]) {
        const slots = Math.max(1, Math.round((len / 1000) * perKm));
        for (let v = 0; v < slots; v++) {
          const lane = dir * width * (oneway ? 0.15 : 0.25) * (0.7 + random() * 0.6);
          out.push(ax, az, bx, bz, lane, random(), speed * (0.8 + random() * 0.4), cls + random() * 0.99);
        }
      }
    }
  }
  return new Float32Array(out);
}

/** Street centrelines of a tile for the look-around graph: every class but tunnels and rail,
 * tile-local metres. `counts` holds each line's point count. */
export function streetLines(roads: TileRoads, quantumCm: number): { lines: Float32Array; counts: Uint16Array; classes: Uint8Array } {
  const unit = quantumCm / 100;
  const lines: number[] = [];
  const counts: number[] = [];
  const classes: number[] = [];
  let c = 0;
  for (let i = 0; i < roads.n; i++) {
    const count = roads.pointCount[i] ?? 0;
    const start = c;
    c += count * 2;
    const cls = roads.cls[i] ?? 255;
    if (cls > 12 || (roads.flags[i] ?? 0) & ROAD_TUNNEL || count < 2) continue;
    for (let k = 0; k < count * 2; k++) lines.push((roads.coords[start + k] ?? 0) * unit);
    counts.push(count);
    classes.push(cls);
  }
  return { lines: new Float32Array(lines), counts: new Uint16Array(counts), classes: new Uint8Array(classes) };
}
