/**
 * The EventFlow workspace (docs/09 screens 3 to 6): left rail, overlays in the 3D scene, heat-strip
 * timeline, inspector with Plan / AI team / Break point / Evidence, before / after scoreboard,
 * table views, the one-page brief, and traveller mode. Loaded only when the mode is opened.
 * Every number shown comes from an API answer or its saved copy, with its run id.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { engine } from '../engine';
import { indianNumber } from '../format';
import { t, type Lang, type MessageKey } from '../i18n';
import { useShell } from '../store';
import { api, onOfflineChange } from './api';
import { exportBrief } from './brief';
import { buildFrame, heatRows, overCount, stateAt, travelAdvice, type ComfortBand, type HeatRow, type Layer } from './frame';
import { useFlow } from './store';
import type { AgentOption, NetNode, Row, SimData } from './types';
import './workspace.css';

const DEMO = ['jlf2027_d1', 'diwali2026_evening', 'ipl_sms_evening', 'teej2026', 'amer_peak_day'];
const tk = (key: string, lang: Lang) => t(key as MessageKey, lang);
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const fmt = (v: number, d = 2) => (Math.abs(v) >= 1000 ? indianNumber(Math.round(v)) : String(Math.round(v * 10 ** d) / 10 ** d));

function nodeMap(): Map<string, NetNode> {
  const nodes = useFlow.getState().nodes?.nodes ?? [];
  return new Map(nodes.map((n) => [n.id, n]));
}

function nameOf(id: string): string {
  const n = useFlow.getState().nodes?.nodes.find((x) => x.id === id);
  if (!n) return id;
  // Road links share their corridor's name: number them as the network does.
  return n.kind === 'road_link' ? `${n.name} ${id.split('_').pop()}` : n.name;
}

async function loadScenario(eventId: string): Promise<void> {
  const s = useFlow.getState();
  s.set({ scenario: eventId, loading: true, agent: null, agentRun: null, approved: [], rejected: [], after: null, afterRun: null, showAfter: false, selected: null, error: null, playing: false });
  try {
    const [sim, forecast, bp] = await Promise.all([api.simulate(eventId), api.forecast(eventId), api.breakpoint(eventId)]);
    const event = s.events.find((e) => e.id === eventId);
    const startK = event ? Math.max(0, sim.data.bins.findIndex((b) => minutesOf(b) >= minutesOf(event.start) - 60)) : 0;
    const worst = sim.data.summary.over_line_nodes[0] ?? null;
    useFlow.getState().set({ baseline: sim.data, baselineRun: sim.run_id, forecast: forecast.data, breakpoint: bp.data, k: startK, selected: worst, loading: false });
    const nodes = nodeMap();
    const focus = (event?.venue && nodes.get(event.venue)) || (worst && nodes.get(worst));
    if (focus) void engine()?.flyToPoint(focus.x, -focus.y, event?.shape === 'venue' ? 2200 : 2800);
  } catch (error) {
    useFlow.getState().set({ loading: false, error: String(error) });
  }
}

/** Keeps the 3D overlay and the scene clock in step with the workspace (at most once a bin). */
function useOverlaySync(): void {
  useEffect(() => {
    const push = () => {
      const s = useFlow.getState();
      const sim = s.showAfter && s.after ? s.after : s.baseline;
      if (!sim || !s.nodes || !s.scenario) return;
      const event = s.events.find((e) => e.id === s.scenario) ?? null;
      const plan = s.showAfter && s.after ? s.after.plan : [];
      const oneWay = plan.filter((p) => p.type === 'one_way_loop').flatMap((p) => (p.params.segments as string[]) ?? []);
      engine()?.setOverlay(
        buildFrame({ scenario: `${s.scenario}:${s.showAfter ? 'after' : 'before'}`, bins: sim.bins, k: s.k, rows: sim.rows, nodes: nodeMap(), ped: s.nodes.pedestrian, band: s.band, layers: s.layers, event, oneWay, selected: s.selected }),
      );
      const bin = sim.bins[s.k];
      if (bin) engine()?.setTime(minutesOf(bin));
    };
    push();
    const unsubscribe = useFlow.subscribe((s, p) => {
      if (s.k !== p.k || s.baseline !== p.baseline || s.after !== p.after || s.showAfter !== p.showAfter || s.band !== p.band || s.layers !== p.layers || s.selected !== p.selected || s.nodes !== p.nodes) push();
    });
    const off = engine()?.on('overlay', (payload) => useFlow.getState().set({ selected: (payload as { id: string }).id }));
    return () => {
      unsubscribe();
      off?.();
      engine()?.setOverlay(null);
    };
  }, []);
}

function SyntheticBadge({ lang }: { lang: Lang }) {
  return (
    <p className="synthetic" role="note" data-testid="synthetic-badge">
      <span className="synthetic__badge">{tk('synthetic_badge', lang)}</span> {tk('synthetic_note', lang)}
    </p>
  );
}

/** Saved-results notice, at the top of the left panel so it never covers the mode switch. */
function OfflineNotice({ lang }: { lang: Lang }) {
  const offline = useFlow((s) => s.offline);
  if (!offline) return null;
  return (
    <p className="ef-offline" role="status" data-testid="offline-notice">
      {tk('offline_notice', lang)}
    </p>
  );
}

function LeftRail({ lang }: { lang: Lang }) {
  const { events, scenario, band, layers, offline, set } = useFlow();
  const demo = DEMO.map((id) => events.find((e) => e.id === id)).filter(Boolean);
  const current = events.find((e) => e.id === scenario);
  return (
    <aside className="panel ef-rail" aria-label={tk('rail_label', lang)}>
      <OfflineNotice lang={lang} />
      <h2>{tk('rail_scenarios', lang)}</h2>
      <div className="ef-scenarios">
        {demo.map((e) => (
          <button key={e!.id} type="button" aria-pressed={scenario === e!.id} data-testid={`scenario-${e!.id}`} onClick={() => void loadScenario(e!.id)}>
            <span lang={lang === 'hi' && e!.name_hi ? 'hi' : 'en'}>{(lang === 'hi' && e!.name_hi) || e!.name}</span>
            {e!.is_hypothetical && <em> · {tk('rail_hypothetical', lang)}</em>}
          </button>
        ))}
      </div>
      {current && (
        <p className="ef-attendance">
          {tk('rail_attendance', lang)}: <strong>{current.attendance ? indianNumber(current.attendance) : '—'}</strong>
          {current.is_assumption && <em> ({tk('rail_assumption', lang)})</em>}
          {offline && <span className="ef-dim"> {tk('rail_attendance_offline', lang)}</span>}
        </p>
      )}
      <fieldset className="ef-band">
        <legend>{tk('rail_comfort', lang)}</legend>
        {(['C', 'D', 'E'] as ComfortBand[]).map((b) => (
          <label key={b}>
            <input type="radio" name="band" checked={band === b} onChange={() => set({ band: b })} /> {b}
          </label>
        ))}
      </fieldset>
      <fieldset className="ef-layers">
        <legend>{tk('rail_layers', lang)}</legend>
        {(['nodes', 'ribbons', 'roads', 'parking'] as Layer[]).map((l) => (
          <label key={l}>
            <input type="checkbox" checked={layers[l]} onChange={(e) => set({ layers: { ...layers, [l]: e.target.checked } })} /> {tk(`layer_${l}`, lang)}
          </label>
        ))}
      </fieldset>
      <SyntheticBadge lang={lang} />
    </aside>
  );
}

const CELL_H = 13;

function drawHeat(canvas: HTMLCanvasElement, rows: HeatRow[], k: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const bins = rows[0]?.states.length ?? 72;
  const w = canvas.width / bins;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const colour = { ok: '#3d5a4b', watch: '#e3a54a', over: '#d9604e', danger: '#b3203a', closed: '#8a8580' } as const;
  rows.forEach((row, r) => {
    row.states.forEach((s, c) => {
      const x = c * w;
      const y = r * CELL_H;
      ctx.fillStyle = colour[s];
      ctx.fillRect(x, y, w - 0.5, CELL_H - 1);
      ctx.strokeStyle = 'rgba(20, 17, 15, 0.85)';
      ctx.lineWidth = 1.2;
      if (s === 'over' || s === 'danger') {
        // Hatching inside the cell: the over-line state is never shown by colour alone.
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w - 0.5, CELL_H - 1);
        ctx.clip();
        ctx.beginPath();
        for (let d = -CELL_H; d < w + CELL_H; d += 4) {
          ctx.moveTo(x + d, y + CELL_H);
          ctx.lineTo(x + d + CELL_H, y);
          if (s === 'danger') {
            ctx.moveTo(x + d, y);
            ctx.lineTo(x + d + CELL_H, y + CELL_H);
          }
        }
        ctx.stroke();
        ctx.restore();
      } else if (s === 'closed') {
        ctx.fillStyle = 'rgba(20, 17, 15, 0.85)';
        ctx.fillRect(x + w / 2 - 1, y + CELL_H / 2 - 1, 2, 2);
      }
    });
  });
  ctx.fillStyle = '#f0b23e';
  ctx.fillRect(k * w, 0, Math.max(2, w * 0.25), canvas.height);
}

function Timeline({ lang }: { lang: Lang }) {
  const { baseline, after, showAfter, k, playing, band, tables, nodes, set } = useFlow();
  const sim = showAfter && after ? after : baseline;
  const canvas = useRef<HTMLCanvasElement>(null);
  const rows = useMemo(() => (sim && nodes ? heatRows(sim.rows, band, nodes.pedestrian) : []), [sim, band, nodes]);
  useEffect(() => {
    if (canvas.current) drawHeat(canvas.current, rows, k);
  }, [rows, k, tables]);
  useEffect(() => {
    if (!playing || !sim) return;
    const id = setInterval(() => {
      const s = useFlow.getState();
      if (s.k >= (sim.bins.length - 1)) s.set({ playing: false });
      else s.set({ k: s.k + 1 });
    }, 450);
    return () => clearInterval(id);
  }, [playing, sim]);
  if (!sim) return null;
  const overCells = rows.reduce((n, r) => n + r.states.filter((s) => s === 'over' || s === 'danger').length, 0);
  return (
    <section className="panel ef-timeline" aria-label={tk('timeline_label', lang)} data-testid="timeline" data-over-cells={overCells}>
      <div className="ef-timeline__bar">
        <button type="button" onClick={() => set({ playing: !playing })} data-testid="play">
          {tk(playing ? 'timeline_pause' : 'timeline_play', lang)}
        </button>
        <input type="range" min={0} max={sim.bins.length - 1} value={k} aria-label={tk('timeline_label', lang)} onChange={(e) => set({ k: Number(e.target.value), playing: false })} data-testid="scrubber" />
        <output className="ef-clock">{sim.bins[k]} IST</output>
        {after && (
          <label className="ef-after">
            <input type="checkbox" checked={showAfter} onChange={(e) => set({ showAfter: e.target.checked })} data-testid="show-after" /> {tk('timeline_after', lang)}
          </label>
        )}
        <button type="button" className="ef-link" onClick={() => set({ tables: !tables })}>
          {tk(tables ? 'chart_view' : 'table_view', lang)}
        </button>
      </div>
      <ul className="ef-legend" aria-hidden="true">
        {(['ok', 'watch', 'over', 'danger', 'closed'] as const).map((s) => (
          <li key={s} className={`ef-swatch ef-swatch--${s}`}>
            {tk(`legend_${s}`, lang)}
          </li>
        ))}
      </ul>
      {tables ? (
        <div className="ef-tablewrap">
          <table className="ef-table" data-testid="heat-table">
            <thead>
              <tr>
                <th>{tk('bp_node', lang)}</th>
                <th>{sim.bins[k]}</th>
                <th>{tk('legend_over', lang)}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.node}>
                  <td>{nameOf(r.node)}</td>
                  <td>{tk(`legend_${r.states[k]}`, lang)}</td>
                  <td>{r.firstOver !== null ? sim.bins[r.firstOver] : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ef-heat">
          <ol className="ef-heat__names">
            {rows.map((r) => (
              <li key={r.node}>
                <button type="button" aria-pressed={useFlow.getState().selected === r.node} onClick={() => set({ selected: r.node })}>
                  {nameOf(r.node)}
                </button>
              </li>
            ))}
          </ol>
          <canvas
            ref={canvas}
            width={720}
            height={Math.max(CELL_H, rows.length * CELL_H)}
            role="img"
            aria-label={tk('timeline_label', lang)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const c = Math.floor(((e.clientX - rect.left) / rect.width) * sim.bins.length);
              const r = Math.floor(((e.clientY - rect.top) / rect.height) * rows.length);
              set({ k: Math.max(0, Math.min(sim.bins.length - 1, c)), selected: rows[r]?.node ?? null });
            }}
          />
        </div>
      )}
    </section>
  );
}

function BandChart({ row, lang }: { row: Row; lang: Lang }) {
  const { forecast, k, tables } = useFlow();
  const f = forecast?.nodes.find((n) => n.id === row.node);
  if (!f) return null;
  const lo = f.p10.map((v, i) => v + (f.event_overlay[i] ?? 0));
  const mid = f.p50.map((v, i) => v + (f.event_overlay[i] ?? 0));
  const hi = f.p90.map((v, i) => v + (f.event_overlay[i] ?? 0));
  const cap = row.capacity;
  if (tables) {
    return (
      <table className="ef-table" data-testid="band-table">
        <caption>{tk('insp_forecast', lang)}</caption>
        <tbody>
          <tr><th>p10</th><td>{fmt(lo[k] ?? 0, 0)}</td></tr>
          <tr><th>p50</th><td>{fmt(mid[k] ?? 0, 0)}</td></tr>
          <tr><th>p90</th><td>{fmt(hi[k] ?? 0, 0)}</td></tr>
          <tr><th>{tk('insp_capacity', lang)}</th><td>{fmt(cap[k] ?? 0, 0)}</td></tr>
        </tbody>
      </table>
    );
  }
  const n = mid.length;
  const top = Math.max(1, ...hi, ...cap.filter((c) => c > 0)) * 1.1;
  const W = 320;
  const H = 110;
  const x = (i: number) => (i / Math.max(n - 1, 1)) * W;
  const y = (v: number) => H - (v / top) * H;
  const area = [...hi.map((v, i) => `${x(i)},${y(v)}`), ...lo.map((v, i) => `${x(n - 1 - i)},${y(lo[n - 1 - i] ?? 0)}`)].join(' ');
  return (
    <figure className="ef-chart">
      <figcaption>{tk('insp_forecast', lang)}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tk('insp_forecast', lang)}>
        <polygon points={area} fill="rgba(217, 130, 111, 0.35)" />
        <polyline points={mid.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke="#d9826f" strokeWidth="1.5" />
        <polyline points={cap.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke="#f6efe9" strokeWidth="1.2" strokeDasharray="5 3" />
        <line x1={x(k)} x2={x(k)} y1={0} y2={H} stroke="#f0b23e" strokeWidth="1.5" />
      </svg>
    </figure>
  );
}

function Inspector({ lang }: { lang: Lang }) {
  const { baseline, after, showAfter, selected, k, band, nodes, tab, set } = useFlow();
  const sim = showAfter && after ? after : baseline;
  const row = sim?.rows.find((r) => r.node === selected);
  return (
    <aside className="panel ef-inspector" aria-label={tk('inspector_label', lang)} data-testid="inspector">
      {row && nodes ? (
        <div className="ef-node">
          <h2>{nameOf(row.node)}</h2>
          <p className="ef-dim">{tk(`kind_${row.kind}`, lang)} · {sim!.bins[k]} IST</p>
          <dl className="ef-facts">
            <div><dt>{tk(`measure_${row.measure}`, lang)}</dt><dd>{fmt(row.value[k] ?? 0, 3)}{row.measure === 'density_ped_per_m2' ? ` ${tk('unit_ped_m2', lang)}` : ''}</dd></div>
            <div><dt>{tk('insp_band', lang)}</dt><dd data-state={stateAt(row, k, band, nodes.pedestrian)}>{row.band[k]}</dd></div>
            <div><dt>{tk('insp_queue', lang)}</dt><dd>{fmt(row.queue[k] ?? 0, 0)}</dd></div>
            <div><dt>{tk('insp_wait', lang)}</dt><dd>{fmt(row.wait_min[k] ?? 0, 1)} min</dd></div>
          </dl>
          <BandChart row={row} lang={lang} />
        </div>
      ) : (
        <p className="ef-dim">{tk('inspector_pick', lang)}</p>
      )}
      <div role="tablist" className="ef-tabs">
        {(['plan', 'team', 'breakpoint', 'evidence'] as const).map((id) => (
          <button key={id} role="tab" type="button" aria-selected={tab === id} data-testid={`tab-${id}`} onClick={() => set({ tab: id })}>
            {tk(`tab_${id}`, lang)}
          </button>
        ))}
      </div>
      {tab === 'plan' && <PlanTab lang={lang} />}
      {tab === 'team' && <TeamTab lang={lang} />}
      {tab === 'breakpoint' && <BreakpointTab lang={lang} />}
      {tab === 'evidence' && <EvidenceTab lang={lang} />}
    </aside>
  );
}

async function planWithAI(): Promise<void> {
  const s = useFlow.getState();
  if (!s.scenario) return;
  s.set({ planning: true, agent: null, approved: [], rejected: [], after: null, showAfter: false });
  try {
    const out = await api.agent({ event_id: s.scenario, goal: 'Keep every node under its comfort line.' });
    useFlow.getState().set({ agent: out.data, agentRun: out.run_id, planning: false });
  } catch (error) {
    useFlow.getState().set({ planning: false, error: String(error) });
  }
}

async function decide(option: AgentOption, decision: 'approve' | 'reject'): Promise<void> {
  const s = useFlow.getState();
  if (!s.agent || !s.scenario) return;
  const record = await api.decide({ run_id: s.agentRun ?? option.run_id, option: option.name, decision, by: 'planner', note: '' });
  const approved = decision === 'approve' ? [...new Set([...s.approved, option.name])] : s.approved.filter((n) => n !== option.name);
  const rejected = decision === 'reject' ? [...new Set([...s.rejected, option.name])] : s.rejected.filter((n) => n !== option.name);
  useFlow.getState().set({ approved, rejected, decisions: [...s.decisions, record] });
  if (!approved.length) {
    useFlow.getState().set({ after: null, afterRun: null, showAfter: false });
    return;
  }
  const chosen = s.agent.options.filter((o) => approved.includes(o.name));
  const out = await api.approved(s.scenario, chosen);
  useFlow.getState().set({ after: out.data, afterRun: out.run_id, showAfter: true });
}

function OptionCard({ option, lang }: { option: AgentOption; lang: Lang }) {
  const { approved, rejected } = useFlow();
  const text = (f: string) => option.texts[`${f}_${lang}`] ?? option.texts[`${f}_en`] ?? '';
  const isApproved = approved.includes(option.name);
  const isRejected = rejected.includes(option.name);
  return (
    <article className="ef-option" data-testid="option-card" data-state={isApproved ? 'approved' : isRejected ? 'rejected' : 'open'}>
      <header>
        <span className="ef-rank">{option.rank}</span>
        <h3>{text('title')}</h3>
      </header>
      <p>{text('what')}</p>
      <dl className="ef-facts">
        <div><dt>{tk('option_relief', lang)}</dt><dd>{indianNumber(Math.round(option.figures.relief))} ({option.figures.relief_pct} %)</dd></div>
        <div><dt>{tk('score_over_bins', lang)}</dt><dd>−{option.figures.delta_over_bins}</dd></div>
        <div><dt>{tk('option_cost', lang)}</dt><dd>{option.figures.cost_proxy}</dd></div>
      </dl>
      <p className="ef-dim">{text('risk')}{option.fragile ? ` ⚠ ${tk('option_fragile', lang)}` : ''}</p>
      <p className="ef-dim">{text('rationale')}</p>
      <p className="ef-source">{tk('option_sources', lang)}: <code>{option.run_id}</code></p>
      <div className="ef-decide">
        <button type="button" className="ef-approve" aria-pressed={isApproved} onClick={() => void decide(option, 'approve')} data-testid="approve">
          {isApproved ? `✓ ${tk('approved', lang)}` : tk('approve', lang)}
        </button>
        <button type="button" aria-pressed={isRejected} onClick={() => void decide(option, 'reject')} data-testid="reject">
          {isRejected ? `✕ ${tk('rejected', lang)}` : tk('reject', lang)}
        </button>
      </div>
      {isApproved && (
        <details className="ef-drafts">
          <summary>{tk('drafts_label', lang)}</summary>
          <p lang={lang}>{option.drafts[`public_notice_${lang}`]}</p>
          <p lang={lang}>{option.drafts[`control_room_briefing_${lang}`]}</p>
        </details>
      )}
    </article>
  );
}

function Scoreboard({ lang }: { lang: Lang }) {
  const { baseline, after, band, nodes, baselineRun, afterRun } = useFlow();
  if (!baseline || !after || !nodes) return null;
  const rows: [string, number, number][] = [
    ['score_over_bins', overCount(baseline.rows, band, nodes.pedestrian), overCount(after.rows, band, nodes.pedestrian)],
    ['score_excess', baseline.summary.excess_person_minutes, after.summary.excess_person_minutes],
    ['score_wait', baseline.summary.max_wait_min, after.summary.max_wait_min],
    ['score_road', baseline.summary.road_pressure_peak, after.summary.road_pressure_peak],
    ['score_parking', baseline.summary.parking_overflow, after.summary.parking_overflow],
  ];
  return (
    <table className="ef-table ef-score" data-testid="scoreboard">
      <caption>{tk('scoreboard', lang)}</caption>
      <thead>
        <tr><th>{tk('score_metric', lang)}</th><th>{tk('score_before', lang)}</th><th>{tk('score_after', lang)}</th></tr>
      </thead>
      <tbody>
        {rows.map(([key, a, b]) => (
          <tr key={key} data-better={b < a}>
            <th>{tk(key, lang)}</th>
            <td>{fmt(a)}</td>
            <td>{fmt(b)} {b < a ? '▼' : b > a ? '▲' : '='}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr><td colSpan={3} className="ef-source">{baselineRun} → {afterRun}</td></tr>
      </tfoot>
    </table>
  );
}

function PlanTab({ lang }: { lang: Lang }) {
  const { agent, planning, scenario, baseline, after, events, approved } = useFlow();
  const shell = useShell();
  return (
    <div className="ef-tab" data-testid="plan-tab">
      <button type="button" className="ef-plan" disabled={planning || !scenario} onClick={() => void planWithAI()} data-testid="plan-with-ai">
        {planning ? tk('planning', lang) : tk('plan_with_ai', lang)}
      </button>
      {agent?.outcome === 'clear' && <p>{tk('plan_outcome_clear', lang)}</p>}
      {agent?.outcome === 'handover' && (
        <div className="ef-handover">
          <p>{tk('plan_outcome_handover', lang)}</p>
          <ul>
            {agent.rejected.slice(0, 6).map((r) => (
              <li key={r.name}>
                <code>{r.name}</code>: {r.reasons.join('; ')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {agent?.options.map((o) => <OptionCard key={o.name} option={o} lang={lang} />)}
      <Scoreboard lang={lang} />
      {baseline && scenario && (
        <button
          type="button"
          className="ef-link"
          data-testid="export-brief"
          onClick={() => {
            const event = events.find((e) => e.id === scenario);
            if (event) void exportBrief({ lang: shell.lang, event, baseline, after, options: agent?.options.filter((o) => approved.includes(o.name)) ?? [], nameOf });
          }}
        >
          {tk('brief_export', lang)}
        </button>
      )}
    </div>
  );
}

function TeamTab({ lang }: { lang: Lang }) {
  const { roster, agent, set } = useFlow();
  useEffect(() => {
    if (!roster) void api.roster().then((r) => set({ roster: r.data }));
  }, [roster, set]);
  return (
    <div className="ef-tab" data-testid="team-tab">
      {roster && (
        <table className="ef-table">
          <caption>{tk('team_roster', lang)}</caption>
          <thead><tr><th>Agent</th><th>{tk('team_layer', lang)}</th><th>{tk('team_kind', lang)}</th></tr></thead>
          <tbody>
            {roster.agents.map((a) => (
              <tr key={a.agent}><td>{a.agent}</td><td>{a.layer_name}</td><td>{a.kind}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {agent && (
        <ol className="ef-stream" aria-label={tk('team_stream', lang)}>
          {agent.events.map((e) => (
            <li key={e.t} data-kind={e.kind}>
              <strong>{e.agent}</strong> <span className="ef-dim">{e.kind}</span> {e.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function BreakpointTab({ lang }: { lang: Lang }) {
  const { breakpoint } = useFlow();
  if (!breakpoint) return null;
  const entries = Object.entries(breakpoint.attendance_at_line)
    .filter(([, v]) => v !== null)
    .sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0))
    .slice(0, 30);
  return (
    <div className="ef-tab" data-testid="breakpoint-tab">
      <table className="ef-table">
        <caption>{tk('bp_label', lang)}</caption>
        <thead><tr><th>{tk('bp_node', lang)}</th><th>{tk('bp_attendance', lang)}</th></tr></thead>
        <tbody>
          {entries.map(([node, v]) => (
            <tr key={node}><td>{nameOf(node)}</td><td>{v === 0 ? tk('bp_already', lang) : indianNumber(v ?? 0)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EvidenceTab({ lang }: { lang: Lang }) {
  const { evidence, decisions, set } = useFlow();
  useEffect(() => {
    if (!evidence) void api.evidence().then((r) => set({ evidence: r.data }));
    void api.decisions().then((d) => set({ decisions: d }));
  }, [evidence, set]);
  const show = (m: Record<string, unknown> | null) =>
    Object.entries(m ?? {})
      .filter(([, v]) => typeof v === 'number' || typeof v === 'boolean')
      .slice(0, 4)
      .map(([k, v]) => `${k} ${String(v)}`)
      .join(' · ');
  return (
    <div className="ef-tab" data-testid="evidence-tab">
      {evidence && (
        <>
          <table className="ef-table">
            <caption>{tk('ev_suites', lang)}</caption>
            <thead><tr><th>{tk('ev_suite', lang)}</th><th>{tk('ev_metrics', lang)}</th><th>{tk('ev_file', lang)}</th></tr></thead>
            <tbody>
              {Object.entries(evidence.suites).map(([suite, v]) => (
                <tr key={suite}><td>{suite}{v.is_synthetic ? ' ·S' : ''}</td><td>{show(v.metrics)}</td><td><code>{v.file}</code></td></tr>
              ))}
            </tbody>
          </table>
          <h3>{tk('ev_provenance', lang)}</h3>
          <ul className="ef-dim">
            {(evidence.network?.sources ?? []).map((s) => <li key={s}>{s}</li>)}
            <li>{evidence.demand.dataset_version} · {tk('synthetic_badge', lang)}</li>
            {Object.entries(evidence.demand.scaled_to).map(([k, v]) => (
              <li key={k}>{k}: {indianNumber(v.value)} — <a href={v.source_url} target="_blank" rel="noopener noreferrer">{v.source_url}</a></li>
            ))}
          </ul>
        </>
      )}
      <h3>{tk('ev_decisions', lang)}</h3>
      <ul className="ef-dim" data-testid="decision-log">
        {decisions.map((d, i) => <li key={i}>{d.at} · {d.option} · {d.decision}{d.offline ? ' (offline)' : ''}</li>)}
      </ul>
      <h3>{tk('ev_limits', lang)}</h3>
      <ul className="ef-dim">
        <li>{tk('ev_limit_1', lang)}</li>
        <li>{tk('ev_limit_2', lang)}</li>
        <li>{tk('ev_limit_3', lang)}</li>
      </ul>
    </div>
  );
}

function Traveller({ lang }: { lang: Lang }) {
  const { events, baseline, scenario, nodes } = useFlow();
  const [start, setStart] = useState('ms_badi_chaupar');
  const demo = DEMO.map((id) => events.find((e) => e.id === id)).filter(Boolean);
  const map = useMemo(() => nodeMap(), [nodes]);
  const event = events.find((e) => e.id === scenario);
  const starts = (nodes?.nodes ?? []).filter((n) => n.kind === 'metro_station');
  const s = map.get(start);
  const advice = baseline && event && s && nodes ? travelAdvice(baseline.rows, baseline.bins, map, event, [s.x, s.y], nodes.pedestrian) : null;
  return (
    <aside className="panel ef-travel" aria-label={tk('travel_title', lang)} data-testid="traveller">
      <OfflineNotice lang={lang} />
      <h2>{tk('travel_title', lang)}</h2>
      <label>
        {tk('travel_event', lang)}
        <select value={scenario ?? ''} onChange={(e) => void loadScenario(e.target.value)}>
          {demo.map((e) => <option key={e!.id} value={e!.id}>{(lang === 'hi' && e!.name_hi) || e!.name}</option>)}
        </select>
      </label>
      <label>
        {tk('travel_start', lang)}
        <select value={start} onChange={(e) => setStart(e.target.value)}>
          {starts.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </label>
      {advice && (
        <dl className="ef-facts" data-testid="travel-advice">
          <div><dt>{tk('travel_arrive', lang)}</dt><dd>{advice.arrive ? `${advice.arrive.from}–${advice.arrive.to}` : '—'}</dd></div>
          <div><dt>{tk('travel_leave', lang)}</dt><dd>{advice.leave ? `${advice.leave.from}–${advice.leave.to}` : '—'}</dd></div>
          <div><dt>{tk('travel_via', lang)}</dt><dd>{advice.via ? `${nameOf(advice.via.node)} (${tk(`kind_${advice.via.kind}`, lang)}), ${advice.via.walkMin} ${lang === 'hi' ? 'मिनट' : 'min'} ${tk('travel_walk', lang)}` : '—'}</dd></div>
        </dl>
      )}
      <p className="ef-dim">{tk('travel_no_routing', lang)}</p>
      <SyntheticBadge lang={lang} />
    </aside>
  );
}

export default function Workspace({ traveller }: { traveller: boolean }) {
  const lang = useShell((s) => s.lang);
  const kiosk = useShell((s) => s.kiosk);
  const { nodes, scenario, offline, loading, error, set } = useFlow();
  useOverlaySync();
  useEffect(() => {
    const off = onOfflineChange((value) => useFlow.getState().set({ offline: value }));
    void (async () => {
      const [n, e] = await Promise.all([api.nodes(), api.events()]);
      useFlow.getState().set({ nodes: n.data, events: e.data.events });
      if (!useFlow.getState().scenario) await loadScenario('jlf2027_d1');
    })().catch((err) => set({ error: String(err) }));
    return off;
  }, [set]);
  // Kiosk: after 60 s without input, play the day; any touch stops it.
  useEffect(() => {
    if (!kiosk) return;
    let timer = setTimeout(() => useFlow.getState().set({ playing: true }), 60_000);
    const reset = () => {
      clearTimeout(timer);
      useFlow.getState().set({ playing: false });
      timer = setTimeout(() => useFlow.getState().set({ playing: true }), 60_000);
    };
    window.addEventListener('pointerdown', reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
    };
  }, [kiosk]);
  return (
    <div className="ef" data-testid="workspace" data-scenario={scenario ?? ''} data-offline={offline}>
      {(loading || !nodes) && <p className="panel ef-loading">{tk('loading_scenario', lang)}</p>}
      {error && <p className="panel ef-error" role="alert">{error}</p>}
      {traveller ? <Traveller lang={lang} /> : <LeftRail lang={lang} />}
      {!traveller && <Inspector lang={lang} />}
      <Timeline lang={lang} />
    </div>
  );
}

export type { SimData };
