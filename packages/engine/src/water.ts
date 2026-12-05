/**
 * Water (docs/05 section 10): the mapped water areas of water.json, triangulated with interior
 * points every 20 m so the surface can follow the terrain. A lake (little relief under it) is held
 * flat at one level; a river follows the ground. The surface shader mixes a deep tint with the
 * sky by the Fresnel term, adds slow generated ripples (none under reduced motion) and a sun glint.
 * Man Sagar, Maota and Talkatora come from the map like every other water area.
 */

import earcut from 'earcut';
import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, Sphere, Vector3, type DataTexture } from 'three';
import { FOG, HASH, HEIGHT_SAMPLER, LIGHT_UNIFORMS, WET, type SharedLight } from './shaders';

export const WATER_STEP_M = 20;
/** Relief (10th to 90th percentile) under which an area is drawn as a flat lake. */
const LAKE_RELIEF_M = 4;
/** Level used for areas that follow the ground. */
const FOLLOW = 1e6;

export interface WaterArea {
  name: string;
  name_hi?: string;
  class: string;
  /** Polygons, each [outer ring, holes...], points [x, z] in scene metres. */
  polygons: number[][][][];
}

export interface WaterGeometry {
  /** x, level, z per vertex (level: lake surface, or FOLLOW to follow the ground). */
  position: Float32Array;
  index: Uint32Array;
}

/** Triangulate one polygon with Steiner points on a grid; `heightAt` picks lake or river. */
export function triangulateWater(polygon: number[][][], heightAt: (x: number, z: number) => number, step = WATER_STEP_M): WaterGeometry | null {
  const outer = polygon[0];
  if (!outer || outer.length < 3) return null;
  const flat: number[] = [];
  const holes: number[] = [];
  for (const [r, ring] of polygon.entries()) {
    if (r > 0) holes.push(flat.length / 2);
    for (const [x, z] of ring) flat.push(x ?? 0, z ?? 0);
  }
  const ringFlat = outer.flatMap(([x, z]) => [x ?? 0, z ?? 0]);
  const inside = (x: number, z: number) => {
    let hit = false;
    for (const ring of polygon) {
      const n = ring.length;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const [xi = 0, zi = 0] = ring[i]!;
        const [xj = 0, zj = 0] = ring[j]!;
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
      }
    }
    return hit;
  };
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < ringFlat.length; i += 2) {
    x0 = Math.min(x0, ringFlat[i]!);
    x1 = Math.max(x1, ringFlat[i]!);
    z0 = Math.min(z0, ringFlat[i + 1]!);
    z1 = Math.max(z1, ringFlat[i + 1]!);
  }
  const samples: number[] = [];
  for (let z = Math.ceil(z0 / step) * step; z < z1; z += step) {
    for (let x = Math.ceil(x0 / step) * step; x < x1; x += step) {
      if (!inside(x, z)) continue;
      holes.push(flat.length / 2); // a one-point hole is a Steiner point for earcut
      flat.push(x, z);
    }
  }
  for (let i = 0; i < flat.length; i += 2) samples.push(heightAt(flat[i]!, flat[i + 1]!));
  const triangles = earcut(flat, holes, 2);
  if (!triangles.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const level = pct(0.9) - pct(0.1) < LAKE_RELIEF_M ? pct(0.2) : FOLLOW;
  const n = flat.length / 2;
  const position = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) position.set([flat[i * 2]!, level, flat[i * 2 + 1]!], i * 3);
  return { position, index: new Uint32Array(triangles) };
}

const vertex = /* glsl */ `
  precision highp float;
  ${HEIGHT_SAMPLER}
  out vec3 vWorld;
  void main() {
    vec2 g = vec2(position.x, -position.z);
    float y = min(heightAt(g), position.y) + 0.45;
    vec4 world = vec4(position.x, y, position.z, 1.0);
    vWorld = world.xyz;
    vec4 mv = viewMatrix * world;
    float d = length(mv.xyz);
    mv.xyz *= 1.0 - min((0.6 + d * 0.0004) / max(d, 1.0), 0.04);
    gl_Position = projectionMatrix * mv;
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  ${LIGHT_UNIFORMS}
  ${FOG}
  ${HASH}
  ${WET}
  void main() {
    vec3 toEye = cameraPosition - vWorld;
    float dist = length(toEye);
    vec3 v = toEye / dist;
    // Slow generated ripples; time is frozen under reduced motion.
    vec2 p = vWorld.xz;
    float fade = 1.0 - smoothstep(300.0, 2500.0, dist);
    fade *= motion;
    vec3 n = normalize(vec3(
      (sin(p.x * 0.11 + time * 0.9) + sin(p.y * 0.07 - time * 0.6) * 0.6) * 0.035 * fade,
      1.0,
      (cos(p.y * 0.13 + time * 0.8) + cos(p.x * 0.05 + time * 0.5) * 0.6) * 0.035 * fade));
    float cosTheta = max(dot(n, v), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);
    vec3 r = reflect(-v, n);
    vec3 sky = mix(horizon, zenith, pow(max(r.y, 0.0), 0.5));
    vec3 deep = vec3(0.012, 0.022, 0.018) * (sunColor * max(sunDir.y, 0.0) * 0.6 + skyAmbient);
    vec3 colour = mix(deep, sky * 0.9, fresnel);
    float glint = pow(max(dot(r, sunDir), 0.0), 180.0) * (1.0 - night);
    colour += sunColor * glint * 1.5;
    colour += vec3(1.0, 0.6, 0.3) * night * 0.01;
    // Rain on the lakes: ripple rings (none under reduced motion).
    colour += sky * rain * motion * ripples(vWorld.xz) * 0.25 * fade;
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Water {
  readonly mesh: Mesh;

  constructor(
    areas: WaterArea[],
    heightAt: (x: number, z: number) => number,
    light: SharedLight,
    heightUniforms: { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } },
  ) {
    const positions: Float32Array[] = [];
    const indices: number[] = [];
    let base = 0;
    for (const area of areas) {
      for (const polygon of area.polygons) {
        const g = triangulateWater(polygon, heightAt);
        if (!g) continue;
        positions.push(g.position);
        for (const i of g.index) indices.push(i + base);
        base += g.position.length / 3;
      }
    }
    const position = new Float32Array(base * 3);
    let at = 0;
    for (const p of positions) {
      position.set(p, at);
      at += p.length;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
    geometry.boundingSphere = new Sphere(new Vector3(0, 500, 0), 60_000);
    const material = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { ...light, ...heightUniforms },
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}
