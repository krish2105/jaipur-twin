import { describe, expect, it } from 'vitest';
import { makeHeightField, rangeOver, sampleHeight, unpackElevation } from './heightfield';
import { Governor, initialTier, judgedFrameMs, looksLikePhone, settingsFor, stepTier } from './quality';
import { insidePolygon, nearestPlace, wardAt, wardsFrom } from './readout';
import { chunkRequests, distanceToTile, evictions, wantedTiles, type TileInfo } from './scheduler';
import { arcView, clampView, eyeOf, facing, flightSeconds, moveRelative, zoomAbout, type View } from './view';

describe('height field', () => {
  it('unpacks the two-channel PNG encoding', () => {
    const rgba = new Uint8Array([1, 2, 0, 255, 0, 0, 0, 255]);
    expect([...unpackElevation(rgba, 2, 1, 245, 0.1)].map((v) => +v.toFixed(3))).toEqual([270.8, 245]);
  });

  // 2 x 2 raster of 20 m pixels, west edge 0, north edge 40 (grid metres). Scene z = -north.
  const f = makeHeightField(new Float32Array([1, 2, 3, 4]), 2, 2, 20, 0, 40);

  it('reads pixel centres exactly and interpolates between them', () => {
    expect(sampleHeight(f, 10, -30)).toBe(1); // north-west pixel centre
    expect(sampleHeight(f, 30, -10)).toBe(4); // south-east pixel centre
    expect(sampleHeight(f, 20, -20)).toBe(2.5);
    expect(sampleHeight(f, -100, 100)).toBe(3); // beyond the south-west corner: clamped
    expect(sampleHeight(f, -100, -100)).toBe(1); // beyond the north-west corner (z < 0 is north)
  });

  it('finds the range under a square', () => {
    expect(rangeOver(f, 0, 0, 40)).toEqual({ min: 1, max: 4 });
    expect(f.min).toBe(1);
    expect(f.max).toBe(4);
  });
});

describe('quality governor', () => {
  it('starts at Medium on desktop and Lite on phones', () => {
    expect(initialTier(false)).toBe('medium');
    expect(initialTier(true)).toBe('lite');
    expect(looksLikePhone(true, 900)).toBe(true);
    expect(looksLikePhone(false, 420)).toBe(true);
    expect(looksLikePhone(false, 1080)).toBe(false);
  });

  it('steps within the five tiers', () => {
    expect(stepTier('ultra', 1)).toBe('ultra');
    expect(stepTier('lite', -1)).toBe('lite');
    expect(stepTier('medium', 1)).toBe('high');
  });

  function run(g: Governor, ms: number, from: number, to: number): (string | null)[] {
    const changes: (string | null)[] = [];
    for (let t = from; t <= to; t += 16) {
      const c = g.sample(ms, t);
      if (c) changes.push(`${t}:${c}`);
    }
    return changes;
  }

  it('steps up after 6 s under 14 ms, not before', () => {
    const g = new Governor('medium', 0);
    expect(run(g, 8, 0, 7900)).toEqual([]);
    const later = run(g, 8, 7916, 8500);
    expect(later.length).toBe(1);
    expect(g.tier).toBe('high');
  });

  it('steps down after 2 s over 22 ms', () => {
    const g = new Governor('high', 0);
    const changes = run(g, 40, 0, 4500);
    expect(changes.length).toBe(1);
    expect(g.tier).toBe('medium');
  });

  it('holds steady between the two lines', () => {
    const g = new Governor('medium', 0);
    expect(run(g, 18, 0, 20000)).toEqual([]);
  });

  it('counts a long frame interval as slow whatever the work time', () => {
    expect(judgedFrameMs(3, 5, 16.7)).toBe(5);
    expect(judgedFrameMs(3, null, 16.7)).toBe(3);
    expect(judgedFrameMs(3, 5, 50)).toBe(50);
  });

  it('reads radii from the configured table', () => {
    const table = {
      lite: { stream_km: 2, l0_km: 0, shadows: false, trees: 'off', traffic: false, dpr_cap: 1, buildings_mb: 80 },
      low: { stream_km: 3, l0_km: 0.6, shadows: false, trees: 'x', traffic: false, dpr_cap: 1.25, buildings_mb: 120 },
      medium: { stream_km: 5, l0_km: 1, shadows: false, trees: 'x', traffic: true, dpr_cap: 1.5, buildings_mb: 180 },
      high: { stream_km: 7, l0_km: 1.5, shadows: 2048, trees: 'x', traffic: true, dpr_cap: 2, buildings_mb: 260 },
      ultra: { stream_km: 10, l0_km: 2.5, shadows: 4096, trees: 'x', traffic: true, dpr_cap: 2, buildings_mb: 340 },
    };
    expect(settingsFor(table, 'high')).toEqual({
      streamRadiusM: 7000, l0RadiusM: 1500, pixelRatioCap: 2, buildingBytes: 260 * 2 ** 20,
      shadowSize: 2048, trees: 'x', traffic: true,
    });
    expect(settingsFor(table, 'lite')).toMatchObject({ shadowSize: 0, trees: 'off', traffic: false });
  });
});

describe('scheduler', () => {
  const tile = (id: number, tx: number, count: number): TileInfo => ({
    id, tx, ty: 0, cx: Math.floor(tx / 4), cy: 0, t: tx % 4, count,
    minX: tx * 1000, maxX: tx * 1000 + 1000, minZ: -1000, maxZ: 0, minY: 0, maxY: 100,
  });
  const tiles = [tile(0, 0, 10), tile(1, 1, 5000), tile(2, 2, 0), tile(3, 3, 10), tile(4, 9, 10)];

  it('measures distance to the tile rectangle, zero inside', () => {
    expect(distanceToTile(tiles[0]!, 500, -500)).toBe(0);
    expect(distanceToTile(tiles[0]!, 1300, -500)).toBe(300);
  });

  it('wants non-empty tiles in range, dense near tiles first', () => {
    const wanted = wantedTiles(tiles, 500, -500, 3000, () => true);
    expect(wanted.map((w) => w.tile.id)).toEqual([0, 1, 3]);
    const scored = wantedTiles(tiles, 0, 500, 3000, () => true);
    expect(scored[0]!.tile.id).toBe(1); // 5000 buildings outweigh being a little farther
  });

  it('drops tiles outside the frustum', () => {
    expect(wantedTiles(tiles, 500, -500, 3000, (t) => t.id !== 1).map((w) => w.tile.id)).toEqual([0, 3]);
  });

  it('groups loads by chunk file, best chunk first', () => {
    const wanted = wantedTiles(tiles, 500, -500, 20000, () => true);
    const requests = chunkRequests(wanted, (t) => t.id !== 3);
    expect(requests.map((r) => [r.cx, r.tiles])).toEqual([[0, [0, 1]], [2, [1]]]);
  });

  it('evicts the least recently wanted tiles until the budget fits', () => {
    const resident = [
      { id: 1, bytes: 50, lastWanted: 10 },
      { id: 2, bytes: 50, lastWanted: 5 },
      { id: 3, bytes: 50, lastWanted: 20 },
    ];
    expect(evictions(resident, 200, 20)).toEqual([]);
    expect(evictions(resident, 60, 20)).toEqual([2, 1]);
    expect(evictions(resident, 0, 20)).toEqual([2, 1]); // the tile wanted now stays
  });
});

describe('map view', () => {
  const v: View = { x: 0, z: 0, distance: 1000, bearing: 0, pitch: 45 };

  it('clamps pitch, distance and bearing', () => {
    expect(clampView({ ...v, pitch: 95, distance: 1, bearing: -90 })).toMatchObject({
      pitch: 85, distance: 25, bearing: 270,
    });
  });

  it('puts the eye south of a north-facing view, above the ground', () => {
    const eye = eyeOf(v, 300);
    expect(eye.z).toBeCloseTo(707.1, 1); // south is +z
    expect(eye.x).toBeCloseTo(0, 6);
    expect(eye.y).toBeCloseTo(300 + 707.1, 1);
  });

  it('faces east at bearing 90', () => {
    const f = facing(90);
    expect(f.x).toBeCloseTo(1, 9);
    expect(f.z).toBeCloseTo(0, 9);
  });

  it('moves forward along the facing direction and right across it', () => {
    const north = moveRelative(v, 0, 100);
    expect(north.z).toBeCloseTo(-100, 9);
    const east = moveRelative(v, 100, 0);
    expect(east.x).toBeCloseTo(100, 9);
  });

  it('keeps the anchor fixed while zooming', () => {
    const z = zoomAbout(v, 0.5, { x: 200, z: -200 });
    expect(z.distance).toBe(500);
    expect(z.x).toBeCloseTo(100, 9);
    expect(z.z).toBeCloseTo(-100, 9);
  });

  it('flies along an arc that starts and ends on the views, within 1.2 to 2.5 s', () => {
    const far: View = { x: 20000, z: -5000, distance: 3000, bearing: 350, pitch: 60 };
    const start = arcView(v, far, 0);
    for (const key of ['x', 'z', 'distance', 'bearing', 'pitch'] as const) {
      expect(start[key]).toBeCloseTo(v[key], 6);
    }
    const end = arcView(v, far, 1);
    expect(end.x).toBeCloseTo(far.x, 6);
    expect(end.distance).toBeCloseTo(far.distance, 6);
    expect(end.bearing).toBeCloseTo(350, 6);
    expect(arcView(v, far, 0.5).bearing).toBeCloseTo(355, 6); // the short way round, through north
    expect(flightSeconds(v, far)).toBeLessThanOrEqual(2.5);
    expect(flightSeconds(v, v)).toBe(1.2);
  });
});

describe('readout', () => {
  const square = [[[0, 0], [100, 0], [100, -100], [0, -100]], [[40, -40], [60, -40], [60, -60], [40, -60]]];
  const wards = wardsFrom([{ number: 84, name: 'Ward No.84', polygons: [square] }]);

  it('finds the ward under a point, honouring holes', () => {
    expect(wardAt(wards, 10, -10)?.number).toBe(84);
    expect(wardAt(wards, 50, -50)).toBeNull();
    expect(wardAt(wards, 500, -10)).toBeNull();
    expect(insidePolygon(square, 99, -1)).toBe(true);
  });

  it('names the nearest locality within reach', () => {
    const places = [
      { name: 'A', nameHi: '', x: 0, z: 0 },
      { name: 'B', nameHi: '', x: 1000, z: 0 },
    ];
    expect(nearestPlace(places, 900, 0)?.name).toBe('B');
    expect(nearestPlace(places, 9000, 0)).toBeNull();
  });
});

describe('progressive heights', () => {
  it('upsamples a coarse grid between pixel centres', async () => {
    const { upsample } = await import('./heightfield');
    // 2 x 2 coarse -> 4 x 4 fine; corners keep the coarse corner values, the middle averages.
    const fine = upsample(new Float32Array([0, 10, 20, 30]), 2, 2, 2);
    expect(fine[0]).toBe(0);
    expect(fine[3]).toBe(10);
    expect(fine[15]).toBe(30);
    expect(fine[5]).toBeCloseTo(7.5);
  });

  it('writes a tile at its place, counting tiles north from the south-west', async () => {
    const { makeHeightField, writeTile, sampleHeight } = await import('./heightfield');
    const field = makeHeightField(new Float32Array(16), 4, 4, 10, 0, 40);
    // Tile (1, 1) of 2 x 2 pixels is the north-east quarter: rows 0-1, columns 2-3.
    const at = writeTile(field, new Float32Array([5, 5, 5, 5]), 1, 1, 2);
    expect(at).toEqual({ row: 0, col: 2 });
    expect(field.data[2]).toBe(5);
    expect(field.data[0 * 4 + 1]).toBe(0);
    expect(field.max).toBe(5);
    expect(sampleHeight(field, 35, -35)).toBe(5); // north-east corner (z = -north)
  });
});
