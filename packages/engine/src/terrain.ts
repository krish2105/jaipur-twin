/**
 * Terrain and ground (docs/05 section 3).
 *
 * DETAIL: 9 x 9 patches, one per 4 km chunk, each drawn with a shared grid geometry at 20, 40 or
 * 80 m spacing chosen by distance, with skirts to hide cracks. Heights come from a float texture
 * in the vertex shader, so three geometries serve all 81 patches. Ground colour: sat_lo.jpg at
 * first paint, then the 10 m satellite tile and its ambient occlusion tile near the camera.
 * REGION: one coarse ring mesh from region_h.png and region_sat.jpg around DETAIL.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  Group,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  NoColorSpace,
  RedFormat,
  ShaderMaterial,
  SRGBColorSpace,
  Sphere,
  Texture,
  Vector3,
  type WebGLRenderer,
} from 'three';
import type { HeightField } from './heightfield';
import type { Manifest } from './manifest';
import { groundFragment, groundVertex, type SharedLight } from './shaders';

export const PATCH_STEPS_M = [20, 40, 80] as const;
const SKIRT_DEPTH_M = 40;
/** Distance from the camera (to the patch edge) below which a finer grid is used. */
const LOD_NEAR_M = 5000;
const LOD_MID_M = 12000;
const REGION_STEP_M = 240;
/** The region ring sits a little under DETAIL so the two never fight where they overlap. */
const REGION_SINK_M = 1.5;

/** A square grid of `size` metres (x east, z running north to -size) with optional skirts. */
export function gridGeometry(size: number, step: number, skirt: boolean, skip?: (x: number, z: number) => boolean): BufferGeometry {
  const n = Math.round(size / step);
  const positions: number[] = [];
  const skirtFlags: number[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      positions.push(i * step, 0, -j * step);
      skirtFlags.push(0);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (skip?.(i * step + step / 2, -(j * step + step / 2))) continue;
      const a = j * (n + 1) + i;
      const b = a + 1;
      const c = a + (n + 1);
      const d = c + 1;
      // Seen from above (+y), with z pointing south, these are counter-clockwise.
      index.push(a, b, d, a, d, c);
    }
  }
  if (skirt) {
    const edge: number[] = [];
    for (let i = 0; i <= n; i++) edge.push(i); // south edge, west to east
    for (let j = 1; j <= n; j++) edge.push(j * (n + 1) + n); // east edge, south to north
    for (let i = n - 1; i >= 0; i--) edge.push(n * (n + 1) + i); // north edge, east to west
    for (let j = n - 1; j >= 0; j--) edge.push(j * (n + 1)); // west edge, north to south
    const first = positions.length / 3;
    for (const v of edge) {
      positions.push(positions[v * 3] ?? 0, 0, positions[v * 3 + 2] ?? 0);
      skirtFlags.push(1);
    }
    for (let k = 0; k < edge.length - 1; k++) {
      const top0 = edge[k] ?? 0;
      const top1 = edge[k + 1] ?? 0;
      const low0 = first + k;
      const low1 = first + k + 1;
      // The ring runs counter-clockwise seen from above, so these face outward.
      index.push(top0, low0, low1, top0, low1, top1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('aSkirt', new BufferAttribute(new Float32Array(skirtFlags), 1));
  geometry.setIndex(index);
  return geometry;
}

function heightTexture(field: HeightField): DataTexture {
  const texture = new DataTexture(field.data, field.w, field.h, RedFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/** An image as a texture. `grey` keeps one channel on the GPU (a quarter of the memory). */
export async function loadImageTexture(url: string, srgb: boolean, grey = false): Promise<Texture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`could not load ${url}`);
  const bitmap = await createImageBitmap(await response.blob(), { imageOrientation: 'none' });
  const texture = new Texture(bitmap);
  if (grey) texture.format = RedFormat;
  texture.flipY = false; // row 0 is the north edge; the shaders count v from the north
  texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

interface Patch {
  mesh: Mesh;
  cx: number;
  cy: number;
  tile: number; // index of the 12 km imagery tile
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  step: number;
}

export class Terrain {
  readonly group = new Group();
  private readonly geometries: BufferGeometry[];
  private readonly patches: Patch[] = [];
  private readonly loMaterial: ShaderMaterial;
  private readonly tileMaterials = new Map<number, ShaderMaterial>();
  private readonly tileLoads = new Map<number, Promise<void>>();
  private readonly aoLoads = new Map<number, Promise<void>>();
  private readonly heightTex: DataTexture;
  private readonly tilesPerSide: number;
  private readonly tileSize: number;
  private disposed = false;
  /** Bytes of imagery and AO textures on the GPU (estimate). */
  textureBytes = 0;

  constructor(
    private readonly m: Manifest,
    private readonly base: string,
    field: HeightField,
    private readonly light: SharedLight,
    satLo: Texture,
  ) {
    this.heightTex = heightTexture(field);
    this.geometries = PATCH_STEPS_M.map((step) => gridGeometry(m.chunk, step, true));
    // Heights are applied in the shader: give culling a sphere that spans the real relief.
    const half = m.chunk / 2;
    const centreY = (field.min + field.max) / 2;
    const radius = Math.hypot(half, half, (field.max - field.min) / 2 + SKIRT_DEPTH_M);
    for (const g of this.geometries) g.boundingSphere = new Sphere(new Vector3(half, centreY, -half), radius);

    const [x0, y0, x1, y1] = m.extent;
    this.tileSize = m.sat.tile * m.sat.res;
    this.tilesPerSide = m.sat.nx;
    this.loMaterial = this.material(satLo, null, [x0, y1, x1 - x0, y1 - y0]);
    this.textureBytes += ((m.extent[2] - m.extent[0]) / m.sat.lo_res) ** 2 * 4;
    for (let cy = 0; cy < m.ncy; cy++) {
      for (let cx = 0; cx < m.ncx; cx++) {
        const mesh = new Mesh(this.geometries[2], this.loMaterial);
        const gx = x0 + cx * m.chunk;
        const gy = y0 + cy * m.chunk;
        mesh.position.set(gx, 0, -gy);
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        const tile = Math.floor((gy - y0) / this.tileSize) * this.tilesPerSide + Math.floor((gx - x0) / this.tileSize);
        this.patches.push({
          mesh, cx, cy, tile, step: PATCH_STEPS_M[2],
          minX: gx, maxX: gx + m.chunk, minZ: -(gy + m.chunk), maxZ: -gy,
        });
        this.group.add(mesh);
      }
    }
  }

  private material(sat: Texture, ao: Texture | null, rect: number[], heightTex = this.heightTex,
    heightGeo = [this.m.extent[0], this.m.extent[3], this.m.height.res], sink = 0): ShaderMaterial {
    return new ShaderMaterial({
      vertexShader: groundVertex,
      fragmentShader: groundFragment,
      uniforms: {
        heightTex: { value: heightTex },
        heightGeo: { value: new Vector3(...heightGeo) },
        skirtDepth: { value: SKIRT_DEPTH_M },
        sink: { value: sink },
        satTex: { value: sat },
        aoTex: { value: ao ?? sat },
        aoOn: { value: ao ? 1 : 0 },
        satRect: { value: rect },
        sunDir: this.light.sunDir,
        fogColor: this.light.fogColor,
        fogDensity: this.light.fogDensity,
      },
    });
  }

  /** Imagery tile (i east, j north) of 12 km: its 10 m satellite texture, then AO when near. */
  private ensureTile(tile: number, wantAo: boolean): void {
    const i = tile % this.tilesPerSide;
    const j = Math.floor(tile / this.tilesPerSide);
    if (!this.tileLoads.has(tile)) {
      const load = loadImageTexture(`${this.base}sat_${i}_${j}.jpg`, true).then((sat) => {
        if (this.disposed) return sat.dispose();
        const gx = this.m.extent[0] + i * this.tileSize;
        const gyNorth = this.m.extent[1] + (j + 1) * this.tileSize;
        this.tileMaterials.set(tile, this.material(sat, null, [gx, gyNorth, this.tileSize, this.tileSize]));
        this.textureBytes += this.m.sat.tile ** 2 * 4 * 1.33;
      });
      this.tileLoads.set(tile, load);
    }
    if (wantAo && !this.aoLoads.has(tile)) {
      const load = (this.tileLoads.get(tile) ?? Promise.resolve()).then(async () => {
        const ao = await loadImageTexture(`${this.base}ao_${i}_${j}.png`, false, true);
        const material = this.tileMaterials.get(tile);
        if (this.disposed || !material) return ao.dispose();
        material.uniforms.aoTex!.value = ao;
        material.uniforms.aoOn!.value = 1;
        this.textureBytes += this.m.ao.tile ** 2 * 1.33;
      });
      this.aoLoads.set(tile, load);
    }
  }

  /** Pick each patch's grid spacing and imagery for the camera position. */
  update(eyeX: number, eyeZ: number): void {
    for (const p of this.patches) {
      const dx = Math.max(p.minX - eyeX, 0, eyeX - p.maxX);
      const dz = Math.max(p.minZ - eyeZ, 0, eyeZ - p.maxZ);
      const d = Math.hypot(dx, dz);
      const level = d < LOD_NEAR_M ? 0 : d < LOD_MID_M ? 1 : 2;
      p.mesh.geometry = this.geometries[level]!;
      if (d < LOD_MID_M + 4000) this.ensureTile(p.tile, d < 8000);
      const material = this.tileMaterials.get(p.tile);
      if (material && p.mesh.material !== material) p.mesh.material = material;
    }
  }

  /** Imagery tiles that the camera can see now and that are still loading. */
  pendingImagery(): Promise<void>[] {
    return [...this.tileLoads.values()];
  }

  async addRegion(regionField: HeightField, regionSat: Texture): Promise<void> {
    const [rx0, ry0, rx1, ry1] = this.m.region.extent;
    const [x0, y0, x1, y1] = this.m.extent;
    const size = rx1 - rx0;
    const margin = REGION_STEP_M;
    const geometry = gridGeometry(size, REGION_STEP_M, false, (x, z) => {
      const gx = rx0 + x;
      const gy = ry0 - z;
      return gx > x0 + margin && gx < x1 - margin && gy > y0 + margin && gy < y1 - margin;
    });
    const material = this.material(regionSat, null, [rx0, ry1, size, ry1 - ry0], heightTexture(regionField),
      [rx0, ry1, this.m.region.height.res], REGION_SINK_M);
    const mesh = new Mesh(geometry, material);
    mesh.position.set(rx0, 0, -ry0);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    this.group.add(mesh);
    this.textureBytes += regionField.w * regionField.h * 4 + 1800 * 1800 * 4 * 1.33;
  }

  /** Upload what is ready now, so the first frame does not stall. */
  warm(renderer: WebGLRenderer): void {
    renderer.initTexture(this.heightTex);
  }

  dispose(): void {
    this.disposed = true;
    for (const g of this.geometries) g.dispose();
    this.heightTex.dispose();
    this.loMaterial.dispose();
    for (const material of this.tileMaterials.values()) {
      (material.uniforms.satTex?.value as Texture | undefined)?.dispose();
      (material.uniforms.aoTex?.value as Texture | undefined)?.dispose();
      material.dispose();
    }
    this.group.traverse((o) => {
      if (o instanceof Mesh && !this.geometries.includes(o.geometry)) o.geometry.dispose();
    });
  }
}
