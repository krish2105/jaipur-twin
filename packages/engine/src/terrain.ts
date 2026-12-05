/**
 * Terrain and ground (docs/05 section 3).
 *
 * DETAIL: 9 x 9 patches, one per 4 km chunk, each drawn with a shared grid geometry at 20, 40 or
 * 80 m spacing chosen by distance, with skirts to hide cracks. Heights come from one float
 * texture read in the vertex shader. It starts as the 80 m first-paint raster (height_lo.png),
 * upsampled; the 20 m tile of each chunk replaces its part as the camera comes near, so the first
 * view needs a fraction of the bytes (docs/14 #61). Ground colour: sat_lo.jpg at first paint,
 * then the 12 km satellite tile, the chunk's ambient occlusion and its masks near the camera.
 * REGION: one coarse ring mesh around DETAIL, added after the first view is complete.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  NoColorSpace,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  Sphere,
  Texture,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type WebGLRenderer,
} from 'three';
import { decodeImagePixels, unpackElevation, writeTile, type HeightField } from './heightfield';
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
/** At most this many terrain images in flight, nearest first. */
const MAX_LOADS = 4;

/** How near (metres from the camera to a patch) each kind of tile is fetched. */
export interface TerrainRadii {
  height: number;
  sat: number;
  ao: number;
  masks: number;
}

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

function floatTexture(data: Float32Array, w: number, h: number): DataTexture {
  const texture = new DataTexture(data, w, h, RedFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function solidTexture(r: number, g: number, b: number): DataTexture {
  const texture = new DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, RGBAFormat, UnsignedByteType);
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

type Kind = 'height' | 'sat' | 'ao' | 'masks';

interface Patch {
  mesh: Mesh;
  material: ShaderMaterial;
  cx: number;
  cy: number;
  /** Index of the 12 km imagery tile. */
  satTile: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  distance: number;
}

export class Terrain {
  readonly group = new Group();
  /** The height texture and its placement, shared by every draped material (roads, water...). */
  readonly heightUniforms: { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } };
  private readonly geometries: BufferGeometry[];
  private readonly patches: Patch[] = [];
  private readonly white = solidTexture(255, 255, 255);
  private readonly black = solidTexture(0, 0, 0);
  private readonly satTextures = new Map<number, Texture>();
  private readonly loaded = new Set<string>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly owned: Texture[] = [];
  private readonly maskPixels = new Map<string, { data: Uint8ClampedArray; w: number; h: number }>();
  private readonly satTileSize: number;
  private readonly satPerSide: number;
  private disposed = false;
  private regionAdded = false;
  /** Called when a chunk's 20 m heights replace the first-paint heights. */
  onHeights: ((cx: number, cy: number) => void) | null = null;
  /** Bytes of terrain textures on the GPU (estimate). */
  textureBytes = 0;

  constructor(
    private readonly m: Manifest,
    private readonly base: string,
    private readonly field: HeightField,
    private readonly light: SharedLight,
    satLo: Texture,
    private readonly renderer: WebGLRenderer,
  ) {
    const heightTex = floatTexture(field.data, field.w, field.h);
    this.heightUniforms = {
      heightTex: { value: heightTex },
      heightGeo: { value: new Vector3(m.extent[0], m.extent[3], m.height.res) },
    };
    this.textureBytes += field.w * field.h * 4;
    this.geometries = PATCH_STEPS_M.map((step) => gridGeometry(m.chunk, step, true));
    // Heights are applied in the shader: give culling a sphere that spans the real relief.
    const half = m.chunk / 2;
    const reliefMin = field.min - 60;
    const reliefMax = field.max + 60;
    const radius = Math.hypot(half, half, (reliefMax - reliefMin) / 2 + SKIRT_DEPTH_M);
    for (const g of this.geometries) g.boundingSphere = new Sphere(new Vector3(half, (reliefMin + reliefMax) / 2, -half), radius);

    const [x0, y0, x1, y1] = m.extent;
    this.satTileSize = m.sat.tile * m.sat.res;
    this.satPerSide = m.sat.nx;
    this.textureBytes += ((x1 - x0) / m.sat.lo_res) ** 2 * 4;
    for (let cy = 0; cy < m.ncy; cy++) {
      for (let cx = 0; cx < m.ncx; cx++) {
        const gx = x0 + cx * m.chunk;
        const gy = y0 + cy * m.chunk;
        const material = this.material(satLo, [x0, y1, x1 - x0, y1 - y0]);
        const mesh = new Mesh(this.geometries[2], material);
        mesh.position.set(gx, 0, -gy);
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        const satTile = Math.floor((gy - y0) / this.satTileSize) * this.satPerSide + Math.floor((gx - x0) / this.satTileSize);
        this.patches.push({ mesh, material, cx, cy, satTile, minX: gx, maxX: gx + m.chunk, minZ: -(gy + m.chunk), maxZ: -gy, distance: Infinity });
        this.group.add(mesh);
      }
    }
  }

  private material(sat: Texture, rect: number[], heightUniforms = this.heightUniforms, sink = 0): ShaderMaterial {
    return new ShaderMaterial({
      vertexShader: groundVertex,
      fragmentShader: groundFragment,
      uniforms: {
        ...heightUniforms,
        skirtDepth: { value: SKIRT_DEPTH_M },
        sink: { value: sink },
        satTex: { value: sat },
        satRect: { value: new Vector4(...rect) },
        aoTex: { value: this.white },
        aoRect: { value: new Vector4(0, 0, 1, 1) },
        aoOn: { value: 0 },
        maskTex: { value: this.black },
        maskRect: { value: new Vector4(0, 0, 1, 1) },
        maskOn: { value: 0 },
        ...this.light,
      },
    });
  }

  private patchRect(p: Patch): Vector4 {
    return new Vector4(p.minX, -p.minZ, this.m.chunk, this.m.chunk);
  }

  /** Pick each patch's grid spacing and fetch the tiles it is near enough for, nearest first. */
  update(eyeX: number, eyeZ: number, radii: TerrainRadii): void {
    const wanted: { key: string; kind: Kind; patch: Patch; d: number }[] = [];
    for (const p of this.patches) {
      const dx = Math.max(p.minX - eyeX, 0, eyeX - p.maxX);
      const dz = Math.max(p.minZ - eyeZ, 0, eyeZ - p.maxZ);
      const d = Math.hypot(dx, dz);
      p.distance = d;
      const level = d < LOD_NEAR_M ? 0 : d < LOD_MID_M ? 1 : 2;
      p.mesh.geometry = this.geometries[level]!;
      const want = (kind: Kind, radius: number, key: string) => {
        if (d < radius && !this.loaded.has(key) && !this.loading.has(key)) wanted.push({ key, kind, patch: p, d });
      };
      want('height', radii.height, `h_${p.cx}_${p.cy}`);
      want('sat', radii.sat, `sat_${p.satTile}`);
      want('ao', radii.ao, `ao_${p.cx}_${p.cy}`);
      want('masks', radii.masks, `masks_${p.cx}_${p.cy}`);
      // Patches of a 12 km tile that arrived while they were far still pick it up.
      const sat = this.satTextures.get(p.satTile);
      if (sat && p.material.uniforms.satTex!.value !== sat && d < radii.sat + this.m.chunk) this.useSat(p, sat);
    }
    if (this.loading.size >= MAX_LOADS || !wanted.length) return;
    // Heights first (they place everything), then imagery, then shading.
    const order: Record<Kind, number> = { height: 0, sat: 1, ao: 2, masks: 3 };
    wanted.sort((a, b) => a.d - b.d || order[a.kind] - order[b.kind]);
    const seen = new Set<string>();
    for (const w of wanted) {
      if (this.loading.size >= MAX_LOADS) break;
      if (seen.has(w.key)) continue;
      seen.add(w.key);
      this.start(w.key, w.kind, w.patch);
    }
  }

  private start(key: string, kind: Kind, p: Patch): void {
    const load = this.fetchTile(kind, p)
      .then(() => {
        this.loaded.add(key);
      })
      .catch(() => {
        // A missing tile leaves the first-paint data in place; it is not fatal.
        this.loaded.add(key);
      })
      .finally(() => this.loading.delete(key));
    this.loading.set(key, load);
  }

  private async fetchTile(kind: Kind, p: Patch): Promise<void> {
    const m = this.m;
    if (kind === 'height') {
      const px = await decodeImagePixels(`${this.base}h_${p.cx}_${p.cy}.png`);
      if (this.disposed) return;
      const tile = unpackElevation(px.data, px.w, px.h, m.zmin, m.zstep);
      const at = writeTile(this.field, tile, p.cx, p.cy, m.height.tile);
      const source = floatTexture(tile, px.w, px.h);
      this.renderer.copyTextureToTexture(source, this.heightUniforms.heightTex.value, null, new Vector2(at.col, at.row));
      source.dispose();
      this.onHeights?.(p.cx, p.cy);
      return;
    }
    if (kind === 'sat') {
      const i = p.satTile % this.satPerSide;
      const j = Math.floor(p.satTile / this.satPerSide);
      const sat = await loadImageTexture(`${this.base}sat_${i}_${j}.jpg`, true);
      if (this.disposed) return void sat.dispose();
      this.satTextures.set(p.satTile, sat);
      this.owned.push(sat);
      this.textureBytes += m.sat.tile ** 2 * 4 * 1.33;
      for (const other of this.patches) if (other.satTile === p.satTile) this.useSat(other, sat);
      return;
    }
    const u = p.material.uniforms;
    if (kind === 'masks') {
      // Masks stay readable on the CPU too: trees are placed from their tree channel.
      const px = await decodeImagePixels(`${this.base}masks_${p.cx}_${p.cy}.png`);
      if (this.disposed) return;
      const texture = new DataTexture(new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength), px.w, px.h, RGBAFormat, UnsignedByteType);
      texture.flipY = false;
      texture.minFilter = LinearMipmapLinearFilter;
      texture.magFilter = LinearFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;
      this.owned.push(texture);
      this.maskPixels.set(`${p.cx}_${p.cy}`, { data: px.data, w: px.w, h: px.h });
      u.maskTex!.value = texture;
      u.maskRect!.value = this.patchRect(p);
      u.maskOn!.value = 1;
      this.textureBytes += m.masks.tile ** 2 * 4 * 1.33;
      return;
    }
    const texture = await loadImageTexture(`${this.base}${kind}_${p.cx}_${p.cy}.png`, false, true);
    if (this.disposed) return void texture.dispose();
    this.owned.push(texture);
    {
      u.aoTex!.value = texture;
      u.aoRect!.value = this.patchRect(p);
      u.aoOn!.value = 1;
      this.textureBytes += m.ao.tile ** 2 * 1.33;
    }
  }

  private useSat(p: Patch, sat: Texture): void {
    const [x0, y0] = this.m.extent;
    const i = p.satTile % this.satPerSide;
    const j = Math.floor(p.satTile / this.satPerSide);
    p.material.uniforms.satTex!.value = sat;
    p.material.uniforms.satRect!.value = new Vector4(x0 + i * this.satTileSize, y0 + (j + 1) * this.satTileSize, this.satTileSize, this.satTileSize);
  }

  /** Terrain images that are loading now (the first view waits for them). */
  pendingImagery(): Promise<void>[] {
    return [...this.loading.values()];
  }

  /** The tree channel (0-255) of the masks at a scene point, or -1 where they are not loaded. */
  treeMaskAt(x: number, z: number): number {
    const m = this.m;
    const cx = Math.floor((x - m.extent[0]) / m.chunk);
    const cy = Math.floor((-z - m.extent[1]) / m.chunk);
    const tile = this.maskPixels.get(`${cx}_${cy}`);
    if (!tile) return -1;
    const col = Math.min(tile.w - 1, Math.max(0, Math.floor((x - (m.extent[0] + cx * m.chunk)) / m.masks.res)));
    const row = Math.min(tile.h - 1, Math.max(0, Math.floor((m.extent[1] + (cy + 1) * m.chunk + z) / m.masks.res)));
    return tile.data[(row * tile.w + col) * 4 + 1] ?? 0;
  }

  hasMasks(cx: number, cy: number): boolean {
    return this.maskPixels.has(`${cx}_${cy}`);
  }

  /** Is the 20 m height of chunk (cx, cy) in place? */
  hasHeights(cx: number, cy: number): boolean {
    return this.loaded.has(`h_${cx}_${cy}`);
  }

  async addRegion(regionField: HeightField, regionSat: Texture): Promise<void> {
    if (this.regionAdded || this.disposed) return;
    this.regionAdded = true;
    const [rx0, ry0, rx1, ry1] = this.m.region.extent;
    const [x0, y0, x1, y1] = this.m.extent;
    const size = rx1 - rx0;
    const margin = REGION_STEP_M;
    const geometry = gridGeometry(size, REGION_STEP_M, false, (x, z) => {
      const gx = rx0 + x;
      const gy = ry0 - z;
      return gx > x0 + margin && gx < x1 - margin && gy > y0 + margin && gy < y1 - margin;
    });
    const regionTex = floatTexture(regionField.data, regionField.w, regionField.h);
    this.owned.push(regionTex, regionSat);
    const material = this.material(regionSat, [rx0, ry1, size, ry1 - ry0], {
      heightTex: { value: regionTex },
      heightGeo: { value: new Vector3(rx0, ry1, this.m.region.height.res) },
    }, REGION_SINK_M);
    const mesh = new Mesh(geometry, material);
    mesh.position.set(rx0, 0, -ry0);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    this.group.add(mesh);
    this.textureBytes += regionField.w * regionField.h * 4 + this.m.region.sat.w * this.m.region.sat.h * 4 * 1.33;
  }

  /** Upload what is ready now, so the first frame does not stall. */
  warm(): void {
    this.renderer.initTexture(this.heightUniforms.heightTex.value);
  }

  dispose(): void {
    this.disposed = true;
    for (const g of this.geometries) g.dispose();
    this.heightUniforms.heightTex.value.dispose();
    this.white.dispose();
    this.black.dispose();
    for (const t of this.owned) t.dispose();
    for (const p of this.patches) p.material.dispose();
    this.group.traverse((o) => {
      if (o instanceof Mesh && !this.geometries.includes(o.geometry)) {
        o.geometry.dispose();
        if (!this.patches.some((p) => p.mesh === o)) (o.material as ShaderMaterial).dispose();
      }
    });
  }
}
