/**
 * First view and time to first building (docs/05 section 15), on the production build served the
 * way the host will serve it (gzip for text and .bin, images as they are) over a link throttled to
 * 20 Mbit/s with 40 ms latency (apps/web/scripts/serve.mjs). Cold cache. Measured numbers only.
 *
 * - first paint: app, manifest and what the first frame draws (terrain and the far skyline).
 * - first view complete: every building tile of the opening Walled City view is on screen
 *   (budget "Walled City view fully loaded").
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UI = resolve(ROOT, 'eval/results/ui');
const THROTTLED = 'http://localhost:4173';
const WALLED_CITY = '#26.92300,75.82450,1900,15,50';

interface Marks {
  firstPaintMs: number | null;
  firstBuildingMs: number | null;
  readyMs: number | null;
}

interface Row {
  url: string;
  bytes: number;
  endMs: number;
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

test('first view on a 20 Mbit/s link, production build, cold cache', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  const pending: Promise<Row | null>[] = [];
  context.on('requestfinished', (request) => {
    pending.push((async () => {
      const sizes = await request.sizes().catch(() => null);
      const timing = request.timing();
      if (!sizes) return null;
      return { url: request.url(), bytes: sizes.responseBodySize + sizes.responseHeadersSize, endMs: timing.startTime + timing.responseEnd };
    })());
  });

  await page.goto(`${THROTTLED}/?probe=1&quality=high${WALLED_CITY}`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: { stats(): { ready: boolean } } }).__jaipurTwin?.stats().ready, null, { timeout: 300_000 });
  const { marks, origin } = await page.evaluate(() => ({
    marks: (window as unknown as { __jaipurTwin: { stats(): { marks: Marks } } }).__jaipurTwin.stats().marks,
    origin: performance.timeOrigin,
  }));
  await page.waitForTimeout(500);
  const rows = (await Promise.all(pending)).filter((r): r is Row => r !== null);
  await context.close();

  const at = (mark: number | null) => (mark === null ? Infinity : origin + mark);
  const sum = (until: number) => rows.filter((r) => r.endMs <= until).reduce((s, r) => s + r.bytes, 0);
  const files = (until: number) => rows
    .filter((r) => r.endMs <= until)
    .map((r) => ({ file: new URL(r.url).pathname.replace(/^\/scene\/[0-9a-f]+\//, 'scene/'), kb: round(r.bytes / 1024, 1) }))
    .sort((a, b) => b.kb - a.kb);
  const result = {
    link: '20 Mbit/s, 40 ms latency, gzip for .js .css .html .json .bin (apps/web/scripts/serve.mjs)',
    viewport: '1600x900',
    first_paint_s: marks.firstPaintMs === null ? null : round(marks.firstPaintMs / 1000),
    time_to_first_building_s: marks.firstBuildingMs === null ? null : round(marks.firstBuildingMs / 1000),
    first_view_complete_s: marks.readyMs === null ? null : round(marks.readyMs / 1000),
    first_paint_mb: round(sum(at(marks.firstPaintMs)) / 2 ** 20),
    first_view_complete_mb: round(sum(at(marks.readyMs)) / 2 ** 20),
    files_before_first_paint: files(at(marks.firstPaintMs)),
    files_before_first_view_complete: files(at(marks.readyMs)).slice(0, 40),
    console_errors: errors,
  };
  mkdirSync(UI, { recursive: true });
  writeFileSync(resolve(UI, 'first_view.json'), `${JSON.stringify(result, null, 2)}\n`);
  expect(errors).toEqual([]);
});
