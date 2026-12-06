/**
 * The shell's only door to the engine (docs/02: "They meet at one interface").
 */
import type { Engine } from '@jaipur-twin/engine';

export { CAMERA_ACTIONS, createEngine, DATE_PRESETS, LAYER_IDS, LOAD_STAGES, QUALITY_TIERS } from '@jaipur-twin/engine';
export type {
  AboutData,
  Card,
  CardField,
  PlaceGroupInfo,
  SearchResult,
  CameraAction,
  CameraInfo,
  DatePreset,
  Engine,
  EngineError,
  EngineStats,
  GeoView,
  LandmarkChip,
  LayerId,
  LoadStage,
  ProgressInfo,
  QualityTier,
  Panorama,
  SceneSummary,
  StreetState,
  TierInfo,
  TimeInfo,
} from '@jaipur-twin/engine';

let current: Engine | null = null;

/** The mounted engine, for buttons that act on it (null before mount and after unmount). */
export function engine(): Engine | null {
  return current;
}

export function setEngine(e: Engine | null): void {
  current = e;
}
