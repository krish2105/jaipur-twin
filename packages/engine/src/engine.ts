/**
 * The engine (docs/05 sections 1 to 6): boot, terrain, building streaming, far LOD, camera,
 * readout, quality tiers. Phase 3: flat-shaded buildings with satellite roof colour, no facades,
 * no shadows, a fixed daylight.
 */

import {
  ACESFilmicToneMapping,
  Box3,
  Mesh,
  Frustum,
  Matrix4,
  PerspectiveCamera,
  Plane,
  ShaderMaterial,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import type {
  SearchResult,
  AboutData,
  CameraAction,
  CameraInfo,
  DatePreset,
  Engine,
  EngineError,
  EngineEvent,
  EngineStats,
  EventFlowFrame,
  GeoTarget,
  GeoView,
  LandmarkChip,
  LandmarkId,
  LayerId,
  LoadStage,
  MountOptions,
  Panorama,
  ProgressInfo,
  QualityTier,
  SceneSummary,
  StreetState,
  TierInfo,
} from './api';
import { BuildingMaterials, buildingData, TILE_Y_ALLOWANCE_M, type TileObject } from './buildings';
import { buildingCard, landmarkCard, placeCard, roadCard, searchScore, type Card, type PlaceDetails, type Station } from './cards';
import { Picker, PICK_KIND, PICK_LAYER, type PickHit } from './pick';
import { PlaceLayer, type PlaceChunk, type PlaceGroup } from './places';
import { MapControls } from './controls';
import {
  decodeImagePixels,
  makeHeightField,
  rangeOver,
  sampleHeight,
  unpackElevation,
  upsample,
  type HeightField,
} from './heightfield';
import { CityFeatures, type FeatureData } from './features';
import { Life, selectTrees, TREE_SHARE } from './life';
import { litFraction, lookFor, type Look } from './look';
import { Rain } from './rain';
import { Weather, weatherLook, type WeatherConfig, type WeatherId } from './weather';
import type { WaterArea } from './water';
import { BLOOM_FROM_NIGHT, NightBloom } from './post';
import { CASTER_LAYER, SunShadows } from './shadows';
import { Sky } from './sky';
import { presetMinutes, solarNoon, sunPosition, sunVector, TIME_PRESETS, type TimePreset } from './sun';
import {
  chunkUrl,
  gridToLonLat,
  loadScene,
  lonLatToGrid,
  tileCounts,
  tileInChunk,
  tilesPerSide,
  type Manifest,
  type SceneRef,
} from './manifest';
import type { LandmarkHit } from './footprints';
import type { TileMesh } from './mesh';
import { RoadMaterials } from './roadObjects';
import { ribbonBytes, type RibbonMesh, type RoadMeshes } from './roads';
import {
  Governor,
  initialTier,
  judgedFrameMs,
  looksLikePhone,
  settingsFor,
  type Tier,
  type TierSettings,
} from './quality';
import { localitiesFrom, nearestPlace, wardAt, wardsFrom, type Label, type Place, type Ward } from './readout';
import { chunkRequests, evictions, MAX_IN_FLIGHT, wantedTiles, type TileInfo } from './scheduler';
import { sharedLight, type SharedLight } from './shaders';
import { loadImageTexture, Terrain } from './terrain';
import { arcView, clampView, CLEARANCE_M, eyeOf, flightSeconds, type View } from './view';
import { poolSize, WorkerPool } from './workerPool';
import { People, type PeopleConfig } from './people';
import { alongStreet, buildStreetGraph, nearestNode, StreetView } from './street';
import { exportPanorama } from './panorama';
import { Overlay } from './overlay';
import { Vehicles, VEHICLE_TYPES as VEHICLE_NAMES, type VehicleType } from './vehicles';

interface LookConfig {
  eye_height_m: number;
  fov_deg: number;
  pitch_limit_deg: number;
  l0_radius_m: number;
  panorama_export_px: number[];
  watermark: string;
}

/** The parts of the manifest's realism block the generated life reads. */
interface RealismLife {
  vehicles?: { budgets_by_tier: Record<string, number>; mix: Partial<Record<VehicleType, number>> };
  people?: PeopleConfig;
  weather?: { reactions: { umbrella_share: number } };
}

const SCHEDULE_MS = 150;
const CAMERA_EVENT_MS = 200;
const UPLOAD_BUDGET_MS = 4;
const UPLOADS_PER_FRAME = 4;
const STATS_WINDOW = 600;
const FIRST_VIEW_TIMEOUT_MS = 30_000;
const FAR_KEY = -1;

type LandmarkRecordLite = { id: string; name: string; name_hi?: string; kind: string; position: [number, number] | null };

/** roads_{cx}_{cy}.json (bake: build_chunks.write_road_names). */
interface RoadNames {
  names: [string, string][];
  tiles: Record<string, [number, number, number, number | null][]>;
}

interface Flight {
  from: View;
  to: View;
  start: number;
  seconds: number;
  resolve: () => void;
}

interface Pending {
  request: number;
  since: number;
}

export class JaipurEngine implements Engine {
  private renderer: WebGLRenderer | null = null;
  private readonly scene3 = new Scene();
  private readonly camera = new PerspectiveCamera(45, 1, 1, 220_000);
  private scene: SceneRef | null = null;
  private m: Manifest | null = null;
  private field: HeightField | null = null;
  private regionField: HeightField | null = null;
  private terrain: Terrain | null = null;
  private materials: BuildingMaterials | null = null;
  private pool: WorkerPool | null = null;
  private controls: MapControls | null = null;
  private readonly light: SharedLight = sharedLight();
  private tiles: TileInfo[] = [];
  private readonly boxes = new Map<number, Box3>();
  private readonly resident = new Map<number, TileObject & { lastWanted: number; extras: Mesh[]; pieces?: Uint8Array; lengths?: Float32Array }>();
  private readonly pending = new Map<number, Pending>();
  private readonly requests = new Map<number, { tiles: Set<number>; cx: number; cy: number }>();
  private readonly uploads: { id: number; mesh: TileMesh; roads: RoadMeshes; traffic: Float32Array | null; people: Float32Array | null }[] = [];
  private places: PlaceLayer | null = null;
  private readonly picker = new Picker();
  private readonly placeLoads = new Map<string, Promise<void>>();
  private readonly detailCache = new Map<string, Promise<Record<string, PlaceDetails>>>();
  private readonly detailReady = new Map<string, Record<string, PlaceDetails>>();
  private readonly hints = new Map<string, { name: string; nameHi: string; group: string; x: number; z: number }>();
  private cardRef: string | null = null;
  private readonly roadNameCache = new Map<string, Promise<RoadNames>>();
  private stations: Station[] = [];
  private landmarkRecords: LandmarkRecordLite[] = [];
  private searchIndex: Promise<[string, string, string, number, number, string][]> | null = null;
  private lastHover = 0;
  private hovering: string | null = null;
  private readonly farTiles = new Map<number, TileObject>();
  private readonly farRoads: Mesh[] = [];
  private pendingFarRoads: { ribbon: RibbonMesh; x: number; z: number }[] = [];
  private roadMaterials: RoadMaterials | null = null;
  private features: CityFeatures | null = null;
  private get heroes() {
    return this.features?.heroes ?? null;
  }
  private autoOrbit = false;
  private chipList: LandmarkChip[] = [];
  private life: Life | null = null;
  /** Generated vehicles and people (docs/16 sections 4 and 5), budgets from the manifest. */
  private vehicles: Vehicles | null = null;
  private people: People | null = null;
  private rainAmount = 0;
  /** Street-level look-around (docs/16 section 7) and the map view to return to. */
  private street: StreetView | null = null;
  /** EventFlow overlays (docs/05 section 16). */
  private overlay: Overlay | null = null;
  private beforeStreet: View | null = null;
  private lookAroundAllowed = true;
  private readonly shadows = new SunShadows(this.light);
  private readonly shadowCentre = new Vector3();
  private bloom: NightBloom | null = null;
  private look: Look | null = null;
  private weather: Weather | null = null;
  private rain: Rain | null = null;
  /** Tiles whose trees were asked for: the worker answers once per tile. */
  private readonly treeState = new Map<number, 'pending' | 'done'>();
  private datePreset: DatePreset = 'normal';
  private beforeRegion: View | null = null;
  private wantedNow = new Set<number>();
  private view: View = { x: 0, z: 0, distance: 3000, bearing: 0, pitch: 55 };
  private flight: Flight | null = null;
  private tier: Tier = 'medium';
  private auto = true;
  private governor: Governor | null = null;
  private settings: TierSettings | null = null;
  private stage: LoadStage = 'terrain';
  private firstView: Set<number> | null = null;
  private firstViewStarted = 0;
  private reducedMotion = false;
  private localities: Place[] = [];
  private wards: Ward[] = [];
  private landmarks = new Map<string, { x: number; z: number; eye: number | null }>();
  private readonly listeners = new Map<EngineEvent, Set<(payload: unknown) => void>>();
  private frame = 0;
  private lastFrame = 0;
  private lastSchedule = 0;
  private lastCameraEvent = 0;
  private lastCameraKey = '';
  private running = false;
  private readonly intervals: number[] = [];
  private readonly cpuTimes: number[] = [];
  private readonly gpuTimes: number[] = [];
  private gpuTimer: { ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }; queries: WebGLQuery[] } | null = null;
  private readonly frustum = new Frustum();
  private readonly projView = new Matrix4();
  private readonly raycaster = new Raycaster();
  private resizeObserver: ResizeObserver | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private disposed = false;
  private readonly marks: EngineStats['marks'] = { firstPaintMs: null, firstBuildingMs: null, readyMs: null };
  private sky: Sky | null = null;
  private minutes = 720;
  private lightDirty = true;
  private regionLoading = false;
  private readonly layerOn: Record<string, boolean> = { roads: true, labels: true, wards: false, walledCity: true, metro: true, region: false };
  private uploadedSinceRender = false;

  // ---- events ----

  on(event: EngineEvent, callback: (payload: unknown) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(callback);
    this.listeners.set(event, set);
    return () => set.delete(callback);
  }

  private emit(event: EngineEvent, payload: unknown): void {
    for (const callback of this.listeners.get(event) ?? []) callback(payload);
  }

  private progress(stage: LoadStage, fraction: number): void {
    if (stage === 'ready' && this.marks.readyMs === null) this.marks.readyMs = performance.now();
    this.stage = stage;
    this.emit('progress', { stage, fraction: Math.min(1, Math.max(0, fraction)) } satisfies ProgressInfo);
  }

  private fail(kind: EngineError['kind'], message: string): never {
    this.emit('error', { kind, message } satisfies EngineError);
    throw new Error(message);
  }

  // ---- boot ----

  async mount(canvas: HTMLCanvasElement, sceneRoot: string, options: MountOptions = {}): Promise<void> {
    this.canvas = canvas;
    this.reducedMotion = options.reducedMotion ?? false;
    const probe = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!probe) this.fail('no-webgl2', 'This browser cannot show the 3D city: WebGL 2 is not available.');
    const renderer = new WebGLRenderer({
      canvas,
      context: probe,
      antialias: true,
      powerPreference: 'high-performance',
      reversedDepthBuffer: true,
    });
    this.renderer = renderer;
    renderer.toneMapping = ACESFilmicToneMapping;
    this.scene3.background = this.light.fogColor.value;
    this.watchContext(canvas);
    this.setupGpuTimer(renderer);

    this.progress('terrain', 0.05);
    let scene: SceneRef;
    try {
      scene = await loadScene(sceneRoot);
    } catch (error) {
      if (this.disposed) return;
      this.fail('no-scene', String((error as Error).message ?? error));
    }
    if (this.disposed) return;
    this.scene = scene;
    const m = scene.manifest;
    this.m = m;
    this.progress('terrain', 0.15);

    const isPhone = looksLikePhone(
      matchMedia('(pointer: coarse)').matches,
      Math.min(window.screen.width, window.screen.height),
    );
    const requested = options.quality ?? 'auto';
    this.auto = requested === 'auto';
    this.tier = requested === 'auto' ? initialTier(isPhone) : requested;
    this.applyTier(performance.now());

    // The far skyline loads while the first-paint rasters decode (docs/05 section 2).
    const { nx, ny } = tilesPerSide(m);
    this.materials = new BuildingMaterials(this.light, nx, ny, m.extent[0], m.extent[1], m.tile);
    this.pool = new WorkerPool(poolSize(navigator.hardwareConcurrency || 4));
    const far = this.loadFar();
    const [loPx, satLo, labels, boundaries, landmarks, metro] = await Promise.all([
      decodeImagePixels(scene.base + m.height.lo),
      loadImageTexture(scene.base + m.sat.lo, true),
      fetch(scene.base + m.files.labels).then((r) => r.json() as Promise<Label[]>),
      fetch(scene.base + m.files.boundaries).then((r) => r.json()),
      fetch(scene.base + m.files.landmarks).then((r) => r.json()),
      fetch(scene.base + m.files.metro).then((r) => r.json()),
    ]);
    if (this.disposed) return;
    this.progress('terrain', 0.6);
    const factor = Math.round(m.height.lo_res / m.height.res);
    const lo = unpackElevation(loPx.data, loPx.w, loPx.h, m.zmin, m.zstep);
    this.field = makeHeightField(upsample(lo, loPx.w, loPx.h, factor), m.height.w, m.height.h, m.height.res, m.extent[0], m.extent[3]);
    this.localities = localitiesFrom(labels);
    this.wards = wardsFrom((boundaries as { wards: { items: { number: number; name: string; polygons: number[][][][] }[] } }).wards.items);
    this.landmarkRecords = (landmarks as { landmarks: LandmarkRecordLite[] }).landmarks;
    this.stations = (metro as { stations: Station[] }).stations;
    for (const item of (landmarks as { landmarks: { id: string; name: string; name_hi?: string; kind: string; chip?: boolean; position: number[] | null; eye_m?: number }[] }).landmarks) {
      if (!item.position) continue;
      this.landmarks.set(item.id, { x: item.position[0] ?? 0, z: item.position[1] ?? 0, eye: item.eye_m ?? null });
      if (item.chip) this.chipList.push({ id: item.id, name: item.name, nameHi: item.name_hi ?? '', kind: item.kind });
    }

    this.terrain = new Terrain(m, scene.base, this.field, this.light, satLo, renderer);
    this.terrain.onHeights = (cx, cy) => this.refreshBoxes(cx, cy);
    this.roadMaterials = new RoadMaterials(this.light, this.terrain.heightUniforms, {
      residentTex: { value: this.materials.resident },
      residentGrid: { value: new Vector3(m.extent[0], m.extent[1], m.tile) },
    });
    this.flushFarRoads();
    this.life = new Life(this.light, this.terrain.heightUniforms);
    const realism = (m as unknown as { realism?: RealismLife }).realism;
    if (realism?.vehicles) {
      this.vehicles = new Vehicles(this.light, this.terrain.heightUniforms, { trafficClock: this.life.trafficClock, vehicleLights: this.life.vehicleLights }, realism.vehicles.mix, Math.max(0, ...Object.values(realism.vehicles.budgets_by_tier)));
      for (const mesh of this.vehicles.meshes) this.scene3.add(mesh);
    }
    if (realism?.people) {
      this.people = new People(this.light, this.terrain.heightUniforms, realism.people, Math.max(0, ...Object.values(realism.people.budgets_by_tier)));
      this.people.umbrellaShare.value = realism.weather?.reactions.umbrella_share ?? 0.35;
      this.scene3.add(this.people.near, this.people.far);
    }
    const points = (list: number[][]) => list.flat();
    this.pool.setContext(
      {
        bazaars: points(labels.filter((l) => l.k === 'bazaar').map((l) => [l.x, l.z])),
        stations: points(this.stations.map((st) => st.position)),
      },
      realism?.people?.walk_speed_m_s ?? [1, 1.4],
    );
    this.scene3.add(this.terrain.group);
    this.terrain.warm();
    this.sky = new Sky(this.light);
    this.scene3.add(this.sky.group);
    const weather = (m as unknown as { realism?: { weather?: WeatherConfig } }).realism?.weather;
    if (weather) {
      this.weather = new Weather(weather);
      if (options.weather) this.weather.set(options.weather, 0, true);
      const r = weather.rain;
      this.rain = new Rain(this.light, r.box_m, r.fall_speed_m_s, r.wind_m_s, Math.max(...Object.values(r.streaks_by_tier)));
      this.scene3.add(this.rain.mesh);
    }
    this.light.fogBase.value = this.field.min + (this.field.max - this.field.min) * 0.1;
    if (m.buildings) this.light.floorHeight.value = m.buildings.floor_height_m;
    this.features = new CityFeatures(
      m,
      { labels, boundaries, landmarks, metro } as unknown as FeatureData,
      this.light,
      this.terrain.heightUniforms,
      canvas.parentElement ?? document.body,
      (ring) => Math.min(...ring.map(([x, z]) => this.heightAt(x ?? 0, z ?? 0))),
      this.reducedMotion,
    );
    this.features.heroes.ladderDefaultMaxM = Math.max(m.buildings?.default_height_m.small ?? 3.2, m.buildings?.default_height_m.other ?? 6.4);
    this.features.labels.onClick = (target) => {
      void this.flyTo(target);
      void this.openCard(`l:${target}`).then((card) => card && this.emit('pick', card));
    };
    this.features.heroes.onBuilt = () => this.shadows.invalidate();
    const placeConfig = (m as unknown as { places?: { groups: PlaceGroup[] } }).places;
    if (placeConfig) {
      this.places = new PlaceLayer(canvas.parentElement ?? document.body, placeConfig.groups);
      this.places.onPick = (ref) => void this.openCard(ref).then((card) => card && this.emit('pick', card));
      this.places.onHover = (ref) => void this.hoverPlace(ref);
    }
    this.terrain.group.traverse((o) => {
      if (o instanceof Mesh) {
        o.layers.enable(PICK_LAYER);
        o.userData.kind = 'ground';
      }
    });
    this.watchClicks(canvas);
    this.pool.setLandmarks(this.features.heroes.outlines);
    this.scene3.add(this.features.group);
    for (const [id, on] of Object.entries(this.layerOn)) if (id !== 'roads') this.features.setLayer(id as LayerId, on);
    this.buildTileIndex();
    this.progress('terrain', 0.8);
    await far;
    if (this.disposed) return;
    this.progress('terrain', 1);
    this.minutes = options.minutesIST ?? this.timePresets()?.golden ?? 720;

    this.view = options.view ? this.fromGeo(options.view) : this.defaultView();
    this.controls = new MapControls(canvas, {
      getView: () => this.view,
      setView: (v) => this.setLocalView(v),
      groundAt: (x, y, planeY) => this.groundAt(x, y, planeY),
      groundY: () => this.heightAt(this.view.x, this.view.z),
      onInput: () => this.cancelFlight(),
    });
    const look = (m as unknown as { realism?: { lookaround?: LookConfig } }).realism?.lookaround;
    this.street = new StreetView(canvas, canvas.parentElement ?? document.body, {
      pitchLimit: look?.pitch_limit_deg ?? 80,
      onExit: () => this.exitLookAround(),
      onChange: () => this.emitStreet(),
    });
    canvas.addEventListener('dblclick', (e) => {
      if (this.street?.active) return;
      const hit = this.groundAt(e.clientX, e.clientY);
      if (hit) void this.lookAround(hit.x, hit.z);
    });
    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.running = true;
    this.progress('buildings', 0);
    renderer.setAnimationLoop((t) => this.tick(t));
  }

  private defaultView(): View {
    const walled = this.landmarks.get('view_walled_city');
    const pitch = 50;
    const eye = walled?.eye ?? 2500;
    return clampView({ x: walled?.x ?? 0, z: walled?.z ?? 0, distance: eye / Math.sin((pitch * Math.PI) / 180), bearing: 15, pitch });
  }

  private buildTileIndex(): void {
    const m = this.m!;
    const field = this.field!;
    const { nx, ny } = tilesPerSide(m);
    const counts = tileCounts(m);
    this.tiles = [];
    for (let ty = 0; ty < ny; ty++) {
      for (let tx = 0; tx < nx; tx++) {
        const id = ty * nx + tx;
        const gx = m.extent[0] + tx * m.tile;
        const gy = m.extent[1] + ty * m.tile;
        const range = rangeOver(field, gx, -gy, m.tile);
        const { cx, cy, t } = tileInChunk(m, tx, ty);
        const info: TileInfo = {
          id, tx, ty, cx, cy, t, count: counts[id] ?? 0,
          minX: gx, maxX: gx + m.tile, minZ: -(gy + m.tile), maxZ: -gy,
          minY: range.min - 5, maxY: range.max + TILE_Y_ALLOWANCE_M,
        };
        this.tiles.push(info);
        this.boxes.set(id, new Box3(new Vector3(info.minX, info.minY, info.minZ), new Vector3(info.maxX, info.maxY, info.maxZ)));
      }
    }
  }

  private loadFar(): Promise<void> {
    const m = this.m!;
    const scene = this.scene!;
    const n = m.far.tiles;
    const per = Math.round(Math.sqrt(n));
    return new Promise((resolve) => {
      this.pool!.load(scene.base + m.far.file, [...Array(n).keys()], FAR_KEY, 1_000_000, {
        onTile: (t, mesh, roads) => {
          const gx = m.extent[0] + (t % per) * m.far.tile_m;
          const gy = m.extent[1] + Math.floor(t / per) * m.far.tile_m;
          const tile = this.materials!.createTile(mesh, gx, -gy, m.zmin, true);
          this.farTiles.set(t, tile);
          this.scene3.add(tile.mesh);
          if (roads.roads) this.pendingFarRoads.push({ ribbon: roads.roads, x: gx, z: -gy });
          this.flushFarRoads();
        },
        onDone: () => resolve(),
      }, { roads: true });
    });
  }

  /** Far roads wait for the terrain's height texture, which drapes them. */
  private flushFarRoads(): void {
    if (!this.roadMaterials) return;
    for (const r of this.pendingFarRoads) {
      const mesh = this.roadMaterials.create(r.ribbon, r.x, r.z, 'far');
      this.farRoads.push(mesh);
      this.scene3.add(mesh);
    }
    this.pendingFarRoads = [];
  }

  // ---- geometry helpers ----

  private heightAt(x: number, z: number): number {
    const m = this.m;
    if (!m || !this.field) return 0;
    const gy = -z;
    const inside = x >= m.extent[0] && x <= m.extent[2] && gy >= m.extent[1] && gy <= m.extent[3];
    return sampleHeight(inside || !this.regionField ? this.field : this.regionField, x, z);
  }

  private groundAt(clientX: number, clientY: number, planeY?: number): { x: number; z: number } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const y = planeY ?? this.heightAt(this.view.x, this.view.z);
    const hit = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -y), new Vector3());
    if (!hit) return null;
    // Do not let a ray that grazes the horizon drag the view to the edge of the world.
    const reach = Math.hypot(hit.x - this.camera.position.x, hit.z - this.camera.position.z);
    return reach > 60_000 ? null : { x: hit.x, z: hit.z };
  }

  private bounds() {
    const m = this.m!;
    return { minX: m.region.extent[0], maxX: m.region.extent[2], minZ: -m.region.extent[3], maxZ: -m.region.extent[1] };
  }

  private setLocalView(v: View): void {
    this.view = clampView(v, this.m ? this.bounds() : undefined);
  }

  private fromGeo(g: GeoView): View {
    const { gx, gy } = lonLatToGrid(this.m!.lonlat, g.lon, g.lat);
    const pitch = Math.min(85, Math.max(5, g.pitch));
    return clampView({ x: gx, z: -gy, distance: g.eye / Math.sin((pitch * Math.PI) / 180), bearing: g.bearing, pitch }, this.bounds());
  }

  private toGeo(v: View): GeoView {
    const { lon, lat } = gridToLonLat(this.m!.lonlat, v.x, -v.z);
    return { lat, lon, eye: v.distance * Math.sin((v.pitch * Math.PI) / 180), bearing: v.bearing, pitch: v.pitch };
  }

  // ---- public controls ----

  setView(view: GeoView): void {
    if (!this.m) return;
    this.cancelFlight();
    this.view = this.fromGeo(view);
  }

  getView(): GeoView | null {
    return this.m ? this.toGeo(this.view) : null;
  }

  flyTo(target: LandmarkId | GeoTarget): Promise<void> {
    if (!this.m) return Promise.resolve();
    let to: View;
    if (typeof target === 'string') {
      const lm = this.landmarks.get(target);
      if (!lm) return Promise.resolve();
      const eye = lm.eye ?? 600;
      to = clampView({ x: lm.x, z: lm.z, distance: eye / Math.sin((this.view.pitch * Math.PI) / 180), bearing: this.view.bearing, pitch: this.view.pitch });
    } else {
      to = this.fromGeo({ lat: target.lat, lon: target.lon, eye: target.eye ?? 800, bearing: this.view.bearing, pitch: this.view.pitch });
    }
    this.cancelFlight();
    if (this.reducedMotion) {
      this.view = to;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.flight = { from: this.view, to, start: performance.now(), seconds: flightSeconds(this.view, to), resolve };
    });
  }

  private cancelFlight(): void {
    if (this.flight) {
      const done = this.flight.resolve;
      this.flight = null;
      done();
    }
  }

  setQuality(tier: QualityTier): void {
    this.auto = tier === 'auto';
    if (tier !== 'auto') this.tier = tier;
    this.applyTier(performance.now());
  }

  private applyTier(now: number): void {
    if (!this.m) return;
    this.settings = settingsFor(this.m.quality_tiers, this.tier);
    this.light.l0Radius.value = this.settings.l0RadiusM;
    this.shadows.setSize(this.settings.shadowSize);
    this.governor = this.auto ? new Governor(this.tier, now) : null;
    this.renderer?.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap));
    this.resize();
    this.emit('tier', { tier: this.tier, auto: this.auto } satisfies TierInfo);
  }

  // ---- time of day (docs/05 section 7) ----

  /** Minutes IST for Sunrise, Midday, Golden hour and Night on the scene's sun date. */
  timePresets(): Record<TimePreset, number> | null {
    const m = this.m;
    if (!m) return null;
    const sun = m.sun;
    const out = {} as Record<TimePreset, number>;
    for (const preset of TIME_PRESETS) out[preset] = presetMinutes(preset, sun.date, sun.lat, sun.lon, sun.presets);
    return out;
  }

  setTime(minutesIST: number): void {
    const minutes = ((Math.round(minutesIST) % 1440) + 1440) % 1440;
    if (minutes === this.minutes) return;
    this.minutes = minutes;
    this.lightDirty = true;
  }

  getTime(): number {
    return this.minutes;
  }

  /** Sun, sky, haze, exposure and lit windows for the current time. */
  private applyLight(): void {
    const m = this.m;
    if (!m) return;
    this.lightDirty = false;
    const sun = sunPosition(m.sun.date, this.minutes, m.sun.lat, m.sun.lon);
    const look = lookFor(sun.elevation);
    this.look = look;
    const l = this.light;
    const [x, y, z] = sunVector(sun);
    l.sunDir.value.set(x, y, z);
    l.night.value = look.night;
    l.stars.value = look.stars;
    l.litHome.value = litFraction(this.minutes, look.night, 'home');
    l.litWork.value = litFraction(this.minutes, look.night, 'work');
    if (this.life) this.life.clockMinutes.value = this.minutes;
    this.emit('time', { minutes: this.minutes, elevation: sun.elevation, azimuth: sun.azimuth, solarNoon: solarNoon(m.sun.date, m.sun.lon) });
  }

  /** The day's look under the current weather, every frame (cross-fades and wetness move). */
  private applyWeather(nowS: number, dt: number): void {
    const look = this.look;
    if (!look) return;
    const l = this.light;
    const w = this.weather;
    const state = w ? w.state(nowS) : null;
    if (w) w.step(dt);
    const shown = state ? weatherLook(look, state) : look;
    l.sunColor.value.setRGB(...shown.sunColor);
    l.skyAmbient.value.setRGB(...shown.skyAmbient);
    l.groundAmbient.value.setRGB(...shown.groundAmbient);
    l.zenith.value.setRGB(...shown.zenith);
    l.horizon.value.setRGB(...shown.horizon);
    l.fogColor.value.setRGB(...shown.fogColor);
    l.fogDensity.value = shown.fogDensity;
    if (this.renderer) this.renderer.toneMappingExposure = shown.exposure;
    const rain = state?.rain ?? 0;
    this.rainAmount = rain;
    l.rain.value = rain;
    l.wetness.value = w?.wetness ?? 0;
    l.clouds.value = state?.clouds ?? 0.08;
    l.cloudShadow.value = (state?.cloudShadows ?? 0) * (1 - look.night);
    l.shadowStrength.value = 1 - (state?.softness ?? 0.1) * 0.9;
    l.motion.value = this.reducedMotion ? 0 : 1;
    // Softer at eye height, where the smear fills the whole street.
    l.smear.value = this.tier === 'high' || this.tier === 'ultra' ? (this.street?.active ? 0.3 : 1) : 0;
    if (w) {
      l.puddleThreshold.value = w.wetConfig.puddle_threshold;
      l.wetAlbedo.value = w.wetConfig.albedo_factor_at_full;
    }
    // Reactions (docs/16 section 1): head lights on and traffic slower in rain, kites off.
    const react = w?.reactions;
    if (this.life) {
      const slow = react ? 1 + (react.traffic_speed_factor - 1) * rain : 1;
      this.life.trafficClock.value += this.reducedMotion ? 0 : dt * slow;
      this.life.vehicleLights.value = Math.max(look.night, react?.headlights_on ? rain : 0);
    }
    if (this.people) this.people.clock.value += this.reducedMotion ? 0 : dt;
    this.features?.atmosphere.setRain(react?.kites_off ? rain > 0.3 : false);
    if (this.rain && w) {
      const perTier = w.rainConfig.streaks_by_tier[this.tier] ?? 0;
      this.rain.update(this.camera.position, this.reducedMotion ? 0 : perTier * rain);
    }
  }

  setWeather(id: WeatherId, instant = false): void {
    this.weather?.set(id, performance.now() / 1000, instant);
  }

  getWeather(): { id: WeatherId; wetness: number } | null {
    return this.weather ? { id: this.weather.id, wetness: this.weather.wetness } : null;
  }

  /** How near each kind of terrain tile is fetched, from the tier (docs/05 section 6). */
  private terrainRadii() {
    const s = this.settings;
    const stream = s?.streamRadiusM ?? 5000;
    const l0 = s?.l0RadiusM ?? 1000;
    return {
      height: stream + 1000,
      sat: Math.min(Math.max(stream, 3000), 6000),
      ao: Math.max(1500, Math.min(3000, l0 * 2)),
      masks: Math.max(1500, l0 + 1000),
    };
  }

  /** Buildings found on hero landmark outlines (footprints.ts): heights for their models. */
  private onLandmarkHits(hits: LandmarkHit[]): void {
    this.heroes?.addHits(hits);
  }

  /** A chunk's 20 m heights arrived: refit its tiles' boxes for culling. */
  private refreshBoxes(cx: number, cy: number): void {
    const m = this.m;
    const field = this.field;
    if (!m || !field) return;
    for (const info of this.tiles) {
      if (info.cx !== cx || info.cy !== cy) continue;
      const range = rangeOver(field, info.minX, info.maxZ, m.tile);
      info.minY = range.min - 5;
      info.maxY = range.max + TILE_Y_ALLOWANCE_M;
      this.boxes.get(info.id)?.set(new Vector3(info.minX, info.minY, info.minZ), new Vector3(info.maxX, info.maxY, info.maxZ));
    }
  }

  /** The region ring (108 km) after the first view: it is only seen when zoomed far out. */
  private async loadRegion(): Promise<void> {
    const m = this.m;
    const scene = this.scene;
    if (!m || !scene || this.regionLoading) return;
    this.regionLoading = true;
    try {
      const [regionPx, regionSat] = await Promise.all([
        decodeImagePixels(scene.base + m.region.height.file),
        loadImageTexture(scene.base + m.region.sat.file, true),
      ]);
      if (this.disposed) return;
      this.regionField = makeHeightField(
        unpackElevation(regionPx.data, regionPx.w, regionPx.h, m.zmin, m.zstep),
        regionPx.w, regionPx.h, m.region.height.res, m.region.extent[0], m.region.extent[3],
      );
      await this.terrain?.addRegion(this.regionField, regionSat);
      const water = (await fetch(scene.base + m.files.water).then((r) => r.json())) as { areas: WaterArea[] };
      if (!this.disposed) this.features?.addWater(water.areas, (x, z) => this.heightAt(x, z));
    } catch {
      this.regionLoading = false; // try again on the next ready
    }
  }

  setDatePreset(preset: DatePreset): void {
    this.datePreset = preset;
    this.features?.atmosphere.setPreset(preset, this.field ? this.heightAt(this.view.x, this.view.z) : 430);
    // Diwali is an evening: move the clock to an hour and a quarter after sunset.
    if (preset === 'diwali' && this.m) {
      const sun = this.m.sun;
      const golden = presetMinutes('golden', sun.date, sun.lat, sun.lon, sun.presets);
      this.setTime(golden - sun.presets.golden_hour_offset_min + 75);
    }
  }

  setLayer(id: LayerId, on: boolean): void {
    this.layerOn[id] = on;
    this.features?.setLayer(id, on);
    if (id === 'region') {
      // The Region layer zooms out to the 108 km ring, and back again (docs/05 section 12).
      if (on) {
        this.beforeRegion = this.view;
        void this.flyTo('view_region');
      } else if (this.beforeRegion) {
        const back = this.beforeRegion;
        this.beforeRegion = null;
        this.flyToView(back);
      }
    }
  }

  setLanguage(lang: 'en' | 'hi'): void {
    this.features?.labels.setLanguage(lang);
  }

  setAutoOrbit(on: boolean): boolean {
    this.autoOrbit = on && !this.reducedMotion;
    return this.autoOrbit;
  }

  cameraAction(action: CameraAction): void {
    const v = this.view;
    switch (action) {
      case 'overview':
        void this.flyTo('view_city');
        break;
      case 'recentre':
        this.flyToView(this.defaultView());
        break;
      case 'topDown':
        this.flyToView({ ...v, pitch: 85 });
        break;
      case 'zoomIn':
        this.flyToView({ ...v, distance: v.distance * 0.6 });
        break;
      case 'zoomOut':
        this.flyToView({ ...v, distance: v.distance / 0.6 });
        break;
      case 'north':
        this.flyToView({ ...v, bearing: 0 });
        break;
    }
  }

  private flyToView(to: View): void {
    this.cancelFlight();
    const target = clampView(to, this.m ? this.bounds() : undefined);
    if (this.reducedMotion) {
      this.view = target;
      return;
    }
    this.flight = { from: this.view, to: target, start: performance.now(), seconds: Math.min(flightSeconds(this.view, target), 1.2), resolve: () => undefined };
  }

  /** Trees for resident tiles within the facade radius, once their masks are in (docs/05 s10). */
  private plantTrees(): void {
    const m = this.m;
    const share = TREE_SHARE[this.settings?.trees ?? 'off'] ?? 0;
    if (!m || !this.pool || !this.scene || !this.life || !this.terrain || share <= 0) return;
    const radius = Math.max(this.settings?.l0RadiusM ?? 0, 800);
    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    let asked = 0;
    for (const [id, tile] of this.resident) {
      if (this.treeState.has(id) || asked >= 2) continue;
      const info = this.tiles[id]!;
      const d = Math.hypot(Math.max(info.minX - cx, 0, cx - info.maxX), Math.max(info.minZ - cz, 0, cz - info.maxZ));
      if (d > radius || !this.terrain.hasMasks(info.cx, info.cy)) continue;
      this.treeState.set(id, 'pending');
      asked++;
      const key = info.cy * m.ncx + info.cx;
      this.pool.trees(chunkUrl(this.scene, info.cx, info.cy), key, info.t, id + 1, m.tile, (points) => {
        const still = this.resident.get(id);
        if (!still || still !== tile || !this.life || !this.terrain) return void this.treeState.delete(id);
        this.treeState.set(id, 'done');
        const mesh = this.life.trees(selectTrees(points, info.minX, info.maxZ, share, (x, z) => this.terrain!.treeMaskAt(x, z)));
        if (!mesh) return;
        still.extras.push(mesh);
        this.scene3.add(mesh);
      });
    }
  }

  // ---- places, picking and cards (docs/16 section 3) ----

  /** Icons of the chunks within the streamed radius, two files at a time. */
  private loadPlaceChunks(): void {
    const m = this.m;
    const scene = this.scene;
    const places = this.places;
    if (!m || !scene || !places) return;
    const radius = (this.settings?.streamRadiusM ?? 5000) + 1000;
    const x = this.camera.position.x;
    const z = this.camera.position.z;
    const loading = [...this.placeLoads.keys()].filter((k) => !places.hasChunk(k)).length;
    if (loading >= 2) return;
    const wanted: { key: string; d: number }[] = [];
    for (const c of m.chunks) {
      const key = `${c.cx}_${c.cy}`;
      if (this.placeLoads.has(key)) continue;
      const x0 = m.extent[0] + c.cx * m.chunk;
      const zNorth = -(m.extent[1] + (c.cy + 1) * m.chunk);
      const d = Math.hypot(Math.max(x0 - x, 0, x - x0 - m.chunk), Math.max(zNorth - z, 0, z - zNorth - m.chunk));
      if (d < radius) wanted.push({ key, d });
    }
    wanted.sort((a, b) => a.d - b.d);
    for (const w of wanted.slice(0, 2 - loading)) {
      const load = fetch(`${scene.base}pois_${w.key}.json`)
        .then((r) => (r.ok ? (r.json() as Promise<{ items: PlaceChunk['icons']; buildings: Record<string, string> }>) : { items: [], buildings: {} }))
        .then((data) => places.addChunk({ key: w.key, icons: data.items, buildings: data.buildings }))
        .catch(() => places.addChunk({ key: w.key, icons: [], buildings: {} }));
      this.placeLoads.set(w.key, load);
    }
  }

  /** Details of the places of one 1 km tile ("cx_cy_t"), fetched once. */
  private details(tileKey: string): Promise<Record<string, PlaceDetails>> {
    let p = this.detailCache.get(tileKey);
    if (!p) {
      p = fetch(`${this.scene!.base}poi_details_${tileKey}.json`)
        .then((r) => (r.ok ? r.json() : { items: {} }))
        .then((d: { items: Record<string, PlaceDetails> }) => {
          this.detailReady.set(tileKey, d.items);
          return d.items;
        })
        .catch(() => ({}));
      this.detailCache.set(tileKey, p);
    }
    return p;
  }

  private roadNames(chunkKey: string): Promise<RoadNames> {
    let p = this.roadNameCache.get(chunkKey);
    if (!p) {
      p = fetch(`${this.scene!.base}roads_${chunkKey}.json`)
        .then((r) => (r.ok ? (r.json() as Promise<RoadNames>) : { names: [], tiles: {} }))
        .catch(() => ({ names: [], tiles: {} }));
      this.roadNameCache.set(chunkKey, p);
    }
    return p;
  }

  private chunkKeyOfTile(tile: number): { key: string; t: number } {
    const m = this.m!;
    const { nx, perChunk } = tilesPerSide(m);
    const tx = tile % nx;
    const ty = Math.floor(tile / nx);
    return { key: `${Math.floor(tx / perChunk)}_${Math.floor(ty / perChunk)}`, t: (ty % perChunk) * perChunk + (tx % perChunk) };
  }

  private setHighlight(tile: number, index: number): void {
    this.materials?.highlight.value.set(tile, index);
  }

  clearHighlight(): void {
    this.setHighlight(-1, -1);
  }

  /** The place groups (chips) from the manifest, and which are on now. */
  placeGroups(): { groups: PlaceGroup[]; on: string[] } {
    const groups = (this.m as unknown as { places?: { groups: PlaceGroup[] } } | null)?.places?.groups ?? [];
    return { groups, on: this.places?.groupsOn() ?? [] };
  }

  /** Show the places of these groups (docs/16: Sights and Transit on by default). */
  setPlaceGroups(ids: string[]): void {
    this.places?.setGroups(ids);
  }

  /** The card for a reference: "cx_cy_i" (a place), "l:<id>" (a landmark). */
  async openCard(ref: string): Promise<Card | null> {
    const m = this.m;
    if (!m) return null;
    if (ref.startsWith('l:')) {
      const record = this.landmarkRecords.find((l) => l.id === ref.slice(2));
      return record ? landmarkCard(record, this.stations) : null;
    }
    const parts = ref.split('_');
    if (parts.length !== 4) return null;
    const tileKey = parts.slice(0, 3).join('_');
    this.cardRef = ref;
    const ready = this.detailReady.get(tileKey);
    const full = (details: PlaceDetails | undefined): Card | null => {
      if (!details) return null;
      const card = placeCard(ref, details, this.stations, m.build.overture_release);
      if (card.building && this.cardRef === ref) this.setHighlight(card.building.tile, card.building.index);
      return card;
    };
    if (ready) return full(ready[parts[3]!]);
    // Two steps (docs/16: the card opens within 150 ms): what the icon or the search hit knows now,
    // the details when their small file arrives.
    const hint = this.hints.get(ref) ?? this.places?.hint(ref);
    const pending = this.details(tileKey).then((items) => full(items[parts[3]!]));
    if (!hint) return pending;
    void pending.then((card) => {
      if (card && this.cardRef === ref) this.emit('pick', card);
    });
    return {
      kind: 'place', ref, title: hint.name, titleHi: hint.nameHi, typeKey: `group_${hint.group}`, typeText: '', fields: [],
      source: `Overture Maps places ${m.build.overture_release}`, x: hint.x, z: hint.z,
    };
  }

  private async hoverPlace(ref: string | null): Promise<void> {
    this.hovering = ref;
    if (!ref) return;
    const parts = ref.split('_');
    const d = (await this.details(parts.slice(0, 3).join('_')))[parts[3]!];
    if (this.hovering === ref && d?.b) this.setHighlight(d.b[0], d.b[1]);
  }

  /** What is under the pointer, as a card (buildings, places in them, roads, bridges, landmarks). */
  async pickAt(clientX: number, clientY: number): Promise<Card | null> {
    const hit = this.pickRaw(clientX, clientY);
    return hit ? this.cardFor(hit) : null;
  }

  private pickRaw(clientX: number, clientY: number): PickHit | null {
    const renderer = this.renderer;
    const canvas = this.canvas;
    if (!renderer || !canvas || !this.m || !this.roadMaterials) return null;
    const rect = canvas.getBoundingClientRect();
    const ratio = renderer.getPixelRatio();
    const roads = this.roadMaterials;
    const heroIds = this.heroes?.meshes.map((h) => h.name) ?? [];
    return this.picker.pick(renderer, this.scene3, this.camera, (clientX - rect.left) * ratio, (clientY - rect.top) * ratio, rect.width * ratio, rect.height * ratio, (o) => {
      const tile = (o.userData.tile as number | undefined) ?? 0;
      switch (o.userData.kind as string | undefined) {
        case 'building':
          return { material: this.picker.building, tile };
        case 'road':
          return { material: roads.pick.road, kind: PICK_KIND.road, tile };
        case 'bridge':
          return { material: roads.pick.bridge, kind: PICK_KIND.bridge, tile };
        case 'structure':
          return { material: roads.pick.structure, kind: PICK_KIND.structure, tile };
        case 'landmark':
          return { material: this.picker.landmark, tile: heroIds.indexOf(o.name) };
        case 'ground':
          return { material: this.picker.occluderFor(o.material as ShaderMaterial), tile: 0 };
        default:
          return null;
      }
    });
  }

  private async cardFor(hit: PickHit): Promise<Card | null> {
    const m = this.m!;
    const release = m.build.overture_release;
    if (hit.kind === 'landmark') return this.openCard(`l:${this.heroes?.meshes[hit.tile]?.name ?? ''}`);
    const info = this.tiles[hit.tile];
    const tile = this.resident.get(hit.tile);
    if (!info || !tile) return null;
    const { key, t } = this.chunkKeyOfTile(hit.tile);
    if (hit.kind === 'building') {
      await this.placeLoads.get(key);
      const place = this.places?.placeInBuilding(key, hit.tile, hit.index);
      if (place) return this.openCard(place);
      const data = buildingData(tile, hit.index);
      if (!data) return null;
      this.setHighlight(hit.tile, hit.index);
      const cls = m.building_classes[data.cls & 7] ?? 'other';
      return buildingCard(hit.tile, hit.index, data.heightDm, data.source, cls, (info.minX + info.maxX) / 2, (info.minZ + info.maxZ) / 2, this.stations, release);
    }
    // Roads, bridges and their structures: class and size from the tile, name from the map.
    const p = tile.pieces;
    if (!p || hit.index * 4 + 3 >= p.length) return null;
    const names = await this.roadNames(key);
    const row = names.tiles[String(t)]?.find((r) => r[0] === hit.index);
    const name = row && row[1] >= 0 ? names.names[row[1]] : undefined;
    const named = row ? { name: name?.[0] ?? '', nameHi: name?.[1] ?? '', structure: row[2], segmentM: row[3] } : null;
    this.clearHighlight();
    return roadCard(hit.tile, hit.index, {
      cls: m.road_classes[p[hit.index * 4]!] ?? 'unknown',
      flags: p[hit.index * 4 + 1]!,
      widthM: p[hit.index * 4 + 2]! * 0.2,
      lengthM: tile.lengths?.[hit.index] ?? 0,
    }, named, (info.minX + info.maxX) / 2, (info.minZ + info.maxZ) / 2, release);
  }

  /** A click (not a drag) opens a card; the pointer resting over something shows a hand. */
  private watchClicks(canvas: HTMLCanvasElement): void {
    let down: { x: number; y: number; t: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!down || e.button !== 0 || this.street?.active) return;
      if (this.overlay && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 5) {
        const rect = canvas.getBoundingClientRect();
        const ndc = new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
        const id = this.overlay.pick(ndc, this.camera);
        if (id) {
          down = null;
          this.emit('overlay', { id });
          return;
        }
      }
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 500;
      down = null;
      if (moved > 5 || !quick) return;
      void this.pickAt(e.clientX, e.clientY).then((card) => {
        if (!card) this.clearHighlight();
        this.emit('pick', card);
      });
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType === 'touch') return;
      const now = performance.now();
      if (now - this.lastHover < 120) return;
      this.lastHover = now;
      canvas.style.cursor = this.pickRaw(e.clientX, e.clientY) ? 'pointer' : '';
    });
  }

  /** Names of landmarks, labels and places that match `text` (docs/16 section 3.4). */
  async search(text: string): Promise<SearchResult[]> {
    if (!this.scene || text.trim().length < 2) return [];
    this.searchIndex ??= fetch(`${this.scene.base}search.json`)
      .then((r) => r.json())
      .then((d: { items: [string, string, string, number, number, string][] }) => d.items)
      .catch(() => []);
    const items = await this.searchIndex;
    const boost: Record<string, number> = { landmark: 2, locality: 1 };
    return items
      .map((it) => ({ it, s: Math.max(searchScore(it[0], text), searchScore(it[1], text)) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s + (boost[b.it[2]] ?? 0) - (a.s + (boost[a.it[2]] ?? 0)) || a.it[0].length - b.it[0].length)
      .slice(0, 8)
      .map(({ it }) => {
        if (it[5] && it[5].split('_').length === 4) this.hints.set(it[5], { name: it[0], nameHi: it[1], group: it[2], x: it[3], z: it[4] });
        return { name: it[0], nameHi: it[1], kind: it[2], x: it[3], z: it[4], ref: it[5] };
      });
  }

  /** Fly to a scene point (search results, cards). */
  flyToPoint(x: number, z: number, eye = 500): Promise<void> {
    const { lon, lat } = gridToLonLat(this.m!.lonlat, x, -z);
    return this.flyTo({ lat, lon, eye });
  }

  /** Orbit 360 around a point once (docs/16 section 9); a cut and no orbit under reduced motion. */
  async orbitAround(x: number, z: number): Promise<void> {
    await this.flyToPoint(x, z, 350);
    if (this.reducedMotion) return;
    const start = this.view.bearing;
    const t0 = performance.now();
    await new Promise<void>((done) => {
      const step = () => {
        const t = (performance.now() - t0) / 20_000;
        if (this.flight || t >= 1) return done();
        this.view = { ...this.view, bearing: (start + 360 * t) % 360 };
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  private tileResidentAt(x: number, z: number): boolean {
    const m = this.m;
    if (!m) return false;
    const tx = Math.floor((x - m.extent[0]) / m.tile);
    const ty = Math.floor((-z - m.extent[1]) / m.tile);
    const { nx, ny } = tilesPerSide(m);
    if (tx < 0 || ty < 0 || tx >= nx || ty >= ny) return false;
    return this.resident.has(ty * nx + tx);
  }

  setOverlay(frame: EventFlowFrame | null): void {
    if (!this.terrain) return;
    if (!this.overlay) {
      this.overlay = new Overlay((x, z) => this.heightAt(x, z));
      this.scene3.add(this.overlay.group);
    }
    this.overlay.update(frame);
  }

  // ---- frame loop ----

  private resize(): void {
    const renderer = this.renderer;
    const canvas = this.canvas;
    if (!renderer || !canvas) return;
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.bloom?.resize();
  }

  private tick(now: number): void {
    if (!this.running || !this.renderer || !this.m) return;
    const interval = this.lastFrame ? now - this.lastFrame : 16.7;
    const dt = Math.min(interval / 1000, 0.1);
    this.lastFrame = now;
    this.frame++;

    if (this.controls?.tick(dt)) this.cancelFlight();
    if (this.flight) {
      const t = (now - this.flight.start) / (this.flight.seconds * 1000);
      this.view = clampView(arcView(this.flight.from, this.flight.to, t), this.bounds());
      if (t >= 1) {
        const done = this.flight.resolve;
        this.flight = null;
        done();
      }
    }
    if (this.autoOrbit && !this.flight && this.stage === 'ready') this.view = { ...this.view, bearing: (this.view.bearing + dt * 4) % 360 };
    if (this.street?.active) {
      this.street.tick(dt, this.reducedMotion);
      this.view = { ...this.view, x: this.street.x, z: this.street.z };
    }
    this.placeCamera();
    this.terrain?.update(this.camera.position.x, this.camera.position.z, this.terrainRadii());
    this.sky?.follow(this.camera.position.x, this.camera.position.y, this.camera.position.z, this.light.stars.value > 0.01);
    this.light.time.value = this.reducedMotion ? 0 : now / 1000;
    if (this.lightDirty) this.applyLight();
    this.applyWeather(now / 1000, dt);
    this.overlay?.tick(this.reducedMotion ? 0 : now / 1000);
    if (now - this.lastSchedule > SCHEDULE_MS) {
      this.schedule(now);
      this.lastSchedule = now;
      const radius = Math.max(this.settings?.l0RadiusM ?? 0, 1500) + 1500;
      this.heroes?.update(this.camera.position.x, this.camera.position.z, radius, (hx, hz) => this.tileResidentAt(hx, hz));
      this.loadPlaceChunks();
      this.plantTrees();
    }
    this.drainUploads(now);
    this.updateLife(now);
    if (this.features && this.canvas) {
      const eye = this.camera.position;
      this.features.update(this.camera, this.canvas.clientWidth || 1, this.canvas.clientHeight || 1, eye.y - this.heightAt(eye.x, eye.z), (x, z) => this.heightAt(x, z), now, this.minutes);
      this.places?.update(this.camera, this.canvas.clientWidth || 1, this.canvas.clientHeight || 1, eye.y - this.heightAt(eye.x, eye.z), (x, z) => this.heightAt(x, z), now);
    }

    if (this.shadows.enabled && this.stage !== 'terrain') {
      this.shadowCentre.set(this.view.x, this.heightAt(this.view.x, this.view.z), this.view.z);
      this.shadows.update(this.renderer, this.scene3, this.shadowCentre, Math.max(this.settings?.l0RadiusM ?? 1500, 800));
    }
    const started = performance.now();
    this.beginGpuTimer();
    const bloomTier = this.tier === 'high' || this.tier === 'ultra';
    if (bloomTier && this.light.night.value > BLOOM_FROM_NIGHT) {
      this.bloom ??= new NightBloom(this.renderer, this.scene3, this.camera);
      this.bloom.render(this.light.night.value);
    } else {
      this.renderer.render(this.scene3, this.camera);
    }
    this.endGpuTimer();
    const cpuMs = performance.now() - started;
    if (this.marks.firstPaintMs === null) this.marks.firstPaintMs = performance.now();
    if (this.uploadedSinceRender && this.marks.firstBuildingMs === null) this.marks.firstBuildingMs = performance.now();
    this.uploadedSinceRender = false;
    this.record(this.intervals, interval);
    this.record(this.cpuTimes, cpuMs);
    const gpuMs = this.pollGpuTimer();
    if (gpuMs !== null) this.record(this.gpuTimes, gpuMs);

    if (this.governor && this.stage === 'ready') {
      const changed = this.governor.sample(judgedFrameMs(cpuMs, gpuMs ?? this.lastGpu(), interval), now);
      if (changed) {
        this.tier = changed;
        this.settings = settingsFor(this.m.quality_tiers, this.tier);
        this.light.l0Radius.value = this.settings.l0RadiusM;
        this.shadows.setSize(this.settings.shadowSize);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap));
        this.resize();
        this.emit('tier', { tier: this.tier, auto: true } satisfies TierInfo);
      }
    }
    this.updateStage(now);
    if (now - this.lastCameraEvent > CAMERA_EVENT_MS) {
      this.emitCamera();
      this.lastCameraEvent = now;
    }
  }

  private lastGpu(): number | null {
    return this.gpuTimes.length ? (this.gpuTimes[this.gpuTimes.length - 1] ?? null) : null;
  }

  private record(list: number[], value: number): void {
    list.push(value);
    if (list.length > STATS_WINDOW) list.shift();
  }

  private placeCamera(): void {
    const st = this.street;
    if (st?.active) {
      const eye = this.lookConfig().eye_height_m;
      const y = this.heightAt(st.x, st.z) + eye;
      this.camera.position.set(st.x, y, st.z);
      const b = (st.bearing * Math.PI) / 180;
      const p = (st.pitch * Math.PI) / 180;
      this.camera.lookAt(st.x + Math.sin(b) * Math.cos(p), y + Math.sin(p), st.z - Math.cos(b) * Math.cos(p));
      if (this.camera.near !== 0.3) {
        this.camera.near = 0.3;
        this.camera.updateProjectionMatrix();
      }
      this.camera.updateMatrixWorld();
      return;
    }
    const groundY = this.heightAt(this.view.x, this.view.z);
    const eye = eyeOf(this.view, groundY);
    const floor = this.heightAt(eye.x, eye.z) + CLEARANCE_M;
    if (eye.y < floor) eye.y = floor;
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.camera.lookAt(this.view.x, groundY, this.view.z);
    const above = eye.y - this.heightAt(eye.x, eye.z);
    const near = Math.min(Math.max(above / 200, 0.5), 20);
    if (Math.abs(near - this.camera.near) / this.camera.near > 0.2) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  // ---- streaming ----

  private schedule(now: number): void {
    const m = this.m!;
    const scene = this.scene!;
    const settings = this.settings!;
    this.projView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    const x = this.camera.position.x;
    const z = this.camera.position.z;
    const wanted = wantedTiles(this.tiles, x, z, settings.streamRadiusM, (t) => this.frustum.intersectsBox(this.boxes.get(t.id)!));
    this.wantedNow = new Set(wanted.map((w) => w.tile.id));
    for (const id of this.wantedNow) {
      const tile = this.resident.get(id);
      if (tile) tile.lastWanted = now;
    }
    if (!this.firstView && this.stage === 'buildings') {
      this.firstView = new Set(this.wantedNow);
      this.firstViewStarted = now;
    }

    // Cancel requests whose tiles all left the wanted set.
    for (const [request, info] of this.requests) {
      if (![...info.tiles].some((id) => this.wantedNow.has(id))) {
        this.pool!.cancel(request);
        for (const id of info.tiles) this.pending.delete(id);
        this.requests.delete(request);
      }
    }

    const requests = chunkRequests(wanted, (t) => !this.resident.has(t.id) && !this.pending.has(t.id));
    for (const request of requests) {
      // On a slow link the first building appears sooner when the nearest file is not sharing it.
      if (this.requests.size >= (this.marks.firstBuildingMs === null ? 2 : MAX_IN_FLIGHT)) break;
      const per = tilesPerSide(m).perChunk;
      const ids = new Set(request.tiles.map((t) => (request.cy * per + Math.floor(t / per)) * tilesPerSide(m).nx + request.cx * per + (t % per)));
      const key = request.cy * m.ncx + request.cx;
      const origins = request.tiles.map((t): [number, number] => {
        const info = this.tiles[(request.cy * per + Math.floor(t / per)) * tilesPerSide(m).nx + request.cx * per + (t % per)]!;
        return [info.minX, info.maxZ];
      });
      const id = this.pool!.load(chunkUrl(scene, request.cx, request.cy), request.tiles, key, key * 16, {
        onTile: (t, mesh, roads, traffic, people, hits) => {
          const tileId = (request.cy * per + Math.floor(t / per)) * tilesPerSide(m).nx + request.cx * per + (t % per);
          this.pending.delete(tileId);
          if (hits.length) this.onLandmarkHits(hits);
          if (this.wantedNow.has(tileId) && !this.resident.has(tileId)) this.uploads.push({ id: tileId, mesh, roads, traffic, people });
        },
        onDone: () => {
          const info = this.requests.get(id);
          if (info) for (const tileId of info.tiles) if (this.pending.get(tileId)?.request === id) this.pending.delete(tileId);
          this.requests.delete(id);
        },
      }, {
        origins, roads: true, skipOptionalRoads: this.tier === 'lite',
        life: { tileM: m.tile, vehicles: this.auto || this.lifeBudget('vehicles') > 0, people: this.auto || this.lifeBudget('people') > 0 },
      });
      this.requests.set(id, { tiles: ids, cx: request.cx, cy: request.cy });
      for (const tileId of ids) this.pending.set(tileId, { request: id, since: now });
    }

    // Evict least recently wanted tiles over the tier's memory budget.
    const residentList = [...this.resident.entries()].map(([id, t]) => ({ id, bytes: t.bytes, lastWanted: t.lastWanted }));
    for (const id of evictions(residentList, settings.buildingBytes, now)) this.evict(id);
  }

  private lookConfig(): LookConfig {
    const look = (this.m as unknown as { realism?: { lookaround?: LookConfig } } | null)?.realism?.lookaround;
    return {
      eye_height_m: look?.eye_height_m ?? 1.7, fov_deg: look?.fov_deg ?? 70, pitch_limit_deg: look?.pitch_limit_deg ?? 80,
      l0_radius_m: look?.l0_radius_m ?? 300, panorama_export_px: look?.panorama_export_px ?? [4096, 2048],
      watermark: look?.watermark ?? 'Generated view · Jaipur Twin · not a photograph',
    };
  }

  /** Street centrelines of the tiles within `radius` of a point, as absolute polylines. */
  private async streetsNear(x: number, z: number, radius: number): Promise<number[][]> {
    const m = this.m!;
    const scene = this.scene!;
    const { nx, perChunk: per } = tilesPerSide(m);
    const lines: number[][] = [];
    const jobs: Promise<void>[] = [];
    for (const [id, info] of this.tiles.entries()) {
      if (!info || info.maxX < x - radius || info.minX > x + radius || info.maxZ < z - radius || info.minZ > z + radius) continue;
      const tx = id % nx;
      const ty = Math.floor(id / nx);
      const cx = Math.floor(tx / per);
      const cy = Math.floor(ty / per);
      const t = (ty % per) * per + (tx % per);
      jobs.push(this.pool!.streets(chunkUrl(scene, cx, cy), cy * m.ncx + cx, t).then((r) => {
        let c = 0;
        for (const count of r.counts) {
          const line: number[] = [];
          for (let k = 0; k < count; k++) line.push(r.lines[c + k * 2]! + info.minX, r.lines[c + k * 2 + 1]! + info.maxZ);
          c += count * 2;
          lines.push(line);
        }
      }));
    }
    await Promise.all(jobs);
    return lines;
  }

  /** Look-around belongs to Explore. The app turns it off in the planning views, which leaves it. */
  setLookAroundAllowed(on: boolean): void {
    this.lookAroundAllowed = on;
    if (!on) this.exitLookAround();
  }

  async lookAround(x?: number, z?: number): Promise<boolean> {
    if (!this.street || !this.m || this.stage !== 'ready' || !this.lookAroundAllowed) return false;
    const px = x ?? this.view.x;
    const pz = z ?? this.view.z;
    const look = this.lookConfig();
    const graph = buildStreetGraph(await this.streetsNear(px, pz, look.l0_radius_m + 700));
    const near = nearestNode(graph, px, pz);
    if (!near || near.d > look.l0_radius_m || !this.lookAroundAllowed) return false;
    this.cancelFlight();
    this.autoOrbit = false;
    if (!this.street.active) this.beforeStreet = { ...this.view };
    // Face along the street nearest to the map's heading, not into a wall.
    this.street.enter(graph, near.node, alongStreet(graph, near.node, this.view.bearing));
    if (this.controls) this.controls.enabled = false;
    // Far labels and place icons would pile up at eye height; the street view goes without them.
    this.features?.labels.root.style.setProperty('display', 'none');
    this.places?.root.style.setProperty('display', 'none');
    this.camera.fov = look.fov_deg;
    this.camera.updateProjectionMatrix();
    // Near-field detail at its fullest within l0_radius_m while at street level.
    this.light.l0Radius.value = Math.max(this.settings?.l0RadiusM ?? 0, look.l0_radius_m);
    this.emitStreet();
    return true;
  }

  exitLookAround(): void {
    if (!this.street?.active) return;
    this.street.exit();
    if (this.controls) this.controls.enabled = true;
    this.features?.labels.root.style.removeProperty('display');
    this.places?.root.style.removeProperty('display');
    this.camera.fov = 45;
    this.camera.updateProjectionMatrix();
    if (this.settings) this.light.l0Radius.value = this.settings.l0RadiusM;
    if (this.beforeStreet) this.view = this.beforeStreet;
    this.beforeStreet = null;
    this.emitStreet();
  }

  streetState(): StreetState | null {
    const st = this.street;
    if (!st || !this.m) return null;
    const geo = this.toGeo({ ...this.view, x: st.x, z: st.z });
    return { active: st.active, bearing: st.bearing, pitch: st.pitch, steps: st.steps, gyro: st.gyroOn, lat: geo.lat, lon: geo.lon };
  }

  private emitStreet(): void {
    this.emit('street', this.streetState());
  }

  streetStep(bearing?: number): boolean {
    return this.street?.step(bearing) ?? false;
  }

  streetLook(bearing: number, pitch: number): void {
    this.street?.look(bearing, pitch);
  }

  async setGyro(on: boolean): Promise<boolean> {
    if (!this.street?.active || (on && this.reducedMotion)) return false;
    const result = await this.street.setGyro(on);
    this.emitStreet();
    return result;
  }

  async exportPanorama(): Promise<Panorama | null> {
    if (!this.street?.active || !this.renderer) return null;
    const look = this.lookConfig();
    const [width, height] = look.panorama_export_px;
    return exportPanorama(this.renderer, this.scene3, this.camera.position, width ?? 4096, height ?? 2048, look.watermark, this.renderer.toneMappingExposure);
  }

  /** The tier's budget of generated vehicles or people (config/realism.yaml via the manifest). */
  private lifeBudget(kind: 'vehicles' | 'people'): number {
    // The realism budgets (docs/16) decide; the older per-tier traffic switch only applies to a
    // scene baked without them.
    const realism = (this.m as unknown as { realism?: RealismLife } | null)?.realism;
    const budget = realism?.[kind]?.budgets_by_tier[this.tier];
    if (budget !== undefined) return budget;
    return kind === 'vehicles' && this.settings?.traffic ? 600 : 0;
  }

  /** Deal the nearest vehicle and people slots to their meshes (cheap unless the camera moved). */
  private updateLife(now: number): void {
    const cam = this.camera.position;
    this.vehicles?.update(cam.x, cam.z, this.lifeBudget('vehicles'), this.minutes, now);
    const react = this.weather?.reactions;
    this.people?.update(cam.x, cam.z, {
      budget: this.lifeBudget('people'),
      hour: this.minutes / 60,
      rain: this.rainAmount,
      outdoorsInRain: react?.pedestrians_outdoors_factor ?? 1,
    }, now);
  }

  private evict(id: number): void {
    const tile = this.resident.get(id);
    if (!tile) return;
    this.scene3.remove(tile.mesh);
    this.materials!.disposeTile(tile);
    for (const extra of tile.extras) {
      this.scene3.remove(extra);
      extra.geometry.dispose();
    }
    this.resident.delete(id);
    this.treeState.delete(id);
    this.vehicles?.removeTile(id);
    this.people?.removeTile(id);
    const info = this.tiles[id];
    if (info) this.materials!.setResident(info.tx, info.ty, false);
  }

  private drainUploads(now: number): void {
    const started = performance.now();
    let done = 0;
    while (this.uploads.length && done < UPLOADS_PER_FRAME && performance.now() - started < UPLOAD_BUDGET_MS) {
      const next = this.uploads.shift()!;
      if (this.resident.has(next.id)) continue;
      const info = this.tiles[next.id]!;
      const tile = this.materials!.createTile(next.mesh, info.minX, info.maxZ, this.m!.zmin, false, next.id);
      tile.mesh.layers.enable(CASTER_LAYER);
      tile.mesh.layers.enable(PICK_LAYER);
      this.scene3.add(tile.mesh);
      this.shadows.invalidate();
      const extras: Mesh[] = [];
      let bytes = tile.bytes;
      if (this.roadMaterials) {
        for (const [ribbon, kind] of [[next.roads.roads, 'road'], [next.roads.bridges, 'bridge']] as const) {
          if (!ribbon || !this.layerOn.roads) continue;
          const mesh = this.roadMaterials.create(ribbon, info.minX, info.maxZ, kind);
          mesh.layers.enable(PICK_LAYER);
          mesh.userData.tile = next.id;
          extras.push(mesh);
          this.scene3.add(mesh);
          bytes += ribbonBytes(ribbon);
        }
        if (next.roads.structures && this.layerOn.roads) {
          const mesh = this.roadMaterials.createStructure(next.roads.structures, info.minX, info.maxZ);
          mesh.layers.enable(PICK_LAYER);
          mesh.layers.enable(CASTER_LAYER);
          mesh.userData.tile = next.id;
          extras.push(mesh);
          this.scene3.add(mesh);
          bytes += ribbonBytes(next.roads.structures);
        }
      }
      if (next.traffic && this.vehicles) {
        this.vehicles.addTile(next.id, next.traffic, info.minX, info.maxZ);
        bytes += next.traffic.byteLength;
      }
      if (next.people && this.people) {
        this.people.addTile(next.id, next.people, info.minX, info.maxZ);
        bytes += next.people.byteLength;
      }
      this.resident.set(next.id, { ...tile, bytes, lastWanted: now, extras, pieces: next.roads.pieces, lengths: next.roads.lengths });
      this.materials!.setResident(info.tx, info.ty, true);
      this.uploadedSinceRender = true;
      done++;
    }
  }

  private updateStage(now: number): void {
    if (this.stage === 'buildings' && this.firstView) {
      const total = this.firstView.size;
      let loaded = 0;
      for (const id of this.firstView) if (this.resident.has(id)) loaded++;
      if (this.frame % 10 === 0) this.progress('buildings', total ? loaded / total : 1);
      if (loaded >= total || now - this.firstViewStarted > FIRST_VIEW_TIMEOUT_MS) {
        this.progress('lighting', 0);
        void Promise.allSettled(this.terrain?.pendingImagery() ?? []).then(() => {
          if (this.stage === 'lighting') {
            this.progress('ready', 1);
            void this.loadRegion();
          }
        });
      }
    }
  }

  // ---- readout ----

  private emitCamera(): void {
    if (!this.m) return;
    const geo = this.toGeo(this.view);
    const key = `${geo.lat.toFixed(5)},${geo.lon.toFixed(5)},${geo.eye.toFixed(0)},${geo.bearing.toFixed(1)},${geo.pitch.toFixed(1)}`;
    if (key === this.lastCameraKey) return;
    this.lastCameraKey = key;
    const place = nearestPlace(this.localities, this.view.x, this.view.z);
    const ward = wardAt(this.wards, this.view.x, this.view.z);
    const eye = this.camera.position;
    const info: CameraInfo = {
      ...geo,
      eyeAboveGround: eye.y - this.heightAt(eye.x, eye.z),
      locality: place?.name ?? '',
      localityHi: place?.nameHi ?? '',
      ward: ward ? `Ward ${ward.number}` : '',
      wardNumber: ward?.number ?? null,
    };
    this.emit('camera', info);
  }

  // ---- GPU timing (EXT_disjoint_timer_query_webgl2, when the browser offers it) ----

  private setupGpuTimer(renderer: WebGLRenderer): void {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    this.gpuTimer = ext ? { ext, queries: [] } : null;
  }

  private active: WebGLQuery | null = null;

  private beginGpuTimer(): void {
    if (!this.gpuTimer || !this.renderer || this.gpuTimer.queries.length > 4) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const query = gl.createQuery();
    if (!query) return;
    gl.beginQuery(this.gpuTimer.ext.TIME_ELAPSED_EXT, query);
    this.active = query;
  }

  private endGpuTimer(): void {
    if (!this.gpuTimer || !this.renderer || !this.active) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    gl.endQuery(this.gpuTimer.ext.TIME_ELAPSED_EXT);
    this.gpuTimer.queries.push(this.active);
    this.active = null;
  }

  private pollGpuTimer(): number | null {
    if (!this.gpuTimer || !this.renderer) return null;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const query = this.gpuTimer.queries[0];
    if (!query || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return null;
    this.gpuTimer.queries.shift();
    const disjoint = gl.getParameter(this.gpuTimer.ext.GPU_DISJOINT_EXT) as boolean;
    const ns = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
    gl.deleteQuery(query);
    return disjoint ? null : ns / 1e6;
  }

  // ---- context loss ----

  private watchContext(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.running = false;
      this.emit('error', { kind: 'context-lost', message: 'The graphics context was lost; rebuilding.' } satisfies EngineError);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      // Drop the streamed tiles (the workers' caches and the HTTP cache bring them back quickly)
      // and let three.js upload everything else again on the next frame.
      for (const id of [...this.resident.keys()]) this.evict(id);
      this.uploads.length = 0;
      this.pending.clear();
      this.requests.clear();
      this.running = true;
    });
  }

  // ---- stats and teardown ----

  about(): AboutData | null {
    const m = this.m;
    if (!m || !this.scene) return null;
    const counts = m.stats as unknown as Record<string, number>;
    return {
      hash: this.scene.hash,
      about: m.about.about,
      real: m.about.real,
      generated: m.about.generated,
      limits: m.about.limits,
      sources: m.sources,
      heightSources: m.height_sources.map((source) => ({ source, count: counts[source] ?? 0 })),
      total: m.stats.total,
      builtAt: m.build.built_at,
      overtureRelease: m.build.overture_release,
      imageryDates: m.imagery_dates,
      sunDate: m.sun.date,
    };
  }

  chips(): LandmarkChip[] {
    return this.chipList;
  }

  summary(): SceneSummary | null {
    if (!this.m || !this.scene) return null;
    return {
      hash: this.scene.hash,
      buildings: this.m.stats.total,
      builtAt: this.m.build.built_at,
      overtureRelease: this.m.build.overture_release,
    };
  }

  stats(): EngineStats {
    const info = this.renderer?.info;
    let buildings = 0;
    let bytes = 0;
    for (const [id, tile] of this.resident) {
      buildings += this.tiles[id]?.count ?? 0;
      bytes += tile.bytes;
    }
    return {
      tier: this.tier,
      auto: this.auto,
      frames: this.frame,
      intervals: [...this.intervals],
      cpuMs: [...this.cpuTimes],
      gpuMs: [...this.gpuTimes],
      drawCalls: info?.render.calls ?? 0,
      triangles: info?.render.triangles ?? 0,
      geometries: info?.memory.geometries ?? 0,
      textures: info?.memory.textures ?? 0,
      residentTiles: this.resident.size,
      pendingTiles: this.pending.size,
      inFlight: this.requests.size,
      buildingsOnGpu: buildings,
      buildingBytes: bytes,
      textureBytes: this.terrain?.textureBytes ?? 0,
      ready: this.stage === 'ready',
      marks: { ...this.marks },
      heroes: this.heroes?.triangleCounts() ?? {},
      labels: this.features?.labels.visible() ?? [],
      autoOrbit: this.autoOrbit,
      kites: this.features?.atmosphere.kitesShown() ?? false,
      datePreset: this.datePreset,
      life: {
        vehicles: Object.fromEntries((this.vehicles?.counts ?? []).map((n, i) => [VEHICLE_NAMES[i], n])) as Partial<Record<VehicleType, number>>,
        parked: this.vehicles?.parkedShown ?? 0,
        vehicleSlots: this.vehicles?.slotCount ?? 0,
        people: { ...(this.people?.shown ?? { near: 0, far: 0, umbrellas: 0 }) },
        peopleSlots: this.people?.slotCount ?? 0,
        vehicleBudget: this.lifeBudget('vehicles'),
        peopleBudget: this.lifeBudget('people'),
      },
    };
  }

  dispose(): void {
    this.disposed = true;
    this.running = false;
    this.renderer?.setAnimationLoop(null);
    this.resizeObserver?.disconnect();
    this.controls?.dispose();
    this.pool?.dispose();
    for (const id of [...this.resident.keys()]) this.evict(id);
    for (const tile of this.farTiles.values()) this.materials?.disposeTile(tile);
    this.farTiles.clear();
    for (const mesh of this.farRoads) mesh.geometry.dispose();
    this.roadMaterials?.dispose();
    this.terrain?.dispose();
    this.features?.dispose();
    this.life?.dispose();
    this.vehicles?.dispose();
    this.street?.dispose();
    this.overlay?.dispose();
    this.people?.dispose();
    this.places?.dispose();
    this.picker.dispose();
    this.rain?.dispose();
    this.shadows.dispose();
    this.bloom?.dispose();
    this.materials?.dispose();
    this.renderer?.dispose();
    this.listeners.clear();
  }
}

export function createEngine(): Engine {
  return new JaipurEngine();
}
