/**
 * The one interface between the React shell and the engine (docs/02_ARCHITECTURE.md).
 * Phase 3 implements mount, setQuality, flyTo, setView, on and dispose; the time of day, date
 * presets, layers and overlays arrive with Phases 4 and 7.
 */

/** Layer toggles (docs/05 section 12). */
export const LAYER_IDS = ['labels', 'wards', 'walledCity', 'metro', 'region'] as const;
export type LayerId = (typeof LAYER_IDS)[number];

/** Detail selector values (docs/05 section 6). `auto` lets the governor choose a tier. */
export const QUALITY_TIERS = ['auto', 'lite', 'low', 'medium', 'high', 'ultra'] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];

/** Generated atmosphere presets (docs/05 section 14). */
export const DATE_PRESETS = ['normal', 'sankranti', 'diwali'] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

/** Loading stages, in order (docs/05 section 2). The shell owns the words in each language. */
export const LOAD_STAGES = ['terrain', 'buildings', 'lighting', 'ready'] as const;
export type LoadStage = (typeof LOAD_STAGES)[number];

/** An `id` from config/landmarks.yaml, carried into the scene by landmarks.json. */
export type LandmarkId = string;

/** WGS84 at the edge of the engine; inside it everything is metres on the local grid. */
export interface GeoTarget {
  lat: number;
  lon: number;
  /** Eye height above ground, metres. */
  eye?: number;
}

/** A full camera view at the edge: the ground point at the screen centre and how it is seen. */
export interface GeoView {
  lat: number;
  lon: number;
  /** Eye height above the ground point, metres. */
  eye: number;
  /** Degrees clockwise from north. */
  bearing: number;
  /** Degrees below the horizon, 5 to 85. */
  pitch: number;
}

/** Payload of the 'camera' event, at most 5 times a second (docs/05 section 5). */
export interface CameraInfo extends GeoView {
  /** Height of the camera above the terrain under it, metres. */
  eyeAboveGround: number;
  locality: string;
  localityHi: string;
  ward: string;
  wardNumber: number | null;
}

/** Payload of the 'progress' event. */
export interface ProgressInfo {
  stage: LoadStage;
  /** 0 to 1 within the stage. */
  fraction: number;
}

/** Payload of the 'tier' event. */
export interface TierInfo {
  tier: Exclude<QualityTier, 'auto'>;
  auto: boolean;
}

/** Payload of the 'error' event: the scene cannot be shown. */
export interface EngineError {
  kind: 'no-webgl2' | 'no-scene' | 'context-lost' | 'other';
  message: string;
}

/** One 15-minute bin of simulator output for the 3D overlays. Defined in Phase 7 (docs/05 section 16). */
export type EventFlowFrame = import('./overlay').OverlayFrame;

export const CAMERA_ACTIONS = ['overview', 'topDown', 'recentre', 'zoomIn', 'zoomOut', 'north'] as const;
export type CameraAction = (typeof CAMERA_ACTIONS)[number];

/** Payload of the 'time' event: the scene clock and where the sun stands. */
export interface TimeInfo {
  /** Minutes after midnight IST. */
  minutes: number;
  /** Degrees above the horizon and clockwise from north. */
  elevation: number;
  azimuth: number;
  /** Solar noon on the scene's sun date, minutes IST. */
  solarNoon: number;
}

export type EngineEvent = 'camera' | 'progress' | 'pick' | 'tier' | 'error' | 'time' | 'street' | 'overlay';

/** Street-level look-around state (docs/16 section 7), sent with the 'street' event. */
export interface StreetState {
  active: boolean;
  bearing: number;
  pitch: number;
  steps: number;
  gyro: boolean;
  lat: number;
  lon: number;
}

/** A generated 360° view: an equirectangular PNG carrying the watermark. */
export interface Panorama {
  blob: Blob;
  width: number;
  height: number;
  watermark: string;
}

export interface MountOptions {
  /** Start here instead of the default Walled City view (deep links). */
  view?: GeoView;
  quality?: QualityTier;
  /** Cut instead of flying; no automatic motion. */
  reducedMotion?: boolean;
  /** Start at this time of day (minutes IST); default the Golden hour preset. */
  minutesIST?: number;
  /** Start in this weather, without a cross-fade (deep links). */
  weather?: 'clear' | 'haze' | 'overcast' | 'light_rain';
}

/** Counters for tests and the Playwright probe. Measured values only. */
export interface EngineStats {
  tier: string;
  auto: boolean;
  frames: number;
  /** Recent frame intervals, milliseconds (up to 600). */
  intervals: number[];
  /** Recent main-thread render times, milliseconds. */
  cpuMs: number[];
  /** Recent GPU times when the browser can measure them, else empty. */
  gpuMs: number[];
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  residentTiles: number;
  pendingTiles: number;
  inFlight: number;
  buildingsOnGpu: number;
  buildingBytes: number;
  textureBytes: number;
  ready: boolean;
  /** Milliseconds after navigation start (performance.now()): first frame with terrain and the far
   * skyline, first frame with a streamed building tile, and the first view complete. */
  marks: { firstPaintMs: number | null; firstBuildingMs: number | null; readyMs: number | null };
  /** Built hero landmark models and their triangle counts. */
  heroes: Record<string, number>;
  /** Label texts on screen now. */
  labels: string[];
  autoOrbit: boolean;
  kites: boolean;
  datePreset: DatePreset;
  /** Generated vehicles and people drawn after the last selection, and the tier's budgets. */
  life?: {
    vehicles: Record<string, number>;
    parked: number;
    vehicleSlots: number;
    people: { near: number; far: number; umbrellas: number };
    peopleSlots: number;
    vehicleBudget: number;
    peopleBudget: number;
  };
}

/** A text in both languages. */
export interface Bilingual {
  en: string;
  hi: string;
}

/** Everything the About panel shows, read from manifest.json; nothing typed by hand (docs/09). */
export interface AboutData {
  hash: string;
  about: Bilingual;
  real: Bilingual[];
  generated: Bilingual[];
  limits: Bilingual[];
  /** One line per dataset (the manifest's `sources`). */
  sources: string[];
  /** Building counts by height source, in the manifest's order. */
  heightSources: { source: string; count: number }[];
  total: number;
  builtAt: string;
  overtureRelease: string;
  imageryDates: string[];
  sunDate: string;
}

export type { Card, CardField } from './cards';

/** A place category chip, from the manifest (config/pois.yaml). */
export interface PlaceGroupInfo {
  id: string;
  label: string;
  label_hi: string;
  glyph: string;
  default_on: boolean;
  chip: boolean;
}

/** A search hit (docs/16 section 3.4): a landmark, a label or a place, with where it is. */
export interface SearchResult {
  name: string;
  nameHi: string;
  /** landmark, locality, ward, water, bazaar, gate, or a place group id. */
  kind: string;
  x: number;
  z: number;
  /** A place reference for openCard, a landmark id, or empty. */
  ref: string;
}

/** A landmark fly-to chip (config/landmarks.yaml `chip: true`). */
export interface LandmarkChip {
  id: string;
  name: string;
  nameHi: string;
  kind: string;
}

/** What the shell shows about the scene, read from manifest.json. */
export interface SceneSummary {
  hash: string;
  buildings: number;
  builtAt: string;
  overtureRelease: string;
}

export interface Engine {
  mount(canvas: HTMLCanvasElement, sceneRoot: string, options?: MountOptions): Promise<void>;
  /** Minutes after midnight IST, 0 to 1439. */
  setTime(minutesIST: number): void;
  getTime(): number;
  /** Minutes IST of Sunrise, Midday, Golden hour and Night on the scene's sun date. */
  timePresets(): Record<'sunrise' | 'midday' | 'golden' | 'night', number> | null;
  setDatePreset(preset: DatePreset): void;
  setLayer(id: LayerId, on: boolean): void;
  /** Weather preset (docs/16 section 1), cross-faded over 8 s unless `instant`. */
  setWeather(id: 'clear' | 'haze' | 'overcast' | 'light_rain', instant?: boolean): void;
  /** Place groups shown as icons (docs/16 section 3.4). */
  setPlaceGroups(ids: string[]): void;
  placeGroups(): { groups: PlaceGroupInfo[]; on: string[] };
  /** The card for a place ("cx_cy_i") or a landmark ("l:<id>"); also highlights its building. */
  openCard(ref: string): Promise<import('./cards').Card | null>;
  /** The card for what is under a screen point (buildings, places, roads, bridges, landmarks). */
  pickAt(clientX: number, clientY: number): Promise<import('./cards').Card | null>;
  clearHighlight(): void;
  search(text: string): Promise<SearchResult[]>;
  flyToPoint(x: number, z: number, eye?: number): Promise<void>;
  /** Fly to a point and circle it once; a cut and no orbit under reduced motion. */
  orbitAround(x: number, z: number): Promise<void>;
  getWeather(): { id: 'clear' | 'haze' | 'overcast' | 'light_rain'; wetness: number } | null;
  /** Label language; Hindi falls back to English where the map has no Hindi name. */
  setLanguage(lang: 'en' | 'hi'): void;
  /** Slow automatic orbit. Refused (returns false) under reduced motion. */
  setAutoOrbit(on: boolean): boolean;
  /** Camera buttons (docs/09 Explore layout) and the compass. */
  cameraAction(action: CameraAction): void;
  setQuality(tier: QualityTier): void;
  flyTo(target: LandmarkId | GeoTarget): Promise<void>;
  setView(view: GeoView): void;
  getView(): GeoView | null;
  setOverlay(frame: EventFlowFrame | null): void;
  /** Subscribes to an engine event. Returns the unsubscribe function. */
  on(event: EngineEvent, callback: (payload: unknown) => void): () => void;
  /** Street level at the nearest road point (within 300 m) of a scene point, or of the view's
   * centre. Resolves false when no mapped street is near. */
  lookAround(x?: number, z?: number): Promise<boolean>;
  exitLookAround(): void;
  /** Off leaves look-around and ignores requests to enter it (the planning views). */
  setLookAroundAllowed(on: boolean): void;
  streetState(): StreetState | null;
  /** Step along the road graph towards a bearing (default ahead); turn; look. */
  streetStep(bearing?: number): boolean;
  streetLook(bearing: number, pitch: number): void;
  /** Opt in to the phone's motion sensor while at street level (asks permission). */
  setGyro(on: boolean): Promise<boolean>;
  /** A 360° panorama of the current street view, with the "generated view" watermark. */
  exportPanorama(): Promise<Panorama | null>;
  stats(): EngineStats;
  summary(): SceneSummary | null;
  about(): AboutData | null;
  chips(): LandmarkChip[];
  dispose(): void;
}
