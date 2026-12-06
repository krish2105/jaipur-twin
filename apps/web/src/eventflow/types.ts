/**
 * What the EventFlow API returns inside `data` (docs/API_EXAMPLES.md). The envelopes and the
 * requests are generated from the contract (contract.gen.ts); the `data` bodies are free-form in
 * the contract, so they are described here.
 */

export interface Envelope<T> {
  run_id: string | null;
  is_synthetic: boolean;
  contract_version: string;
  source: string;
  data: T;
}

export interface NetNode {
  id: string;
  kind: string;
  name: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  line?: [number, number][];
  length_m?: number;
  width_m?: number;
  area_m2?: number;
  spaces?: number;
  capacity_pcu_15?: number;
}

export interface NodesData {
  nodes: NetNode[];
  pedestrian: { los_density_ped_per_m2: Record<string, number>; comfort_line: string; danger_density_ped_per_m2: number; free_speed_m_per_min: number };
  links: { id: string; kind: string; a: string; b: string; length_m: number }[];
}

export interface EventInfo {
  id: string;
  name: string;
  name_hi?: string;
  shape: 'venue' | 'area' | 'procession';
  venue?: string;
  zone?: string;
  route?: string[];
  date: string;
  start: string;
  end: string;
  attendance: number | null;
  is_assumption?: boolean;
  is_hypothetical?: boolean;
  source_url?: string;
  coincides_with?: string[];
}

export interface Row {
  node: string;
  kind: string;
  measure: 'density_ped_per_m2' | 'load_factor' | 'occupied_spaces' | 'v_over_c';
  line: number;
  value: number[];
  demand: number[];
  queue: number[];
  wait_min: number[];
  capacity: number[];
  served: number[];
  band: string[];
  over_line: boolean[];
  danger: boolean[];
  closed?: boolean[];
}

export interface Summary {
  over_line_node_bins: number;
  over_line_nodes: string[];
  excess_person_minutes: number;
  peak_density: number;
  peak_load_factor: number;
  max_wait_min: number;
  road_pressure_peak: number;
  parking_overflow: number;
  cost_proxy: number;
}

export interface SimData {
  summary: Summary;
  plan: { type: string; params: Record<string, unknown> }[];
  dropped: { proposal: unknown; reason: string }[];
  bins: string[];
  rows: Row[];
  notes: string[];
}

export interface ForecastNode {
  id: string;
  kind: string;
  unit: string;
  p10: number[];
  p50: number[];
  p90: number[];
  event_overlay: number[];
}

export interface ForecastData {
  date: string;
  bins: string[];
  nodes: ForecastNode[];
  history_dates: string[];
  dataset_version: string;
}

export interface AgentEvent {
  t: number;
  agent: string;
  layer: number;
  kind: string;
  to?: string;
  text: string;
  run_id?: string;
}

export interface AgentOption {
  rank: number;
  name: string;
  kind: string;
  plan: { type: string; params: Record<string, unknown> }[];
  run_id: string;
  summary: Summary;
  figures: { relief: number; relief_pct: number; delta_over_bins: number; cost_proxy: number; road_pressure_peak: number; max_wait_min: number };
  texts: Record<string, string>;
  drafts: Record<string, string>;
  fragile: boolean;
  stress_summary?: { held: number; cases: number; fragile: boolean } | null;
}

export interface AgentData {
  run_id: string;
  outcome: 'options' | 'handover' | 'clear';
  options: AgentOption[];
  rejected: { name: string; reasons: string[]; run_id: string }[];
  events: AgentEvent[];
  findings: { field: string }[];
  budget: Record<string, number>;
}

export interface BreakpointData {
  attendance_at_line: Record<string, number | null>;
  step: number;
  label: string;
}

export interface RosterData {
  agents: { agent: string; layer: number; layer_name: string; kind: string }[];
  mermaid: string;
  human: string;
}

export interface EvidenceData {
  suites: Record<string, { file: string; metrics: Record<string, unknown> | null; timestamp: string | null; is_synthetic: boolean | null }>;
  network: { built: string; config_hash: string; sources: string[] } | null;
  demand: { dataset_version: string; is_synthetic: boolean; scaled_to: Record<string, { value: number; source_url: string }> };
}

export interface DecisionRecord {
  run_id: string;
  option: string;
  decision: 'approve' | 'reject';
  by: string;
  note?: string;
  at: string;
  offline?: boolean;
}
