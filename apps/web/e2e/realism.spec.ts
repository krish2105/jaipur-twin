/**
 * Phase 4R, Session A acceptance (docs/16 section 13, the parts this session builds):
 * 1. Light rain at 19:00 in Johari Bazaar: wet street, head lights on, slower traffic, readable
 *    labels, frame rate within the tier's target (desktop High; emulated phone Lite).
 * 2. 30 test places (10 landmarks, 5 hospitals, 5 hotels, 5 malls, 5 restaurants): the card
 *    opens within 150 ms with a source line; the footprint highlights when the place has one.
 * 3. Three flyovers and three roads return the names the map has (points chosen by the bake from
 *    the data: eval/results/scene/road_samples.json).
 * Writes eval/results/ui/realism.json. Measured numbers only.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UI = resolve(ROOT, 'eval/results/ui');
// Johari Bazaar, seen along the street from 90 m up (deep link: lat, lon, eye, bearing, pitch, time).
const JOHARI = '#26.92050,75.82780,90,350,14,1900';

type Card = { kind: string; title: string; source: string; fields?: unknown[]; building?: { tile: number; index: number } } | null;
type E = {
  stats(): { ready: boolean; intervals: number[]; frames: number; pendingTiles: number; inFlight: number; labels: string[]; tier: string };
  setWeather(id: string, instant?: boolean): void;
  getWeather(): { id: string; wetness: number } | null;
  setView(v: unknown): void;
  getView(): { lat: number; lon: number; eye: number; bearing: number; pitch: number };
  openCard(ref: string): Promise<Card>;
  pickAt(x: number, y: number): Promise<Card>;
  search(text: string): Promise<{ name: string; kind: string; ref: string; x: number; z: number }[]>;
  flyToPoint(x: number, z: number, eye?: number): Promise<void>;
};

const results: Record<string, unknown> = {};
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

async function open(page: Page, query: string, hash: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/?probe=1&${query}${hash}`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: E }).__jaipurTwin?.stats().ready, null, { timeout: 180_000 });
  return errors;
}

async function rainFps(page: Page, seconds: number) {
  return page.evaluate(async (s) => {
    const e = (window as unknown as { __jaipurTwin: E }).__jaipurTwin;
    e.setWeather('light_rain', true);
    await new Promise((r) => setTimeout(r, 1500));
    const before = e.stats().frames;
    await new Promise((r) => setTimeout(r, s * 1000));
    const st = e.stats();
    const n = st.frames - before;
    const intervals = st.intervals.slice(-n);
    const fps = intervals.map((ms) => 1000 / ms).sort((a, b) => a - b);
    const life = (e as unknown as { life: { vehicleLights: { value: number } } }).life;
    return {
      frames: n,
      fps_median: fps[Math.floor(fps.length / 2)] ?? 0,
      fps_p5: fps[Math.floor(fps.length * 0.05)] ?? 0,
      weather: e.getWeather(),
      headlights: life.vehicleLights.value,
      labels_on_screen: st.labels.length,
      tier: st.tier,
    };
  }, seconds);
}

test.describe.configure({ mode: 'serial' });

test('light rain at 19:00 in Johari Bazaar, desktop High', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page, 'quality=high', JOHARI);
  const run = await rainFps(page, 15);
  mkdirSync(UI, { recursive: true });
  await page.screenshot({ path: resolve(UI, 'rain_johari_bazaar_high.png') });
  results.rain_desktop_high = { ...run, fps_median: round(run.fps_median), fps_p5: round(run.fps_p5), viewport: '1600x900', console_errors: errors };
  expect(run.weather?.id).toBe('light_rain');
  expect(run.headlights).toBe(1);
  expect(run.labels_on_screen).toBeGreaterThan(0);
  expect(run.fps_median).toBeGreaterThanOrEqual(55);
  expect(errors).toEqual([]);
});

test('light rain at 19:00 in Johari Bazaar, phone profile at Lite', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const errors = await open(page, 'quality=lite', JOHARI);
  const run = await rainFps(page, 15);
  await page.screenshot({ path: resolve(UI, 'rain_johari_bazaar_phone_lite.png') });
  results.rain_phone_lite = {
    ...run, fps_median: round(run.fps_median), fps_p5: round(run.fps_p5),
    viewport: '390x844 @3x, touch, CPU slowed 4x', note: 'Emulated phone on this machine\'s GPU, not a real phone', console_errors: errors,
  };
  await context.close();
  expect(run.fps_median).toBeGreaterThanOrEqual(28);
  expect(errors).toEqual([]);
});

test('30 test places open a card within 150 ms with a source line', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page, 'quality=high', '#26.92300,75.82450,1900,15,50');
  const matched = JSON.parse(readFileSync(resolve(ROOT, 'eval/results/scene/unmatched_pois.json'), 'utf8')).matched as Record<string, Record<string, string>>;
  const out = await page.evaluate(async (m) => {
    const e = (window as unknown as { __jaipurTwin: E }).__jaipurTwin;
    const landmarks = ['hawa_mahal', 'city_palace', 'jantar_mantar', 'amer_fort', 'nahargarh_fort', 'jal_mahal', 'albert_hall', 'birla_mandir', 'patrika_gate', 'sms_stadium'];
    const want: { kind: string; ref?: string; name?: string; group?: string }[] = [
      ...landmarks.map((id) => ({ kind: 'landmark', ref: `l:${id}` })),
      ...Object.values(m.hospitals ?? {}).slice(0, 5).map((name) => ({ kind: 'hospital', name, group: 'health' })),
      ...Object.values(m.luxury_hotels ?? {}).slice(0, 5).map((name) => ({ kind: 'hotel', name, group: 'hotels' })),
      ...Object.values(m.malls ?? {}).slice(0, 5).map((name) => ({ kind: 'mall', name, group: 'shopping' })),
    ];
    // Five restaurants: the first food places the search finds for "restaurant".
    const food = (await e.search('restaurant')).filter((r) => r.kind === 'food').slice(0, 5);
    for (const f of food) want.push({ kind: 'restaurant', ref: f.ref, name: f.name });
    const rows = [];
    for (const w of want) {
      let ref = w.ref;
      if (!ref && w.name) ref = (await e.search(w.name)).find((r) => r.name === w.name && r.kind === w.group)?.ref;
      if (!ref) {
        rows.push({ ...w, found: false });
        continue;
      }
      const t0 = performance.now();
      const first = await e.openCard(ref);
      const ms = performance.now() - t0;
      // The details follow (two-step card); wait for them to check the footprint highlight.
      let card = first as (Card & { fields?: unknown[] }) | null;
      for (let k = 0; k < 40 && card && card.kind !== 'landmark' && !(card.fields ?? []).length; k++) {
        await new Promise((r) => setTimeout(r, 50));
        card = (await e.openCard(ref)) as typeof card;
      }
      const highlight = (e as unknown as { materials: { highlight: { value: { x: number; y: number } } } }).materials.highlight.value;
      rows.push({
        ...w, ref, found: true, ms: Math.round(ms * 10) / 10, title: card?.title, source: first?.source ?? '',
        details_fields: (card?.fields ?? []).length,
        footprint: card?.building ? highlight.x === card.building.tile && highlight.y === card.building.index : null,
      });
    }
    return rows;
  }, matched);
  const found = out.filter((r) => r.found);
  results.places = {
    tested: out.length,
    found: found.length,
    within_150_ms: found.filter((r) => (r as { ms: number }).ms <= 150).length,
    with_source_line: found.filter((r) => ((r as { source: string }).source ?? '').length > 0).length,
    with_footprint: found.filter((r) => (r as { footprint: boolean | null }).footprint !== null).length,
    footprint_highlighted: found.filter((r) => (r as { footprint: boolean | null }).footprint === true).length,
    rows: out,
    console_errors: errors,
  };
  expect(out.length).toBe(30);
  expect(found.length).toBe(30);
  for (const r of found) {
    expect((r as { ms: number }).ms, String((r as { title: string }).title)).toBeLessThanOrEqual(150);
    expect((r as { source: string }).source.length).toBeGreaterThan(0);
    if ((r as { footprint: boolean | null }).footprint !== null) expect((r as { footprint: boolean }).footprint).toBe(true);
  }
});

test('three flyovers and three roads return the names the map has', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  const errors = await open(page, 'quality=high', '#26.92300,75.82450,1900,15,50');
  const samples = JSON.parse(readFileSync(resolve(ROOT, 'eval/results/scene/road_samples.json'), 'utf8')) as Record<'flyovers' | 'roads', { name: string; lat: number; lon: number }[]>;
  const rows = [];
  for (const kind of ['flyovers', 'roads'] as const) {
    for (const s of samples[kind]) {
      await page.evaluate((v) => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.setView({ lat: v.lat, lon: v.lon, eye: 90, bearing: 0, pitch: 85 }), s);
      await page.waitForTimeout(600);
      await page.waitForFunction(() => {
        const st = (window as unknown as { __jaipurTwin: E }).__jaipurTwin.stats();
        return st.pendingTiles === 0 && st.inFlight === 0;
      }, null, { timeout: 60_000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      const card = await page.evaluate(() => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.pickAt(600, 400));
      rows.push({ kind, expected: s.name, got: card?.title ?? null, card_kind: card?.kind ?? null, match: card?.title === s.name });
    }
  }
  results.roads = { rows, matched: rows.filter((r) => r.match).length, console_errors: errors };
  expect(rows.length).toBe(6);
  expect(rows.filter((r) => r.match).length).toBe(6);
});

test.afterAll(() => {
  mkdirSync(UI, { recursive: true });
  const ist = new Date(Date.now() + 330 * 60_000);
  writeFileSync(resolve(UI, 'realism.json'), `${JSON.stringify({ suite: 'realism_session_a', timestamp: `${ist.toISOString().slice(0, 19)}+05:30`, ...results }, null, 2)}\n`);
});
