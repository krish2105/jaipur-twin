/**
 * People (docs/16 section 4): generic generated figures, never real individuals. Eight variants
 * (three ways of dressing, adult and child heights) from one low-poly figure; walk, idle and sit
 * cycles baked into a vertex-animation texture once at start (no skeleton at runtime); umbrellas
 * in rain on a share of them; fewer outdoors in rain. Near the camera (lod_m.mesh) they are meshes,
 * further out (lod_m.impostor) camera-facing impostors, beyond that nothing. Where they stand comes
 * from slots.ts (pavements of the mapped roads, never inside a footprint); how many are out comes
 * from the hour-by-hour curves of config/realism.yaml per place type. No logos, slogans, religious
 * or caste markers. Generated, and listed as such in About.
 */

import {
  BufferAttribute,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  NearestFilter,
  RGBAFormat,
  ShaderMaterial,
  Vector3,
} from 'three';
import { FOG, HEIGHT_SAMPLER, LIGHT_UNIFORMS, type SharedLight } from './shaders';
import { PLACE_TYPES } from './slots';

export interface PeopleConfig {
  variants: number;
  budgets_by_tier: Record<string, number>;
  lod_m: { mesh: number; impostor: number };
  walk_speed_m_s: [number, number];
  explore_density: Record<string, Record<string, number>>;
}

/** Colour parts of the figure. */
export const BODY = { skin: 0, hair: 1, top: 2, bottom: 3, shoes: 4, umbrella: 5, ledge: 6, dress: 7 } as const;

// Bones: pivot (y, x) in figure space (x forward, y up, z right) and parent.
const BONES = [
  { name: 'root', parent: -1, pivot: [0, 0] },
  { name: 'torso', parent: 0, pivot: [0, 1.0] },
  { name: 'head', parent: 1, pivot: [0, 1.45] },
  { name: 'arm_l', parent: 1, pivot: [0, 1.42] },
  { name: 'forearm_l', parent: 3, pivot: [0, 1.15] },
  { name: 'arm_r', parent: 1, pivot: [0, 1.42] },
  { name: 'forearm_r', parent: 5, pivot: [0, 1.15] },
  { name: 'thigh_l', parent: 0, pivot: [0, 0.93] },
  { name: 'shin_l', parent: 7, pivot: [0, 0.5] },
  { name: 'thigh_r', parent: 0, pivot: [0, 0.93] },
  { name: 'shin_r', parent: 9, pivot: [0, 0.5] },
  { name: 'fixed', parent: -1, pivot: [0, 0] },
] as const;
const B = Object.fromEntries(BONES.map((b, i) => [b.name, i])) as Record<(typeof BONES)[number]['name'], number>;

/** Which way of dressing a part belongs to: 0 all, 1 shirt and trousers, 2 long dress, 3 long top
 * and trousers, 4 umbrella (in rain only), 5 ledge (sitting only). */
const STYLE = { all: 0, trousers: 1, dress: 2, kurta: 3, umbrella: 4, ledge: 5 } as const;

interface FigureGeometry {
  position: number[];
  normal: number[];
  bone: number[];
  part: number[];
  style: number[];
}

function box(g: FigureGeometry, bone: number, part: number, style: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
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
      g.position.push(...q[k]!);
      g.normal.push(...n);
      g.bone.push(bone);
      g.part.push(part);
      g.style.push(style);
    }
  }
}

/** The figure: about 300 triangles with the umbrella and the ledge. Pure, for tests. */
export function figureGeometry(): FigureGeometry {
  const g: FigureGeometry = { position: [], normal: [], bone: [], part: [], style: [] };
  const { skin, hair, top, bottom, shoes, umbrella, ledge, dress } = BODY;
  box(g, B.root, bottom, STYLE.all, -0.11, 0.11, 0.86, 1.02, -0.19, 0.19);
  box(g, B.torso, top, STYLE.all, -0.11, 0.11, 1.0, 1.44, -0.2, 0.2);
  box(g, B.head, skin, STYLE.all, -0.045, 0.045, 1.44, 1.52, -0.045, 0.045);
  box(g, B.head, skin, STYLE.all, -0.1, 0.11, 1.5, 1.72, -0.09, 0.09);
  box(g, B.head, hair, STYLE.all, -0.12, 0.04, 1.62, 1.75, -0.1, 0.1);
  for (const side of [-1, 1]) {
    const z0 = side < 0 ? -0.29 : 0.2;
    const z1 = side < 0 ? -0.2 : 0.29;
    const arm = side < 0 ? B.arm_l : B.arm_r;
    const fore = side < 0 ? B.forearm_l : B.forearm_r;
    box(g, arm, top, STYLE.all, -0.05, 0.05, 1.15, 1.43, z0, z1);
    box(g, fore, skin, STYLE.all, -0.04, 0.04, 0.86, 1.16, z0 + 0.005, z1 - 0.005);
    box(g, fore, skin, STYLE.all, -0.05, 0.05, 0.77, 0.86, z0, z1);
    const lz0 = side < 0 ? -0.18 : 0.04;
    const lz1 = side < 0 ? -0.04 : 0.18;
    const thigh = side < 0 ? B.thigh_l : B.thigh_r;
    const shin = side < 0 ? B.shin_l : B.shin_r;
    for (const style of [STYLE.trousers, STYLE.kurta]) {
      box(g, thigh, bottom, style, -0.075, 0.075, 0.5, 0.94, lz0, lz1);
      box(g, shin, bottom, style, -0.06, 0.06, 0.07, 0.51, lz0 + 0.01, lz1 - 0.01);
    }
    box(g, shin, shoes, STYLE.all, -0.07, 0.17, 0.0, 0.07, lz0 + 0.01, lz1 - 0.01);
  }
  // A long dress over the legs, a long top over the hips.
  box(g, B.root, dress, STYLE.dress, -0.17, 0.17, 0.08, 1.0, -0.23, 0.23);
  box(g, B.torso, dress, STYLE.dress, -0.12, 0.12, 1.2, 1.46, -0.21, -0.05);
  box(g, B.root, top, STYLE.kurta, -0.12, 0.12, 0.62, 1.02, -0.205, 0.205);
  // Umbrella, held in the right hand (umbrella pose), canopy over the head.
  box(g, B.root, umbrella, STYLE.umbrella, 0.24, 0.26, 1.25, 2.05, 0.19, 0.21);
  const cx = 0.12;
  const cz = 0.06;
  const r = 0.55;
  const segs = 8;
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * Math.PI * 2;
    const a1 = ((k + 1) / segs) * Math.PI * 2;
    const p0 = [cx + Math.cos(a0) * r, 1.98, cz + Math.sin(a0) * r];
    const p1 = [cx + Math.cos(a1) * r, 1.98, cz + Math.sin(a1) * r];
    const apex = [cx, 2.2, cz];
    for (const tri of [[apex, p1, p0], [apex, p0, p1]]) {
      const [u, v, w] = tri as number[][];
      const n = new Vector3(v![0]! - u![0]!, v![1]! - u![1]!, v![2]! - u![2]!).cross(new Vector3(w![0]! - u![0]!, w![1]! - u![1]!, w![2]! - u![2]!)).normalize();
      for (const p of tri) {
        g.position.push(...p);
        g.normal.push(n.x, n.y, n.z);
        g.bone.push(B.root);
        g.part.push(umbrella);
        g.style.push(STYLE.umbrella);
      }
    }
  }
  // A shop step to sit on (sitting only).
  box(g, B.fixed, ledge, STYLE.ledge, -0.42, 0.08, 0.0, 0.45, -0.32, 0.32);
  return g;
}

/** Bone angles (radians, about the z axis: positive swings a hanging limb forward) and root lift. */
interface Pose {
  lift: number;
  lean: number;
  angles: Partial<Record<(typeof BONES)[number]['name'], number>>;
}

/** The animation clips: frames in the texture, start row, frames per second at walking pace. */
export const CLIPS = {
  walk: { start: 0, frames: 16 },
  walk_umbrella: { start: 16, frames: 16 },
  idle: { start: 32, frames: 8 },
  idle_umbrella: { start: 40, frames: 8 },
  sit: { start: 48, frames: 1 },
} as const;
export const FRAMES = 49;

const UMBRELLA_ARM = { arm_r: 0.55, forearm_r: 1.35 };

/** The pose of a clip at phase p in [0, 1). Pure, for tests. */
export function poseAt(clip: keyof typeof CLIPS, p: number): Pose {
  const s = Math.sin(p * Math.PI * 2);
  const c = Math.cos(p * Math.PI * 2);
  if (clip === 'sit') {
    return { lift: -0.45, lean: 0.05, angles: { thigh_l: 1.5, thigh_r: 1.5, shin_l: -1.45, shin_r: -1.45, arm_l: 0.25, arm_r: 0.25, forearm_l: 0.9, forearm_r: 0.9 } };
  }
  if (clip === 'idle' || clip === 'idle_umbrella') {
    const sway = 0.03 * s;
    return {
      lift: 0, lean: sway * 0.5,
      angles: { torso: sway, arm_l: 0.05 + 0.03 * c, arm_r: 0.05 - 0.03 * c, forearm_l: 0.15, forearm_r: 0.15, thigh_l: 0.03, thigh_r: -0.03, ...(clip === 'idle_umbrella' ? UMBRELLA_ARM : {}) },
    };
  }
  const swing = 0.42 * s;
  const angles: Pose['angles'] = {
    thigh_l: swing, thigh_r: -swing,
    shin_l: -0.12 - 0.45 * Math.max(0, c), shin_r: -0.12 - 0.45 * Math.max(0, -c),
    arm_l: -0.35 * s, arm_r: 0.35 * s, forearm_l: 0.25, forearm_r: 0.25,
    torso: 0.04,
  };
  if (clip === 'walk_umbrella') Object.assign(angles, UMBRELLA_ARM);
  return { lift: 0.025 * Math.abs(c) - 0.02, lean: 0, angles };
}

/** Bone matrices for a pose (rotations about z around each pivot, parents first). */
function boneMatrices(pose: Pose): Matrix4[] {
  const out: Matrix4[] = [];
  const t = new Matrix4();
  for (const bone of BONES) {
    const local = new Matrix4();
    if (bone.name === 'root') local.makeTranslation(0, 0.93 + pose.lift, 0).multiply(t.makeRotationZ(-pose.lean)).multiply(new Matrix4().makeTranslation(0, -0.93, 0));
    else if (bone.name !== 'fixed') {
      const [px, py] = bone.pivot;
      const a = pose.angles[bone.name] ?? 0;
      local.makeTranslation(px, py, 0).multiply(t.makeRotationZ(a)).multiply(new Matrix4().makeTranslation(-px, -py, 0));
    }
    out.push(bone.parent >= 0 ? out[bone.parent]!.clone().multiply(local) : local);
  }
  return out;
}

/** Positions and normals of every vertex for every frame: rows 0..FRAMES-1 positions, the next
 * FRAMES rows normals (RGBA float, width = vertex count). Pure, for tests. */
export function bakeAnimation(g: FigureGeometry): { data: Float32Array; width: number; height: number } {
  const width = g.bone.length;
  const height = FRAMES * 2;
  const data = new Float32Array(width * height * 4);
  const v = new Vector3();
  const n = new Vector3();
  for (const [clip, info] of Object.entries(CLIPS) as [keyof typeof CLIPS, { start: number; frames: number }][]) {
    for (let f = 0; f < info.frames; f++) {
      const mats = boneMatrices(poseAt(clip, f / info.frames));
      for (let i = 0; i < width; i++) {
        const m = mats[g.bone[i]!]!;
        v.set(g.position[i * 3]!, g.position[i * 3 + 1]!, g.position[i * 3 + 2]!).applyMatrix4(m);
        n.set(g.normal[i * 3]!, g.normal[i * 3 + 1]!, g.normal[i * 3 + 2]!).transformDirection(m);
        const row = info.start + f;
        data.set([v.x, v.y, v.z, 1], (row * width + i) * 4);
        data.set([n.x, n.y, n.z, 0], ((FRAMES + row) * width + i) * 4);
      }
    }
  }
  return { data, width, height };
}

/** Density of people out at an hour (0-24) from a curve of hour -> share, linear between keys and
 * across midnight. Pure, for tests. */
export function densityAt(curve: Record<string, number>, hour: number): number {
  const keys = Object.keys(curve).map(Number).sort((a, b) => a - b);
  if (!keys.length) return 0;
  const h = ((hour % 24) + 24) % 24;
  let i = keys.findIndex((k) => k > h);
  if (i < 0) i = keys.length;
  const k0 = keys[(i - 1 + keys.length) % keys.length]!;
  const k1 = keys[i % keys.length]!;
  const span = (k1 - k0 + 24) % 24 || 24;
  const t = ((h - k0 + 24) % 24) / span;
  return curve[String(k0)]! * (1 - t) + curve[String(k1)]! * t;
}

const frac = (v: number) => v - Math.floor(v);

/** Variant (0-7): way of dressing and height. Children are 6 and 7. */
export const VARIANTS = [
  { style: STYLE.trousers, scale: 1.0 }, { style: STYLE.dress, scale: 0.95 }, { style: STYLE.kurta, scale: 1.03 },
  { style: STYLE.trousers, scale: 0.97 }, { style: STYLE.dress, scale: 0.92 }, { style: STYLE.kurta, scale: 0.99 },
  { style: STYLE.trousers, scale: 0.7 }, { style: STYLE.dress, scale: 0.66 },
];

const COMMON = /* glsl */ `
  precision highp float;
  in vec4 aSeg;   // ax, az, bx, bz (scene metres)
  in vec4 aMove;  // side offset, phase, speed m/s (0: standing or sitting), place type + random
  uniform float peopleClock;
  uniform float rain;
  uniform float umbrellaShare;
  ${HEIGHT_SAMPLER}

  float variantOf(float seed) { return floor(fract(seed * 11.3) * 8.0); }
  bool sitting(float seed, float speed) { return speed < 0.01 && fract(seed * 5.9) < 0.4; }
  bool umbrellaOf(float seed, float speed) { return rain > 0.3 && !sitting(seed, speed) && fract(seed * 19.7) < umbrellaShare; }

  // Where the figure stands and which way it faces (x: along, z: across).
  void place(out vec3 at, out vec3 along, out vec3 across, out float phase) {
    float seed = fract(aMove.w);
    vec2 a = aSeg.xy;
    vec2 b = aSeg.zw;
    if (aMove.x < 0.0) { vec2 t = a; a = b; b = t; }
    vec2 d = b - a;
    float len = max(length(d), 1.0);
    vec2 dir = d / len;
    vec2 side = vec2(-dir.y, dir.x);
    float t = aMove.z > 0.01 ? fract(aMove.y + peopleClock * aMove.z / len) : aMove.y;
    vec2 p = a + d * t + side * abs(aMove.x);
    if (aMove.z < 0.01) {
      // Standing and sitting figures face the street (sitters with their back to the frontage).
      float yaw = sitting(seed, aMove.z) ? 0.0 : (fract(seed * 3.1) - 0.5) * 3.0;
      vec2 face = -side;
      dir = vec2(face.x * cos(yaw) - face.y * sin(yaw), face.x * sin(yaw) + face.y * cos(yaw));
      side = vec2(-dir.y, dir.x);
    }
    at = vec3(p.x, heightAt(vec2(p.x, -p.y)) + 0.12, p.y);
    along = vec3(dir.x, 0.0, dir.y);
    across = vec3(side.x, 0.0, side.y);
    phase = aMove.z > 0.01 ? fract(aMove.y * 7.0 + peopleClock * aMove.z / 1.25) : fract(seed * 2.7 + peopleClock * 0.12);
  }
`;

const meshVertex = /* glsl */ `
  in float aBone;
  in float aStyle;
  in float aPart;
  uniform sampler2D vat;
  uniform float vatWidth;
  ${COMMON}
  out vec3 vWorld;
  out vec3 vNormal;
  flat out float vPart;
  flat out float vSeed;

  const float FRAMES = ${FRAMES}.0;
  const float STYLES[8] = float[8](${VARIANTS.map((v) => `${v.style}.0`).join(', ')});
  const float SCALES[8] = float[8](${VARIANTS.map((v) => v.scale.toFixed(2)).join(', ')});

  void main() {
    float seed = fract(aMove.w);
    float variant = variantOf(seed);
    int vi = int(variant);
    bool umbrella = umbrellaOf(seed, aMove.z);
    bool sits = sitting(seed, aMove.z);
    float keep = aStyle < 0.5 || abs(aStyle - STYLES[vi]) < 0.5 || (aStyle > 3.5 && aStyle < 4.5 && umbrella) || (aStyle > 4.5 && sits) ? 1.0 : 0.0;
    vec3 at; vec3 along; vec3 across; float phase;
    place(at, along, across, phase);
    float start; float frames;
    if (aMove.z > 0.01) { start = umbrella ? ${CLIPS.walk_umbrella.start}.0 : ${CLIPS.walk.start}.0; frames = 16.0; }
    else if (sits) { start = ${CLIPS.sit.start}.0; frames = 1.0; }
    else { start = umbrella ? ${CLIPS.idle_umbrella.start}.0 : ${CLIPS.idle.start}.0; frames = 8.0; }
    float f = phase * frames;
    float f0 = floor(f);
    float k = f - f0;
    int id = gl_VertexID;
    vec3 p0 = texelFetch(vat, ivec2(id, int(start + f0)), 0).xyz;
    vec3 p1 = texelFetch(vat, ivec2(id, int(start + mod(f0 + 1.0, frames))), 0).xyz;
    vec3 n0 = texelFetch(vat, ivec2(id, int(FRAMES + start + f0)), 0).xyz;
    vec3 p = mix(p0, p1, k) * SCALES[vi] * keep;
    if (aStyle > 4.5) p = position * keep; // the ledge does not scale
    vec3 world = at + along * p.x + across * p.z + vec3(0.0, p.y, 0.0);
    vNormal = along * n0.x + across * n0.z + vec3(0.0, n0.y, 0.0);
    vWorld = world;
    vPart = aPart;
    vSeed = seed;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const PALETTE = /* glsl */ `
  vec3 pick6(float k, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, vec3 f) {
    return k < 0.17 ? a : k < 0.34 ? b : k < 0.5 ? c : k < 0.67 ? d : k < 0.84 ? e : f;
  }
  vec3 skinOf(float s) { return mix(vec3(0.36, 0.22, 0.14), vec3(0.62, 0.42, 0.3), fract(s * 23.1)); }
  vec3 topOf(float s) {
    return pick6(fract(s * 31.7), vec3(0.75, 0.74, 0.7), vec3(0.08, 0.15, 0.4), vec3(0.55, 0.12, 0.1),
      vec3(0.62, 0.5, 0.12), vec3(0.15, 0.35, 0.2), vec3(0.4, 0.4, 0.42));
  }
  vec3 bottomOf(float s) {
    return pick6(fract(s * 17.9), vec3(0.08, 0.09, 0.14), vec3(0.3, 0.27, 0.22), vec3(0.06), vec3(0.6, 0.58, 0.52),
      vec3(0.15, 0.18, 0.3), vec3(0.2, 0.18, 0.15));
  }
  vec3 dressOf(float s) {
    return pick6(fract(s * 43.3), vec3(0.62, 0.1, 0.2), vec3(0.8, 0.45, 0.05), vec3(0.1, 0.4, 0.45),
      vec3(0.45, 0.12, 0.45), vec3(0.75, 0.62, 0.15), vec3(0.15, 0.3, 0.6));
  }
  vec3 umbrellaOfColour(float s) {
    return pick6(fract(s * 7.7), vec3(0.03), vec3(0.03), vec3(0.08, 0.1, 0.35), vec3(0.4, 0.05, 0.05),
      vec3(0.05, 0.25, 0.1), vec3(0.03));
  }
`;

const meshFragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  in vec3 vNormal;
  flat in float vPart;
  flat in float vSeed;
  ${LIGHT_UNIFORMS}
  ${FOG}
  ${PALETTE}

  void main() {
    vec3 albedo;
    if (vPart < 0.5) albedo = skinOf(vSeed);
    else if (vPart < 1.5) albedo = vec3(0.03, 0.025, 0.02);
    else if (vPart < 2.5) albedo = topOf(vSeed);
    else if (vPart < 3.5) albedo = bottomOf(vSeed);
    else if (vPart < 4.5) albedo = vec3(0.08, 0.06, 0.05);
    else if (vPart < 5.5) albedo = umbrellaOfColour(vSeed);
    else if (vPart < 6.5) albedo = vec3(0.55, 0.42, 0.36);
    else albedo = dressOf(vSeed);
    albedo *= mix(1.0, 0.8, wetness);
    vec3 n = normalize(vNormal);
    vec3 colour = albedo * (sunColor * max(dot(n, sunDir), 0.0) + mix(groundAmbient, skyAmbient, 0.5 + 0.5 * n.y));
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Impostors: one quad per figure, turned to the camera about the vertical, a silhouette painted
// in the fragment shader in the same colours as the mesh.
const impostorVertex = /* glsl */ `
  ${COMMON}
  out vec2 vUv;
  out vec3 vWorld;
  flat out float vSeed;
  flat out float vPhase;
  flat out float vFlags; // 1: walking, 2: umbrella, 4: dress, 8: sitting
  const float SCALES[8] = float[8](${VARIANTS.map((v) => v.scale.toFixed(2)).join(', ')});
  const float STYLES[8] = float[8](${VARIANTS.map((v) => `${v.style}.0`).join(', ')});

  void main() {
    float seed = fract(aMove.w);
    int vi = int(variantOf(seed));
    bool umbrella = umbrellaOf(seed, aMove.z);
    bool sits = sitting(seed, aMove.z);
    vec3 at; vec3 along; vec3 across; float phase;
    place(at, along, across, phase);
    float h = (umbrella ? 2.25 : 1.78) * SCALES[vi] * (sits ? 0.75 : 1.0);
    vec3 toCam = cameraPosition - at;
    vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x));
    float w = umbrella ? 1.2 : 0.62;
    vec3 world = at + right * (position.x * w) + vec3(0.0, position.y * h, 0.0);
    vUv = vec2(position.x + 0.5, position.y);
    vWorld = world;
    vSeed = seed;
    vPhase = phase;
    vFlags = (aMove.z > 0.01 ? 1.0 : 0.0) + (umbrella ? 2.0 : 0.0) + (STYLES[vi] > 1.5 && STYLES[vi] < 2.5 ? 4.0 : 0.0) + (sits ? 8.0 : 0.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const impostorFragment = /* glsl */ `
  precision highp float;
  in vec2 vUv;
  in vec3 vWorld;
  flat in float vSeed;
  flat in float vPhase;
  flat in float vFlags;
  ${LIGHT_UNIFORMS}
  ${FOG}
  ${PALETTE}

  bool inBox(vec2 p, vec2 a, vec2 b) { return p.x >= a.x && p.x <= b.x && p.y >= a.y && p.y <= b.y; }

  void main() {
    int flags = int(vFlags + 0.5);
    bool walking = (flags & 1) != 0;
    bool umbrella = (flags & 2) != 0;
    bool dress = (flags & 4) != 0;
    // Figure space: u across (-0.5..0.5 of the quad), v up in figure heights.
    float w = umbrella ? 1.2 : 0.62;
    float hTotal = umbrella ? 2.25 : 1.78;
    vec2 p = vec2((vUv.x - 0.5) * w, vUv.y * hTotal);
    float swing = walking ? sin(vPhase * 6.2832) * 0.09 : 0.0;
    vec3 albedo = vec3(-1.0);
    if (umbrella && p.y > 1.95 && p.y < 2.2 && abs(p.x) < 0.55 * (1.0 - (p.y - 1.95) / 0.27)) albedo = umbrellaOfColour(vSeed);
    else if (length((p - vec2(0.0, 1.61)) / vec2(0.1, 0.11)) < 1.0) albedo = p.y > 1.64 ? vec3(0.03) : skinOf(vSeed);
    else if (inBox(p, vec2(-0.2, 1.0), vec2(0.2, 1.45))) albedo = topOf(vSeed);
    else if (inBox(p, vec2(-0.27, 0.8), vec2(-0.2, 1.42)) || inBox(p, vec2(0.2, 0.8), vec2(0.27, 1.42))) albedo = skinOf(vSeed) * 0.9;
    else if (dress && inBox(p, vec2(-0.21 - p.y * 0.0, 0.08), vec2(0.21, 1.0))) albedo = dressOf(vSeed);
    else if (!dress && (inBox(p, vec2(-0.17 + swing, 0.05), vec2(-0.03 + swing, 1.0)) || inBox(p, vec2(0.03 - swing, 0.05), vec2(0.17 - swing, 1.0)))) albedo = bottomOf(vSeed);
    else if (inBox(p, vec2(-0.17, 0.0), vec2(0.17, 0.07))) albedo = vec3(0.08);
    if (albedo.x < 0.0) discard;
    albedo *= mix(1.0, 0.8, wetness);
    vec3 colour = albedo * (sunColor * 0.5 + mix(groundAmbient, skyAmbient, 0.6));
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const RESELECT_MS = 400;
const RESELECT_MOVE_M = 12;

export interface PeopleState {
  budget: number;
  hour: number;
  /** 0..1: how much it is raining (fewer people out, umbrellas). */
  rain: number;
  outdoorsInRain: number;
}

export class People {
  readonly near: Mesh;
  readonly far: Mesh;
  readonly clock = { value: 0 };
  readonly umbrellaShare = { value: 0.35 };
  private readonly tiles = new Map<number, Float32Array>();
  private readonly vat: DataTexture;
  private last = { x: Infinity, z: Infinity, at: -Infinity, key: '', dirty: true };
  /** After the last selection: figures drawn as meshes and as impostors (for the probe). */
  shown = { near: 0, far: 0, umbrellas: 0 };

  constructor(light: SharedLight, heightUniforms: object, private readonly config: PeopleConfig, private readonly capacity: number) {
    const g = figureGeometry();
    const baked = bakeAnimation(g);
    this.vat = new DataTexture(baked.data, baked.width, baked.height, RGBAFormat, FloatType);
    this.vat.minFilter = NearestFilter;
    this.vat.magFilter = NearestFilter;
    this.vat.needsUpdate = true;
    const common = { ...light, ...heightUniforms, peopleClock: this.clock, umbrellaShare: this.umbrellaShare };
    const nearGeometry = new InstancedBufferGeometry();
    nearGeometry.setAttribute('position', new BufferAttribute(new Float32Array(g.position), 3));
    nearGeometry.setAttribute('aBone', new BufferAttribute(new Float32Array(g.bone), 1));
    nearGeometry.setAttribute('aStyle', new BufferAttribute(new Float32Array(g.style), 1));
    nearGeometry.setAttribute('aPart', new BufferAttribute(new Float32Array(g.part), 1));
    const farGeometry = new InstancedBufferGeometry();
    farGeometry.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
    for (const geometry of [nearGeometry, farGeometry]) {
      geometry.setAttribute('aSeg', new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage));
      geometry.setAttribute('aMove', new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage));
      geometry.instanceCount = 0;
    }
    this.near = new Mesh(nearGeometry, new ShaderMaterial({
      vertexShader: meshVertex, fragmentShader: meshFragment, side: DoubleSide,
      uniforms: { ...common, vat: { value: this.vat }, vatWidth: { value: baked.width } },
    }));
    this.far = new Mesh(farGeometry, new ShaderMaterial({ vertexShader: impostorVertex, fragmentShader: impostorFragment, side: DoubleSide, uniforms: common }));
    for (const mesh of [this.near, this.far]) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.userData.kind = 'people';
    }
  }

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

  /** Pick who is out near the camera, up to the budget: meshes within lod_m.mesh, impostors to
   * lod_m.impostor. Cheap when nothing changed. */
  update(x: number, z: number, state: PeopleState, now: number): void {
    const cap = Math.min(state.budget, this.capacity);
    const outdoors = 1 + (state.outdoorsInRain - 1) * Math.min(1, state.rain);
    const density = PLACE_TYPES.map((t) => densityAt(this.config.explore_density[t] ?? {}, state.hour) * outdoors);
    const key = `${cap}|${density.map((d) => d.toFixed(2)).join(',')}|${state.rain > 0.3}`;
    const l = this.last;
    const moved = Math.hypot(x - l.x, z - l.z) > RESELECT_MOVE_M;
    if (!l.dirty && key === l.key && !(moved && now - l.at > RESELECT_MS)) return;
    Object.assign(this.last, { x, z, at: now, key, dirty: false });
    const { mesh: meshM, impostor: impostorM } = this.config.lod_m;
    const picked: { d: number; s: Float32Array; i: number }[] = [];
    if (cap > 0) {
      for (const s of this.tiles.values()) {
        for (let i = 0; i < s.length; i += 8) {
          const d = Math.hypot((s[i]! + s[i + 2]!) / 2 - x, (s[i + 1]! + s[i + 3]!) / 2 - z);
          if (d > impostorM) continue;
          const code = s[i + 7]!;
          if (frac(frac(code) * 13.37 + s[i + 5]! * 7.1) > (density[Math.floor(code)] ?? 0)) continue;
          picked.push({ d, s, i });
        }
      }
      picked.sort((a, b) => a.d - b.d);
    }
    const chosen = picked.slice(0, cap);
    const near = chosen.filter((c) => c.d <= meshM);
    const far = chosen.filter((c) => c.d > meshM);
    let umbrellas = 0;
    for (const [mesh, list] of [[this.near, near], [this.far, far]] as const) {
      const g = mesh.geometry as InstancedBufferGeometry;
      const seg = g.getAttribute('aSeg') as InstancedBufferAttribute;
      const move = g.getAttribute('aMove') as InstancedBufferAttribute;
      const segArray = seg.array as Float32Array;
      const moveArray = move.array as Float32Array;
      for (const [k, { s, i }] of list.entries()) {
        segArray.set([s[i]!, s[i + 1]!, s[i + 2]!, s[i + 3]!], k * 4);
        moveArray.set([s[i + 4]!, s[i + 5]!, s[i + 6]!, s[i + 7]!], k * 4);
        const seed = frac(s[i + 7]!);
        const sits = s[i + 6]! < 0.01 && frac(seed * 5.9) < 0.4;
        if (state.rain > 0.3 && !sits && frac(seed * 19.7) < this.umbrellaShare.value) umbrellas++;
      }
      g.instanceCount = list.length;
      for (const attr of [seg, move]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, Math.max(4, list.length * 4));
        attr.needsUpdate = true;
      }
    }
    this.shown = { near: near.length, far: far.length, umbrellas };
  }

  dispose(): void {
    this.near.geometry.dispose();
    this.far.geometry.dispose();
    (this.near.material as ShaderMaterial).dispose();
    (this.far.material as ShaderMaterial).dispose();
    this.vat.dispose();
  }
}
