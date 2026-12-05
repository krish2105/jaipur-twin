import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeBuildings, decodeHeader, decodeRoads, HAS_HOLES, rgb565ToRgb } from './jtc1';
import {
  gridToLonLat,
  lonLatToGrid,
  tileCounts,
  tileInChunk,
  tileOrigin,
  validateManifest,
  type LonLatPolynomial,
  type Manifest,
} from './manifest';
import { buildTileMesh, DATA_WIDTH } from './mesh';

const fixture = (name: string) => new URL(`./__fixtures__/${name}`, import.meta.url);

function sampleBuffer(): ArrayBuffer {
  const bytes = readFileSync(fixture('sample.jtc1'));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const expected = JSON.parse(readFileSync(fixture('sample.json'), 'utf8')) as {
  header: Record<string, number>;
  tile: number;
  buildings: {
    heightDm: number[];
    baseDm: number[];
    flags: number[];
    roof: number[];
    rings: number[][][][];
  };
  roads: { cls: number[]; width: number[]; flags: number[]; level: number[]; lines: number[][][] };
};

describe('JTC1 decoder against a file written by the Python encoder', () => {
  const buffer = sampleBuffer();
  const { header, directory } = decodeHeader(buffer);

  it('reads the header and leaves other tiles empty', () => {
    expect(header).toEqual(expected.header);
    const filled = directory.flatMap((d, t) => (d.bldBytes || d.roadBytes ? [t] : []));
    expect(filled).toEqual([expected.tile]);
  });

  it('decodes the buildings block exactly', () => {
    const entry = directory[expected.tile]!;
    const tile = decodeBuildings(buffer, entry.bldOffset, entry.bldBytes);
    expect([...tile.heightDm]).toEqual(expected.buildings.heightDm);
    expect([...tile.baseDm]).toEqual(expected.buildings.baseDm);
    expect([...tile.flags]).toEqual(expected.buildings.flags);
    expect([...tile.roof]).toEqual(expected.buildings.roof);
    expect([...tile.ringCount]).toEqual([2, 1]);
    expect(tile.flags[0]! & HAS_HOLES).toBeTruthy();
    const rings = expected.buildings.rings.flat();
    expect([...tile.ringLength]).toEqual(rings.map((r) => r.length));
    expect([...tile.coords]).toEqual(rings.flat(2));
  });

  it('decodes the roads block exactly, with a signed level', () => {
    const entry = directory[expected.tile]!;
    const roads = decodeRoads(buffer, entry.roadOffset, entry.roadBytes);
    expect([...roads.cls]).toEqual(expected.roads.cls);
    expect([...roads.width]).toEqual(expected.roads.width);
    expect([...roads.flags]).toEqual(expected.roads.flags);
    expect([...roads.level]).toEqual(expected.roads.level);
    expect([...roads.coords]).toEqual(expected.roads.lines.flat(2));
  });

  it('expands RGB565 like the Python reference', () => {
    expect(rgb565ToRgb(0xffff)).toEqual([255, 255, 255]);
    expect(rgb565ToRgb(0)).toEqual([0, 0, 0]);
  });
});

describe('grid <-> lon/lat', () => {
  const data = JSON.parse(readFileSync(fixture('lonlat.json'), 'utf8')) as {
    lonlat: LonLatPolynomial;
    points: { gx: number; gy: number; lon: number; lat: number }[];
  };

  it('matches exact projections to well under a decimetre', () => {
    for (const p of data.points) {
      const ll = gridToLonLat(data.lonlat, p.gx, p.gy);
      expect(Math.abs(ll.lon - p.lon) * 99_300).toBeLessThan(0.1);
      expect(Math.abs(ll.lat - p.lat) * 110_800).toBeLessThan(0.1);
    }
  });

  it('inverts to the grid point within a centimetre', () => {
    for (const p of data.points) {
      const g = lonLatToGrid(data.lonlat, p.lon, p.lat);
      expect(Math.hypot(g.gx - p.gx, g.gy - p.gy)).toBeLessThan(0.1);
    }
  });
});

describe('manifest helpers', () => {
  const manifest = {
    version: 1, extent: [-18000, -18000, 18000, 18000], chunk: 4000, tile: 1000, ncx: 9, ncy: 9,
    zmin: 245, zstep: 0.1, height: {}, sat: {}, region: {}, far: {}, stats: {}, lonlat: {},
    files: {}, quality_tiers: {}, chunkExt: 'bin',
    chunks: [{ cx: 1, cy: 2, bytes: 1, n: [0, 0, 0, 0, 0, 7, ...Array(10).fill(0)], r: [] }],
  } as unknown as Manifest;

  it('refuses a manifest with missing fields', () => {
    expect(() => validateManifest({ version: 1 })).toThrow(/missing/);
    expect(validateManifest(manifest)).toBe(manifest);
  });

  it('maps a global tile to its chunk and tile index (t = ty * 4 + tx)', () => {
    expect(tileInChunk(manifest, 5, 9)).toEqual({ cx: 1, cy: 2, t: 5 });
  });

  it('puts tile (0, 0) at the south-west corner with z = -north', () => {
    expect(tileOrigin(manifest, 0, 0)).toEqual({ x: -18000, z: 18000 });
    expect(tileOrigin(manifest, 1, 2)).toEqual({ x: -17000, z: 16000 });
  });

  it('spreads per-chunk counts onto global tiles', () => {
    const counts = tileCounts(manifest);
    expect(counts[9 * 36 + 5]).toBe(7);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(7);
  });
});

describe('tile mesh', () => {
  const buffer = sampleBuffer();
  const { directory } = decodeHeader(buffer);
  const entry = directory[5]!;
  const tile = decodeBuildings(buffer, entry.bldOffset, entry.bldBytes);
  const mesh = buildTileMesh(tile, 10, 42);

  it('has four wall vertices per ring edge plus one roof vertex per ring vertex', () => {
    const ringVerts = 4 + 4 + 3;
    expect(mesh.position.length / 3).toBe(ringVerts * 4 + ringVerts);
  });

  it('runs walls from 3 m under the base to the top of the building', () => {
    expect(mesh.yMinDm).toBe(4321 - 30);
    const ys = [];
    for (let i = 1; i < mesh.position.length; i += 3) ys.push(mesh.position[i]!);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(4400 + 64 - (4321 - 30));
    expect(mesh.yMaxDm).toBe(4400 + 64 - (4321 - 30));
  });

  it('gives every wall a non-zero normal and every roof (0, 0)', () => {
    // Building 0: 8 wall edges (32 vertices) then 8 roof vertices; building 1: 12 + 3.
    const isRoof = (v: number) => (v >= 32 && v < 40) || v >= 52;
    for (let v = 0; v < mesh.position.length / 3; v++) {
      const zero = mesh.normal[v * 2] === 0 && mesh.normal[v * 2 + 1] === 0;
      expect(zero).toBe(isRoof(v));
    }
  });

  it('points the outer south wall south (+z) and the courtyard walls into the courtyard', () => {
    // Outer edge 0 runs (100, -100) -> (300, -100): the south wall, facing +z.
    expect(mesh.normal[1]).toBeGreaterThan(0);
    expect(mesh.normal[0]).toBe(0);
    // Hole edge 0 runs (170, -170) -> (170, -230): the courtyard's west side, facing east (+x).
    const holeFirst = 16;
    expect(mesh.normal[holeFirst * 2]).toBeGreaterThan(0);
  });

  it('turns every roof triangle up', () => {
    const idx = mesh.index;
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
      if (mesh.normal[a * 2] !== 0 || mesh.normal[a * 2 + 1] !== 0) continue; // a wall
      const p = (i: number) => [mesh.position[i * 3]!, mesh.position[i * 3 + 2]!] as const;
      const [x0, z0] = p(a);
      const [x1, z1] = p(b);
      const [x2, z2] = p(c);
      const crossY = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
      expect(crossY).toBeGreaterThan(0);
    }
  });

  it('packs roof colour, flags and height into the data texture', () => {
    expect(mesh.dataWidth).toBe(DATA_WIDTH);
    expect([...mesh.data.slice(0, 4)]).toEqual([...rgb565ToRgb(tile.roof[0]!), tile.flags[0]]);
    expect(mesh.data[4]! + mesh.data[5]! * 256).toBe(125);
  });
});
