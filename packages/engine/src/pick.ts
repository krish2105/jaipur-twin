/**
 * Picking (docs/05 section 16, docs/16 section 3): one pixel under the pointer is drawn again with
 * every pickable thing writing its kind, tile and index as a colour, and read back. Terrain draws
 * nothing but hides what is behind a hill. Buildings, road ribbons, bridges and bridge structures,
 * and landmark models are pickable. Cheap enough for a click; hover asks at most every 120 ms.
 */

import {
  Mesh,
  NearestFilter,
  ShaderMaterial,
  WebGLRenderTarget,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { PICK_FRAGMENT } from './roadObjects';

export const PICK_LAYER = 2;
export const PICK_KIND = { none: 0, building: 1, road: 2, bridge: 3, structure: 4, landmark: 5 } as const;
export type PickKindName = keyof typeof PICK_KIND;

export interface PickHit {
  kind: Exclude<PickKindName, 'none'>;
  /** Global 1 km tile id (ty * tiles_x + tx), or the landmark's number for a landmark. */
  tile: number;
  /** Building index in the tile, road piece index in the tile's roads block, or 0. */
  index: number;
}

/** Decode the four bytes written by PICK_FRAGMENT. Pure, for tests. */
export function decodePick(bytes: ArrayLike<number>): PickHit | null {
  const r = bytes[0] ?? 0;
  const g = bytes[1] ?? 0;
  const b = bytes[2] ?? 0;
  const a = bytes[3] ?? 0;
  const kind = r >> 4;
  const names = Object.keys(PICK_KIND) as PickKindName[];
  const name = names.find((n) => PICK_KIND[n] === kind);
  if (!name || name === 'none') return null;
  return { kind: name, tile: ((r & 15) << 8) | g, index: (b << 8) | a };
}

const buildingPickVertex = /* glsl */ `
  precision highp float;
  in float aB;
  flat out float vPickIndex;
  void main() {
    vPickIndex = aB;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }
`;

const landmarkPickVertex = /* glsl */ `
  precision highp float;
  flat out float vPickIndex;
  void main() {
    vPickIndex = 0.0;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }
`;

const blankFragment = /* glsl */ `
  precision highp float;
  void main() { gl_FragColor = vec4(0.0); }
`;

export class Picker {
  private readonly target = new WebGLRenderTarget(1, 1, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: true });
  private readonly pixel = new Uint8Array(4);
  readonly building = new ShaderMaterial({ vertexShader: buildingPickVertex, fragmentShader: PICK_FRAGMENT, uniforms: { pickKind: { value: PICK_KIND.building }, pickTile: { value: 0 } } });
  readonly landmark = new ShaderMaterial({ vertexShader: landmarkPickVertex, fragmentShader: PICK_FRAGMENT, uniforms: { pickKind: { value: PICK_KIND.landmark }, pickTile: { value: 0 } } });
  private readonly occluders = new Map<ShaderMaterial, ShaderMaterial>();

  /** A material for a terrain patch that writes nothing but depth, made once per ground shader. */
  occluderFor(ground: ShaderMaterial): ShaderMaterial {
    let m = this.occluders.get(ground);
    if (!m) {
      m = new ShaderMaterial({ vertexShader: ground.vertexShader, fragmentShader: blankFragment, uniforms: ground.uniforms });
      this.occluders.set(ground, m);
    }
    return m;
  }

  /**
   * Read the pickable thing under (x, y) CSS pixels. `materialFor` gives each object on the pick
   * layer its pick material and the tile id to write (or null to skip it).
   */
  pick(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: PerspectiveCamera,
    x: number,
    y: number,
    width: number,
    height: number,
    materialFor: (object: Mesh) => { material: ShaderMaterial; kind?: number; tile: number } | null,
  ): PickHit | null {
    const swapped: { object: Mesh; material: Material | Material[]; before: Object3D['onBeforeRender'] }[] = [];
    scene.traverse((object) => {
      if (!(object instanceof Mesh) || !object.layers.isEnabled(PICK_LAYER) || !object.visible) return;
      const choice = materialFor(object);
      if (!choice) return;
      swapped.push({ object, material: object.material, before: object.onBeforeRender });
      object.material = choice.material;
      object.onBeforeRender = (_r, _s, _c, _g, material) => {
        const m = material as ShaderMaterial;
        if (m.uniforms.pickTile) {
          m.uniforms.pickTile.value = choice.tile;
          if (choice.kind !== undefined && m.uniforms.pickKind) m.uniforms.pickKind.value = choice.kind;
          m.uniformsNeedUpdate = true;
        }
      };
    });
    const layers = camera.layers.mask;
    const background = scene.background;
    camera.layers.set(PICK_LAYER);
    scene.background = null;
    camera.setViewOffset(width, height, Math.floor(x), Math.floor(y), 1, 1);
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(this.target, 0, 0, 1, 1, this.pixel);
    renderer.setRenderTarget(previous);
    camera.clearViewOffset();
    camera.layers.mask = layers;
    scene.background = background;
    for (const s of swapped) {
      s.object.material = s.material;
      s.object.onBeforeRender = s.before;
    }
    return decodePick(this.pixel);
  }

  dispose(): void {
    this.target.dispose();
    this.building.dispose();
    this.landmark.dispose();
    for (const m of this.occluders.values()) m.dispose();
  }
}
