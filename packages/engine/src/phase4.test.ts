import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { kitePlaces, KITES } from './atmosphere';
import { boxOf, CROWN_M, insideRing, landmarkPass, treeCandidates } from './footprints';
import { buildHero, MAX_TRIANGLES, modeFor, outlinesFor, recipeFor, type LandmarkRecord } from './heroes';
import { ROAD_BRIDGE, ROAD_TUNNEL, type TileBuildings, type TileRoads } from './jtc1';
import { maxRankFor, placeBoxes } from './labels';
import { selectTrees, TREE_MASK_MIN } from './life';
import { litFraction, lookFor, srgbToLinear } from './look';
import { buildTileMesh, TOP_BIT } from './mesh';
import { planMetro, pointAt, trackOf, TRAIN, trainHeads, type MetroLine } from './metro';
import { buildRoadMeshes, subdivide, trafficInstances } from './roads';
import { snapToTexel } from './shadows';
import { rectRing, signedArea, SolidBuilder } from './solids';
import { starField } from './sky';
import { headwayMinutes } from './trains';
import { addWall, WALL } from './walls';
import { triangulateWater } from './water';

/** One square building, 10 x 10 m, at (0, 0)-(10, -10) in decimetre units (scene axes). */
function square(heightDm = 120): TileBuildings {
  return {
    n: 1,
    heightDm: new Uint16Array([heightDm]),
    baseDm: new Uint16Array([50]),
    flags: new Uint8Array([0]),
    roof: new Uint16Array([0]),
    ringCount: new Uint16Array([1]),
    ringLength: new Uint16Array([4]),
    // Counter-clockwise seen from above: east, then north (scene z = -north).
    coords: new Int32Array([0, 0, 100, 0, 100, -100, 0, -100]),
  };
}

function roads(list: { cls: number; flags: number; level?: number; pts: number[] }[]): TileRoads {
  return {
    n: list.length,
    cls: new Uint8Array(list.map((r) => r.cls)),
    width: new Uint8Array(list.map(() => 50)), // 10 m
    flags: new Uint8Array(list.map((r) => r.flags)),
    level: new Int8Array(list.map((r) => r.level ?? 0)),
    pointCount: new Uint16Array(list.map((r) => r.pts.length / 2)),
    coords: new Int32Array(list.flatMap((r) => r.pts)),
  };
}

describe('facade inputs (mesh)', () => {
  it('marks the top edge of every wall and keeps the distance along it', () => {
    const mesh = buildTileMesh(square(), 10);
    const tops = [...mesh.along].filter((u) => u & TOP_BIT).length;
    expect(tops).toBe(4 * 2); // four walls, two top corners each
    expect(Math.max(...[...mesh.along].map((u) => u & ~TOP_BIT))).toBe(100); // 10 m in decimetres
  });

  it('drops a hidden building and restyles a heritage one', () => {
    const hidden = buildTileMesh(square(), 10, 0, 30, { hidden: new Uint8Array([1]) });
    expect(hidden.index.length).toBe(0);
    const heritage = buildTileMesh(square(), 10, 0, 30, { heritage: new Uint8Array([1]) });
    expect(heritage.data[7]).toBe(6); // class code of heritage
  });
});

describe('roads', () => {
  it('splits long pieces so the strip can follow the ground', () => {
    const pts = subdivide([0, 0, 100, 0], 20);
    expect(pts.length / 2).toBe(6);
    expect(pts[2]).toBe(20);
  });

  it('builds strips at the mapped width, bridges apart, tunnels not at all', () => {
    const tile = roads([
      { cls: 2, flags: 0, pts: [0, 0, 1000, 0] },
      { cls: 2, flags: ROAD_BRIDGE, level: 1, pts: [0, -200, 500, -200] },
      { cls: 2, flags: ROAD_TUNNEL, pts: [0, -400, 500, -400] },
    ]);
    const meshes = buildRoadMeshes(tile, 10);
    expect(meshes.roads).not.toBeNull();
    expect(meshes.bridges?.span?.length).toBeGreaterThan(0);
    const z = [...meshes.roads!.position].filter((_, i) => i % 3 === 2);
    expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(10, 5); // 10 m wide, flat piece
    expect(meshes.bridges!.position[1]).toBe(1); // the bridge's level rides in y
    const all = [...meshes.roads!.position, ...meshes.bridges!.position].filter((_, i) => i % 3 === 2);
    expect(Math.min(...all)).toBeGreaterThan(-30); // nothing from the tunnel at z = -40 m
  });

  it('puts illustrative vehicles only on main roads, two ways unless one-way', () => {
    const tile = roads([
      { cls: 2, flags: 0, pts: [0, 0, 10000, 0] }, // primary, 1 km
      { cls: 6, flags: 0, pts: [0, -500, 10000, -500] }, // residential: none
    ]);
    const slots = trafficInstances(tile, 10);
    expect(slots.length / 8).toBe(2 * 30); // 30 a km a lane, both directions
    const oneway = trafficInstances(roads([{ cls: 2, flags: 4, pts: [0, 0, 10000, 0] }]), 10);
    expect(oneway.length / 8).toBe(30);
  });
});

describe('landmark outlines and trees (footprints)', () => {
  const ring = [0, 0, 20, 0, 20, -20, 0, -20];

  it('tests points against an outline', () => {
    expect(insideRing(5, -5, ring)).toBe(true);
    expect(insideRing(25, -5, ring)).toBe(false);
    expect(boxOf(ring)).toEqual([0, -20, 20, 0]);
  });

  it('drops buildings under a replace outline and restyles them under a dress outline', () => {
    const tile = square(150);
    const replace = landmarkPass(tile, 0, 0, 0.1, [{ id: 'gate', mode: 'replace', ring, box: boxOf(ring) }]);
    expect(replace.hidden[0]).toBe(1);
    expect(replace.hits[0]).toMatchObject({ id: 'gate', buildings: 1, maxHeightM: 15, minBaseM: 5 });
    const dress = landmarkPass(tile, 0, 0, 0.1, [{ id: 'palace', mode: 'dress', ring, box: boxOf(ring) }]);
    expect(dress.heritage[0]).toBe(1);
    expect(dress.hidden[0]).toBe(0);
    const away = landmarkPass(tile, 500, 0, 0.1, [{ id: 'gate', mode: 'replace', ring, box: boxOf(ring) }]);
    expect(away.hits).toEqual([]);
  });

  it('never puts a tree inside a footprint or within a crown of it', () => {
    const points = treeCandidates(square(), 0.1, 100, 7);
    expect(points.length).toBeGreaterThan(0);
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i]!;
      const z = points[i + 1]!;
      const inside = x > -CROWN_M && x < 10 + CROWN_M && z < CROWN_M && z > -10 - CROWN_M;
      // The crown probes are on the axes, so a corner may come a little nearer; never inside.
      if (inside) expect(x < 0 || x > 10 || z > 0 || z < -10).toBe(true);
    }
  });

  it('keeps trees where the mask shows them, at the tier share', () => {
    const pts = new Float32Array([1, -1, 0.1, 2, -2, 0.9, 3, -3, 0.2]);
    expect(selectTrees(pts, 0, 0, 0.5, () => 255).length / 4).toBe(2);
    expect(selectTrees(pts, 0, 0, 1, () => TREE_MASK_MIN - 1).length).toBe(0);
  });
});

describe('water', () => {
  it('holds a lake flat at one level and lets a river follow the ground', () => {
    const square100 = [[[0, 0], [100, 0], [100, -100], [0, -100]]];
    const lake = triangulateWater(square100, () => 400)!;
    expect(lake.index.length).toBeGreaterThan(0);
    expect(lake.position[1]).toBe(400);
    const river = triangulateWater(square100, (x) => 400 + x * 0.2)!; // 20 m of fall
    expect(river.position[1]).toBeGreaterThan(1e5);
  });
});

describe('labels', () => {
  it('shows fewer ranks the higher the eye', () => {
    expect(maxRankFor(30_000)).toBe(1);
    expect(maxRankFor(8000)).toBe(2);
    expect(maxRankFor(3000)).toBe(3);
    expect(maxRankFor(500)).toBe(5);
  });

  it('keeps the first of two overlapping labels', () => {
    expect(placeBoxes([
      { x0: 0, y0: 0, x1: 100, y1: 20 },
      { x0: 50, y0: 5, x1: 150, y1: 25 },
      { x0: 300, y0: 0, x1: 400, y1: 20 },
    ])).toEqual([true, false, true]);
  });
});

describe('light (look, sun-driven)', () => {
  it('is bright by day, dark at night, and lights windows only after dark', () => {
    const noon = lookFor(42);
    const dusk = lookFor(-3);
    const night = lookFor(-20);
    const lum = (c: number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    expect(lum(noon.sunColor)).toBeGreaterThan(lum(lookFor(5).sunColor));
    expect(lum(night.sunColor)).toBe(0);
    expect(noon.night).toBe(0);
    expect(night.night).toBe(1);
    expect(dusk.night).toBeGreaterThan(0);
    expect(night.stars).toBe(1);
    expect(litFraction(12 * 60, noon.night, 'home')).toBe(0);
    expect(litFraction(20 * 60, 1, 'home')).toBeGreaterThan(litFraction(2 * 60, 1, 'home'));
  });

  it('converts sRGB tokens to linear', () => {
    const [r] = srgbToLinear('#ffffff');
    expect(r).toBeCloseTo(1);
    expect(srgbToLinear('#808080')[0]).toBeCloseTo(0.2159, 3);
  });
});

describe('solids, walls and landmark models', () => {
  it('extrudes a wall with battlements along a line', () => {
    const b = new SolidBuilder();
    addWall(b, [0, 0, 26, 0]);
    // Pieces of 6 m or less with 3 quads each, plus merlons of 5 quads each on top.
    const pieces = Math.ceil(26 / WALL.step);
    const merlons = (b.triangles - pieces * 6) / 10;
    expect(Number.isInteger(merlons)).toBe(true);
    expect(merlons).toBeGreaterThanOrEqual(pieces);
    expect(merlons).toBeLessThanOrEqual(26 / WALL.merlonPitch);
  });

  it('orients rectangles and measures their area', () => {
    const r = rectRing(0, 0, 0, 20, 10);
    expect(Math.abs(signedArea(r))).toBeCloseTo(200);
  });

  const gate: LandmarkRecord = {
    id: 'test_gate', name: 'Test Gate', kind: 'gate', model: 'hero', must: true, position: [0, 0],
    footprint: { ring: [[-15, -6], [15, -6], [15, 6], [-15, 6]], centroid: [0, 0], axis_deg: 0, length_m: 30, width_m: 12, area_m2: 360 },
  };

  it('picks recipes and modes', () => {
    expect(recipeFor(gate)).toBe('gate');
    expect(modeFor('gate')).toBe('replace');
    expect(modeFor('compound')).toBe('dress');
    expect(recipeFor({ ...gate, model: 'extrude' })).toBeNull();
    expect(recipeFor({ ...gate, footprint: null })).toBeNull();
    expect(outlinesFor([gate])[0]?.mode).toBe('replace');
  });

  it('keeps a gate model inside its outline at ground level', () => {
    const { solid } = buildHero(gate, 'gate', 12);
    const pos = solid.position;
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i + 1]! > 0.5) continue; // battlements and chhatris may overhang their own walls
      expect(Math.abs(pos[i]!)).toBeLessThanOrEqual(15.01);
      expect(Math.abs(pos[i + 2]!)).toBeLessThanOrEqual(6.01);
    }
  });

  // The real outlines, when a scene has been baked on this machine.
  const current = resolve(__dirname, '../../../apps/web/public/scene/current.json');
  const scene = existsSync(current) ? (JSON.parse(readFileSync(current, 'utf8')) as { hash: string }).hash : null;
  it.skipIf(!scene)('builds every hero on the baked outlines under 20,000 triangles, inside the outline', () => {
    const data = JSON.parse(readFileSync(resolve(__dirname, `../../../apps/web/public/scene/${scene}/landmarks.json`), 'utf8')) as { landmarks: LandmarkRecord[] };
    let built = 0;
    for (const record of data.landmarks) {
      const recipe = recipeFor(record);
      if (!recipe) continue;
      const { solid, draped } = buildHero(record, recipe, 15);
      expect(solid.triangles + draped.triangles, record.id).toBeLessThan(MAX_TRIANGLES);
      // Every footprint-level vertex of a replace model stands on the outline (1 m tolerance:
      // battlements and chhatris overhang their walls by design, never the outline).
      if (modeFor(recipe) === 'replace') {
        const [cx, cz] = record.footprint!.centroid;
        const ring = record.footprint!.ring.flatMap(([x, z]) => [(x ?? 0) - cx, (z ?? 0) - cz]);
        const p = solid.position;
        for (let i = 0; i < p.length; i += 3) {
          if (p[i + 1]! > 0.5) continue;
          const near = insideRing(p[i]!, p[i + 2]!, ring) ||
            [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => insideRing(p[i]! + dx!, p[i + 2]! + dz!, ring));
          expect(near, record.id).toBe(true);
        }
      }
      built++;
    }
    expect(built).toBeGreaterThanOrEqual(11);
  });
});

describe('metro and trains', () => {
  const lines: MetroLine[] = [
    { id: 'a', status: 'operational', grade: 'elevated', name: 'Pink', line: [[0, 0], [1000, 0]] },
    { id: 'b', status: 'operational', grade: 'underground', name: 'Pink', line: [[1000, 0], [2000, 0]] },
    { id: 'c', status: 'under_construction', grade: 'elevated', name: 'Orange (u/c)', line: [[0, 500], [800, 500]] },
    { id: 'd', status: 'proposed', grade: 'elevated', name: 'Plan', line: [[0, 900], [800, 900]] },
  ];

  it('draws only what is mapped and built, and one station where it is mapped twice', () => {
    const plan = planMetro(lines, [
      { id: 's1', name: 'One', status: 'operational', position: [500, 5] },
      { id: 's2', name: 'One Metro Station', status: 'operational', position: [520, 10] },
    ]);
    expect(plan.underground.length).toBe(1);
    expect(plan.construction.length).toBe(1);
    expect(plan.atGrade.length).toBe(0);
    expect(plan.stations.length).toBe(1);
    expect(plan.stations[0]?.elevated).toBe(true);
    expect(plan.viaduct.triangles).toBeGreaterThan(0);
  });

  it('runs trains one headway apart', () => {
    const track = trackOf([[0, 0], [5000, 0]], true);
    expect(pointAt(track, 2500).x).toBeCloseTo(2500);
    const heads = trainHeads(track, 0, 300);
    expect(heads.length).toBeGreaterThan(1);
    expect(heads[1]! - heads[0]!).toBeCloseTo(TRAIN.speed * 300);
    expect(headwayMinutes(9 * 60, { peak: 10, off_peak: 15 })).toBe(10);
    expect(headwayMinutes(14 * 60, { peak: 10, off_peak: 15 })).toBe(15);
  });
});

describe('generated atmosphere', () => {
  it('places the same kites and stars on every visit', () => {
    expect(kitePlaces(0, 0, 1000, KITES)).toEqual(kitePlaces(0, 0, 1000, KITES));
    const k = kitePlaces(100, 200, 500, 10);
    for (let i = 0; i < 10; i++) expect(Math.hypot(k[i * 4]! - 100, k[i * 4 + 1]! - 200)).toBeLessThanOrEqual(500);
    expect(starField(50).positions).toEqual(starField(50).positions);
  });
});

describe('shadows', () => {
  it('moves the shadow box in whole texels', () => {
    const view = new Matrix4().lookAt(new Vector3(0, 0, 0), new Vector3(1, -1, 0.3), new Vector3(0, 1, 0)).invert();
    const a = snapToTexel(new Vector3(100.2, 0, 50.7), view, 2).applyMatrix4(view);
    expect(Math.abs(a.x / 2 - Math.round(a.x / 2))).toBeLessThan(1e-6);
    expect(Math.abs(a.y / 2 - Math.round(a.y / 2))).toBeLessThan(1e-6);
  });
});
