import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FootprintIndex } from './footprints';
import type { TileBuildings, TileRoads } from './jtc1';
import { reversed, runDistance, stopsOn, trackOf, TRAIN, trainRun } from './metro';
import { bakeAnimation, BODY, CLIPS, densityAt, figureGeometry, FRAMES, poseAt, VARIANTS } from './people';
import { parkedSlots, peopleSlots } from './slots';
import { alongStreet, bearingOf, bearingVector, buildStreetGraph, nearestNode, stepAlong, STEP_MIN_M } from './street';
import { cumulativeMix, PART, rushShare, vehicleAtlas, vehicleTypeOf, VEHICLE_TYPES } from './vehicles';

const realism = readFileSync(resolve(__dirname, '../../../config/realism.yaml'), 'utf8');

describe('vehicles (docs/16 section 5)', () => {
  it('builds six generated models with lights and no plate part', () => {
    const atlas = vehicleAtlas();
    expect(new Set(atlas.type)).toEqual(new Set([0, 1, 2, 3, 4, 5]));
    for (let t = 0; t < VEHICLE_TYPES.length; t++) {
      const parts = new Set(atlas.part.filter((_, i) => atlas.type[i] === t));
      expect(parts.has(PART.head), VEHICLE_TYPES[t]).toBe(true);
      expect(parts.has(PART.tail), VEHICLE_TYPES[t]).toBe(true);
    }
    expect(Object.keys(PART).some((k) => /plate|logo|brand/i.test(k))).toBe(false);
  });

  it('deals types in the configured mix', () => {
    const mix = { two_wheeler: 0.55, car: 0.22, auto_rickshaw: 0.08, e_rickshaw: 0.06, bus: 0.03, light_truck: 0.06 };
    for (const [k, v] of Object.entries(mix)) expect(realism).toMatch(new RegExp(`${k}:\\s*${v}`));
    const c = cumulativeMix(mix);
    expect(c[5]).toBeCloseTo(1);
    const counts = new Array(6).fill(0);
    const n = 20_000;
    for (let i = 0; i < n; i++) counts[vehicleTypeOf((i + 0.5) / n, 2, false, c)]++;
    VEHICLE_TYPES.forEach((t, i) => expect(counts[i] / n).toBeCloseTo(mix[t], 2));
  });

  it('keeps buses and trucks to the main roads and parks only two-wheelers and cars', () => {
    const c = cumulativeMix({ bus: 1 });
    expect(vehicleTypeOf(0.5, 2, false, c)).toBe(4);
    expect(vehicleTypeOf(0.5, 7, false, c)).toBe(1);
    expect(vehicleTypeOf(0.2, 7, true, c)).toBe(0);
    expect(vehicleTypeOf(0.9, 7, true, c)).toBe(1);
  });

  it('thins the traffic before dawn and peaks in the evening', () => {
    expect(rushShare(4 * 60)).toBeLessThan(0.2);
    expect(rushShare(19 * 60)).toBeGreaterThan(0.9);
  });
});

// One tile: a 200 m street along x at z = -100 and a building on its north side.
const roads: TileRoads = {
  n: 1, cls: new Uint8Array([5]), width: new Uint8Array([40]), flags: new Uint8Array([0]), level: new Int8Array([0]),
  pointCount: new Uint16Array([2]), coords: new Int32Array([0, -1000, 2000, -1000]),
};
const tile: TileBuildings = {
  n: 1, heightDm: new Uint16Array([100]), baseDm: new Uint16Array([0]), flags: new Uint8Array([0]), roof: new Uint16Array([0]),
  ringCount: new Uint16Array([1]), ringLength: new Uint16Array([4]),
  // x 50..150, z -110..-104 (covers the street's south pavement, 4.5..5 m off the centre line).
  coords: new Int32Array([500, -1040, 1500, -1040, 1500, -1100, 500, -1100]),
};

describe('slots (docs/16 sections 4 and 5)', () => {
  const ctx = { bazaars: [100, -100], stations: [] };

  it('parks along both kerbs of streets near a mapped bazaar, and nowhere else', () => {
    const parked = parkedSlots(roads, 0.1, 0, 0, ctx, 1);
    expect(parked.length / 8).toBeGreaterThan(20);
    for (let i = 0; i < parked.length; i += 8) expect(parked[i + 6]).toBe(0);
    expect(new Set([...parked].filter((_, i) => i % 8 === 4).map(Math.sign))).toEqual(new Set([1, -1]));
    expect(parkedSlots(roads, 0.1, 0, 0, { bazaars: [5000, 5000], stations: [] }, 1).length).toBe(0);
  });

  it('never puts a person inside a footprint', () => {
    const index = new FootprintIndex(tile, 0.1, 250);
    expect(index.contains(100, -107)).toBe(true);
    expect(index.contains(100, -95)).toBe(false);
    const people = peopleSlots(roads, 0.1, 0, 0, ctx, index, [1, 1.4], 3);
    expect(people.length).toBeGreaterThan(0);
    for (let i = 0; i < people.length; i += 8) {
      const [ax, az, bx, bz, off, phase, speed] = [...people.subarray(i, i + 7)] as number[];
      const len = Math.hypot(bx! - ax!, bz! - az!);
      const nx = (bz! - az!) / len;
      const nz = -(bx! - ax!) / len;
      for (const t of speed! > 0 ? [0, 0.5, 1] : [phase!]) {
        expect(index.contains(ax! + (bx! - ax!) * t + nx * off!, az! + (bz! - az!) * t + nz * off!)).toBe(false);
      }
    }
    const walkers = [...people].filter((_, i) => i % 8 === 6).filter((v) => v > 0);
    for (const v of walkers) expect(v).toBeGreaterThanOrEqual(1);
  });
});

describe('people (docs/16 section 4)', () => {
  const g = figureGeometry();

  it('stays near the triangle budget and has eight variants', () => {
    expect(g.position.length / 9).toBeLessThanOrEqual(420);
    expect(VARIANTS.length).toBe(8);
    expect(realism).toMatch(/variants:\s*8/);
    expect(new Set(g.part)).toContain(BODY.umbrella);
  });

  it('bakes walk, idle and sit into the animation texture', () => {
    const baked = bakeAnimation(g);
    expect(baked.width).toBe(g.bone.length);
    expect(baked.height).toBe(FRAMES * 2);
    // A foot moves between walk frames; nothing moves in the single sitting frame's ledge.
    const foot = g.part.findIndex((p) => p === BODY.shoes);
    const at = (row: number, v: number) => baked.data[(row * baked.width + v) * 4]!;
    expect(Math.abs(at(CLIPS.walk.start, foot) - at(CLIPS.walk.start + 8, foot))).toBeGreaterThan(0.1);
    const ledge = g.part.findIndex((p) => p === BODY.ledge);
    expect(at(CLIPS.sit.start, ledge)).toBeCloseTo(g.position[ledge * 3]!);
  });

  it('lowers the hips to sit and raises the arm for an umbrella', () => {
    expect(poseAt('sit', 0).lift).toBeLessThan(-0.3);
    expect(poseAt('walk_umbrella', 0.3).angles.forearm_r).toBeGreaterThan(1);
  });

  it('reads the density for an hour from the curve, across midnight', () => {
    const bazaar = { 8: 0.2, 11: 0.6, 19: 1.0, 22: 0.4 };
    expect(densityAt(bazaar, 19)).toBeCloseTo(1);
    expect(densityAt(bazaar, 9.5)).toBeCloseTo(0.4);
    expect(densityAt(bazaar, 2)).toBeGreaterThan(0.2);
    expect(densityAt(bazaar, 2)).toBeLessThan(0.4);
  });
});

describe('metro trains dwell at stations (docs/16 section 6)', () => {
  const track = trackOf([[0, 0], [3000, 0]], true);

  it('stands for the dwell time with its middle at each station', () => {
    const run = trainRun(track.length, stopsOn(track, [{ x: 1000, z: 20 }, { x: 2200, z: -10 }]), 30);
    const stands = run.filter((p) => !p.L);
    expect(stands.map((p) => p.t1 - p.t0)).toEqual([30, 30]);
    const half = (TRAIN.cars * (TRAIN.carLength + TRAIN.gap)) / 2;
    expect(stands[0]!.s0 - half).toBeCloseTo(1000);
    const mid = (stands[0]!.t0 + stands[0]!.t1) / 2;
    expect(runDistance(run, mid)).toBeCloseTo(stands[0]!.s0);
    // Slower near the station than between stations.
    const before = runDistance(run, stands[0]!.t0 - 1)!;
    const cruise = runDistance(run, run[0]!.t1 / 2 + 1)! - runDistance(run, run[0]!.t1 / 2)!;
    expect(stands[0]!.s0 - before).toBeLessThan(cruise);
  });

  it('ignores stations far from the track and runs both ways', () => {
    expect(stopsOn(track, [{ x: 1000, z: 500 }])).toEqual([]);
    expect(reversed(track).points.slice(0, 2)).toEqual([3000, 0]);
  });
});

describe('look-around (docs/16 section 7)', () => {
  // A cross: a west-east and a north-south street sharing the junction point at the origin (as
  // mapped streets do).
  const g = buildStreetGraph([[-100, 0, 0, 0, 100, 0], [0, -100, 0, 0, 0, 100]]);

  it('turns bearings into scene directions (x east, z south)', () => {
    expect(bearingVector(90)[0]).toBeCloseTo(1);
    expect(bearingVector(0)[1]).toBeCloseTo(-1);
    expect(bearingOf(0, -1)).toBeCloseTo(0);
    expect(bearingOf(1, 0)).toBeCloseTo(90);
  });

  it('joins lines at a junction and steps along the street faced', () => {
    const start = nearestNode(g, -40, 1)!;
    expect(start.d).toBeLessThan(12);
    const east = stepAlong(g, start.node, 90)!;
    expect(g.x[east]! - g.x[start.node]!).toBeGreaterThanOrEqual(STEP_MIN_M - 0.01);
    expect(stepAlong(g, start.node, 0)).toBeNull(); // no street goes north from here
    const centre = nearestNode(g, 0, 0)!;
    expect(g.links[centre.node]!.length).toBe(4);
    const north = stepAlong(g, centre.node, 0)!;
    expect(g.z[north]!).toBeLessThan(0);
  });

  it('faces along the street nearest the map heading on arrival', () => {
    const start = nearestNode(g, -40, 1)!.node;
    expect(alongStreet(g, start, 350)).toBeCloseTo(270);
    expect(alongStreet(g, start, 60)).toBeCloseTo(90);
  });

  it('takes five steps down a street', () => {
    let at = nearestNode(g, -100, 0)!.node;
    for (let i = 0; i < 5; i++) at = stepAlong(g, at, 90) ?? at;
    expect(g.x[at]!).toBeGreaterThan(-100 + 5 * STEP_MIN_M - 1);
  });
});
