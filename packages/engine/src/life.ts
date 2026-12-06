/**
 * Trees on the GPU (docs/05 section 10) and the clocks of the generated traffic (vehicles.ts):
 * trees stand where the land-cover mask shows tree cover (never inside a footprint: the worker
 * drops those candidates), with a shape and colour of their own. Generated, listed in About.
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
  private readonly treeShape = treeGeometry();
  readonly clockMinutes = { value: 720 };
  /** Seconds of traffic movement: advanced each frame, slower in rain (docs/16 section 1). */
  readonly trafficClock = { value: 0 };
  /** Head and tail lights: on after dark and in rain. */
  readonly vehicleLights = { value: 0 };

  constructor(light: SharedLight, heightUniforms: HeightUniforms) {
    this.treeMaterial = new ShaderMaterial({ vertexShader: treeVertex, fragmentShader: treeFragment, uniforms: { ...light, ...heightUniforms } });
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

  dispose(): void {
    this.treeMaterial.dispose();
    this.treeShape.dispose();
  }
}
