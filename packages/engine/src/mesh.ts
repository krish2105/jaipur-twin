/**
 * Building tile meshes (docs/05 section 4): walls plus earcut roofs, packed 12 bytes a vertex.
 * Pure functions: they run inside the chunk worker and in tests.
 *
 * Vertex attributes:
 *   position  3 x i16  planar units of the tile's quantum (x, z from the tile's south-west
 *                      corner, scene axes) and y in decimetres above the tile's `yMinDm`
 *   aN        2 x i8   wall normal x, z scaled to 127; a roof vertex carries (0, 0)
 *   aU        u16      distance along the wall edge in decimetres (15 bits, for facade bays);
 *                      the high bit marks the wall's top edge, so the shader knows the height
 *                      above the base
 *   aB        u16      building index inside the tile
 * Data texture, RGBA8, two texels a building: (roof r, g, b, flags), (height lo, height hi,
 * seed, class).
 */

import earcut from 'earcut';
import { CLASS_SHIFT, rgb565ToRgb, type TileBuildings } from './jtc1';

export const DATA_WIDTH = 1024;
/** Walls run this far below the base so nothing floats on a slope (config wall_skirt_m = 3). */
export const DEFAULT_SKIRT_DM = 30;
/** aU: the top edge of a wall carries this bit; the rest is the distance along the edge. */
export const TOP_BIT = 0x8000;
export const ALONG_MAX_DM = 0x7fff;
/** manifest.building_classes: other, residential, commercial, industrial, civic, religious, heritage. */
export const HERITAGE_CLASS = 6;

export interface TileMesh {
  n: number;
  position: Int16Array;
  normal: Int8Array;
  along: Uint16Array;
  building: Uint16Array;
  index: Uint16Array | Uint32Array;
  data: Uint8Array;
  dataWidth: number;
  dataHeight: number;
  /** Decimetres above the manifest's zmin that y = 0 stands for. */
  yMinDm: number;
  /** Largest y in the mesh, decimetres above yMinDm. */
  yMaxDm: number;
  /** Metres per planar unit (the file's quantum). */
  planarM: number;
}

/** A small, stable per-building number for later facade variety. */
export function seedOf(tileKey: number, index: number): number {
  let h = (tileKey * 374761393 + index * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) & 255;
}

/** Per-building changes from the landmark pass (landmarks.ts): drop a building under a hero
 * model, or restyle it as heritage inside a landmark compound. */
export interface MeshOptions {
  hidden?: Uint8Array;
  heritage?: Uint8Array;
}

export function buildTileMesh(
  tile: TileBuildings,
  quantumCm: number,
  tileKey = 0,
  skirtDm = DEFAULT_SKIRT_DM,
  options: MeshOptions = {},
): TileMesh {
  const { n } = tile;
  const dmPerUnit = quantumCm / 10;
  // Counts first, so every array is allocated once.
  let wallEdges = 0;
  let ringVerts = 0;
  for (let r = 0; r < tile.ringLength.length; r++) {
    wallEdges += tile.ringLength[r] ?? 0;
    ringVerts += tile.ringLength[r] ?? 0;
  }
  let yMinDm = Infinity;
  let yMaxAbs = -Infinity;
  for (let i = 0; i < n; i++) {
    const base = tile.baseDm[i] ?? 0;
    yMinDm = Math.min(yMinDm, base - skirtDm);
    yMaxAbs = Math.max(yMaxAbs, base + (tile.heightDm[i] ?? 0));
  }
  if (n === 0) {
    yMinDm = 0;
    yMaxAbs = 0;
  }
  const vertexCount = wallEdges * 4 + ringVerts;
  const position = new Int16Array(vertexCount * 3);
  const normal = new Int8Array(vertexCount * 2);
  const along = new Uint16Array(vertexCount);
  const building = new Uint16Array(vertexCount);
  const indices: number[] = [];

  let v = 0; // next vertex
  let ring = 0; // next ring
  let c = 0; // next coordinate pair in tile.coords
  const coords = tile.coords;
  for (let i = 0; i < n; i++) {
    if (options.hidden?.[i]) {
      const rings = tile.ringCount[i] ?? 1;
      for (let k = 0; k < rings; k++) c += (tile.ringLength[ring + k] ?? 0) * 2;
      ring += rings;
      continue;
    }
    const bottom = (tile.baseDm[i] ?? 0) - skirtDm - yMinDm;
    const top = (tile.baseDm[i] ?? 0) + (tile.heightDm[i] ?? 0) - yMinDm;
    const rings = tile.ringCount[i] ?? 1;
    const flat: number[] = [];
    const holeStarts: number[] = [];
    let roofCount = 0;
    const ringStartC = c;
    // Walls.
    for (let k = 0; k < rings; k++) {
      const length = tile.ringLength[ring + k] ?? 0;
      const start = c;
      for (let e = 0; e < length; e++) {
        const a = start + e * 2;
        const b = start + ((e + 1) % length) * 2;
        const ax = coords[a] ?? 0;
        const az = coords[a + 1] ?? 0;
        const bx = coords[b] ?? 0;
        const bz = coords[b + 1] ?? 0;
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        // Outward normal when the solid lies to the left walking the ring seen from above.
        const nx = len > 0 ? Math.round((-dz / len) * 127) : 0;
        const nz = len > 0 ? Math.round((dx / len) * 127) : 0;
        const alongEnd = Math.min(ALONG_MAX_DM, Math.round(len * dmPerUnit));
        const quad: [number, number, number, number][] = [
          [ax, bottom, az, 0],
          [bx, bottom, bz, alongEnd],
          [bx, top, bz, alongEnd | TOP_BIT],
          [ax, top, az, TOP_BIT],
        ];
        for (const [x, y, z, u] of quad) {
          position[v * 3] = x;
          position[v * 3 + 1] = y;
          position[v * 3 + 2] = z;
          normal[v * 2] = nx;
          normal[v * 2 + 1] = nz === 0 && nx === 0 ? 1 : nz; // never (0, 0) on a wall
          along[v] = u;
          building[v] = i;
          v++;
        }
        const q = v - 4;
        indices.push(q, q + 1, q + 2, q, q + 2, q + 3);
      }
      c += length * 2;
    }
    // Roof: every ring vertex at the top, triangulated with the holes.
    c = ringStartC;
    const roofFirst = v;
    for (let k = 0; k < rings; k++) {
      const length = tile.ringLength[ring + k] ?? 0;
      if (k > 0) holeStarts.push(roofCount);
      for (let e = 0; e < length; e++) {
        const x = coords[c + e * 2] ?? 0;
        const z = coords[c + e * 2 + 1] ?? 0;
        flat.push(x, z);
        position[v * 3] = x;
        position[v * 3 + 1] = top;
        position[v * 3 + 2] = z;
        normal[v * 2] = 0;
        normal[v * 2 + 1] = 0;
        along[v] = 0;
        building[v] = i;
        v++;
        roofCount++;
      }
      c += length * 2;
    }
    const triangles = earcut(flat, holeStarts.length ? holeStarts : undefined, 2);
    for (let t = 0; t < triangles.length; t += 3) {
      const p0 = triangles[t] ?? 0;
      const p1 = triangles[t + 1] ?? 0;
      const p2 = triangles[t + 2] ?? 0;
      // Roofs face up: cross((p1 - p0), (p2 - p0)).y = a.z * b.x - a.x * b.z must be positive.
      const ax = (flat[p1 * 2] ?? 0) - (flat[p0 * 2] ?? 0);
      const az = (flat[p1 * 2 + 1] ?? 0) - (flat[p0 * 2 + 1] ?? 0);
      const bx = (flat[p2 * 2] ?? 0) - (flat[p0 * 2] ?? 0);
      const bz = (flat[p2 * 2 + 1] ?? 0) - (flat[p0 * 2 + 1] ?? 0);
      if (az * bx - ax * bz > 0) indices.push(roofFirst + p0, roofFirst + p1, roofFirst + p2);
      else indices.push(roofFirst + p0, roofFirst + p2, roofFirst + p1);
    }
    ring += rings;
  }

  const used = v;
  const index = used > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  const dataHeight = Math.max(1, Math.ceil((2 * n) / DATA_WIDTH));
  const data = new Uint8Array(DATA_WIDTH * dataHeight * 4);
  for (let i = 0; i < n; i++) {
    const [r, g, b] = rgb565ToRgb(tile.roof[i] ?? 0);
    const flags = tile.flags[i] ?? 0;
    const height = tile.heightDm[i] ?? 0;
    const o = i * 8;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = flags;
    data[o + 4] = height & 255;
    data[o + 5] = height >> 8;
    data[o + 6] = seedOf(tileKey, i);
    data[o + 7] = options.heritage?.[i] ? HERITAGE_CLASS : (flags >> CLASS_SHIFT) & 7;
  }
  return {
    n,
    position: position.subarray(0, used * 3),
    normal: normal.subarray(0, used * 2),
    along: along.subarray(0, used),
    building: building.subarray(0, used),
    index,
    data,
    dataWidth: DATA_WIDTH,
    dataHeight,
    yMinDm,
    yMaxDm: yMaxAbs - yMinDm,
    planarM: quantumCm / 100,
  };
}

/** Bytes the mesh will take on the GPU (buffers and data texture). */
export function meshBytes(mesh: TileMesh): number {
  return (
    mesh.position.byteLength +
    mesh.normal.byteLength +
    mesh.along.byteLength +
    mesh.building.byteLength +
    mesh.index.byteLength +
    mesh.data.byteLength
  );
}

/** The transferable buffers of a mesh, for postMessage. */
export function meshTransfer(mesh: TileMesh): ArrayBuffer[] {
  return [
    mesh.position.buffer,
    mesh.normal.buffer,
    mesh.along.buffer,
    mesh.building.buffer,
    mesh.index.buffer,
    mesh.data.buffer,
  ] as ArrayBuffer[];
}
