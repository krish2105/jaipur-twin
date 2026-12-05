/**
 * The one interface between the React shell and the engine (docs/02_ARCHITECTURE.md).
 * The shape follows the spec; it is not final and no method is implemented in Phase 0.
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

/** An `id` from config/landmarks.yaml, carried into the scene by landmarks.json. */
export type LandmarkId = string;

/** WGS84 at the edge of the engine; inside it everything is metres on the local grid. */
export interface GeoTarget {
  lat: number;
  lon: number;
  /** Eye height above ground, metres. */
  eye?: number;
}

/** One 15-minute bin of simulator output for the 3D overlays. Defined in Phase 7 (docs/05 section 16). */
export type EventFlowFrame = Readonly<Record<string, unknown>>;

export type EngineEvent = 'camera' | 'progress' | 'pick' | 'tier';

export interface Engine {
  mount(canvas: HTMLCanvasElement, manifestUrl: string): Promise<void>;
  /** Minutes after midnight IST, 0 to 1439. */
  setTime(minutesIST: number): void;
  setDatePreset(preset: DatePreset): void;
  setLayer(id: LayerId, on: boolean): void;
  setQuality(tier: QualityTier): void;
  flyTo(target: LandmarkId | GeoTarget): Promise<void>;
  setOverlay(frame: EventFlowFrame | null): void;
  /** Subscribes to an engine event. Returns the unsubscribe function. */
  on(event: EngineEvent, callback: (payload: unknown) => void): () => void;
  dispose(): void;
}
