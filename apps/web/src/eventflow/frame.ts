/**
 * Pure functions from simulator output to what the workspace shows: the overlay frame for the
 * engine (docs/05 section 16), the heat-strip cells, the comfort-line choice, and the traveller's
 * advice. Every figure comes from the API answer (or its saved copy); nothing is estimated here
 * except the walk time, which uses the network's walking speed and is labelled.
 */

import type { OverlayFrame, OverlayLink, OverlayNode, OverlayState } from '@jaipur-twin/engine';
import type { EventInfo, NetNode, NodesData, Row } from './types';

export type ComfortBand = 'C' | 'D' | 'E';
export type Layer = 'nodes' | 'ribbons' | 'roads' | 'parking';

const SEVERITY: Record<OverlayState, number> = { ok: 0, watch: 1, over: 2, danger: 3, closed: 1 };

/** The limit a row is judged against: pedestrian nodes use the chosen comfort band. */
export function limitOf(row: Row, band: ComfortBand, ped: NodesData['pedestrian']): number {
  return row.measure === 'density_ped_per_m2' ? ped.los_density_ped_per_m2[band] ?? row.line : row.line;
}

export function stateAt(row: Row, k: number, band: ComfortBand, ped: NodesData['pedestrian']): OverlayState {
  if (row.closed?.[k]) return 'closed';
  if (row.danger?.[k]) return 'danger';
  const limit = limitOf(row, band, ped);
  const v = row.value[k] ?? 0;
  if (limit > 0 && v > limit) return 'over';
  if (limit > 0 && v > 0.8 * limit) return 'watch';
  if (limit === 0 && v > 0) return 'over'; // a car park with no mapped space
  return 'ok';
}

export function ratioAt(row: Row, k: number, band: ComfortBand, ped: NodesData['pedestrian']): number {
  const limit = limitOf(row, band, ped);
  return limit > 0 ? (row.value[k] ?? 0) / limit : (row.value[k] ?? 0) > 0 ? 2 : 0;
}

const toScene = (n: NetNode): [number, number] => [n.x, -n.y];
const lineToScene = (line: [number, number][]): [number, number][] => line.map(([x, y]) => [x, -y]);

/** Points along a route of node ids (bazaar streets contribute their line). */
export function routeLine(route: string[], nodes: Map<string, NetNode>): [number, number][] {
  const out: [number, number][] = [];
  for (const id of route) {
    const n = nodes.get(id) ?? [...nodes.values()].find((x) => x.id.startsWith(`${id}_`));
    if (!n) continue;
    if (n.line && n.line.length > 1) {
      let pts = lineToScene(n.line);
      const last = out[out.length - 1];
      if (last) {
        const d0 = Math.hypot(pts[0]![0] - last[0], pts[0]![1] - last[1]);
        const d1 = Math.hypot(pts[pts.length - 1]![0] - last[0], pts[pts.length - 1]![1] - last[1]);
        if (d1 < d0) pts = [...pts].reverse();
      }
      out.push(...pts);
    } else {
      out.push(toScene(n));
    }
  }
  return out;
}

/** The point a share `f` (0..1) of the way along a polyline. */
export function along(line: [number, number][], f: number): [number, number] | null {
  if (line.length < 2) return line[0] ?? null;
  const lengths = line.slice(1).map((p, i) => Math.hypot(p[0] - line[i]![0], p[1] - line[i]![1]));
  let target = Math.max(0, Math.min(1, f)) * lengths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (target <= lengths[i]!) {
      const t = lengths[i]! ? target / lengths[i]! : 0;
      return [line[i]![0] + (line[i + 1]![0] - line[i]![0]) * t, line[i]![1] + (line[i + 1]![1] - line[i]![1]) * t];
    }
    target -= lengths[i]!;
  }
  return line[line.length - 1]!;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export interface FrameInput {
  scenario: string;
  bins: string[];
  k: number;
  rows: Row[];
  nodes: Map<string, NetNode>;
  ped: NodesData['pedestrian'];
  band: ComfortBand;
  layers: Record<Layer, boolean>;
  event: EventInfo | null;
  oneWay: string[];
  selected: string | null;
}

export function buildFrame(f: FrameInput): OverlayFrame {
  const nodes: OverlayNode[] = [];
  const links: OverlayLink[] = [];
  for (const row of f.rows) {
    const n = f.nodes.get(row.node);
    if (!n) continue;
    const state = stateAt(row, f.k, f.band, f.ped);
    if (row.kind === 'road_link') {
      if (f.layers.roads && n.line) links.push({ id: row.node, kind: 'road', line: lineToScene(n.line), state, band: row.band[f.k] ?? '' });
    } else if (row.kind === 'bazaar_segment') {
      if (f.layers.ribbons && n.line) links.push({ id: row.node, kind: 'bazaar', line: lineToScene(n.line), state, band: row.band[f.k] ?? '', oneWay: f.oneWay.includes(row.node) });
      if (f.layers.nodes) nodes.push({ id: row.node, kind: row.kind, x: n.x, z: -n.y, ratio: ratioAt(row, f.k, f.band, f.ped), state });
    } else if (row.kind === 'parking') {
      if (f.layers.parking) nodes.push({ id: row.node, kind: row.kind, x: n.x, z: -n.y, ratio: ratioAt(row, f.k, f.band, f.ped), state });
    } else if (f.layers.nodes) {
      nodes.push({ id: row.node, kind: row.kind, x: n.x, z: -n.y, ratio: ratioAt(row, f.k, f.band, f.ped), state });
    }
  }
  let procession: OverlayFrame['procession'] = null;
  if (f.event?.shape === 'procession' && f.event.route) {
    const route = routeLine(f.event.route, f.nodes);
    const t = minutes(f.bins[f.k] ?? '00:00');
    const a = minutes(f.event.start);
    const b = minutes(f.event.end);
    procession = { route, head: t >= a && t <= b ? along(route, (t - a) / Math.max(b - a, 1)) : null };
  }
  const venue = f.event?.venue && f.nodes.get(f.event.venue) ? toScene(f.nodes.get(f.event.venue)!) : null;
  return { scenario: f.scenario, bin: f.bins[f.k] ?? '', nodes, links, procession, venue, selected: f.selected };
}

export interface HeatRow {
  node: string;
  kind: string;
  states: OverlayState[];
  firstOver: number | null;
}

/** Nodes x bins for the heat strip: those over the line first (earliest first), then by name. */
export function heatRows(rows: Row[], band: ComfortBand, ped: NodesData['pedestrian'], includeOk = false): HeatRow[] {
  const out: HeatRow[] = [];
  for (const row of rows) {
    const states = row.value.map((_, k) => stateAt(row, k, band, ped));
    const firstOver = states.findIndex((s) => SEVERITY[s] >= 2);
    if (!includeOk && firstOver < 0 && !states.includes('watch') && !states.includes('closed')) continue;
    out.push({ node: row.node, kind: row.kind, states, firstOver: firstOver < 0 ? null : firstOver });
  }
  return out.sort((a, b) => (a.firstOver ?? 1e9) - (b.firstOver ?? 1e9) || a.node.localeCompare(b.node));
}

/** Node-bins over the line for a set of rows (the scoreboard counts the same way). */
export function overCount(rows: Row[], band: ComfortBand, ped: NodesData['pedestrian']): number {
  let n = 0;
  for (const row of rows) for (let k = 0; k < row.value.length; k++) if (SEVERITY[stateAt(row, k, band, ped)] >= 2) n++;
  return n;
}

export interface TravelAdvice {
  arrive: { from: string; to: string } | null;
  leave: { from: string; to: string } | null;
  via: { node: string; kind: string; headroom: number; walkMin: number } | null;
}

/**
 * Traveller mode (docs/09): the quietest 30-minute window to arrive and to leave, and the gate,
 * station or car park with the most headroom near the starting area. Walk = straight line x the
 * network's detour factor (1.3) at free walking speed. No routing.
 */
export function travelAdvice(rows: Row[], bins: string[], nodes: Map<string, NetNode>, event: EventInfo, start: [number, number], ped: NodesData['pedestrian']): TravelAdvice {
  const centreNode = event.venue ? nodes.get(event.venue) : (event.route ?? []).map((r) => nodes.get(r)).find(Boolean);
  const centre: [number, number] = centreNode ? [centreNode.x, centreNode.y] : start;
  const access = rows.filter((r) => ['metro_station', 'gate', 'parking', 'venue_gate'].includes(r.kind));
  const near = access.filter((r) => {
    const n = nodes.get(r.node);
    return n && Math.hypot(n.x - centre[0], n.y - centre[1]) < 2500;
  });
  const pool = near.length ? near : access;
  const load = (k: number) => pool.reduce((s, r) => s + ratioAt(r, k, 'D', ped), 0);
  const window = (from: number, to: number) => {
    let best: { k: number; v: number } | null = null;
    for (let k = 0; k + 1 < bins.length; k++) {
      const t = minutes(bins[k]!);
      if (t < from || t + 30 > to) continue;
      const v = load(k) + load(k + 1);
      if (!best || v < best.v) best = { k, v };
    }
    if (!best) return null;
    const to30 = minutes(bins[best.k]!) + 30;
    return { from: bins[best.k]!, to: `${String(Math.floor(to30 / 60) % 24).padStart(2, '0')}:${String(to30 % 60).padStart(2, '0')}` };
  };
  const a = minutes(event.start);
  const b = minutes(event.end);
  const arrive = window(Math.max(a - 180, 6 * 60), a + 30);
  const leave = window(b - 30, Math.min(b + 150, 24 * 60));
  const atStart = minutes(arrive?.from ?? event.start);
  const kStart = Math.max(0, bins.findIndex((x) => minutes(x) >= atStart));
  let best: (NonNullable<TravelAdvice['via']> & { score: number }) | null = null;
  for (const r of pool) {
    const n = nodes.get(r.node);
    if (!n) continue;
    const headroom = 1 - ratioAt(r, kStart, 'D', ped);
    const score = headroom - Math.hypot(n.x - start[0], n.y - start[1]) / 20000;
    if (!best || score > best.score) {
      const walkMin = Math.round((Math.hypot(n.x - centre[0], n.y - centre[1]) * 1.3) / ped.free_speed_m_per_min);
      best = { node: r.node, kind: r.kind, headroom: Math.round(headroom * 100) / 100, walkMin, score };
    }
  }
  const via = best ? { node: best.node, kind: best.kind, headroom: best.headroom, walkMin: best.walkMin } : null;
  return { arrive, leave, via };
}
