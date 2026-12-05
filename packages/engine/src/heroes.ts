/**
 * Hero landmarks (docs/05 section 13, J-04): low-poly models built in code on each landmark's
 * mapped outline from landmarks.json, under 20,000 triangles each. No Blender server was used;
 * the shapes are generated from the outline at load time, so a re-bake moves them with the map.
 *
 * Two kinds:
 * - `replace`: the model stands on the outline and the extruded buildings under it are dropped
 *   (gates, Hawa Mahal, Jal Mahal, Albert Hall, Birla Mandir, the stadium).
 * - `dress`: a palace or fort compound keeps its real buildings, drawn with the heritage facade,
 *   and gains a battlemented wall along the outline (City Palace, Jantar Mantar, Amer Fort).
 * A landmark with no mapped outline gets no model (About lists them).
 *
 * Heights: the tallest building the height ladder put on the outline (footprints.ts), never a
 * typed-in figure; a model with no building under it uses a drawing default listed in About as
 * generated. Every shape here is generated.
 */

import { Group, type Mesh, type ShaderMaterial } from 'three';
import type { LandmarkHit, LandmarkMode, LandmarkOutline } from './footprints';
import { boxOf, insideRing } from './footprints';
import { JAIPUR_PINK } from './look';
import { PATTERN, rectRing, signedArea, SolidBuilder, solidMesh } from './solids';
import { PICK_LAYER } from './pick';
import { CASTER_LAYER } from './shadows';
import { addWall } from './walls';

export const MAX_TRIANGLES = 20_000;

export interface LandmarkRecord {
  id: string;
  name: string;
  kind: string;
  model: string;
  must: boolean;
  position: [number, number] | null;
  footprint?: {
    ring: number[][];
    centroid: [number, number];
    axis_deg: number;
    length_m: number;
    width_m: number;
    area_m2: number;
  } | null;
}

type Recipe = 'gate' | 'hawa' | 'waterPalace' | 'museum' | 'temple' | 'stadium' | 'compound';

/** Which recipe each hero uses, by id, then by kind. */
export function recipeFor(record: LandmarkRecord): Recipe | null {
  if (record.model !== 'hero' || !record.footprint) return null;
  const byId: Record<string, Recipe> = {
    hawa_mahal: 'hawa',
    jal_mahal: 'waterPalace',
    albert_hall: 'museum',
    birla_mandir: 'temple',
    sms_stadium: 'stadium',
    city_palace: 'compound',
    jantar_mantar: 'compound',
    amer_fort: 'compound',
  };
  if (byId[record.id]) return byId[record.id]!;
  if (record.kind === 'gate') return 'gate';
  if (record.kind === 'fort') return 'compound';
  return 'compound';
}

export function modeFor(recipe: Recipe): LandmarkMode {
  return recipe === 'compound' ? 'dress' : 'replace';
}

/** Outlines for the worker pass. */
export function outlinesFor(records: LandmarkRecord[]): LandmarkOutline[] {
  const out: LandmarkOutline[] = [];
  for (const r of records) {
    const recipe = recipeFor(r);
    if (!recipe || !r.footprint) continue;
    const ring = r.footprint.ring.flatMap(([x, z]) => [x ?? 0, z ?? 0]);
    out.push({ id: r.id, mode: modeFor(recipe), ring, box: boxOf(ring) });
  }
  return out;
}

/** Drawing defaults (metres) when no building stands on the outline: generated, not measured. */
const DEFAULT_HEIGHT: Record<Recipe, number> = { gate: 12, hawa: 15, waterPalace: 12, museum: 16, temple: 20, stadium: 22, compound: 8 };

/** A ring scaled toward its centroid by `k` (0 to 1): stays inside a star-shaped outline. */
function shrink(ring: number[], k: number): number[] {
  return ring.map((v) => v * k);
}

function allInside(points: number[], ring: number[]): boolean {
  for (let i = 0; i < points.length; i += 2) if (!insideRing(points[i]!, points[i + 1]!, ring)) return false;
  return true;
}

/** The largest rectangle on the outline's axis, scaled down until all its corners are inside. */
function fitRect(ring: number[], angle: number, length: number, width: number): number[] {
  for (let k = 0.95; k > 0.2; k -= 0.05) {
    const rect = rectRing(0, 0, angle, length * k, width * k);
    if (allInside(rect, ring)) return rect;
  }
  return rectRing(0, 0, angle, length * 0.2, width * 0.2);
}

function crenellate(b: SolidBuilder, ring: number[], y: number): void {
  const n = ring.length / 2;
  const pitch = 2.4;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[i * 2]!;
    const az = ring[i * 2 + 1]!;
    const bx = ring[j * 2]!;
    const bz = ring[j * 2 + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    const angle = Math.atan2(bz - az, bx - ax);
    for (let t = pitch / 2; t < len; t += pitch) {
      b.box(ax + ((bx - ax) * t) / len, az + ((bz - az) * t) / len, angle, 1.1, 0.9, y, y + 1.2);
    }
  }
}

function corners(rect: number[]): [[number, number], [number, number], [number, number], [number, number]] {
  const at = (i: number): [number, number] => [rect[i * 2]!, rect[i * 2 + 1]!];
  return [at(0), at(1), at(2), at(3)];
}

/** Build one hero, geometry relative to its centroid and base. Returns the builders. */
export function buildHero(record: LandmarkRecord, recipe: Recipe, heightM: number): { solid: SolidBuilder; draped: SolidBuilder } {
  const fp = record.footprint!;
  const [cx, cz] = fp.centroid;
  let ring = fp.ring.flatMap(([x, z]) => [(x ?? 0) - cx, (z ?? 0) - cz]);
  if (signedArea(ring) > 0) {
    // Keep one orientation (counter-clockwise seen from above) for the prism walls.
    const pts: number[] = [];
    for (let i = ring.length / 2 - 1; i >= 0; i--) pts.push(ring[i * 2]!, ring[i * 2 + 1]!);
    ring = pts;
  }
  // axis_deg is counter-clockwise from east on the grid (build_landmarks.py); scene z = -north.
  const angle = (-fp.axis_deg * Math.PI) / 180;
  const H = Math.max(heightM, 4);
  const b = new SolidBuilder();
  const draped = new SolidBuilder();
  const pink = JAIPUR_PINK;
  switch (recipe) {
    case 'gate': {
      const rect = fitRect(ring, angle, fp.length_m, fp.width_m);
      const [p0, p1, , p3] = corners(rect);
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const wid = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
      const along = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      const ux = Math.cos(along);
      const uz = Math.sin(along);
      const colour = record.id === 'patrika_gate' ? '#d9a95a' : pink;
      const pier = len * 0.32;
      const arch = Math.min(H * 0.55, H - 3);
      for (const s of [-1, 1]) {
        b.paint(colour, PATTERN.arches).box(ux * s * (len / 2 - pier / 2), uz * s * (len / 2 - pier / 2), along, pier, wid, -3, H);
      }
      b.paint(colour, PATTERN.jharokha).box(0, 0, along, len - pier * 2, wid, arch, H);
      b.paint('#f2e6d8').box(0, 0, along, len - pier * 2, wid * 1.02, arch - 0.6, arch);
      b.paint(colour);
      crenellate(b, rectRing(0, 0, along, len * 0.98, wid * 0.98), H);
      for (const s of [-1, 1]) b.paint('#f0e2cf').chhatri(ux * s * (len / 2 - pier / 2), H, uz * s * (len / 2 - pier / 2), Math.min(pier, wid) * 0.7);
      break;
    }
    case 'hawa': {
      // Stepped storeys rising to a crown of small domed windows (generated).
      b.paint('#dca08b', PATTERN.jharokha).prism(ring, -4, H * 0.45);
      let k = 1;
      let y = H * 0.45;
      for (const step of [0.86, 0.72, 0.58]) {
        const r = shrink(ring, step);
        b.paint('#dfa792', PATTERN.jharokha).prism(r, y, y + H * 0.18);
        y += H * 0.18;
        k = step;
      }
      const top = shrink(ring, k);
      b.paint('#e8c9b8');
      for (let i = 0; i < top.length / 2; i++) b.chhatri(top[i * 2]!, y, top[i * 2 + 1]!, 2.4);
      crenellate(b.paint('#dfa792'), shrink(ring, 0.995), H * 0.45);
      break;
    }
    case 'waterPalace': {
      b.paint('#d8b98e', PATTERN.arches).prism(ring, -6, H);
      crenellate(b.paint('#d8b98e'), shrink(ring, 0.98), H);
      const rect = fitRect(ring, angle, fp.length_m, fp.width_m);
      for (const [x, z] of corners(rect)) b.paint('#efe2cc').chhatri(x * 0.92, H, z * 0.92, 5);
      break;
    }
    case 'museum': {
      b.paint('#d8b594', PATTERN.arches).prism(ring, -3, H * 0.6);
      crenellate(b.paint('#d8b594'), shrink(ring, 0.98), H * 0.6);
      const core = shrink(ring, 0.35);
      b.paint('#d8b594', PATTERN.arches).prism(core, H * 0.6, H * 0.9);
      b.paint('#efe2cc').dome(0, H * 0.9, 0, Math.min(fp.length_m, fp.width_m) * 0.12, 14, 1.1, 0.4);
      const rect = fitRect(ring, angle, fp.length_m, fp.width_m);
      for (const [x, z] of corners(rect)) b.paint('#efe2cc').chhatri(x * 0.85, H * 0.6, z * 0.85, 4);
      break;
    }
    case 'temple': {
      b.paint('#ece6dc', PATTERN.arches).prism(ring, -3, H * 0.3);
      const body = shrink(ring, 0.7);
      b.paint('#f3efe8', PATTERN.arches).prism(body, H * 0.3, H * 0.55);
      // Three towers (shikharas): tapered tiers and a finial, the middle one tallest.
      const rect = fitRect(body, angle, fp.length_m * 0.7, fp.width_m * 0.7);
      const [q0, q1] = corners(rect);
      const ux = (q1[0] - q0[0]) / 2;
      const uz = (q1[1] - q0[1]) / 2;
      const base = Math.min(fp.length_m, fp.width_m) * 0.22;
      for (const [s, scale] of [[0, 1], [-0.6, 0.65], [0.6, 0.65]] as const) {
        let r = base * scale;
        let y = H * 0.55;
        const top = H * 0.55 + (H * 0.45) * scale;
        const x = ux * s;
        const z = uz * s;
        for (let t = 0; t < 4; t++) {
          const next = y + (top - H * 0.55) / 4;
          b.paint('#f6f3ee').box(x, z, angle, r * 2, r * 2, y, next);
          r *= 0.8;
          y = next;
        }
        b.cone(x, y, z, r * 1.1, r * 1.6, 8);
      }
      break;
    }
    case 'stadium': {
      // Stands slope from the outer wall down to the field (generated).
      const inner = shrink(ring, 0.7);
      b.paint('#c8c2b8', PATTERN.windows).prism(ring, -3, H, false);
      const n = ring.length / 2;
      b.paint('#9fa4ab');
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        b.quad([inner[i * 2]!, 3, inner[i * 2 + 1]!], [inner[j * 2]!, 3, inner[j * 2 + 1]!], [ring[j * 2]!, H, ring[j * 2 + 1]!], [ring[i * 2]!, H, ring[i * 2 + 1]!]);
      }
      b.paint('#c8c2b8').prism(inner, -3, 3, false);
      b.paint('#5f8f4a').cap(inner, 0.3, true);
      const rect = fitRect(ring, angle, fp.length_m, fp.width_m);
      for (const [x, z] of corners(rect)) {
        b.paint('#bdbdbd').box(x * 0.9, z * 0.9, 0, 1.6, 1.6, H, H + 22);
        b.paint('#f4f1e8').box(x * 0.9, z * 0.9, angle, 6, 1.2, H + 20, H + 24);
      }
      break;
    }
    case 'compound': {
      // A battlemented wall on the compound outline, draped so it follows the ground.
      const wall = shrink(ring, 0.995).map((v, i) => v + (i % 2 === 0 ? cx : cz));
      draped.paint('#c09a7e');
      addWall(draped, [...wall, wall[0]!, wall[1]!]);
      break;
    }
  }
  return { solid: b, draped };
}

interface Hero {
  record: LandmarkRecord;
  recipe: Recipe;
  built: boolean;
}

/**
 * Keeps the hero list, collects building heights from the worker, and builds each model once its
 * tile is on screen. `baseAt` returns the ground height (metres) under an outline.
 */
export class Heroes {
  readonly group = new Group();
  private readonly heroes = new Map<string, Hero>();
  private readonly hits = new Map<string, LandmarkHit>();
  readonly meshes: Mesh[] = [];
  /** The height ladder's largest default (manifest.buildings.default_height_m): a building no
   * taller than this carries a default, not a measurement. */
  ladderDefaultMaxM = 6.4;
  /** Called when a model is added (shadows render again). */
  onBuilt: (() => void) | null = null;

  constructor(
    records: LandmarkRecord[],
    private readonly solid: ShaderMaterial,
    private readonly draped: ShaderMaterial,
    private readonly baseAt: (ring: number[][]) => number,
    private readonly zmin: number,
  ) {
    for (const record of records) {
      const recipe = recipeFor(record);
      if (recipe) this.heroes.set(record.id, { record, recipe, built: false });
    }
  }

  get outlines(): LandmarkOutline[] {
    return outlinesFor([...this.heroes.values()].map((h) => h.record));
  }

  addHits(hits: LandmarkHit[]): void {
    for (const h of hits) {
      const old = this.hits.get(h.id);
      this.hits.set(h.id, old ? { ...h, maxHeightM: Math.max(old.maxHeightM, h.maxHeightM), minBaseM: Math.min(old.minBaseM, h.minBaseM), buildings: old.buildings + h.buildings } : h);
    }
  }

  /** Build every hero whose outline lies within `radius` of (x, z) and whose ground is ready. */
  update(x: number, z: number, radius: number, ready: (hx: number, hz: number) => boolean): void {
    for (const hero of this.heroes.values()) {
      if (hero.built || !hero.record.footprint) continue;
      const [hx, hz] = hero.record.footprint.centroid;
      if (Math.hypot(hx - x, hz - z) > radius || !ready(hx, hz)) continue;
      // A 'replace' hero waits for its buildings to be found, so model and drop happen together.
      if (modeFor(hero.recipe) === 'replace' && !this.hits.has(hero.record.id) && Math.hypot(hx - x, hz - z) > radius * 0.5) continue;
      hero.built = true;
      this.onBuilt?.();
      const hit = this.hits.get(hero.record.id);
      // A tallest height no greater than the ladder's own default is not a measurement: the
      // model then uses its drawing height instead.
      const measured = hit && hit.maxHeightM > this.ladderDefaultMaxM + 0.05 ? hit.maxHeightM : 0;
      const height = measured || DEFAULT_HEIGHT[hero.recipe];
      const base = hit && Number.isFinite(hit.minBaseM) ? this.zmin + hit.minBaseM : this.baseAt(hero.record.footprint.ring);
      const { solid, draped } = buildHero(hero.record, hero.recipe, height);
      if (solid.triangles) {
        const mesh = solidMesh(solid, this.solid, false);
        mesh.position.set(hx, base, hz);
        mesh.updateMatrix();
        mesh.layers.enable(CASTER_LAYER);
        mesh.layers.enable(PICK_LAYER);
        mesh.userData.kind = 'landmark';
        mesh.name = hero.record.id;
        this.meshes.push(mesh);
        this.group.add(mesh);
      }
      if (draped.triangles) {
        const mesh = solidMesh(draped, this.draped, true);
        mesh.name = `${hero.record.id}:wall`;
        this.meshes.push(mesh);
        this.group.add(mesh);
      }
    }
  }

  /** Triangles per built model, for the acceptance check. */
  triangleCounts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const m of this.meshes) out[m.name] = (m.geometry.getAttribute('position').count / 3) | 0;
    return out;
  }

  dispose(): void {
    for (const m of this.meshes) m.geometry.dispose();
  }
}
