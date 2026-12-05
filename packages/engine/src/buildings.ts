/**
 * Building tile meshes on the GPU (docs/05 section 4): one draw call per tile, attributes packed
 * 12 bytes a vertex, a per-tile data texture read with texelFetch. Also the far LOD material,
 * which hides itself over tiles whose real buildings are resident.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  Mesh,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  Sphere,
  UnsignedByteType,
  Vector3,
} from 'three';
import { DEFAULT_SKIRT_DM, meshBytes, type TileMesh } from './mesh';

const SKIRT_M = DEFAULT_SKIRT_DM / 10;
import { buildingFragment, buildingVertex, type SharedLight } from './shaders';

export interface TileObject {
  mesh: Mesh;
  bytes: number;
}

export class BuildingMaterials {
  /** 1 where a tile's real buildings are on screen; the far LOD skips those cells. */
  readonly resident: DataTexture;
  private readonly residentData: Uint8Array;

  constructor(
    private readonly light: SharedLight,
    private readonly tilesX: number,
    tilesY: number,
    private readonly gridWest: number,
    private readonly gridSouth: number,
    private readonly tileM: number,
  ) {
    this.residentData = new Uint8Array(tilesX * tilesY);
    this.resident = new DataTexture(this.residentData, tilesX, tilesY, RedFormat, UnsignedByteType);
    this.resident.minFilter = NearestFilter;
    this.resident.magFilter = NearestFilter;
    this.resident.flipY = false;
    this.resident.needsUpdate = true;
  }

  setResident(tx: number, ty: number, on: boolean): void {
    const value = on ? 255 : 0;
    const at = ty * this.tilesX + tx;
    if (this.residentData[at] === value) return;
    this.residentData[at] = value;
    this.resident.needsUpdate = true;
  }

  material(data: DataTexture, dataWidth: number, far: boolean): ShaderMaterial {
    return new ShaderMaterial({
      vertexShader: buildingVertex,
      fragmentShader: buildingFragment,
      uniforms: {
        dataTex: { value: data },
        dataWidth: { value: dataWidth },
        farMode: { value: far ? 1 : 0 },
        residentTex: { value: this.resident },
        residentGrid: { value: new Vector3(this.gridWest, this.gridSouth, this.tileM) },
        skirtM: { value: SKIRT_M },
        ...this.light,
      },
    });
  }

  /**
   * Put a worker-built mesh on the GPU at its tile's south-west corner.
   * `originX`, `originZ`: scene corner; `zmin`: the manifest's elevation origin in metres.
   */
  createTile(mesh: TileMesh, originX: number, originZ: number, zmin: number, far = false): TileObject {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(mesh.position, 3));
    geometry.setAttribute('aN', new BufferAttribute(mesh.normal, 2));
    geometry.setAttribute('aU', new BufferAttribute(mesh.along, 1));
    geometry.setAttribute('aB', new BufferAttribute(mesh.building, 1));
    geometry.setIndex(new BufferAttribute(mesh.index, 1));
    // Local units: planar quanta across, decimetres up. Spheres are cheap to over-size.
    const span = (far ? 4000 : 1000) / mesh.planarM;
    geometry.boundingSphere = new Sphere(
      new Vector3(span / 2, mesh.yMaxDm / 2, -span / 2),
      Math.hypot(span, span, mesh.yMaxDm) * 0.75,
    );
    const data = new DataTexture(mesh.data, mesh.dataWidth, mesh.dataHeight, RGBAFormat, UnsignedByteType);
    data.minFilter = NearestFilter;
    data.magFilter = NearestFilter;
    data.flipY = false;
    data.generateMipmaps = false;
    data.needsUpdate = true;
    const object = new Mesh(geometry, this.material(data, mesh.dataWidth, far));
    object.position.set(originX, zmin + mesh.yMinDm / 10, originZ);
    object.scale.set(mesh.planarM, 0.1, mesh.planarM);
    object.updateMatrix();
    object.matrixAutoUpdate = false;
    return { mesh: object, bytes: meshBytes(mesh) };
  }

  disposeTile(tile: TileObject): void {
    tile.mesh.geometry.dispose();
    const material = tile.mesh.material as ShaderMaterial;
    (material.uniforms.dataTex?.value as DataTexture | undefined)?.dispose();
    material.dispose();
  }

  dispose(): void {
    this.resident.dispose();
  }
}

/** Height added above the terrain range when testing a tile against the frustum (tallest is 150 m). */
export const TILE_Y_ALLOWANCE_M = 160;
