/**
 * The EventFlow API client. It calls the live API (VITE_API_URL, default http://localhost:8000);
 * when that cannot be reached it reads the offline snapshot in /cache/ (built by `make snapshot`)
 * and reports `offline`, so the workspace can say "Showing saved results". Approvals made offline
 * stay in this browser (localStorage), never sent anywhere.
 */

import type { AgentRunRequest, Decision } from './contract.gen';
import type { AgentData, BreakpointData, DecisionRecord, Envelope, EventInfo, EvidenceData, ForecastData, NodesData, RosterData, SimData } from './types';

// The live API: VITE_API_URL when set; the local `make api` in development; none in a static
// production build without it (the saved snapshot is used and the page says so).
const API = (import.meta.env.VITE_API_URL as string | undefined) ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const CACHE = `${import.meta.env.BASE_URL ?? '/'}cache`;
const TIMEOUT_MS = 2500;
const LOG_KEY = 'jt-decisions';

let offlineSince: number | null = null;
const listeners = new Set<(offline: boolean) => void>();

export function onOfflineChange(fn: (offline: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setOffline(value: boolean): void {
  const was = offlineSince !== null;
  offlineSince = value ? (offlineSince ?? Date.now()) : null;
  if (was !== value) for (const fn of listeners) fn(value);
}

export function isOffline(): boolean {
  return offlineSince !== null;
}

async function live<T>(path: string, body?: unknown): Promise<Envelope<T>> {
  if (!API) throw new Error('no live API configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${API}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as Envelope<T>;
  } finally {
    clearTimeout(timer);
  }
}

async function cached<T>(file: string): Promise<Envelope<T>> {
  const r = await fetch(`${CACHE}/${file}`);
  if (!r.ok) throw new Error(`no saved result for ${file}`);
  return (await r.json()) as Envelope<T>;
}

/** Try the live API unless it failed in the last 30 s; fall back to the snapshot file. */
async function call<T>(path: string, body: unknown, file: string): Promise<Envelope<T>> {
  if (offlineSince === null || Date.now() - offlineSince > 30_000) {
    try {
      const out = await live<T>(path, body);
      setOffline(false);
      return out;
    } catch {
      setOffline(true);
    }
  }
  return cached<T>(file);
}

export const approvalKey = (names: string[]): string => [...names].sort().join('+');

/** The approved options' measures together, the first of each type winning (as the snapshot). */
export function combine(plans: AgentData['options'][number]['plan'][]): AgentData['options'][number]['plan'] {
  const out: AgentData['options'][number]['plan'] = [];
  for (const plan of plans) for (const m of plan) if (!out.some((x) => x.type === m.type)) out.push(m);
  return out;
}

export const api = {
  nodes: () => call<NodesData>('/nodes', undefined, 'nodes.json'),
  events: () => call<{ events: EventInfo[] }>('/events', undefined, 'events.json'),
  roster: () => call<RosterData>('/agent/roster', undefined, 'roster.json'),
  evidence: () => call<EvidenceData>('/evidence', undefined, 'evidence.json'),
  forecast: (eventId: string) => call<ForecastData>('/forecast', { event_id: eventId }, `${eventId}/forecast.json`),
  simulate: (eventId: string) => call<SimData>('/simulate', { event_id: eventId, detail: 'full' }, `${eventId}/simulate.json`),
  breakpoint: (eventId: string) => call<BreakpointData>('/breakpoint', { event_id: eventId }, `${eventId}/breakpoint.json`),
  agent: (req: AgentRunRequest) => call<AgentData>('/agent/run', req, `${req.event_id}/agent.json`),
  approved: (eventId: string, options: AgentData['options']) =>
    call<SimData>(
      '/simulate',
      { event_id: eventId, interventions: combine(options.map((o) => o.plan)), detail: 'full' },
      `${eventId}/approved/${approvalKey(options.map((o) => o.name))}.json`,
    ),
  async decide(d: Decision): Promise<DecisionRecord> {
    const at = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19) + '+05:30';
    if (!isOffline()) {
      try {
        const r = await live<{ recorded: DecisionRecord }>('/decisions', d);
        return r.data.recorded;
      } catch {
        setOffline(true);
      }
    }
    const record: DecisionRecord = { ...d, at, offline: true };
    const log = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as DecisionRecord[];
    localStorage.setItem(LOG_KEY, JSON.stringify([...log, record]));
    return record;
  },
  async decisions(): Promise<DecisionRecord[]> {
    const local = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as DecisionRecord[];
    if (isOffline()) return local;
    try {
      const r = await live<{ decisions: DecisionRecord[] }>('/decisions');
      return [...r.data.decisions, ...local];
    } catch {
      return local;
    }
  },
};
