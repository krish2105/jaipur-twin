/**
 * Date presets (docs/05 section 14), generated and listed in About:
 * - Makar Sankranti: hundreds of instanced kites drifting over the old city in daylight; off at
 *   night and when reduced motion is on.
 * - Diwali night: string lights along the frontages near the mapped bazaars and more lit windows
 *   there (in the building shader, driven by the `bazaars` uniform), lit openings on the landmark
 *   models, and the clock moved to the evening.
 * The bazaars are the points labels.json carries (kind "bazaar"); the kites circle the old city
 * around them. Nothing here is data.
 */

import {
  BufferAttribute,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector4,
  type PerspectiveCamera,
} from 'three';
import { FOG, LIGHT_UNIFORMS, type SharedLight } from './shaders';

export const KITES = 420;
export const MAX_BAZAARS = 16;
const KITE_COLOURS = ['#e8336d', '#f6b60f', '#2bb673', '#f2711c', '#2e86de', '#9b59b6', '#ffffff', '#e03131'];

/** Seeded kite places around a centre: x, z, altitude, phase. Pure, for tests. */
export function kitePlaces(cx: number, cz: number, radius: number, count: number, seed = 11): Float32Array {
  let s = seed >>> 0;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(random()) * radius;
    const a = random() * Math.PI * 2;
    out.set([cx + Math.cos(a) * r, cz + Math.sin(a) * r, 35 + random() * 110, random() * 100], i * 4);
  }
  return out;
}

const kiteVertex = /* glsl */ `
  precision highp float;
  in vec4 aKite;   // x, z, altitude above the plain, phase
  in vec3 aTint;
  uniform float time;
  uniform float ground;
  uniform float pixel; // metres per pixel at 1 m from the eye, for a minimum size on screen
  out vec3 vTint;
  out vec3 vWorld;
  void main() {
    float t = time + aKite.w;
    vec3 centre = vec3(aKite.x + sin(t * 0.21) * 18.0, ground + aKite.z + sin(t * 0.9) * 4.0, aKite.y + cos(t * 0.17) * 18.0);
    float dist = distance(centre, cameraPosition);
    float size = max(1.4, dist * pixel * 5.0);
    // Face the eye, tilt in the wind.
    vec3 toEye = normalize(cameraPosition - centre);
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toEye));
    vec3 up = cross(toEye, right);
    float tilt = sin(t * 1.3) * 0.35;
    vec2 p = position.xy;
    p = vec2(p.x * cos(tilt) - p.y * sin(tilt), p.x * sin(tilt) + p.y * cos(tilt));
    vec3 world = centre + (right * p.x + up * p.y) * size;
    vTint = aTint;
    vWorld = world;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const kiteFragment = /* glsl */ `
  precision highp float;
  in vec3 vTint;
  in vec3 vWorld;
  ${LIGHT_UNIFORMS}
  ${FOG}
  void main() {
    vec3 colour = vTint * (sunColor * 0.5 + skyAmbient);
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Atmosphere {
  readonly group = new Group();
  private readonly kites: Mesh;
  private preset: 'normal' | 'sankranti' | 'diwali' = 'normal';
  private raining = false;
  private readonly material: ShaderMaterial;

  constructor(
    private readonly light: SharedLight,
    labels: { n: string; x: number; z: number; k: string }[],
    private readonly reducedMotion: boolean,
  ) {
    const bazaars = labels.filter((l) => l.k === 'bazaar').slice(0, MAX_BAZAARS);
    const list = light.bazaars.value as Vector4[];
    bazaars.forEach((b, i) => list[i]!.set(b.x, b.z, 260, 1));
    light.bazaarCount.value = bazaars.length;
    const cx = bazaars.length ? bazaars.reduce((s, b) => s + b.x, 0) / bazaars.length : 0;
    const cz = bazaars.length ? bazaars.reduce((s, b) => s + b.z, 0) / bazaars.length : 0;

    const geometry = new InstancedBufferGeometry();
    // A kite: a diamond with a short tail.
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([
      0, 0.7, 0, -0.5, 0, 0, 0, -0.7, 0, 0.5, 0, 0,
      -0.05, -0.7, 0, 0.05, -0.7, 0, 0.15, -1.3, 0,
    ]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6]);
    geometry.setAttribute('aKite', new InstancedBufferAttribute(kitePlaces(cx, cz, 1800, KITES), 4));
    const tints = new Float32Array(KITES * 3);
    for (let i = 0; i < KITES; i++) {
      const hex = KITE_COLOURS[i % KITE_COLOURS.length]!;
      const n = Number.parseInt(hex.slice(1), 16);
      const lin = (v: number) => (v / 255) ** 2.2;
      tints.set([lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)], i * 3);
    }
    geometry.setAttribute('aTint', new InstancedBufferAttribute(tints, 3));
    geometry.instanceCount = KITES;
    this.material = new ShaderMaterial({
      vertexShader: kiteVertex,
      fragmentShader: kiteFragment,
      uniforms: { ...light, ground: { value: 430 }, pixel: { value: 0.001 } },
      side: DoubleSide,
    });
    this.kites = new Mesh(geometry, this.material);
    this.kites.frustumCulled = false;
    this.kites.visible = false;
    this.group.add(this.kites);
  }

  setPreset(preset: 'normal' | 'sankranti' | 'diwali', groundY: number): void {
    this.preset = preset;
    this.light.diwali.value = preset === 'diwali' ? 1 : 0;
    this.material.uniforms.ground!.value = groundY;
  }

  /** Rain grounds the kites (docs/16 section 1, reactions). */
  setRain(raining: boolean): void {
    this.raining = raining;
  }

  /** Kites only by day, never under reduced motion (docs/05 section 14, docs/09 Accessibility). */
  kitesShown(): boolean {
    return this.preset === 'sankranti' && !this.reducedMotion && !this.raining && this.light.night.value < 0.5;
  }

  update(camera: PerspectiveCamera): void {
    this.kites.visible = this.kitesShown();
    if (this.kites.visible) {
      const h = (camera.getEffectiveFOV() * Math.PI) / 180;
      this.material.uniforms.pixel!.value = (2 * Math.tan(h / 2)) / Math.max(1, (camera as unknown as { viewHeight?: number }).viewHeight ?? 900);
    }
  }

  dispose(): void {
    this.kites.geometry.dispose();
    this.material.dispose();
  }
}
