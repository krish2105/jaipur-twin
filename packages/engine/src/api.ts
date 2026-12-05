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
export type EventFlowFrame = Readonly<Record<string, unknown>>;

export type EngineEvent = 'camera' | 'progress' | 'pick' | 'tier' | 'error';

export interface MountOptions {
  /** Start here instead of the default Walled City view (deep links). */
  view?: GeoView;
  quality?: QualityTier;
  /** Cut instead of flying; no automatic motion. */
  reducedMotion?: boolean;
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
  setDatePreset(preset: DatePreset): void;
  setLayer(id: LayerId, on: boolean): void;
  setQuality(tier: QualityTier): void;
  flyTo(target: LandmarkId | GeoTarget): Promise<void>;
  setView(view: GeoView): void;
  getView(): GeoView | null;
  setOverlay(frame: EventFlowFrame | null): void;
  /** Subscribes to an engine event. Returns the unsubscribe function. */
  on(event: EngineEvent, callback: (payload: unknown) => void): () => void;
  stats(): EngineStats;
  summary(): SceneSummary | null;
  dispose(): void;
}
