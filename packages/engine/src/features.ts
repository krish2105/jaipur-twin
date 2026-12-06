/**
 * The city's features on top of terrain and buildings (docs/05 sections 10 to 14): labels, the
 * layer groups (wards, Walled City walls and gates, metro, region edge), water, hero landmarks
 * and the date presets' generated atmosphere. The engine owns one of these and calls `update`
 * every frame.
 */

import { Group, Vector2, type DataTexture, type PerspectiveCamera, type ShaderMaterial, type Vector3 } from 'three';
import type { LayerId } from './api';
import { Atmosphere } from './atmosphere';
import { Heroes, type LandmarkRecord } from './heroes';
import { LabelLayer, type LabelItem } from './labels';
import { DrapedLines } from './lines';
import type { Manifest } from './manifest';
import { planMetro, type MetroLine, type MetroStation } from './metro';
import type { SharedLight } from './shaders';
import { solidMaterial, solidMesh } from './solids';
import { buildWalls } from './walls';
import { Trains } from './trains';
import { Water, type WaterArea } from './water';

type HeightUniforms = { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } };

export interface FeatureData {
  labels: { n: string; h: string; x: number; z: number; k: string; r: number }[];
  boundaries: {
    wards: { items: { number: number; name: string; polygons: number[][][][] }[] };
    walled_city: { wall: number[][][] };
  };
  landmarks: { landmarks: (LandmarkRecord & { name_hi?: string })[] };
  metro: { lines: MetroLine[]; stations: MetroStation[] };
}

const COLOURS = { ward: '#f0b23e', metro: '#d6336c', construction: '#f08c00', edge: '#f6efe9' } as const;

export class CityFeatures {
  readonly group = new Group();
  readonly labels: LabelLayer;
  readonly heroes: Heroes;
  readonly resolution = { value: new Vector2(1, 1) };
  readonly atmosphere: Atmosphere;
  private readonly layerGroups: Record<Exclude<LayerId, 'labels'>, Group> = {
    wards: new Group(),
    walledCity: new Group(),
    metro: new Group(),
    region: new Group(),
  };
  private water: Water | null = null;
  private readonly trains: Trains | null = null;
  private readonly materials: ShaderMaterial[] = [];
  private readonly disposers: (() => void)[] = [];

  constructor(
    private readonly m: Manifest,
    data: FeatureData,
    private readonly light: SharedLight,
    private readonly heightUniforms: HeightUniforms,
    labelParent: HTMLElement,
    baseAt: (ring: number[][]) => number,
    reducedMotion: boolean,
  ) {
    for (const g of Object.values(this.layerGroups)) this.group.add(g);
    const solid = solidMaterial(light, null);
    const draped = solidMaterial(light, heightUniforms);
    this.materials.push(solid, draped);

    // Labels: every kind from labels.json, in the layer that shows it.
    const byName = new Map(data.landmarks.landmarks.map((l) => [l.name, l.id]));
    const items: LabelItem[] = data.labels.map((l) => {
      const ward = l.k === 'ward';
      const number = ward ? /\d+/.exec(l.n)?.[0] : undefined;
      return {
        text: l.n,
        textHi: l.h || (ward && number ? `वार्ड ${number}` : ''),
        x: l.x,
        z: l.z,
        kind: l.k,
        rank: l.r,
        lift: l.k === 'landmark' || l.k === 'gate' ? 30 : l.k === 'metro' ? 22 : 6,
        layer: ward ? 'wards' : l.k === 'gate' || l.k === 'bazaar' ? 'walledCity' : l.k === 'metro' ? 'metro' : 'labels',
        target: l.k === 'landmark' || l.k === 'gate' ? byName.get(l.n) : undefined,
      };
    });
    // Tags on the metro lines under construction (drawn only where mapped).
    for (const line of data.metro.lines) {
      if (line.status !== 'under_construction' || line.line.length < 2) continue;
      const mid = line.line[Math.floor(line.line.length / 2)]!;
      const name = line.name.replace(/\s*\(u\/c\)\s*/i, '').replace(/^Jaipur Metro\s*/i, '') || 'Metro';
      items.push({ text: `${name} · under construction`, textHi: `${name} · निर्माणाधीन`, x: mid[0] ?? 0, z: mid[1] ?? 0, kind: 'construction', rank: 3, lift: 8, layer: 'metro' });
    }
    this.labels = new LabelLayer(labelParent);
    this.labels.setItems(items);

    // Wards: outer rings as screen-width lines.
    const wardRings = data.boundaries.wards.items.flatMap((w) => w.polygons.map((p) => {
      const ring = (p[0] ?? []).flatMap(([x, z]) => [x ?? 0, z ?? 0]);
      return ring.length ? [...ring, ring[0]!, ring[1]!] : ring;
    }));
    this.addLines('wards', wardRings, { color: COLOURS.ward, widthPx: 1.6, opacity: 0.85 });

    // Walled City layer: walls with battlements on every mapped wall line.
    const walls = solidMesh(buildWalls(data.boundaries.walled_city.wall), draped, true);
    walls.name = 'walls';
    this.layerGroups.walledCity.add(walls);
    this.disposers.push(() => walls.geometry.dispose());

    // Metro.
    const plan = planMetro(data.metro.lines, data.metro.stations);
    const viaduct = solidMesh(plan.viaduct, draped, true);
    viaduct.name = 'metro';
    this.layerGroups.metro.add(viaduct);
    this.disposers.push(() => viaduct.geometry.dispose());
    if (m.metro_service) {
      const dwell = (m as unknown as { realism?: { transit?: { metro_dwell_s?: number } } }).realism?.transit?.metro_dwell_s ?? 30;
      const open = data.metro.stations.filter((st) => st.status === 'operational').map((st) => ({ x: st.position[0], z: st.position[1] }));
      this.trains = new Trains(data.metro.lines, solid, m.metro_service.headway_min, open, dwell);
      this.layerGroups.metro.add(this.trains.mesh);
    }
    this.addLines('metro', plan.atGrade, { color: COLOURS.metro, widthPx: 3, opacity: 0.9, lift: 1 });
    this.addLines('metro', plan.underground, { color: COLOURS.metro, widthPx: 3, opacity: 0.9, dash: 18, gap: 12, lift: 1 });
    this.addLines('metro', plan.construction, { color: COLOURS.construction, widthPx: 3, opacity: 0.95, dash: 10, gap: 10, lift: 1 });

    // Region layer: the edge of DETAIL, where every building ends.
    const [x0, y0, x1, y1] = m.extent;
    this.addLines('region', [[x0, -y0, x1, -y0, x1, -y1, x0, -y1, x0, -y0]], { color: COLOURS.edge, widthPx: 2, opacity: 0.8, dash: 400, gap: 200 });
    this.layerGroups.region.visible = false;
    this.layerGroups.wards.visible = false;

    // Hero landmarks.
    this.heroes = new Heroes(data.landmarks.landmarks, solid, draped, baseAt, m.zmin);
    this.group.add(this.heroes.group);

    this.atmosphere = new Atmosphere(light, data.labels, reducedMotion);
    this.group.add(this.atmosphere.group);
  }

  private addLines(layer: Exclude<LayerId, 'labels'>, lines: number[][], style: ConstructorParameters<typeof DrapedLines>[1]): void {
    if (!lines.length) return;
    const l = new DrapedLines(lines, style, this.heightUniforms, this.resolution);
    this.layerGroups[layer].add(l.mesh);
    this.disposers.push(() => l.dispose());
  }

  /** Water areas (after the first view: they are only an improvement on the imagery). */
  addWater(areas: WaterArea[], heightAt: (x: number, z: number) => number): void {
    if (this.water) return;
    this.water = new Water(areas, heightAt, this.light, this.heightUniforms);
    this.group.add(this.water.mesh);
  }

  setLayer(id: LayerId, on: boolean): void {
    if (id === 'labels') this.labels.setLayer('labels', on);
    else {
      this.layerGroups[id].visible = on;
      if (id !== 'region') this.labels.setLayer(id, on);
    }
  }

  layerVisible(id: Exclude<LayerId, 'labels'>): boolean {
    return this.layerGroups[id].visible;
  }

  update(camera: PerspectiveCamera, width: number, height: number, eye: number, heightAt: (x: number, z: number) => number, now: number, minutesIST: number): void {
    this.resolution.value.set(width, height);
    if (this.trains && this.layerGroups.metro.visible) this.trains.update(this.light.time.value, minutesIST, heightAt);
    this.labels.update(camera, width, height, eye, heightAt, now);
    this.atmosphere.update(camera);
  }

  dispose(): void {
    for (const d of this.disposers) d();
    for (const m of this.materials) m.dispose();
    this.water?.dispose();
    this.heroes.dispose();
    this.atmosphere.dispose();
    this.trains?.dispose();
    this.labels.dispose();
  }
}
