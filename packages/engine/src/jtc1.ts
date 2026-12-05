/**
 * JTC1 chunk decoder (docs/04 section 6 and its "As built" notes). The Python reference is
 * scripts/scene/jtc1.py; packages/engine/src/__fixtures__ holds a file it wrote.
 *
 * Planar coordinates come back as integers in units of the header's `quantumCm`, measured in scene
 * axes from the tile's south-west corner (x east >= 0, z = -north <= 0 inside the tile).
 */

export const FLAG_FAR = 1;
export const SOURCE_BITS = 0b11;
export const CLASS_SHIFT = 2;
export const WALLED_CITY = 1 << 5;
export const HAS_HOLES = 1 << 6;

export const ROAD_BRIDGE = 1 << 0;
export const ROAD_TUNNEL = 1 << 1;
export const ROAD_ONEWAY = 1 << 2;
export const ROAD_PEDESTRIAN = 1 << 3;
export const ROAD_OPTIONAL = 1 << 4;
export const ROAD_CONSTRUCTION = 1 << 5;

export interface Header {
  version: number;
  flags: number;
  cx: number;
  cy: number;
  tileCount: number;
  quantumCm: number;
}

export interface DirectoryEntry {
  bldOffset: number;
  bldBytes: number;
  roadOffset: number;
  roadBytes: number;
}

export interface TileBuildings {
  n: number;
  heightDm: Uint16Array;
  baseDm: Uint16Array;
  flags: Uint8Array;
  roof: Uint16Array;
  /** Rings per building (outer first, then holes). */
  ringCount: Uint16Array;
  /** Vertices per ring, rings in building order. */
  ringLength: Uint16Array;
  /** All ring vertices as x, z pairs, rings not closed. */
  coords: Int32Array;
}

export interface TileRoads {
  n: number;
  cls: Uint8Array;
  width: Uint8Array;
  flags: Uint8Array;
  level: Int8Array;
  pointCount: Uint16Array;
  coords: Int32Array;
}

const MAGIC = 0x3143544a; // "JTC1" read as a little-endian u32

export function decodeHeader(buffer: ArrayBuffer): { header: Header; directory: DirectoryEntry[] } {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('not a JTC1 file');
  const header: Header = {
    version: view.getUint16(4, true),
    flags: view.getUint16(6, true),
    cx: view.getInt16(8, true),
    cy: view.getInt16(10, true),
    tileCount: view.getUint16(12, true),
    quantumCm: view.getUint16(14, true) || 10,
  };
  if (header.version !== 1) throw new Error(`unsupported JTC1 version ${header.version}`);
  const directory: DirectoryEntry[] = [];
  for (let t = 0; t < header.tileCount; t++) {
    const at = 16 + t * 16;
    directory.push({
      bldOffset: view.getUint32(at, true),
      bldBytes: view.getUint32(at + 4, true),
      roadOffset: view.getUint32(at + 8, true),
      roadBytes: view.getUint32(at + 12, true),
    });
  }
  return { header, directory };
}

/** Reads zig-zag varints and i16 pairs from a byte array; keeps its own cursor. */
class Reader {
  pos: number;
  constructor(
    private readonly bytes: Uint8Array,
    private readonly view: DataView,
    start: number,
  ) {
    this.pos = start;
  }

  u8(): number {
    return this.bytes[this.pos++] ?? 0;
  }

  i16(): number {
    const value = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return value;
  }

  u16(): number {
    const value = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return value;
  }

  u32(): number {
    const value = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return value;
  }

  /** Signed value from a zig-zag LEB128 varint. */
  zigzag(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = this.bytes[this.pos++] ?? 0;
      result += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) break;
      shift += 7;
    }
    return result % 2 === 0 ? result / 2 : -(result + 1) / 2;
  }

  /** One ring or polyline of `count` vertices into `out` at `at`; returns the next index. */
  line(count: number, out: Int32Array, at: number): number {
    let x = this.i16();
    let z = this.i16();
    out[at++] = x;
    out[at++] = z;
    for (let k = 1; k < count; k++) {
      x += this.zigzag();
      z += this.zigzag();
      out[at++] = x;
      out[at++] = z;
    }
    return at;
  }
}

export function decodeBuildings(buffer: ArrayBuffer, offset: number, length: number): TileBuildings {
  const bytes = new Uint8Array(buffer, offset, length);
  const view = new DataView(buffer, offset, length);
  const r = new Reader(bytes, view, 0);
  const n = r.u32();
  const nv = r.u32();
  const outer = new Uint16Array(n);
  for (let i = 0; i < n; i++) outer[i] = r.u8();
  const heightDm = new Uint16Array(n);
  for (let i = 0; i < n; i++) heightDm[i] = r.u16();
  const baseDm = new Uint16Array(n);
  for (let i = 0; i < n; i++) baseDm[i] = r.u16();
  const flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) flags[i] = r.u8();
  const roof = new Uint16Array(n);
  for (let i = 0; i < n; i++) roof[i] = r.u16();

  const ringCount = new Uint16Array(n);
  const holes = new Map<number, number[]>();
  let rings = 0;
  for (let i = 0; i < n; i++) {
    ringCount[i] = 1;
    if ((flags[i] ?? 0) & HAS_HOLES) {
      const count = r.u8();
      const lengths: number[] = [];
      for (let k = 0; k < count; k++) lengths.push(r.u8());
      holes.set(i, lengths);
      ringCount[i] = 1 + count;
    }
    rings += ringCount[i] ?? 1;
  }
  const ringLength = new Uint16Array(rings);
  const coords = new Int32Array(nv * 2);
  let ring = 0;
  let at = 0;
  for (let i = 0; i < n; i++) {
    for (const length of [outer[i] ?? 0, ...(holes.get(i) ?? [])]) {
      ringLength[ring++] = length;
      at = r.line(length, coords, at);
    }
  }
  if (at !== nv * 2 || r.pos !== length) {
    throw new Error(`buildings block inconsistent: ${at / 2} of ${nv} vertices, ${r.pos} of ${length} bytes`);
  }
  return { n, heightDm, baseDm, flags, roof, ringCount, ringLength, coords };
}

export function decodeRoads(buffer: ArrayBuffer, offset: number, length: number): TileRoads {
  const bytes = new Uint8Array(buffer, offset, length);
  const view = new DataView(buffer, offset, length);
  const r = new Reader(bytes, view, 0);
  const n = r.u32();
  const cls = new Uint8Array(n);
  const width = new Uint8Array(n);
  const flags = new Uint8Array(n);
  const level = new Int8Array(n);
  const pointCount = new Uint16Array(n);
  const parts: Int32Array[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    cls[i] = r.u8();
    width[i] = r.u8();
    flags[i] = r.u8();
    const lv = r.u8();
    level[i] = lv > 127 ? lv - 256 : lv;
    const count = r.u16();
    pointCount[i] = count;
    const line = new Int32Array(count * 2);
    r.line(count, line, 0);
    parts.push(line);
    total += count * 2;
  }
  if (r.pos !== length) throw new Error('roads block has trailing bytes');
  const coords = new Int32Array(total);
  let at = 0;
  for (const part of parts) {
    coords.set(part, at);
    at += part.length;
  }
  return { n, cls, width, flags, level, pointCount, coords };
}

/** RGB565 -> 8-bit RGB, the same expansion as the Python reference. */
export function rgb565ToRgb(value: number): [number, number, number] {
  const r = (value >> 11) & 0x1f;
  const g = (value >> 5) & 0x3f;
  const b = value & 0x1f;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}
