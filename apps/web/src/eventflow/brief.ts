/**
 * The one-page Event Mobility Brief (docs/09 screen 6) as a PNG: scenario, baseline, approved
 * measures, before / after, assumptions, the SYNTHETIC notice and the sources (run ids). Drawn on a
 * canvas from the same API answers the workspace shows; nothing is added.
 */

import { indianNumber } from '../format';
import { t, type Lang, type MessageKey } from '../i18n';
import type { AgentOption, EventInfo, SimData } from './types';

export interface BriefInput {
  lang: Lang;
  event: EventInfo;
  baseline: SimData;
  after: SimData | null;
  options: AgentOption[];
  nameOf: (id: string) => string;
}

const tk = (key: string, lang: Lang) => t(key as MessageKey, lang);
const fmt = (v: number) => (Math.abs(v) >= 1000 ? indianNumber(Math.round(v)) : String(Math.round(v * 100) / 100));

/** Lines of the brief (also used by the test). Pure. */
export function briefLines(b: BriefInput): string[] {
  const L = b.lang;
  const s0 = b.baseline.summary;
  const s1 = b.after?.summary;
  const name = (L === 'hi' && b.event.name_hi) || b.event.name;
  const lines = [
    tk('brief_title', L),
    name,
    `${b.event.date} · ${b.event.start}–${b.event.end} IST · ${tk('rail_attendance', L)}: ${b.event.attendance ? indianNumber(b.event.attendance) : '—'}${b.event.is_assumption ? ` (${tk('rail_assumption', L)})` : ''}`,
    `${tk('synthetic_badge', L)}: ${tk('synthetic_note', L)}`,
    '',
    `${tk('scoreboard', L)}`,
    `${tk('score_over_bins', L)}: ${s0.over_line_node_bins}${s1 ? ` → ${s1.over_line_node_bins}` : ''}`,
    `${tk('score_excess', L)}: ${fmt(s0.excess_person_minutes)}${s1 ? ` → ${fmt(s1.excess_person_minutes)}` : ''}`,
    `${tk('score_wait', L)}: ${s0.max_wait_min}${s1 ? ` → ${s1.max_wait_min}` : ''}`,
    `${tk('score_road', L)}: ${s0.road_pressure_peak}${s1 ? ` → ${s1.road_pressure_peak}` : ''}`,
    `${tk('score_parking', L)}: ${fmt(s0.parking_overflow)}${s1 ? ` → ${fmt(s1.parking_overflow)}` : ''}`,
    '',
    `${tk('approved', L)}:`,
    ...(b.options.length ? b.options.map((o) => `${o.rank}. ${o.texts[`title_${L}`] ?? o.texts.title_en} — ${o.texts[`what_${L}`] ?? o.texts.what_en}`) : ['—']),
    '',
    `${tk('ev_limits', L)}: ${tk('ev_limit_1', L)} ${tk('ev_limit_2', L)}`,
    `${tk('option_sources', L)}: ${b.event.source_url ?? ''}`,
    ...b.options.map((o) => `${o.name}: ${o.run_id}`),
    `${tk('legend_over', L)}: ${s0.over_line_nodes.slice(0, 8).map(b.nameOf).join(', ')}`,
  ];
  return lines;
}

export async function exportBrief(b: BriefInput): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#14110f';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = 110;
  const lines = briefLines(b);
  lines.forEach((line, i) => {
    ctx.fillStyle = i === 0 ? '#d9826f' : i === 3 ? '#f0b23e' : '#f6efe9';
    ctx.font = i === 0 ? '700 54px system-ui, sans-serif' : i === 1 ? '600 34px system-ui, sans-serif' : '26px system-ui, sans-serif';
    const words = line.split(' ');
    let current = '';
    for (const w of words) {
      const next = current ? `${current} ${w}` : w;
      if (ctx.measureText(next).width > canvas.width - 160) {
        ctx.fillText(current, 80, y);
        y += 36;
        current = w;
      } else current = next;
    }
    ctx.fillText(current, 80, y);
    y += i === 0 ? 70 : 40;
  });
  ctx.fillStyle = '#b9aca3';
  ctx.font = '22px system-ui, sans-serif';
  ctx.fillText('Jaipur Twin · open-data model · not an official system · generated, not a photograph', 80, canvas.height - 70);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `event-mobility-brief-${b.event.id}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
