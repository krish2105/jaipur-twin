/**
 * Smoke test of the public site (docs/15 section 5), run with
 * `npx playwright test -c playwright.live.config.ts` (LIVE_URL overrides the address).
 * Desktop 1600x900 and an emulated phone, cold cache, the link throttled in Chrome to 20 Mbit/s
 * with 40 ms latency on top of the real network. Checks the About counts against the manifest and
 * the EventFlow demo on the saved snapshot, and fails on any console error (a blocked request
 * under the content security policy shows up there). Writes eval/results/live_<YYYYMMDD-HHMM>.json.
 */

import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devices, expect, test, type Browser, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const LIVE = (process.env.LIVE_URL ?? 'https://jaipur-twin.vercel.app').replace(/\/$/, '');
const WALLED_CITY = '#26.92300,75.82450,1900,15,50';
const results: Record<string, unknown> = {};
let scene = 'unknown';

interface Marks {
  firstPaintMs: number | null;
  firstBuildingMs: number | null;
  readyMs: number | null;
}

type Probe = { stats(): { ready: boolean; tier: string; auto: boolean; marks: Marks } };

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const seconds = (ms: number | null) => (ms === null ? null : round(ms / 1000));

async function firstView(browser: Browser, name: string, options: Parameters<Browser['newContext']>[0]) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 40,
    downloadThroughput: (20e6 / 8),
    uploadThroughput: (5e6 / 8),
  });
  const rows: { bytes: number; endMs: number }[] = [];
  const pending: Promise<void>[] = [];
  context.on('requestfinished', (request) => {
    pending.push((async () => {
      const sizes = await request.sizes().catch(() => null);
      const timing = request.timing();
      if (sizes) rows.push({ bytes: sizes.responseBodySize + sizes.responseHeadersSize, endMs: timing.startTime + timing.responseEnd });
    })());
  });
  await page.goto(`${LIVE}/?probe=1${WALLED_CITY}`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: Probe }).__jaipurTwin?.stats().ready, null, { timeout: 240_000 });
  const { stats, origin } = await page.evaluate(() => ({
    stats: (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.stats(),
    origin: performance.timeOrigin,
  }));
  await page.waitForTimeout(500);
  await Promise.all(pending);
  const until = (mark: number | null) => (mark === null ? Infinity : origin + mark);
  const mb = (mark: number | null) => round(rows.filter((r) => r.endMs <= until(mark)).reduce((s, r) => s + r.bytes, 0) / 2 ** 20);
  results[name] = {
    first_paint_s: seconds(stats.marks.firstPaintMs),
    time_to_first_building_s: seconds(stats.marks.firstBuildingMs),
    first_view_complete_s: seconds(stats.marks.readyMs),
    first_paint_mb: mb(stats.marks.firstPaintMs),
    first_view_complete_mb: mb(stats.marks.readyMs),
    tier: stats.tier,
    auto: stats.auto,
    console_errors: errors,
  };
  return { context, page, errors };
}

async function aboutMatchesManifest(page: Page): Promise<boolean> {
  const manifest = await page.evaluate(async () => {
    const current = (await (await fetch('/scene/current.json')).json()) as { hash: string };
    const m = (await (await fetch(`/scene/${current.hash}/manifest.json`)).json()) as { stats: { total: number } };
    return { hash: current.hash, total: m.stats.total };
  });
  scene = manifest.hash;
  await page.getByRole('button', { name: 'About' }).click();
  const text = (await page.locator('[role="dialog"], .about').first().innerText()).replace(/\s+/g, ' ');
  await page.keyboard.press('Escape');
  return text.includes(manifest.total.toLocaleString('en-IN'));
}

test.describe.configure({ mode: 'serial' });

test('desktop: first view, About counts, EventFlow on the saved snapshot', async ({ browser }) => {
  const { context, page, errors } = await firstView(browser, 'desktop', { viewport: { width: 1600, height: 900 } });
  const about = await aboutMatchesManifest(page);
  await page.getByTestId('mode-eventflow').click();
  await expect(page.getByTestId('offline-notice')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('timeline')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('plan-with-ai').click();
  await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 60_000 });
  const options = await page.getByTestId('option-card').count();
  Object.assign(results.desktop as object, { about_count_matches_manifest: about, eventflow_options: options });
  await context.close();
  expect(about).toBe(true);
  expect(errors).toEqual([]);
});

test('phone (emulated Pixel 7): first view and the tier Auto picks', async ({ browser }) => {
  const { context, errors } = await firstView(browser, 'phone_emulated', { ...devices['Pixel 7'] });
  await context.close();
  expect(errors).toEqual([]);
});

test.afterAll(() => {
  const ist = new Date(Date.now() + 330 * 60_000);
  const stamp = ist.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  let sha = 'unknown';
  try {
    sha = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
  } catch {
    // not a git checkout
  }
  const desktop = results.desktop as Record<string, number> | undefined;
  const phone = results.phone_emulated as Record<string, number> | undefined;
  const body = {
    suite: 'live',
    git_sha: sha,
    timestamp: `${ist.toISOString().slice(0, 19)}+05:30`,
    models: [],
    dataset_version: scene,
    is_synthetic: false,
    url: LIVE,
    metrics: {
      desktop_time_to_first_building_s: desktop?.time_to_first_building_s ?? null,
      desktop_first_paint_mb: desktop?.first_paint_mb ?? null,
      desktop_first_view_complete_mb: desktop?.first_view_complete_mb ?? null,
      phone_time_to_first_building_s: phone?.time_to_first_building_s ?? null,
      phone_first_paint_mb: phone?.first_paint_mb ?? null,
    },
    n: Object.keys(results).length,
    split: 'public URL; desktop 1600x900 and emulated Pixel 7 on a desktop GPU; 20 Mbit/s, 40 ms added latency; cold cache',
    ...results,
  };
  mkdirSync(resolve(ROOT, 'eval/results'), { recursive: true });
  writeFileSync(resolve(ROOT, `eval/results/live_${stamp}.json`), `${JSON.stringify(body, null, 2)}\n`);
});
