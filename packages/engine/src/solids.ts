/**
 * Generated solids: city and fort walls, the metro viaduct and stations, landmark models. All of
 * them are generated shapes on real alignments and outlines, and are listed under Generated.
 *
 * `SolidBuilder` collects flat-shaded triangles with a colour and a facade pattern per face.
 * `SolidMaterial` lights them like the buildings. With `drape`, each vertex's y is a height above
 * the terrain under it (walls follow the ridges); without it, y is relative to the mesh origin.
 */

import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial, Sphere, Vector3, type DataTexture } from 'three';
import { FOG, HASH, HEIGHT_SAMPLER, LIGHT_UNIFORMS, SHADOW, type SharedLight } from './shaders';

/** Facade patterns a face can carry (drawn in the fragment shader). */
export const PATTERN = { plain: 0, arches: 1, jharokha: 2, windows: 3, lit: 4 } as const;

export class SolidBuilder {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  /** u along the face, v up the face (metres), pattern id. */
  readonly facade: number[] = [];
  private rgb: [number, number, number] = [0.6, 0.5, 0.4];
  private pattern = 0;

  /** Colour (sRGB hex) and pattern for the faces that follow. */
  paint(hex: string, pattern = 0): this {
    const c = new Color(hex).convertSRGBToLinear();
    this.rgb = [c.r, c.g, c.b];
    this.pattern = pattern;
    return this;
  }

  get triangles(): number {
    return this.position.length / 9;
  }

  /** One triangle; the normal is computed from its winding (counter-clockwise = front). */
  tri(a: number[], b: number[], c: number[], uv?: [number[], number[], number[]]): void {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (const [k, p] of [a, b, c].entries()) {
      this.position.push(p[0]!, p[1]!, p[2]!);
      this.normal.push(nx, ny, nz);
      this.color.push(...this.rgb);
      const f = uv?.[k] ?? [0, 0];
      this.facade.push(f[0]!, f[1]!, this.pattern);
    }
  }

  /** A quad a-b-c-d (counter-clockwise seen from the front) with facade coordinates. */
  quad(a: number[], b: number[], c: number[], d: number[], width = 0, height = 0): void {
    const uv: [number[], number[], number[], number[]] = [[0, 0], [width, 0], [width, height], [0, height]];
    this.tri(a, b, c, [uv[0], uv[1], uv[2]]);
    this.tri(a, c, d, [uv[0], uv[2], uv[3]]);
  }

  /**
   * A vertical prism: ring (x, z pairs, counter-clockwise seen from above, that is clockwise in
   * raw x, z) from y0 to y1, with walls and a flat top. Facade u runs along each wall.
   */
  prism(ring: number[], y0: number, y1: number, top = true): void {
    const n = ring.length / 2;
    const ccw = signedArea(ring) < 0; // scene z points south: counter-clockwise seen from above
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      let [ax, az, bx, bz] = [ring[i * 2]!, ring[i * 2 + 1]!, ring[j * 2]!, ring[j * 2 + 1]!];
      if (!ccw) [ax, az, bx, bz] = [bx, bz, ax, az];
      const w = Math.hypot(bx - ax, bz - az);
      this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], w, y1 - y0);
    }
    if (top) this.cap(ring, y1, true);
  }

  /** A flat polygon at height y facing up (or down), fan-triangulated: for convex rings. */
  cap(ring: number[], y: number, up: boolean): void {
    const n = ring.length / 2;
    const ccw = signedArea(ring) < 0;
    for (let i = 1; i < n - 1; i++) {
      const a = [ring[0]!, y, ring[1]!];
      const b = [ring[i * 2]!, y, ring[i * 2 + 1]!];
      const c = [ring[(i + 1) * 2]!, y, ring[(i + 1) * 2 + 1]!];
      if (ccw === up) this.tri(a, b, c);
      else this.tri(a, c, b);
    }
  }

  /** An axis-aligned or rotated box: centre (x, z), along-axis angle (radians from +x), sizes. */
  box(x: number, z: number, angle: number, length: number, width: number, y0: number, y1: number): void {
    this.prism(rectRing(x, z, angle, length, width), y0, y1, true);
  }

  /** A dome (half sphere) or an onion-ish dome of `radius` on a circle at (x, y, z). */
  dome(x: number, y: number, z: number, radius: number, segments = 12, rise = 1, onion = 0): void {
    const rings = 5;
    const point = (k: number, s: number): number[] => {
      const phi = (k / rings) * (Math.PI / 2);
      const bulge = 1 + onion * Math.sin(phi * 2) * 0.35;
      const r = radius * Math.cos(phi) * bulge;
      const a = (s / segments) * Math.PI * 2;
      return [x + Math.cos(a) * r, y + Math.sin(phi) * radius * rise, z + Math.sin(a) * r];
    };
    for (let k = 0; k < rings; k++) {
      for (let s = 0; s < segments; s++) {
        const a = point(k, s);
        const b = point(k, s + 1);
        const c = point(k + 1, s + 1);
        const d = point(k + 1, s);
        this.tri(a, c, b);
        if (k < rings - 1) this.tri(a, d, c);
      }
    }
    // A finial.
    this.cone(x, y + radius * rise, z, radius * 0.12, radius * 0.5, 6);
  }

  /** A cone (or a tower roof) of base `radius` and `height` at (x, y, z). */
  cone(x: number, y: number, z: number, radius: number, height: number, segments = 8): void {
    for (let s = 0; s < segments; s++) {
      const a0 = (s / segments) * Math.PI * 2;
      const a1 = ((s + 1) / segments) * Math.PI * 2;
      this.tri([x + Math.cos(a0) * radius, y, z + Math.sin(a0) * radius], [x, y + height, z], [x + Math.cos(a1) * radius, y, z + Math.sin(a1) * radius]);
    }
  }

  /** A chhatri: a small domed pavilion on four posts, the signature of Rajput skylines. */
  chhatri(x: number, y: number, z: number, size: number): void {
    const h = size * 1.1;
    const p = size * 0.12;
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      this.box(x + dx * size * 0.4, z + dz * size * 0.4, 0, p, p, y, y + h);
    }
    this.box(x, z, 0, size * 1.1, size * 1.1, y + h, y + h + size * 0.14);
    this.dome(x, y + h + size * 0.14, z, size * 0.48, 10, 1.05, 0.6);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
    g.setAttribute('aColor', new BufferAttribute(new Float32Array(this.color), 3));
    g.setAttribute('aFacade', new BufferAttribute(new Float32Array(this.facade), 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** Signed area of a ring of x, z pairs (positive when counter-clockwise in raw x, z). */
export function signedArea(ring: number[]): number {
  let a = 0;
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += ring[i * 2]! * ring[j * 2 + 1]! - ring[j * 2]! * ring[i * 2 + 1]!;
  }
  return a / 2;
}

/** Rectangle corners around (x, z), `angle` radians from +x along its length. */
export function rectRing(x: number, z: number, angle: number, length: number, width: number): number[] {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const out: number[] = [];
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const lx = (u * length) / 2;
    const lz = (v * width) / 2;
    out.push(x + lx * ca - lz * sa, z + lx * sa + lz * ca);
  }
  return out;
}

const vertex = /* glsl */ `
  precision highp float;
  in vec3 aColor;
  in vec3 aFacade;
  #ifdef DRAPE
  ${HEIGHT_SAMPLER}
  #endif
  out vec3 vWorld;
  out vec3 vNormal;
  out vec3 vColor;
  out vec3 vFacade;
  void main() {
    #ifdef USE_INSTANCING
    mat4 model = modelMatrix * instanceMatrix;
    #else
    mat4 model = modelMatrix;
    #endif
    vec4 world = model * vec4(position, 1.0);
    #ifdef DRAPE
    world.y = heightAt(vec2(world.x, -world.z)) + position.y;
    #endif
    vWorld = world.xyz;
    vNormal = normalize(mat3(model) * normal);
    vColor = aColor;
    vFacade = aFacade;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  in vec3 vNormal;
  in vec3 vColor;
  in vec3 vFacade;
  ${LIGHT_UNIFORMS}
  uniform float diwali;
  uniform float litHome;
  ${FOG}
  ${HASH}
  ${SHADOW}

  float box(vec2 f, vec2 lo, vec2 hi, vec2 fw) {
    vec2 a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
    return a.x * a.y;
  }

  void main() {
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    // Generated colours are softened toward their grey and darkened a little, so they sit with
    // the imagery-coloured city around them.
    vec3 albedo = mix(vec3(dot(vColor, vec3(0.2126, 0.7152, 0.0722))), vColor, 0.8) * 0.72;
    vec3 emit = vec3(0.0);
    float pattern = floor(vFacade.z + 0.5);
    if (pattern > 0.5) {
      // Arched openings (1), dense jharokha windows (2), plain windows (3), lit openings (4).
      vec2 size = pattern < 1.5 ? vec2(3.2, 4.0) : pattern < 2.5 ? vec2(1.6, 2.2) : vec2(3.0, 3.2);
      vec2 cell = vFacade.xy / size;
      vec2 f = fract(cell);
      vec2 fw = fwidth(cell);
      float detail = 1.0 - smoothstep(0.2, 0.45, max(fw.x, fw.y));
      float open = box(f, vec2(0.3, 0.12), vec2(0.7, 0.62), fw);
      vec2 q = (f - vec2(0.5, 0.62)) * vec2(1.0, 1.25);
      open = max(open, (1.0 - smoothstep(0.2 - fw.x, 0.2 + fw.x, length(q))) * step(0.62, f.y));
      open *= step(0.0, vFacade.y) * detail;
      albedo = mix(albedo, albedo * 0.22, open);
      float lit = step(hash12(floor(cell) + vColor.r * 97.0), mix(litHome * 0.8, 0.9, diwali));
      emit = vec3(1.0, 0.6, 0.28) * open * lit * night * 0.9;
      albedo = mix(albedo, albedo * 1.1, (1.0 - open) * detail * step(0.92, f.y));
    }
    float ndl = max(dot(n, sunDir), 0.0);
    vec3 ambient = mix(groundAmbient, skyAmbient, 0.5 + 0.5 * n.y);
    vec3 colour = albedo * (sunColor * ndl * sunShadow(vWorld, n) + ambient) + emit;
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function solidMaterial(
  light: SharedLight,
  heightUniforms: { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } } | null,
): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    defines: heightUniforms ? { DRAPE: '' } : {},
    uniforms: { ...light, ...(heightUniforms ?? {}) },
    side: DoubleSide,
  });
}

/** A mesh from a builder; draped solids get a sphere wide enough for any terrain height. */
export function solidMesh(builder: SolidBuilder, material: ShaderMaterial, draped: boolean): Mesh {
  const geometry = builder.build();
  if (draped && geometry.boundingSphere) {
    const s = geometry.boundingSphere;
    geometry.boundingSphere = new Sphere(new Vector3(s.center.x, 500, s.center.z), s.radius + 700);
  }
  const mesh = new Mesh(geometry, material);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}
