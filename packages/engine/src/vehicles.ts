/**
 * Vehicles (docs/16 section 5): generated low-poly two-wheelers with riders, cars (hatchback or
 * SUV), auto-rickshaws, e-rickshaws, buses and light trucks, in the mix set in
 * config/realism.yaml (an assumption until a classified count is sourced). Every few hundred
 * milliseconds the nearest slots of the resident tiles, up to the tier's budget, are dealt to six
 * instanced meshes, one per type (six draws in all). They follow the main roads (slots from
 * roads.ts), thin out at night, slow down in rain, light up at night and in rain, and park along
 * the mapped bazaars (slots.ts). No number plates, no logos, no brand names. Generated.
 */

import {
  BufferAttribute,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  type DataTexture,
  type Vector3,
} from 'three';
import { FOG, HEIGHT_SAMPLER, LIGHT_UNIFORMS, type SharedLight } from './shaders';

export const VEHICLE_TYPES = ['two_wheeler', 'car', 'auto_rickshaw', 'e_rickshaw', 'bus', 'light_truck'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

/** Parts of a model, each painted differently in the shader. */
export const PART = { paint: 0, glass: 1, head: 2, tail: 3, tyre: 4, canopy: 5, cloth: 6, helmet: 7 } as const;

interface Builder {
  position: number[];
  normal: number[];
  type: number[];
  part: number[];
}

/** An axis-aligned box in vehicle space (x forward, y up, z right). */
function box(b: Builder, type: number, part: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
  const faces: [number[], number[][]][] = [
    [[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]],
    [[-1, 0, 0], [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]]],
    [[0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]],
    [[0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
    [[0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
  ];
  for (const [n, q] of faces) {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      b.position.push(...q[k]!);
      b.normal.push(...n);
      b.type.push(type);
      b.part.push(part);
    }
  }
}

function wheels(b: Builder, t: number, xs: number[], zs: number[], r: number, w: number): void {
  for (const x of xs) for (const z of zs) box(b, t, PART.tyre, x - r, x + r, 0, r * 2, z - w / 2, z + w / 2);
}

/** All six models in one geometry (attributes aType, aPart). Pure, for tests. */
export function vehicleAtlas(): Builder {
  const b: Builder = { position: [], normal: [], type: [], part: [] };
  // 0 two-wheeler with its rider (helmet on).
  box(b, 0, PART.tyre, 0.38, 0.92, 0, 0.56, -0.06, 0.06);
  box(b, 0, PART.tyre, -0.92, -0.38, 0, 0.56, -0.06, 0.06);
  box(b, 0, PART.paint, -0.75, 0.62, 0.42, 0.82, -0.2, 0.2);
  box(b, 0, PART.tyre, -0.5, 0.15, 0.82, 0.92, -0.16, 0.16);
  box(b, 0, PART.tyre, 0.55, 0.65, 0.92, 1.0, -0.34, 0.34);
  box(b, 0, PART.head, 0.7, 0.78, 0.76, 0.88, -0.08, 0.08);
  box(b, 0, PART.tail, -0.8, -0.74, 0.72, 0.8, -0.07, 0.07);
  box(b, 0, PART.cloth, -0.28, 0.12, 0.62, 0.95, -0.18, 0.18);
  box(b, 0, PART.cloth, -0.32, -0.02, 0.95, 1.48, -0.19, 0.19);
  box(b, 0, PART.cloth, -0.02, 0.55, 1.22, 1.32, 0.18, 0.28);
  box(b, 0, PART.cloth, -0.02, 0.55, 1.22, 1.32, -0.28, -0.18);
  box(b, 0, PART.helmet, -0.27, -0.03, 1.5, 1.76, -0.12, 0.12);
  // 1 car (the shader stretches some into SUVs).
  box(b, 1, PART.paint, -2, 2, 0.3, 0.95, -0.85, 0.85);
  box(b, 1, PART.glass, -1.1, 0.95, 0.95, 1.42, -0.78, 0.78);
  box(b, 1, PART.paint, -1.05, 0.85, 1.42, 1.5, -0.76, 0.76);
  wheels(b, 1, [-1.3, 1.3], [-0.8, 0.8], 0.31, 0.2);
  box(b, 1, PART.head, 1.97, 2.03, 0.66, 0.8, 0.5, 0.75);
  box(b, 1, PART.head, 1.97, 2.03, 0.66, 0.8, -0.75, -0.5);
  box(b, 1, PART.tail, -2.03, -1.97, 0.7, 0.84, 0.5, 0.78);
  box(b, 1, PART.tail, -2.03, -1.97, 0.7, 0.84, -0.78, -0.5);
  // 2 auto-rickshaw.
  box(b, 2, PART.paint, -1.25, 1.3, 0.25, 0.9, -0.65, 0.65);
  box(b, 2, PART.canopy, -1.3, 0.92, 1.68, 1.84, -0.68, 0.68);
  for (const [x, z] of [[-1.2, -0.6], [-1.2, 0.6], [0.85, -0.55], [0.85, 0.55]] as const) box(b, 2, PART.canopy, x - 0.04, x + 0.04, 0.9, 1.68, z - 0.04, z + 0.04);
  box(b, 2, PART.glass, 0.86, 0.94, 0.95, 1.6, -0.52, 0.52);
  wheels(b, 2, [1.0], [0], 0.24, 0.14);
  wheels(b, 2, [-0.9], [-0.6, 0.6], 0.24, 0.14);
  box(b, 2, PART.head, 1.3, 1.36, 0.78, 0.94, -0.09, 0.09);
  box(b, 2, PART.tail, -1.3, -1.24, 0.6, 0.72, -0.5, 0.5);
  // 3 e-rickshaw.
  box(b, 3, PART.paint, -1.4, 1.4, 0.32, 0.52, -0.55, 0.55);
  box(b, 3, PART.paint, 1.08, 1.4, 0.52, 1.18, -0.42, 0.42);
  box(b, 3, PART.canopy, -1.45, 1.22, 1.74, 1.86, -0.6, 0.6);
  for (const [x, z] of [[-1.38, -0.55], [-1.38, 0.55], [1.15, -0.5], [1.15, 0.5]] as const) box(b, 3, PART.tyre, x - 0.03, x + 0.03, 0.52, 1.74, z - 0.03, z + 0.03);
  box(b, 3, PART.tyre, -1.1, -0.2, 0.52, 1.0, -0.5, 0.5);
  wheels(b, 3, [1.15], [0], 0.22, 0.12);
  wheels(b, 3, [-1.0], [-0.52, 0.52], 0.22, 0.12);
  box(b, 3, PART.head, 1.4, 1.45, 0.95, 1.08, -0.08, 0.08);
  box(b, 3, PART.tail, -1.43, -1.38, 0.4, 0.5, -0.48, 0.48);
  // 4 city bus (generic livery).
  box(b, 4, PART.paint, -5.5, 5.5, 0.35, 3.1, -1.25, 1.25);
  box(b, 4, PART.glass, -5.2, 5.0, 1.6, 2.5, -1.28, 1.28);
  box(b, 4, PART.glass, 5.48, 5.53, 1.2, 2.8, -1.1, 1.1);
  wheels(b, 4, [-3.7, 3.7], [-1.1, 1.1], 0.5, 0.3);
  box(b, 4, PART.head, 5.5, 5.56, 0.6, 0.85, 0.75, 1.1);
  box(b, 4, PART.head, 5.5, 5.56, 0.6, 0.85, -1.1, -0.75);
  box(b, 4, PART.tail, -5.56, -5.5, 0.7, 1.0, 0.8, 1.15);
  box(b, 4, PART.tail, -5.56, -5.5, 0.7, 1.0, -1.15, -0.8);
  // 5 light truck: cab and a covered load bed.
  box(b, 5, PART.paint, 1.4, 2.5, 0.5, 2.2, -0.95, 0.95);
  box(b, 5, PART.glass, 2.46, 2.54, 1.4, 2.0, -0.85, 0.85);
  box(b, 5, PART.tyre, -2.5, 2.5, 0.45, 0.75, -0.8, 0.8);
  box(b, 5, PART.canopy, -2.5, 1.35, 0.75, 2.3, -1.0, 1.0);
  wheels(b, 5, [-1.6, 1.8], [-0.85, 0.85], 0.42, 0.26);
  box(b, 5, PART.head, 2.5, 2.56, 0.7, 0.9, 0.6, 0.9);
  box(b, 5, PART.head, 2.5, 2.56, 0.7, 0.9, -0.9, -0.6);
  box(b, 5, PART.tail, -2.56, -2.5, 0.8, 1.0, 0.7, 0.95);
  box(b, 5, PART.tail, -2.56, -2.5, 0.8, 1.0, -0.95, -0.7);
  return b;
}

const frac = (v: number) => v - Math.floor(v);

/** The type a slot shows: parked ones are two-wheelers (70%) or cars; buses and trucks keep to
 * the main roads (class 4 and above). `r` in [0, 1). Pure, for tests. */
export function vehicleTypeOf(r: number, cls: number, parked: boolean, cumulative: number[]): number {
  if (parked) return r < 0.7 ? 0 : 1;
  let t = cumulative.findIndex((c) => r < c);
  if (t < 0) t = VEHICLE_TYPES.length - 1;
  return t >= 4 && cls > 4 ? 1 : t;
}

/** Share of the moving slots on the road at a time of day (generated curve: quiet before dawn,
 * peaks late morning and evening). Pure, for tests. */
export function rushShare(minutes: number): number {
  const h = minutes / 60;
  const morning = Math.exp(-(((h - 10) / 1.8) ** 2));
  const evening = Math.exp(-(((h - 19) / 2.2) ** 2));
  return Math.min(1, Math.max(0, 0.12 + 0.55 * morning + 0.8 * evening + (h >= 7 && h <= 22 ? 0.3 : 0)));
}

/** Cumulative shares of the mix, in VEHICLE_TYPES order (normalised to 1). Pure, for tests. */
export function cumulativeMix(mix: Partial<Record<VehicleType, number>>): number[] {
  const shares = VEHICLE_TYPES.map((t) => Math.max(0, mix[t] ?? 0));
  const total = shares.reduce((s, v) => s + v, 0) || 1;
  let acc = 0;
  return shares.map((v) => (acc += v / total));
}

const vertex = /* glsl */ `
  precision highp float;
  in float aType;
  in float aPart;
  in vec4 aSeg;   // ax, az, bx, bz (scene metres)
  in vec4 aMove;  // lane offset, phase, speed m/s (0: parked), class + random
  uniform float trafficClock;
  ${HEIGHT_SAMPLER}
  out vec3 vWorld;
  out vec3 vNormal;
  flat out float vPart;
  flat out float vSeed;
  flat out float vType;

  void main() {
    float seed = fract(aMove.w);
    bool parked = aMove.z < 0.01;
    float type = aType;
    vType = type;
    vSeed = seed;
    vPart = aPart;
    vec2 a = aSeg.xy;
    vec2 b = aSeg.zw;
    if (aMove.x < 0.0) { vec2 t = a; a = b; b = t; }
    vec2 d = b - a;
    float len = max(length(d), 1.0);
    vec2 dir = d / len;
    vec2 side = vec2(-dir.y, dir.x);
    float speed = aMove.z * (type > 3.5 ? 0.85 : type > 2.5 ? 0.6 : type > 1.5 ? 0.8 : 1.0);
    float t = parked ? aMove.y : fract(aMove.y + trafficClock * speed / len);
    // Ends fade so the loop along a segment does not pop.
    float shown = parked ? 1.0 : smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
    vec3 p = position;
    // Some cars are SUVs; parked two-wheelers stand at an angle to the kerb.
    if (type > 0.5 && type < 1.5 && fract(seed * 5.3) < 0.35) p *= vec3(1.08, 1.2, 1.05);
    vec3 n = normal;
    if (parked && type < 0.5) {
      float c = cos(1.2);
      float s = sin(1.2);
      p.xz = vec2(p.x * c - p.z * s, p.x * s + p.z * c);
      n.xz = vec2(n.x * c - n.z * s, n.x * s + n.z * c);
    }
    p *= shown;
    vec2 at = a + d * t + side * abs(aMove.x);
    vec3 along = vec3(dir.x, 0.0, dir.y);
    vec3 across = vec3(side.x, 0.0, side.y);
    vec3 world = vec3(at.x, heightAt(vec2(at.x, -at.y)) + 0.3, at.y) + along * p.x + across * p.z + vec3(0.0, p.y, 0.0);
    vNormal = along * n.x + across * n.z + vec3(0.0, n.y, 0.0);
    vWorld = world;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  in vec3 vNormal;
  flat in float vPart;
  flat in float vSeed;
  flat in float vType;
  ${LIGHT_UNIFORMS}
  uniform float vehicleLights;
  ${FOG}

  vec3 pick(float k, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, vec3 f) {
    return k < 0.17 ? a : k < 0.34 ? b : k < 0.5 ? c : k < 0.67 ? d : k < 0.84 ? e : f;
  }

  void main() {
    float k = fract(vSeed * 13.7);
    vec3 paint;
    if (vType < 0.5) paint = pick(k, vec3(0.02), vec3(0.35, 0.03, 0.03), vec3(0.04, 0.08, 0.25), vec3(0.45), vec3(0.2), vec3(0.02));
    else if (vType < 1.5) paint = pick(k, vec3(0.75), vec3(0.72), vec3(0.45), vec3(0.3), vec3(0.42, 0.04, 0.03), vec3(0.03, 0.08, 0.28));
    else if (vType < 2.5) paint = vec3(0.62, 0.48, 0.02);        // auto-rickshaw yellow
    else if (vType < 3.5) paint = pick(k, vec3(0.7), vec3(0.08, 0.2, 0.5), vec3(0.7), vec3(0.1, 0.35, 0.15), vec3(0.7), vec3(0.6, 0.3, 0.05));
    else if (vType < 4.5) paint = pick(k, vec3(0.72), vec3(0.55, 0.05, 0.04), vec3(0.06, 0.18, 0.45), vec3(0.72), vec3(0.1, 0.35, 0.12), vec3(0.6, 0.28, 0.02));
    else paint = pick(k, vec3(0.6, 0.22, 0.02), vec3(0.06, 0.15, 0.45), vec3(0.62, 0.45, 0.02), vec3(0.6, 0.22, 0.02), vec3(0.45), vec3(0.06, 0.15, 0.45));
    vec3 albedo = paint;
    vec3 emit = vec3(0.0);
    if (vPart > 0.5 && vPart < 1.5) albedo = vec3(0.02, 0.025, 0.03);
    else if (vPart > 1.5 && vPart < 2.5) { albedo = vec3(0.6); emit = vec3(1.0, 0.92, 0.75) * vehicleLights * 3.0; }
    else if (vPart > 2.5 && vPart < 3.5) { albedo = vec3(0.3, 0.02, 0.02); emit = vec3(1.0, 0.05, 0.02) * (0.15 + vehicleLights * 1.4); }
    else if (vPart > 3.5 && vPart < 4.5) albedo = vec3(0.015);
    else if (vPart > 4.5 && vPart < 5.5) albedo = vType > 4.5 ? vec3(0.32, 0.26, 0.15) : vType > 2.5 ? vec3(0.06, 0.12, 0.3) : vec3(0.01);
    else if (vPart > 5.5 && vPart < 6.5) albedo = pick(fract(vSeed * 29.0), vec3(0.6), vec3(0.06, 0.1, 0.3), vec3(0.4, 0.05, 0.05), vec3(0.35, 0.3, 0.2), vec3(0.1), vec3(0.5, 0.35, 0.1));
    else if (vPart > 6.5) albedo = pick(fract(vSeed * 41.0), vec3(0.02), vec3(0.6), vec3(0.4, 0.04, 0.03), vec3(0.04, 0.07, 0.3), vec3(0.6, 0.5, 0.02), vec3(0.02));
    albedo *= mix(1.0, 0.85, wetness);
    vec3 n = normalize(vNormal);
    vec3 colour = albedo * (sunColor * max(dot(n, sunDir), 0.0) + mix(groundAmbient, skyAmbient, 0.5 + 0.5 * n.y)) + emit;
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Slots of the resident tiles, absolute scene metres, by tile id. */
type SlotSet = Map<number, Float32Array>;

const REACH_M = 3000;
/** Largest share of the budget given to parked vehicles. */
export const PARKED_SHARE = 0.3;
const RESELECT_MS = 400;
const RESELECT_MOVE_M = 25;

export class Vehicles {
  readonly material: ShaderMaterial;
  readonly meshes: Mesh[] = [];
  private readonly tiles: SlotSet = new Map();
  private readonly cumulative: number[];
  private readonly seg: Float32Array[] = [];
  private readonly move: Float32Array[] = [];
  private last = { x: Infinity, z: Infinity, at: -Infinity, budget: -1, rushBand: -1, dirty: true };
  /** Instances drawn per type after the last selection (for the probe). */
  readonly counts = VEHICLE_TYPES.map(() => 0);
  parkedShown = 0;

  constructor(
    light: SharedLight,
    heightUniforms: { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } },
    clocks: { trafficClock: { value: number }; vehicleLights: { value: number } },
    mix: Partial<Record<VehicleType, number>>,
    private readonly capacity: number,
  ) {
    this.cumulative = cumulativeMix(mix);
    this.material = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { ...light, ...heightUniforms, ...clocks },
      side: DoubleSide,
    });
    const b = vehicleAtlas();
    for (const [type] of VEHICLE_TYPES.entries()) {
      const pos: number[] = [];
      const nor: number[] = [];
      const part: number[] = [];
      for (let v = 0; v < b.type.length; v++) {
        if (b.type[v] !== type) continue;
        pos.push(b.position[v * 3]!, b.position[v * 3 + 1]!, b.position[v * 3 + 2]!);
        nor.push(b.normal[v * 3]!, b.normal[v * 3 + 1]!, b.normal[v * 3 + 2]!);
        part.push(b.part[v]!);
      }
      const g = new InstancedBufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
      g.setAttribute('aType', new BufferAttribute(new Float32Array(part.length).fill(type), 1));
      g.setAttribute('aPart', new BufferAttribute(new Float32Array(part), 1));
      const seg = new Float32Array(capacity * 4);
      const move = new Float32Array(capacity * 4);
      g.setAttribute('aSeg', new InstancedBufferAttribute(seg, 4).setUsage(DynamicDrawUsage));
      g.setAttribute('aMove', new InstancedBufferAttribute(move, 4).setUsage(DynamicDrawUsage));
      g.instanceCount = 0;
      this.seg.push(seg);
      this.move.push(move);
      const mesh = new Mesh(g, this.material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.userData.kind = 'vehicles';
      this.meshes.push(mesh);
    }
  }

  /** A tile's slots (tile-local, from the worker), placed at its south-west corner. */
  addTile(id: number, slots: Float32Array, originX: number, originZ: number): void {
    const out = slots.slice();
    for (let i = 0; i < out.length; i += 8) {
      out[i] = out[i]! + originX;
      out[i + 1] = out[i + 1]! + originZ;
      out[i + 2] = out[i + 2]! + originX;
      out[i + 3] = out[i + 3]! + originZ;
    }
    this.tiles.set(id, out);
    this.last.dirty = true;
  }

  removeTile(id: number): void {
    if (this.tiles.delete(id)) this.last.dirty = true;
  }

  get slotCount(): number {
    let n = 0;
    for (const s of this.tiles.values()) n += s.length / 8;
    return n;
  }

  /** Deal the nearest shown slots, up to `budget`, to the six meshes. Cheap when nothing moved. */
  update(x: number, z: number, budget: number, minutes: number, now: number): void {
    const cap = Math.min(budget, this.capacity);
    const rush = rushShare(minutes);
    const band = Math.round(rush * 50);
    const l = this.last;
    const moved = Math.hypot(x - l.x, z - l.z) > RESELECT_MOVE_M;
    if (!l.dirty && cap === l.budget && band === l.rushBand && !(moved && now - l.at > RESELECT_MS)) return;
    Object.assign(this.last, { x, z, at: now, budget: cap, rushBand: band, dirty: false });
    const picked: { d: number; s: Float32Array; i: number }[] = [];
    if (cap > 0) {
      for (const s of this.tiles.values()) {
        for (let i = 0; i < s.length; i += 8) {
          const d = Math.hypot((s[i]! + s[i + 2]!) / 2 - x, (s[i + 1]! + s[i + 3]!) / 2 - z);
          if (d > REACH_M) continue;
          const seed = frac(s[i + 7]!);
          if (s[i + 6]! > 0 && frac(seed * 3.7) > rush) continue;
          picked.push({ d, s, i });
        }
      }
      picked.sort((a, b) => a.d - b.d);
    }
    this.counts.fill(0);
    this.parkedShown = 0;
    // Parked vehicles take at most PARKED_SHARE of the budget, so the streets keep moving.
    const parkedCap = Math.round(cap * PARKED_SHARE);
    const moving = picked.filter((p) => p.s[p.i + 6]! > 0);
    const parkedList = picked.filter((p) => p.s[p.i + 6]! <= 0).slice(0, parkedCap);
    const chosen = [...parkedList, ...moving.slice(0, cap - parkedList.length)];
    for (const { s, i } of chosen) {
      const parked = s[i + 6]! <= 0;
      const type = vehicleTypeOf(frac(frac(s[i + 7]!) * 7.31), Math.floor(s[i + 7]!), parked, this.cumulative);
      const k = this.counts[type]!++;
      this.seg[type]!.set([s[i]!, s[i + 1]!, s[i + 2]!, s[i + 3]!], k * 4);
      this.move[type]!.set([s[i + 4]!, s[i + 5]!, s[i + 6]!, s[i + 7]!], k * 4);
      if (parked) this.parkedShown++;
    }
    for (const [type, mesh] of this.meshes.entries()) {
      const g = mesh.geometry as InstancedBufferGeometry;
      g.instanceCount = this.counts[type]!;
      for (const name of ['aSeg', 'aMove']) {
        const attr = g.getAttribute(name) as InstancedBufferAttribute;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, Math.max(4, this.counts[type]! * 4));
        attr.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.geometry.dispose();
    this.material.dispose();
  }
}
