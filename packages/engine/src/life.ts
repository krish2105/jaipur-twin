/**
 * Trees and illustrative traffic on the GPU (docs/05 sections 10 and 11). Both are generated:
 * trees stand where the land-cover mask shows tree cover (never inside a footprint: the worker
 * drops those candidates), with a shape and colour of their own; vehicles are not counts, only
 * a share of the slots on the main roads shown by time of day. Both are listed in About.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Sphere,
  Vector3,
  type DataTexture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FOG, HEIGHT_SAMPLER, LIGHT_UNIFORMS, SHADOW, type SharedLight } from './shaders';

type HeightUniforms = { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } };

/** Share of tree candidates kept per tier setting (docs/05 section 6). */
export const TREE_SHARE: Record<string, number> = { off: 0, sparse: 0.35, normal: 0.7, dense: 1 };
/** Tree mask value (0-255) above which a candidate may become a tree. */
export const TREE_MASK_MIN = 128;

/**
 * Keep the candidates (x, z, random; tile-local metres) where the tree mask says trees and the
 * tier's share allows. `mask(x, z)` reads the land-cover tree channel at a scene point.
 */
export function selectTrees(points: Float32Array, originX: number, originZ: number, share: number, mask: (x: number, z: number) => number): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    const r = points[i + 2]!;
    if (r >= share) continue;
    const x = originX + points[i]!;
    const z = originZ + points[i + 1]!;
    if (mask(x, z) < TREE_MASK_MIN) continue;
    // x, z, height of the crown (4 to 9 m) and a colour seed, from the candidate's random value.
    out.push(x, z, 4 + ((r * 7919) % 1) * 5, (r * 104729) % 1);
  }
  return new Float32Array(out);
}

const treeVertex = /* glsl */ `
  precision highp float;
  in vec4 aTree;  // x, z, height, seed
  in float aPart; // 0 crown, 1 trunk
  ${HEIGHT_SAMPLER}
  out vec3 vWorld;
  out vec3 vNormal;
  out vec3 vColor;
  void main() {
    float h = aTree.z;
    vec3 p = position * vec3(h * 0.45, h * 0.5, h * 0.45);
    float ground = heightAt(vec2(aTree.x, -aTree.y));
    vec3 world = vec3(aTree.x + p.x, ground + p.y, aTree.y + p.z);
    vWorld = world;
    vNormal = normal;
    // Dusty greens of neem, peepal and khejri (generated).
    vec3 green = mix(vec3(0.045, 0.07, 0.025), vec3(0.09, 0.11, 0.04), aTree.w);
    vColor = aPart > 0.5 ? vec3(0.07, 0.05, 0.035) : green;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const treeFragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  in vec3 vNormal;
  in vec3 vColor;
  ${LIGHT_UNIFORMS}
  ${FOG}
  ${SHADOW}
  void main() {
    vec3 n = normalize(vNormal);
    float wrap = max(dot(n, sunDir) * 0.6 + 0.4, 0.0);
    vec3 colour = vColor * (sunColor * wrap * sunShadow(vWorld, n) + skyAmbient * 1.1);
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const trafficVertex = /* glsl */ `
  precision highp float;
  in vec4 aSeg;   // ax, az, bx, bz (scene metres)
  in vec4 aMove;  // lane offset, phase, speed m/s, class + random
  uniform float clockMinutes;
  uniform float trafficClock;
  ${HEIGHT_SAMPLER}
  out vec3 vWorld;
  out vec3 vLocal;
  out vec3 vNormal;
  flat out float vSeed;

  // Traffic through the day: quiet before dawn, peaks morning and evening (generated curve).
  float rush(float m) {
    float h = m / 60.0;
    float morning = exp(-pow((h - 10.0) / 1.8, 2.0));
    float evening = exp(-pow((h - 19.0) / 2.2, 2.0));
    return clamp(0.12 + 0.55 * morning + 0.8 * evening + 0.3 * step(7.0, h) * step(h, 22.0), 0.0, 1.0);
  }

  void main() {
    float seed = fract(aMove.w);
    vSeed = seed;
    vec2 a = aSeg.xy;
    vec2 b = aSeg.zw;
    if (aMove.x < 0.0) { vec2 t = a; a = b; b = t; }
    vec2 d = b - a;
    float len = max(length(d), 1.0);
    vec2 dir = d / len;
    vec2 side = vec2(-dir.y, dir.x);
    float t = fract(aMove.y + trafficClock * aMove.z / len);
    // Only a share of the slots is on the road at this hour; ends fade so loops do not pop.
    float shown = step(seed, rush(clockMinutes)) * smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
    vec2 p = a + d * t + side * abs(aMove.x);
    vec3 local = position * shown;
    vec3 along = vec3(dir.x, 0.0, dir.y);
    vec3 across = vec3(side.x, 0.0, side.y);
    vec3 world = vec3(p.x, heightAt(vec2(p.x, -p.y)) + 0.35, p.y) + along * local.x + across * local.z + vec3(0.0, local.y, 0.0);
    vWorld = world;
    vLocal = position;
    vNormal = along * normal.x + across * normal.z + vec3(0.0, normal.y, 0.0);
    vec4 mv = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const trafficFragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  in vec3 vLocal;
  in vec3 vNormal;
  flat in float vSeed;
  ${LIGHT_UNIFORMS}
  uniform float vehicleLights;
  ${FOG}
  void main() {
    // Generic paint: whites and silvers mostly, some colours; no logos, no plates (docs/16).
    float k = fract(vSeed * 13.7);
    vec3 paint = k < 0.35 ? vec3(0.7) : k < 0.6 ? vec3(0.35) : k < 0.72 ? vec3(0.45, 0.05, 0.04) :
                 k < 0.84 ? vec3(0.06, 0.12, 0.3) : k < 0.92 ? vec3(0.05, 0.25, 0.08) : vec3(0.6, 0.45, 0.04);
    vec3 n = normalize(vNormal);
    vec3 colour = paint * (sunColor * max(dot(n, sunDir), 0.0) + skyAmbient);
    // Head lights at the front, tail lights at the back, after dark.
    float front = step(2.05, vLocal.x);
    float back = step(vLocal.x, -2.05);
    colour += vehicleLights * (front * vec3(1.0, 0.92, 0.75) * 3.0 + back * vec3(1.0, 0.05, 0.02) * 1.5);
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function treeGeometry(): BufferGeometry {
  const crown = new IcosahedronGeometry(1, 0);
  crown.translate(0, 1.55, 0);
  const trunk = new BoxGeometry(0.16, 0.9, 0.16);
  trunk.translate(0, 0.45, 0);
  const parts = [crown, trunk].map((g, i) => {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.deleteAttribute('uv');
    flat.setAttribute('aPart', new BufferAttribute(new Float32Array(flat.getAttribute('position').count).fill(i), 1));
    return flat;
  });
  const merged = mergeGeometries(parts)!;
  merged.computeVertexNormals();
  return merged;
}

export class Life {
  private readonly treeMaterial: ShaderMaterial;
  private readonly trafficMaterial: ShaderMaterial;
  private readonly treeShape = treeGeometry();
  private readonly carShape: BufferGeometry;
  readonly clockMinutes = { value: 720 };
  /** Seconds of traffic movement: advanced each frame, slower in rain (docs/16 section 1). */
  readonly trafficClock = { value: 0 };
  /** Head and tail lights: on after dark and in rain. */
  readonly vehicleLights = { value: 0 };

  constructor(light: SharedLight, heightUniforms: HeightUniforms) {
    this.treeMaterial = new ShaderMaterial({ vertexShader: treeVertex, fragmentShader: treeFragment, uniforms: { ...light, ...heightUniforms } });
    this.trafficMaterial = new ShaderMaterial({
      vertexShader: trafficVertex,
      fragmentShader: trafficFragment,
      uniforms: { ...light, ...heightUniforms, clockMinutes: this.clockMinutes, trafficClock: this.trafficClock, vehicleLights: this.vehicleLights },
    });
    const car = new BoxGeometry(4.2, 1.45, 1.8);
    car.translate(0, 0.72, 0);
    this.carShape = car.toNonIndexed();
  }

  /** Trees of one tile (absolute x, z, height, seed). */
  trees(instances: Float32Array): Mesh | null {
    const count = instances.length / 4;
    if (!count) return null;
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', this.treeShape.getAttribute('position'));
    g.setAttribute('normal', this.treeShape.getAttribute('normal'));
    g.setAttribute('aPart', this.treeShape.getAttribute('aPart'));
    g.setAttribute('aTree', new InstancedBufferAttribute(instances, 4));
    g.instanceCount = count;
    g.boundingSphere = new Sphere(new Vector3(instances[0], 500, instances[1]), 1500);
    const mesh = new Mesh(g, this.treeMaterial);
    mesh.frustumCulled = false;
    return mesh;
  }

  /** Vehicles of one tile; `slots` from trafficInstances (tile-local), placed at the origin. */
  traffic(slots: Float32Array, originX: number, originZ: number): Mesh | null {
    const count = slots.length / 8;
    if (!count) return null;
    const seg = new Float32Array(count * 4);
    const move = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      seg.set([slots[i * 8]! + originX, slots[i * 8 + 1]! + originZ, slots[i * 8 + 2]! + originX, slots[i * 8 + 3]! + originZ], i * 4);
      move.set([slots[i * 8 + 4]!, slots[i * 8 + 5]!, slots[i * 8 + 6]!, slots[i * 8 + 7]!], i * 4);
    }
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', this.carShape.getAttribute('position'));
    g.setAttribute('normal', this.carShape.getAttribute('normal'));
    g.setAttribute('aSeg', new InstancedBufferAttribute(seg, 4));
    g.setAttribute('aMove', new InstancedBufferAttribute(move, 4));
    g.instanceCount = count;
    const mesh = new Mesh(g, this.trafficMaterial);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    return mesh;
  }

  dispose(): void {
    this.treeMaterial.dispose();
    this.trafficMaterial.dispose();
    this.treeShape.dispose();
    this.carShape.dispose();
  }
}
