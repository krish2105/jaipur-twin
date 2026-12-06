/**
 * Layout probe (docs/09): at phone, tablet and desktop sizes, no two panels overlap and none runs
 * off the screen, in Explore (with a place card and at street level), EventFlow (with the option
 * cards) and Travelling. Writes eval/results/ui/layout.json with every overlap it finds, and how
 * much of the screen shows the city or street (not covered by a panel). On a phone at street level
 * at least 60% must be street, with the map-only panels hidden (decision #120).
 * Runs on the production build (the server on 4173 that playwright.config.ts starts), because the
 * minifier can change what a rule means: it once dropped `translate: none` (decision #119).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UI = resolve(ROOT, 'eval/results/ui');
const PRODUCTION = process.env.LAYOUT_URL ?? 'http://localhost:4173';

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 800, height: 882 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1600, height: 900 },
];

const PANELS = [
  '.notice', '.title-card', '.controls', '.places-bar', '.camera', '.dock', '.readout', '.card',
  '.street-bar', '.jt-minimap', '.ef-rail', '.ef-inspector', '.ef-timeline', '.ef-travel',
];

type Probe = { stats(): { ready: boolean }; lookAround(): Promise<boolean>; exitLookAround(): void };

interface Finding {
  viewport: string;
  state: string;
  overlaps: string[];
  offscreen: string[];
  boxes: string[];
  scene_visible_pct: number;
}

async function measure(page: Page, panels: string[]) {
  return page.evaluate((selectors) => {
    const boxes: { name: string; r: DOMRect }[] = [];
    for (const s of selectors) {
      for (const el of document.querySelectorAll<HTMLElement>(s)) {
        const style = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || r.width < 1 || r.height < 1) continue;
        boxes.push({ name: s, r });
      }
    }
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!.r;
        const b = boxes[j]!.r;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 1 && h > 1) overlaps.push(`${boxes[i]!.name} x ${boxes[j]!.name} (${Math.round(w)}x${Math.round(h)})`);
      }
    }
    const box = ({ name, r }: { name: string; r: DOMRect }) =>
      `${name} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`;
    const offscreen = boxes
      .filter(({ r }) => r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)
      .map(box);
    // Share of the screen not under any panel, sampled every 4 px.
    let free = 0;
    let total = 0;
    for (let y = 2; y < innerHeight; y += 4) {
      for (let x = 2; x < innerWidth; x += 4) {
        total++;
        if (!boxes.some(({ r }) => x >= r.left && x < r.right && y >= r.top && y < r.bottom)) free++;
      }
    }
    const scene_visible_pct = Math.round((1000 * free) / total) / 10;
    return { overlaps, offscreen, boxes: boxes.map(box), scene_visible_pct };
  }, panels);
}

/** Panels follow measured edges a few frames after a resize (src/hudLayout.ts): wait until two
 * measurements 150 ms apart agree, up to 5 s, so a busy machine cannot catch a panel mid-move. */
async function settled(page: Page) {
  let last = '';
  for (let i = 0; i < 33; i++) {
    await page.waitForTimeout(150);
    const now = await measure(page, PANELS);
    const key = now.boxes.join('|');
    if (key === last) return now;
    last = key;
  }
  return measure(page, PANELS);
}

test('panels never overlap or leave the screen, at seven sizes and nine views (English and Hindi)', async ({ page }) => {
  test.setTimeout(600_000);
  const findings: Finding[] = [];
  await page.setViewportSize(VIEWPORTS.at(-1)!);
  await page.goto(`${PRODUCTION}/?probe=1#26.92352,75.82696,900,15,50,0800`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: Probe }).__jaipurTwin?.stats().ready, null, { timeout: 180_000 });

  const record = async (state: string) => {
    for (const v of VIEWPORTS) {
      await page.setViewportSize(v);
      const { overlaps, offscreen, boxes, scene_visible_pct } = await settled(page);
      findings.push({ viewport: `${v.width}x${v.height}`, state, overlaps, offscreen, boxes, scene_visible_pct });
    }
  };

  await record('explore');

  await page.setViewportSize(VIEWPORTS.at(-1)!);
  await page.getByRole('searchbox').fill('Hawa Mahal');
  await page.locator('.places-bar__results button').first().click();
  await expect(page.getByTestId('card')).toBeVisible({ timeout: 30_000 });
  await record('explore_card');
  await page.keyboard.press('Escape');
  await page.getByTestId('card').waitFor({ state: 'hidden' }).catch(() => undefined);

  expect(await page.evaluate(() => (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.lookAround())).toBe(true);
  await expect(page.getByTestId('street-bar')).toBeVisible();
  await record('street_level');
  await page.evaluate(() => (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.exitLookAround());

  await page.getByTestId('mode-eventflow').click();
  await expect(page.getByTestId('timeline')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('plan-with-ai').click();
  await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 60_000 });
  await record('eventflow_options');

  await page.getByTestId('mode-traveller').click();
  await expect(page.getByTestId('traveller')).toBeVisible({ timeout: 30_000 });
  await record('travelling');

  // Hindi labels have other widths, so the controls wrap differently.
  await page.setViewportSize(VIEWPORTS.at(-1)!);
  await page.getByRole('button', { name: 'हिं' }).click();
  await record('travelling_hi');
  await page.getByTestId('mode-eventflow').click();
  await expect(page.getByTestId('timeline')).toBeVisible({ timeout: 60_000 });
  await record('eventflow_hi');
  await page.getByTestId('mode-explore').click();
  await expect(page.locator('.dock')).toBeVisible({ timeout: 30_000 });
  await record('explore_hi');
  await page.setViewportSize(VIEWPORTS.at(-1)!);
  expect(await page.evaluate(() => (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.lookAround())).toBe(true);
  await expect(page.getByTestId('street-bar')).toBeVisible();
  await record('street_level_hi');
  await page.evaluate(() => (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.exitLookAround());

  // A phone at street level gives the street the screen: the map-only panels wait behind
  // "Back to map" and at least 60% of the screen is street.
  const phoneStreet = findings.filter((f) => f.viewport === '390x844' && f.state.startsWith('street_level'));
  const mapOnly = ['.title-card', '.places-bar', '.camera', '.controls'];

  const bad = findings.filter((f) => f.overlaps.length || f.offscreen.length);
  const cluttered = phoneStreet.filter(
    (f) => f.scene_visible_pct < 60 || f.boxes.some((b) => mapOnly.some((m) => b.startsWith(`${m} `))),
  );
  mkdirSync(UI, { recursive: true });
  writeFileSync(resolve(UI, 'layout.json'), `${JSON.stringify({
    viewports: VIEWPORTS.map((v) => `${v.width}x${v.height}`),
    states: [...new Set(findings.map((f) => f.state))],
    checks: findings.length,
    with_problems: bad.length,
    phone_street_visible_pct: Object.fromEntries(phoneStreet.map((f) => [f.state, f.scene_visible_pct])),
    problems: bad,
    phone_street_cluttered: cluttered,
  }, null, 2)}\n`);
  expect(bad, JSON.stringify(bad, null, 1)).toEqual([]);
  expect(phoneStreet.length).toBe(2);
  expect(cluttered, JSON.stringify(cluttered, null, 1)).toEqual([]);
});
