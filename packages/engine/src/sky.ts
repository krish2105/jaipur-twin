/**
 * Sky dome and stars (docs/05 section 7): an analytic gradient from the zenith to a hazy horizon,
 * a glow and disc around the sun, and stars that fade in below -6 degrees. The dome follows the
 * camera and is drawn first, behind everything. Generated, listed in About.
 */

import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
} from 'three';
import { skyFragment, skyVertex, starsFragment, starsVertex, type SharedLight } from './shaders';

const RADIUS = 1000;
const STARS = 1800;

/** Deterministic star directions on the upper hemisphere and a little below (seeded, so every
 * visit shows the same generated sky). */
export function starField(count: number, seed = 7): { positions: Float32Array; bright: Float32Array } {
  let s = seed >>> 0;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const positions = new Float32Array(count * 3);
  const bright = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const y = random() * 1.05 - 0.05;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    positions.set([Math.cos(a) * r * RADIUS, y * RADIUS, Math.sin(a) * r * RADIUS], i * 3);
    bright[i] = random() ** 3;
  }
  return { positions, bright };
}

export class Sky {
  readonly group = new Group();
  private readonly dome: Mesh;
  private readonly stars: Points;

  constructor(light: SharedLight) {
    const domeMaterial = new ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms: { ...light },
      side: BackSide,
      depthWrite: false,
      depthTest: false,
    });
    this.dome = new Mesh(new SphereGeometry(RADIUS, 48, 24), domeMaterial);
    this.dome.renderOrder = -100;
    this.dome.frustumCulled = false;

    const { positions, bright } = starField(STARS);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('aBright', new BufferAttribute(bright, 1));
    const starMaterial = new ShaderMaterial({
      vertexShader: starsVertex,
      fragmentShader: starsFragment,
      uniforms: { stars: light.stars, clouds: light.clouds },
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    this.stars = new Points(geometry, starMaterial);
    this.stars.renderOrder = -99;
    this.stars.frustumCulled = false;
    this.group.add(this.dome, this.stars);
  }

  /** Keep the dome centred on the eye. */
  follow(x: number, y: number, z: number, starsOn: boolean): void {
    this.group.position.set(x, y, z);
    this.group.updateMatrixWorld();
    this.stars.visible = starsOn;
  }

  dispose(): void {
    this.dome.geometry.dispose();
    (this.dome.material as ShaderMaterial).dispose();
    this.stars.geometry.dispose();
    (this.stars.material as ShaderMaterial).dispose();
  }
}
