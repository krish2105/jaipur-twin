/**
 * Rain streaks (docs/16 section 1): instanced thin quads in a box that follows the camera,
 * recycled as they fall (a wrap in the vertex shader, no CPU work), tilted by the wind, lit by
 * the sky and faded by depth. Count by tier from config/realism.yaml. Light rain is thin and
 * bright against dark backgrounds, almost invisible against the sky. Off under reduced motion.
 * Generated, listed in About.
 */

import {
  AdditiveBlending,
  BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
} from 'three';
import { LIGHT_UNIFORMS, type SharedLight } from './shaders';

/** Seeded positions inside a box (x, y, z), one per streak. Pure, for tests. */
export function streakOffsets(count: number, box: number[], seed = 3): Float32Array {
  let s = seed >>> 0;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) out.set([random() * box[0]!, random() * box[1]!, random() * box[2]!, random()], i * 4);
  return out;
}

const vertex = /* glsl */ `
  precision highp float;
  in vec4 aDrop; // x, y, z inside the box, random
  uniform vec3 box;
  uniform vec3 fall; // metres per second, including the wind
  uniform vec3 eye;
  uniform float time;
  out float vFade;
  void main() {
    // World position recycled inside a box centred on the eye.
    vec3 p = aDrop.xyz + fall * time * (0.85 + 0.3 * aDrop.w);
    vec3 corner = eye - box * 0.5;
    vec3 world = corner + mod(p - corner, box);
    vec3 dir = normalize(fall);
    vec3 toEye = normalize(eye - world);
    vec3 side = normalize(cross(dir, toEye));
    float len = 0.55 + 0.35 * aDrop.w;
    vec3 v = world + dir * position.y * len + side * position.x * 0.012;
    float d = distance(world, eye);
    vFade = smoothstep(0.6, 2.5, d) * (1.0 - smoothstep(box.x * 0.3, box.x * 0.5, d));
    gl_Position = projectionMatrix * viewMatrix * vec4(v, 1.0);
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  in float vFade;
  ${LIGHT_UNIFORMS}
  void main() {
    vec3 tint = skyAmbient * 0.9 + vec3(1.0, 0.62, 0.32) * night * 0.08;
    float a = vFade * rain * 0.16;
    gl_FragColor = vec4(tint * a, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Rain {
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly max: number;

  constructor(light: SharedLight, box: number[], fallSpeed: number, wind: number[], maxStreaks: number) {
    this.max = Math.max(1, maxStreaks);
    this.geometry = new InstancedBufferGeometry();
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometry.setAttribute('aDrop', new InstancedBufferAttribute(streakOffsets(this.max, box), 4));
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        ...light,
        box: { value: new Vector3(box[0], box[1], box[2]) },
        fall: { value: new Vector3(wind[0] ?? 0, -fallSpeed, wind[2] ?? 0) },
        eye: { value: new Vector3() },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  /** Show `count` streaks around the eye (0 hides them). */
  update(eye: Vector3, count: number): void {
    const n = Math.min(this.max, Math.max(0, Math.round(count)));
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    (this.material.uniforms.eye!.value as Vector3).copy(eye);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
