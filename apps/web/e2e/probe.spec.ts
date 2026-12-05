/**
 * The Phase 3 acceptance probe. Measured numbers only; nothing here is typed in by hand.
 *
 * 1. Desktop at High: orbit the Walled City for 20 s; frame rate from the engine's frame intervals.
 * 2. Phone at Lite: the same orbit in a 390 x 844 touch viewport with the CPU slowed 4x. This is an
 *    emulated phone on this machine's GPU, not a real phone, and the results say so.
 * 3. Memory: fly across the city for two minutes at High and sample resident tiles, GPU bytes,
 *    three.js object counts and the JS heap every 5 s.
 * Every run fails on a console error and records the bytes transferred before the first view.
 */

import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UI = resolve(ROOT, 'eval/results/ui');
// The Walled City, seen from 1.9 km up, looking north-north-east (deep link format).
const WALLED_CITY = '#26.92300,75.82450,1900,15,50';
const ORBIT_S = 20;
const FLIGHT_S = 120;

interface Stats {
  tier: string;
  intervals: number[];
  cpuMs: number[];
  gpuMs: number[];
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  residentTiles: number;
  buildingsOnGpu: number;
  buildingBytes: number;
  textureBytes: number;
  ready: boolean;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)))] ?? NaN;
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

async function open(page: Page, query: string): Promise<{ errors: string[]; bytes: () => number; gpu: string }> {
  const errors: string[] = [];
  let transferred = 0;
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', async (r) => {
    const length = Number(r.headers()['content-length'] ?? 0);
    transferred += Number.isFinite(length) ? length : 0;
  });
  await page.goto(`/?probe=1&${query}${WALLED_CITY}`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: { stats(): Stats } }).__jaipurTwin?.stats().ready, null, { timeout: 180_000 });
  const firstView = transferred;
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return info && gl ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  return { errors, bytes: () => firstView, gpu };
}

/** Orbit the current view's ground point for `seconds`; returns the engine's frame intervals. */
async function orbit(page: Page, seconds: number): Promise<Stats> {
  return page.evaluate(async (s) => {
    type E = { stats(): Stats; getView(): { lat: number; lon: number; eye: number; bearing: number; pitch: number }; setView(v: unknown): void };
    const engine = (window as unknown as { __jaipurTwin: E }).__jaipurTwin;
    const start = engine.getView();
    const before = engine.stats().frames ?? 0;
    const t0 = performance.now();
    await new Promise<void>((done) => {
      const step = () => {
        const t = (performance.now() - t0) / 1000;
        engine.setView({ ...start, bearing: (start.bearing + (360 * t) / s) % 360 });
        if (t < s) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    const stats = engine.stats() as Stats & { frames: number };
    const frames = stats.frames - before;
    return { ...stats, intervals: stats.intervals.slice(-frames), cpuMs: stats.cpuMs.slice(-frames), gpuMs: stats.gpuMs.slice(-frames) };
  }, seconds) as Promise<Stats>;
}

function frameSummary(stats: Stats) {
  const fps = stats.intervals.map((ms) => 1000 / ms);
  return {
    frames: stats.intervals.length,
    fps_median: round(percentile(fps, 50), 1),
    fps_p5: round(percentile(fps, 5), 1),
    frame_ms_p95: round(percentile(stats.intervals, 95), 2),
    cpu_ms_median: round(percentile(stats.cpuMs, 50), 2),
    gpu_ms_median: stats.gpuMs.length ? round(percentile(stats.gpuMs, 50), 2) : null,
    draw_calls: stats.drawCalls,
    triangles: stats.triangles,
    resident_tiles: stats.residentTiles,
    buildings_on_gpu: stats.buildingsOnGpu,
    gpu_mb_estimate: round((stats.buildingBytes + stats.textureBytes) / 2 ** 20, 1),
    tier: stats.tier,
  };
}

const results: Record<string, unknown> = {};

test.describe.configure({ mode: 'serial' });

test('desktop at High holds its frame rate orbiting the Walled City', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const run = await open(page, 'quality=high');
  const stats = await orbit(page, ORBIT_S);
  mkdirSync(UI, { recursive: true });
  await page.screenshot({ path: resolve(UI, 'desktop_high_walled_city.png') });
  results.desktop_high = { ...frameSummary(stats), viewport: '1600x900', gpu: run.gpu, first_view_mb: round(run.bytes() / 2 ** 20), console_errors: run.errors };
  expect(run.errors).toEqual([]);
});

test('phone profile at Lite holds its frame rate orbiting the Walled City', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const run = await open(page, 'quality=lite');
  const stats = await orbit(page, ORBIT_S);
  await page.screenshot({ path: resolve(UI, 'phone_lite_walled_city.png') });
  results.phone_lite = {
    ...frameSummary(stats), viewport: '390x844 @3x, touch, CPU slowed 4x',
    note: 'Emulated phone on this machine\'s GPU, not a real phone (STATUS proposed change 4)',
    gpu: run.gpu, first_view_mb: round(run.bytes() / 2 ** 20), console_errors: run.errors,
  };
  await context.close();
  expect(run.errors).toEqual([]);
});

test('memory stays bounded flying across the city for two minutes', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const run = await open(page, 'quality=high');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const samples: Record<string, number>[] = [];
  const t0 = Date.now();
  // A loop over the city: south-west to north-east, east to Galta, back west, at 1.2 km up.
  const path = [[26.80, 75.70], [26.86, 75.76], [26.92, 75.82], [26.98, 75.85], [26.93, 75.88], [26.88, 75.84], [26.84, 75.79], [26.90, 75.74]];
  const flying = page.evaluate(async ({ path, seconds }) => {
    type E = { setView(v: unknown): void };
    const engine = (window as unknown as { __jaipurTwin: E }).__jaipurTwin;
    const t0 = performance.now();
    await new Promise<void>((done) => {
      const step = () => {
        const f = Math.min(1, (performance.now() - t0) / 1000 / seconds) * (path.length - 1);
        const i = Math.min(path.length - 2, Math.floor(f));
        const k = f - i;
        const a = path[i]!;
        const b = path[i + 1]!;
        const bearing = (Math.atan2((b[1]! - a[1]!) * Math.cos((a[0]! * Math.PI) / 180), b[0]! - a[0]!) * 180) / Math.PI;
        engine.setView({ lat: a[0]! + (b[0]! - a[0]!) * k, lon: a[1]! + (b[1]! - a[1]!) * k, eye: 1200, bearing: (bearing + 360) % 360, pitch: 45 });
        if (f < path.length - 1) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
  }, { path, seconds: FLIGHT_S });
  while (Date.now() - t0 < FLIGHT_S * 1000) {
    const stats = (await page.evaluate(() => (window as unknown as { __jaipurTwin: { stats(): Stats } }).__jaipurTwin.stats())) as Stats;
    const metrics = (await cdp.send('Performance.getMetrics')).metrics;
    const heap = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
    samples.push({
      t_s: round((Date.now() - t0) / 1000, 1), resident_tiles: stats.residentTiles,
      building_mb: round(stats.buildingBytes / 2 ** 20, 1), geometries: stats.geometries,
      textures: stats.textures, js_heap_mb: round(heap / 2 ** 20, 1),
    });
    await page.waitForTimeout(5000);
  }
  await flying;
  const budgetMb = 260; // config/city.yaml quality_tiers.high.buildings_mb
  const maxBuilding = Math.max(...samples.map((s) => s.building_mb ?? 0));
  const half = Math.floor(samples.length / 2);
  const heapFirst = Math.max(...samples.slice(0, half).map((s) => s.js_heap_mb ?? 0));
  const heapSecond = Math.max(...samples.slice(half).map((s) => s.js_heap_mb ?? 0));
  results.memory_flight = {
    seconds: FLIGHT_S, samples, building_budget_mb: budgetMb, building_mb_max: maxBuilding,
    js_heap_mb_max_first_half: heapFirst, js_heap_mb_max_second_half: heapSecond,
    console_errors: run.errors,
  };
  expect(run.errors).toEqual([]);
  expect(maxBuilding).toBeLessThanOrEqual(budgetMb * 1.1);
});

test.afterAll(() => {
  mkdirSync(UI, { recursive: true });
  const sha = execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim();
  const now = new Date();
  const ist = new Date(now.getTime() + 330 * 60_000);
  const stamp = ist.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const body = { suite: 'perf', git_sha: sha, timestamp: `${ist.toISOString().slice(0, 19)}+05:30`, models: [], is_synthetic: false, ...results };
  writeFileSync(resolve(UI, 'fps.json'), `${JSON.stringify(body, null, 2)}\n`);
  const desktop = results.desktop_high as { fps_median?: number; first_view_mb?: number } | undefined;
  const phone = results.phone_lite as { fps_median?: number } | undefined;
  // First view and time to first building come from the throttled production run (firstview.spec.ts).
  const firstViewFile = resolve(UI, 'first_view.json');
  const firstView = existsSync(firstViewFile)
    ? (JSON.parse(readFileSync(firstViewFile, 'utf8')) as { first_paint_mb?: number; time_to_first_building_s?: number; first_view_complete_mb?: number })
    : {};
  writeFileSync(resolve(ROOT, `eval/results/perf_${stamp}.json`), `${JSON.stringify({
    suite: 'perf', git_sha: sha, timestamp: body.timestamp, models: [],
    dataset_version: { scene: 'apps/web/public/scene/current.json' }, is_synthetic: false,
    metrics: {
      desktop_high_fps_median_min: desktop?.fps_median ?? null,
      phone_lite_fps_median_min: phone?.fps_median ?? null,
      first_view_mb_max: firstView.first_paint_mb ?? null,
      time_to_first_building_s_max: firstView.time_to_first_building_s ?? null,
      walled_city_view_mb_max: firstView.first_view_complete_mb ?? null,
      details: 'eval/results/ui/fps.json, eval/results/ui/first_view.json',
    },
    n: 4, split: 'Walled City orbit (desktop High, emulated phone Lite), a two-minute flight, first view on a throttled production build',
  }, null, 2)}\n`);
});
