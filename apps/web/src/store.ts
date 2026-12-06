/**
 * Shell state. The engine writes into it from its events (at most 5 times a second for the
 * camera, docs/09 "Performance"); React reads it. Nothing here runs inside the render loop.
 */

import { create } from 'zustand';
import type { AboutData, CameraInfo, Card, DatePreset, EngineError, LandmarkChip, LayerId, LoadStage, PlaceGroupInfo, QualityTier, StreetState } from './engine';
import type { Lang } from './i18n';

export type TimePreset = 'sunrise' | 'midday' | 'golden' | 'night';
export const WEATHERS = ['clear', 'haze', 'overcast', 'light_rain'] as const;
export type WeatherId = (typeof WEATHERS)[number];

export interface ShellState {
  lang: Lang;
  stage: LoadStage;
  fraction: number;
  camera: CameraInfo | null;
  tier: Exclude<QualityTier, 'auto'> | null;
  auto: boolean;
  buildings: number | null;
  error: EngineError | null;
  hintVisible: boolean;
  /** The detail selector's choice, sent to the engine. */
  requestedTier: QualityTier | null;
  /** Minutes after midnight IST. */
  time: number;
  timePresets: Record<TimePreset, number> | null;
  layers: Record<LayerId, boolean>;
  datePreset: DatePreset;
  weather: WeatherId;
  placeGroups: PlaceGroupInfo[];
  placesOn: string[];
  card: Card | null;
  /** Street-level look-around (docs/16 section 7); a note when no street was near. */
  street: StreetState | null;
  streetNote: boolean;
  autoOrbit: boolean;
  reducedMotion: boolean;
  chips: LandmarkChip[];
  about: AboutData | null;
  aboutOpen: boolean;
  /** Phones: the layers sheet. */
  sheetOpen: boolean;
  /** Explore the city, plan an event (EventFlow) or travel to one (docs/09). */
  mode: 'explore' | 'eventflow' | 'traveller';
  /** "What brings you here?" on a first visit and in kiosk mode. */
  entryOpen: boolean;
  kiosk: boolean;
  setLang: (lang: Lang) => void;
  set: (patch: Partial<ShellState>) => void;
}

export const DEFAULT_LAYERS: Record<LayerId, boolean> = { labels: true, wards: false, walledCity: true, metro: true, region: false };

export const useShell = create<ShellState>((set) => ({
  lang: 'en',
  stage: 'terrain',
  fraction: 0,
  camera: null,
  tier: null,
  auto: true,
  buildings: null,
  error: null,
  hintVisible: true,
  requestedTier: null,
  time: 720,
  timePresets: null,
  layers: { ...DEFAULT_LAYERS },
  datePreset: 'normal',
  weather: 'clear',
  placeGroups: [],
  placesOn: [],
  card: null,
  street: null,
  streetNote: false,
  autoOrbit: false,
  reducedMotion: false,
  chips: [],
  about: null,
  aboutOpen: false,
  sheetOpen: false,
  mode: 'explore',
  entryOpen: false,
  kiosk: false,
  setLang: (lang) => set({ lang }),
  set: (patch) => set(patch),
}));
