/**
 * Lines draped on the terrain with a width in screen pixels (docs/05 section 12): ward outlines,
 * the DETAIL edge, underground and under-construction metro. Each piece is a quad expanded in the
 * vertex shader; points are split every 25 m so the line follows the ground.
 */

import { BufferAttribute, BufferGeometry, Color, Mesh, ShaderMaterial, Sphere, Vector2, Vector3, type DataTexture } from 'three';
import { subdivide } from './roads';
import { HEIGHT_SAMPLER } from './shaders';

const STEP_M = 25;

export interface LineStyle {
  /** sRGB hex. */
  color: string;
  widthPx: number;
  opacity: number;
  /** Dash and gap lengths in metres; 0 for a solid line. */
  dash?: number;
  gap?: number;
  /** Metres above the ground. */
  lift?: number;
}

const vertex = /* glsl */ `
  precision highp float;
  in vec4 aSeg;    // a.x, a.z, b.x, b.z
  in vec3 aCorner; // end (0 at a, 1 at b), side (-1, 1), distance at a
  uniform vec2 resolution;
  uniform float widthPx;
  uniform float lift;
  ${HEIGHT_SAMPLER}
  out float vDist;
  vec4 clipOf(vec2 xz) {
    float y = heightAt(vec2(xz.x, -xz.y)) + lift;
    return projectionMatrix * viewMatrix * vec4(xz.x, y, xz.y, 1.0);
  }
  void main() {
    vec4 ca = clipOf(aSeg.xy);
    vec4 cb = clipOf(aSeg.zw);
    if (ca.w <= 0.0 || cb.w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec2 sa = ca.xy / ca.w * resolution * 0.5;
    vec2 sb = cb.xy / cb.w * resolution * 0.5;
    vec2 dir = sb - sa;
    float l = length(dir);
    dir = l > 1e-4 ? dir / l : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    vec4 c = aCorner.x < 0.5 ? ca : cb;
    c.xy += nrm * aCorner.y * widthPx / resolution * c.w;
    gl_Position = c;
    vDist = aCorner.z + aCorner.x * length(aSeg.zw - aSeg.xy);
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  in float vDist;
  uniform vec3 color;
  uniform float opacity;
  uniform float dash;
  uniform float gap;
  void main() {
    if (dash > 0.0 && mod(vDist, dash + gap) > dash) discard;
    gl_FragColor = vec4(color, opacity);
    #include <colorspace_fragment>
  }
`;

/** Quads for polylines (x, z pairs). */
export function lineGeometry(lines: number[][]): BufferGeometry {
  const seg: number[] = [];
  const corner: number[] = [];
  const index: number[] = [];
  for (const line of lines) {
    const pts = subdivide(line, STEP_M);
    let dist = 0;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const s = [pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!];
      const first = seg.length / 4;
      for (const [end, side] of [[0, -1], [0, 1], [1, 1], [1, -1]] as const) {
        seg.push(...s);
        corner.push(end, side, dist);
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
      dist += Math.hypot(s[2]! - s[0]!, s[3]! - s[1]!);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('aSeg', new BufferAttribute(new Float32Array(seg), 4));
  g.setAttribute('aCorner', new BufferAttribute(new Float32Array(corner), 3));
  // three.js needs a position attribute to count vertices.
  g.setAttribute('position', new BufferAttribute(new Float32Array(corner.length), 3));
  g.setIndex(index);
  g.boundingSphere = new Sphere(new Vector3(0, 500, 0), 80_000);
  return g;
}

export class DrapedLines {
  readonly mesh: Mesh;
  readonly resolution: { value: Vector2 };

  constructor(
    lines: number[][],
    style: LineStyle,
    heightUniforms: { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } },
    resolution: { value: Vector2 },
  ) {
    this.resolution = resolution;
    const material = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        ...heightUniforms,
        resolution,
        widthPx: { value: style.widthPx },
        lift: { value: style.lift ?? 1.5 },
        color: { value: new Color(style.color).convertSRGBToLinear() },
        opacity: { value: style.opacity },
        dash: { value: style.dash ?? 0 },
        gap: { value: style.gap ?? 0 },
      },
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new Mesh(lineGeometry(lines), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}
