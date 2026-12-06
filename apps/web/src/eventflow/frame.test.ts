import { describe, expect, it } from 'vitest';
import { patternOf } from '@jaipur-twin/engine';
import { combine, approvalKey } from './api';
import { briefLines } from './brief';
import { along, buildFrame, heatRows, overCount, routeLine, stateAt, travelAdvice } from './frame';
import type { EventInfo, NetNode, NodesData, Row, SimData } from './types';

const ped: NodesData['pedestrian'] = { los_density_ped_per_m2: { A: 0.31, B: 0.43, C: 0.72, D: 1.08, E: 2.17 }, comfort_line: 'D', danger_density_ped_per_m2: 4, free_speed_m_per_min: 75 };

function row(node: string, kind: string, measure: Row['measure'], values: number[], line: number, extra: Partial<Row> = {}): Row {
  const n = values.length;
  return {
    node, kind, measure, line, value: values, demand: values.map((v) => v * 100), queue: Array(n).fill(0), wait_min: Array(n).fill(0),
    capacity: Array(n).fill(1000), served: values, band: values.map(() => 'C'), over_line: values.map((v) => v > line), danger: values.map((v) => v > 4), ...extra,
  };
}

const nodes = new Map<string, NetNode>([
  ['johari_bazaar', { id: 'johari_bazaar', kind: 'bazaar_segment', name: 'Johari Bazar', lat: 0, lon: 0, x: 100, y: 200, line: [[0, 0], [0, 800]] }],
  ['ms_badi_chaupar', { id: 'ms_badi_chaupar', kind: 'metro_station', name: 'Badi Chaupar', lat: 0, lon: 0, x: 300, y: 900 }],
  ['tonk_road_1', { id: 'tonk_road_1', kind: 'road_link', name: 'Tonk Road', lat: 0, lon: 0, x: 0, y: 0, line: [[0, 0], [1000, 0]] }],
  ['venue', { id: 'venue', kind: 'venue_gate', name: 'Venue', lat: 0, lon: 0, x: 500, y: 500 }],
]);

describe('workspace frames (docs/05 section 16, docs/09)', () => {
  const rows = [
    row('johari_bazaar', 'bazaar_segment', 'density_ped_per_m2', [0.5, 0.9, 1.5, 5], 1.08),
    row('ms_badi_chaupar', 'metro_station', 'load_factor', [0.5, 0.95, 0.5, 0.5], 0.85),
    row('tonk_road_1', 'road_link', 'v_over_c', [0.5, 1.2, 0.5, 0.5], 1, { closed: [false, false, true, false] }),
  ];

  it('marks over, danger, near and closed, and every risk state has a pattern', () => {
    expect(rows[0]!.value.map((_, k) => stateAt(rows[0]!, k, 'D', ped))).toEqual(['ok', 'watch', 'over', 'danger']);
    expect(stateAt(rows[2]!, 2, 'D', ped)).toBe('closed');
    for (const s of ['over', 'danger', 'closed'] as const) expect(patternOf(s).hatch + patternOf(s).dash).toBeGreaterThan(0);
  });

  it('follows the comfort-line choice for pedestrian nodes only', () => {
    expect(stateAt(rows[0]!, 1, 'C', ped)).toBe('over');
    expect(stateAt(rows[0]!, 2, 'E', ped)).toBe('ok');
    expect(stateAt(rows[1]!, 1, 'C', ped)).toBe('over');
  });

  it('builds the overlay frame in scene coordinates with the layers asked for', () => {
    const f = buildFrame({ scenario: 's', bins: ['18:00', '18:15', '18:30', '18:45'], k: 2, rows, nodes, ped, band: 'D', layers: { nodes: true, ribbons: true, roads: false, parking: true }, event: null, oneWay: ['johari_bazaar'], selected: null });
    expect(f.links.map((l) => l.id)).toEqual(['johari_bazaar']);
    expect(f.links[0]!.line[1]).toEqual([0, -800]);
    expect(f.links[0]!.oneWay).toBe(true);
    expect(f.nodes.find((n) => n.id === 'johari_bazaar')).toMatchObject({ z: -200, state: 'over' });
  });

  it('puts nodes over the line first in the heat strip and counts node-bins', () => {
    const heat = heatRows(rows, 'D', ped);
    expect(heat[0]!.node).toBe('ms_badi_chaupar');
    expect(heat.map((h) => h.firstOver)).toEqual([1, 1, 2]);
    expect(overCount(rows, 'D', ped)).toBe(4); // closed is not over
  });

  it('draws a procession route along its streets and moves the head', () => {
    const route = routeLine(['ms_badi_chaupar', 'johari_bazaar'], nodes);
    expect(route[0]).toEqual([300, -900]);
    expect(along([[0, 0], [10, 0]], 0.5)).toEqual([5, 0]);
  });

  it('finds the quietest windows and the access point with headroom, without routing', () => {
    const bins = Array.from({ length: 16 }, (_, k) => `${String(16 + Math.floor(k / 4)).padStart(2, '0')}:${String((k % 4) * 15).padStart(2, '0')}`);
    const busy = row('ms_badi_chaupar', 'metro_station', 'load_factor', bins.map((_, k) => (k < 6 ? 1.2 : 0.3)), 0.85);
    const event = { id: 'e', name: 'E', shape: 'venue', venue: 'venue', date: '2026-11-08', start: '18:00', end: '19:00', attendance: 1000 } as EventInfo;
    const advice = travelAdvice([busy], bins, nodes, event, [300, 900], ped);
    expect(advice.arrive).not.toBeNull();
    expect(Number(advice.arrive!.from.slice(0, 2)) * 60 + Number(advice.arrive!.from.slice(3))).toBeGreaterThanOrEqual(16 * 60 + 90);
    expect(advice.via?.node).toBe('ms_badi_chaupar');
    expect(advice.via?.walkMin).toBeGreaterThan(0);
  });

  it('combines approved options and keys their saved re-simulation by name', () => {
    const a = [{ type: 'metro_boost', params: { headway_min: 6 } }];
    const b = [{ type: 'metro_boost', params: { headway_min: 8 } }, { type: 'one_way_loop', params: {} }];
    expect(combine([a, b]).map((m) => m.type)).toEqual(['metro_boost', 'one_way_loop']);
    expect(combine([a, b])[0]!.params.headway_min).toBe(6);
    expect(approvalKey(['r1-b', 'r0-a'])).toBe('r0-a+r1-b');
  });

  it('writes the brief from the answers only, with the synthetic notice and sources', () => {
    const sim = { summary: { over_line_node_bins: 146, over_line_nodes: ['tonk_road_1'], excess_person_minutes: 0.4, peak_density: 0.3, peak_load_factor: 0.6, max_wait_min: 0, road_pressure_peak: 1.65, parking_overflow: 4453.3, cost_proxy: 0 } } as unknown as SimData;
    const lines = briefLines({ lang: 'en', event: { id: 'jlf', name: 'JLF', date: '2027-01-14', start: '09:00', end: '18:00', attendance: 40000, is_assumption: true, shape: 'venue', source_url: 'https://example.org' }, baseline: sim, after: null, options: [], nameOf: (id) => id });
    expect(lines.join('\n')).toContain('SYNTHETIC DATA');
    expect(lines.join('\n')).toContain('40,000 (assumption)');
    expect(lines.join('\n')).toContain('4,453');
  });
});
