/**
 * Near-field sun shadows (docs/05 section 9): one directional shadow map at High (2048) and Ultra
 * (4096), fitted to the facade radius around the camera target, snapped to whole texels so it
 * does not shimmer, and re-rendered only when the sun moves, the target moves by more than 5 % of
 * the radius, or new buildings arrive. Casters: streamed buildings and landmark models (layer 1).
 * Depth is packed into RGBA8, which every WebGL 2 device can render to; receivers read it with a
 * 3 x 3 PCF (shaders.ts SHADOW). Generated light, listed in About.
 */

import {
  Matrix4,
  NearestFilter,
  OrthographicCamera,
  ShaderMaterial,
  Vector3,
  WebGLRenderTarget,
  type Scene,
  type WebGLRenderer,
} from 'three';
import type { SharedLight } from './shaders';

export const CASTER_LAYER = 1;
/** Depth bias, metres along the sun's direction. */
const SHADOW_BIAS_M = 0.5;

const depthVertex = /* glsl */ `
  precision highp float;
  uniform mat4 lightMatrix;
  out float vDepth;
  void main() {
    #ifdef USE_INSTANCING
    vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #else
    vec4 world = modelMatrix * vec4(position, 1.0);
    #endif
    vec4 p = lightMatrix * world;
    vDepth = p.z / p.w * 0.5 + 0.5;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const depthFragment = /* glsl */ `
  precision highp float;
  in float vDepth;
  vec4 packDepth(float v) {
    vec4 enc = vec4(1.0, 255.0, 65025.0, 16581375.0) * clamp(v, 0.0, 0.999999);
    enc = fract(enc);
    enc -= enc.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
    return enc;
  }
  void main() {
    gl_FragColor = packDepth(vDepth);
  }
`;

/** The texel-snapped centre of a shadow box: moves in whole texels across the light's view. */
export function snapToTexel(centre: Vector3, view: Matrix4, texel: number): Vector3 {
  const inLight = centre.clone().applyMatrix4(view);
  inLight.x = Math.round(inLight.x / texel) * texel;
  inLight.y = Math.round(inLight.y / texel) * texel;
  return inLight.applyMatrix4(view.clone().invert());
}

export class SunShadows {
  private target: WebGLRenderTarget | null = null;
  private size = 0;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 1, 10_000);
  private readonly material: ShaderMaterial;
  private readonly lightMatrix = { value: new Matrix4() };
  private readonly last = { x: Infinity, z: Infinity, sun: new Vector3(), radius: 0 };
  private dirty = true;

  constructor(private readonly light: SharedLight) {
    this.material = new ShaderMaterial({ vertexShader: depthVertex, fragmentShader: depthFragment, uniforms: { lightMatrix: this.lightMatrix } });
    this.camera.layers.set(CASTER_LAYER);
  }

  /** 0 turns shadows off (Lite, Low, Medium). */
  setSize(size: number): void {
    if (size === this.size) return;
    this.size = size;
    this.target?.dispose();
    this.target = null;
    if (size > 0) {
      this.target = new WebGLRenderTarget(size, size, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: true });
      this.light.shadowMap.value = this.target.texture;
      this.light.shadowTexel.value = 1 / size;
    }
    this.light.shadowOn.value = 0;
    this.dirty = true;
  }

  /** New casters arrived (tiles, models): render again at the next update. */
  invalidate(): void {
    this.dirty = true;
  }

  get enabled(): boolean {
    return this.size > 0;
  }

  update(renderer: WebGLRenderer, scene: Scene, centre: Vector3, radius: number): void {
    const sun = this.light.sunDir.value;
    if (!this.target || sun.y < 0.035) {
      this.light.shadowOn.value = 0;
      return;
    }
    const moved = Math.hypot(centre.x - this.last.x, centre.z - this.last.z) > radius * 0.05;
    const sunMoved = sun.distanceTo(this.last.sun) > 1e-4;
    if (!this.dirty && !moved && !sunMoved && radius === this.last.radius) return;
    this.dirty = false;
    this.last.x = centre.x;
    this.last.z = centre.z;
    this.last.sun.copy(sun);
    this.last.radius = radius;

    const distance = radius * 3;
    const eye = centre.clone().addScaledVector(sun, distance);
    this.camera.position.copy(eye);
    this.camera.up.set(0, 1, 0);
    if (Math.abs(sun.y) > 0.99) this.camera.up.set(0, 0, -1);
    this.camera.lookAt(centre);
    this.camera.updateMatrixWorld();
    // Snap the box to whole texels so orbiting does not make the edges crawl.
    const texel = (2 * radius) / this.size;
    const snapped = snapToTexel(centre, this.camera.matrixWorldInverse, texel);
    this.camera.position.copy(snapped).addScaledVector(sun, distance);
    this.camera.lookAt(snapped);
    this.camera.left = -radius;
    this.camera.right = radius;
    this.camera.top = radius;
    this.camera.bottom = -radius;
    this.camera.near = 1;
    this.camera.far = distance * 2;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    const projection = new Matrix4().makeOrthographic(-radius, radius, radius, -radius, 1, distance * 2);
    this.lightMatrix.value.multiplyMatrices(projection, this.camera.matrixWorldInverse);
    (this.light.shadowMatrix.value as Matrix4).copy(this.lightMatrix.value);
    this.light.shadowBias.value = SHADOW_BIAS_M / (distance * 2 - 1);

    const previousTarget = renderer.getRenderTarget();
    const previousOverride = scene.overrideMaterial;
    const background = scene.background;
    scene.overrideMaterial = this.material;
    scene.background = null;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0xffffff, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(previousTarget);
    scene.overrideMaterial = previousOverride;
    scene.background = background;
    this.light.shadowOn.value = 1;
  }

  dispose(): void {
    this.target?.dispose();
    this.material.dispose();
  }
}
