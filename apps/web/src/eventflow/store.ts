/** EventFlow workspace state. Filled from API answers (or their saved copies); nothing here is
 * computed by a model. */

import { create } from 'zustand';
import type { ComfortBand, Layer } from './frame';
import type { AgentData, BreakpointData, DecisionRecord, EventInfo, EvidenceData, ForecastData, NodesData, RosterData, SimData } from './types';

export type Tab = 'plan' | 'team' | 'breakpoint' | 'evidence';

export interface FlowState {
  nodes: NodesData | null;
  events: EventInfo[];
  scenario: string | null;
  baseline: SimData | null;
  baselineRun: string | null;
  forecast: ForecastData | null;
  agent: AgentData | null;
  agentRun: string | null;
  planning: boolean;
  breakpoint: BreakpointData | null;
  roster: RosterData | null;
  evidence: EvidenceData | null;
  decisions: DecisionRecord[];
  approved: string[];
  rejected: string[];
  after: SimData | null;
  afterRun: string | null;
  showAfter: boolean;
  k: number;
  playing: boolean;
  selected: string | null;
  band: ComfortBand;
  layers: Record<Layer, boolean>;
  tab: Tab;
  tables: boolean;
  offline: boolean;
  loading: boolean;
  error: string | null;
  set: (patch: Partial<FlowState>) => void;
}

export const useFlow = create<FlowState>((set) => ({
  nodes: null,
  events: [],
  scenario: null,
  baseline: null,
  baselineRun: null,
  forecast: null,
  agent: null,
  agentRun: null,
  planning: false,
  breakpoint: null,
  roster: null,
  evidence: null,
  decisions: [],
  approved: [],
  rejected: [],
  after: null,
  afterRun: null,
  showAfter: false,
  k: 0,
  playing: false,
  selected: null,
  band: 'D',
  layers: { nodes: true, ribbons: true, roads: true, parking: true },
  tab: 'plan',
  tables: false,
  offline: false,
  loading: false,
  error: null,
  set: (patch) => set(patch),
}));
