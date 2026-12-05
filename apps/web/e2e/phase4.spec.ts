/**
 * Phase 4 acceptance (MASTER_BUILD_PROMPT.md, Phase 4). Measured and checked only:
 * 1. The 12 landmark views (docs/05 section 13 MUST set; the city gates as one view) under the
 *    four light presets, saved to eval/results/ui/landmarks/.
 * 2. The About panel's numbers equal manifest.json.
 * 3. Reduced motion turns auto-orbit off (and the kites).
 * 4. The EN / HI toggle switches every label and panel string of the shell.
 * 5. The date presets do what docs/05 section 14 says.
 * Writes eval/results/ui/phase4.json and eval/results/ui_<ts>.json (suite "ui").
 */

import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UI = resolve(ROOT, 'eval/results/ui');
const SHOTS = resolve(UI, 'landmarks');
const WALLED_CITY = '#26.92300,75.82450,1900,15,50';
const VIEWS = ['hawa_mahal', 'city_palace', 'jantar_mantar', 'amer_fort', 'jaigarh_fort', 'nahargarh_fort', 'jal_mahal', 'albert_hall', 'birla_mandir', 'patrika_gate', 'sms_stadium', 'tripolia_gate'];
const PRESETS = ['sunrise', 'midday', 'golden', 'night'] as const;
const en = JSON.parse(readFileSync(resolve(ROOT, 'apps/web/src/messages/en.json'), 'utf8')) as { messages: Record<string, string> };
const hi = JSON.parse(readFileSync(resolve(ROOT, 'apps/web/src/messages/hi.json'), 'utf8')) as { messages: Record<string, string> };

type Probe = {
  stats(): { ready: boolean; pendingTiles: number; inFlight: number; heroes: Record<string, number>; labels: string[]; autoOrbit: boolean; kites: boolean; datePreset: string; marks: Record<string, number | null> };
  flyTo(id: string): Promise<void>;
  setView(v: unknown): void;
  getView(): { lat: number; lon: number; eye: number; bearing: number; pitch: number };
  setTime(m: number): void;
  getTime(): number;
  timePresets(): Record<string, number>;
  setAutoOrbit(on: boolean): boolean;
  setDatePreset(p: string): void;
};

const results: Record<string, unknown> = {};

async function open(page: Page, query = 'quality=high'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/?probe=1&${query}${WALLED_CITY}`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: Probe }).__jaipurTwin?.stats().ready, null, { timeout: 180_000 });
  return errors;
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(800);
  await page.waitForFunction(() => {
    const s = (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.stats();
    return s.pendingTiles === 0 && s.inFlight === 0;
  }, null, { timeout: 60_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
}

test.describe.configure({ mode: 'serial' });

test('the 12 landmark views under the four light presets', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page);
  mkdirSync(SHOTS, { recursive: true });
  const shots: string[] = [];
  for (const id of VIEWS) {
    await page.evaluate(async (target) => {
      const e = (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin;
      const v = e.getView();
      e.setView({ ...v, pitch: 38, bearing: 20 });
      await e.flyTo(target);
    }, id);
    for (const preset of PRESETS) {
      await page.evaluate((p) => {
        const e = (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin;
        e.setTime(e.timePresets()[p]!);
      }, preset);
      await settle(page);
      const file = `${id}_${preset}.png`;
      await page.screenshot({ path: resolve(SHOTS, file) });
      shots.push(`eval/results/ui/landmarks/${file}`);
    }
  }
  const heroes = await page.evaluate(() => (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.stats().heroes);
  results.landmark_views = { views: VIEWS, presets: PRESETS, screenshots: shots.length, hero_triangles: heroes, console_errors: errors };
  expect(shots.length).toBe(VIEWS.length * PRESETS.length);
  expect(Math.max(...Object.values(heroes))).toBeLessThan(20_000);
  expect(errors).toEqual([]);
});

test('the About panel shows the manifest numbers', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page);
  await page.getByRole('button', { name: 'About' }).click();
  const shown = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-testid="height-sources"] tbody tr')].map((tr) => ({
      source: tr.getAttribute('data-source'),
      count: Number(tr.querySelector('td[data-count]')?.getAttribute('data-count')),
      text: tr.querySelector('td[data-count]')?.textContent ?? '',
      share: tr.querySelectorAll('td')[1]?.textContent ?? '',
    }));
    const lists = [...document.querySelectorAll('.about ul')].map((ul) => [...ul.querySelectorAll('li')].map((li) => li.textContent));
    return { rows, hash: document.querySelector('[data-testid="scene-hash"]')?.textContent, lists };
  });
  const manifest = await page.evaluate(async () => {
    const current = await (await fetch('/scene/current.json')).json();
    return { hash: current.hash, m: await (await fetch(`/scene/${current.hash}/manifest.json`)).json() };
  });
  const m = manifest.m as { stats: Record<string, number>; height_sources: string[]; about: Record<string, { en: string }[]>; sources: string[] };
  const checks: Record<string, boolean> = { hash: shown.hash === manifest.hash };
  for (const source of m.height_sources) {
    const row = shown.rows.find((r) => r.source === source);
    const pct = ((100 * (m.stats[source] ?? 0)) / (m.stats.total ?? 1)).toFixed(2);
    checks[`count_${source}`] = row?.count === m.stats[source];
    checks[`share_${source}`] = row?.share.startsWith(pct) ?? false;
  }
  checks.total = shown.rows.some((r) => r.source === null && r.count === m.stats.total);
  checks.real = JSON.stringify(shown.lists[0]) === JSON.stringify(m.about.real!.map((e) => e.en));
  checks.generated = JSON.stringify(shown.lists[1]) === JSON.stringify(m.about.generated!.map((e) => e.en));
  checks.limits = JSON.stringify(shown.lists[2]) === JSON.stringify(m.about.limits!.map((e) => e.en));
  checks.data = JSON.stringify(shown.lists[3]) === JSON.stringify(m.sources);
  const ok = Object.values(checks).every(Boolean);
  results.about_matches_manifest = { ok, checks, scene: manifest.hash, console_errors: errors };
  await page.screenshot({ path: resolve(UI, 'about_en.png') });
  expect(checks).toEqual(Object.fromEntries(Object.keys(checks).map((k) => [k, true])));
});

test('reduced motion turns auto-orbit and the kites off', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = await open(page);
  const orbitButton = page.getByRole('button', { name: /Auto-orbit is off because reduced motion is on/ });
  const disabled = await orbitButton.isDisabled();
  const state = await page.evaluate(() => {
    const e = (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin;
    const accepted = e.setAutoOrbit(true);
    e.setTime(e.timePresets().midday!);
    e.setDatePreset('sankranti');
    return { accepted, orbit: e.stats().autoOrbit };
  });
  await page.waitForTimeout(500);
  const kites = await page.evaluate(() => (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.stats().kites);
  results.reduced_motion = { orbit_button_disabled: disabled, orbit_accepted: state.accepted, orbit_on: state.orbit, kites_shown: kites, console_errors: errors };
  await context.close();
  expect(disabled).toBe(true);
  expect(state.accepted).toBe(false);
  expect(kites).toBe(false);
});

test('the date presets: kites by day only, Diwali moves the clock to the evening', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = await open(page);
  const out = await page.evaluate(async () => {
    const e = (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin;
    const p = e.timePresets();
    const wait = () => new Promise((r) => setTimeout(r, 300));
    e.setTime(p.midday!);
    e.setDatePreset('sankranti');
    await wait();
    const kitesByDay = e.stats().kites;
    e.setTime(p.night!);
    await wait();
    const kitesAtNight = e.stats().kites;
    e.setTime(p.midday!);
    e.setDatePreset('diwali');
    await wait();
    return { kitesByDay, kitesAtNight, diwaliTime: e.getTime(), golden: p.golden!, night: p.night! };
  });
  await settle(page);
  await page.screenshot({ path: resolve(UI, 'diwali_walled_city.png') });
  results.date_presets = { ...out, console_errors: errors };
  expect(out.kitesByDay).toBe(true);
  expect(out.kitesAtNight).toBe(false);
  expect(out.diwaliTime).toBeGreaterThan(out.golden);
  expect(errors).toEqual([]);
});

test('the EN / HI toggle switches every shell string', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page);
  const shellText = () =>
    page.evaluate(() => {
      const parts: string[] = [];
      for (const el of document.querySelectorAll('.notice, .title-card, .controls, .dock, .camera, .readout, .about')) {
        const clone = el.cloneNode(true) as HTMLElement;
        // Map data (names, credits) is not a shell string: it stays as the data gives it.
        clone.querySelectorAll('[lang="en"], .about__data, .chip, .readout__place').forEach((n) => n.remove());
        parts.push(clone.innerText);
        el.querySelectorAll('[aria-label], [title]').forEach((n) => parts.push(n.getAttribute('aria-label') ?? '', n.getAttribute('title') ?? ''));
      }
      return parts.join('\n');
    });
  await page.getByRole('button', { name: 'About' }).click();
  const english = await shellText();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'हिं' }).click();
  await page.getByRole('button', { name: 'परिचय' }).click();
  await page.waitForTimeout(400);
  const hindi = await shellText();
  await page.screenshot({ path: resolve(UI, 'about_hi.png') });
  // Every English message (but the words both languages share) must be gone in Hindi.
  const shared = new Set(['wordmark_latin', 'wordmark_devanagari', 'ist']);
  const enMessages = en.messages;
  const hiMessages = hi.messages;
  const leftover = Object.entries(enMessages)
    .filter(([key, text]) => !shared.has(key) && text !== hiMessages[key] && text.length > 3)
    .map(([key, text]) => [key, text.replace(/\{[a-z]+\}/g, '').split('·')[0]!.trim()] as const)
    .filter(([, text]) => text.length > 3 && hindi.includes(text) && english.includes(text));
  const coverage = Object.keys(hiMessages).filter((k) => k in enMessages).length / Object.keys(enMessages).length;
  const labelsHi = await page.evaluate(() => (window as unknown as { __jaipurTwin: Probe }).__jaipurTwin.stats().labels);
  results.i18n = {
    key_coverage: coverage,
    english_strings_left_in_hindi: leftover.map(([key]) => key),
    labels_on_screen_in_hindi: labelsHi.slice(0, 12),
    note: 'Map names without a Hindi name in the data stay in English (docs/05 section 12); data credits stay in English.',
    console_errors: errors,
  };
  expect(coverage).toBe(1);
  expect(leftover).toEqual([]);
});

test.afterAll(() => {
  mkdirSync(UI, { recursive: true });
  const sha = execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim();
  const ist = new Date(Date.now() + 330 * 60_000);
  const stamp = ist.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const timestamp = `${ist.toISOString().slice(0, 19)}+05:30`;
  writeFileSync(resolve(UI, 'phase4.json'), `${JSON.stringify({ suite: 'ui', git_sha: sha, timestamp, ...results }, null, 2)}\n`);
  const about = results.about_matches_manifest as { ok?: boolean } | undefined;
  const i18n = results.i18n as { key_coverage?: number; english_strings_left_in_hindi?: string[] } | undefined;
  if (!about || !i18n) return;
  writeFileSync(resolve(ROOT, `eval/results/ui_${stamp}.json`), `${JSON.stringify({
    suite: 'ui', git_sha: sha, timestamp, models: [],
    dataset_version: { scene: 'apps/web/public/scene/current.json' }, is_synthetic: false,
    metrics: {
      i18n_key_coverage: i18n.english_strings_left_in_hindi?.length ? 0 : (i18n.key_coverage ?? 0),
      about_matches_manifest: about.ok === true,
      details: 'eval/results/ui/phase4.json',
    },
    n: 5, split: '12 landmark views x 4 light presets; About vs manifest; reduced motion; date presets; EN/HI',
  }, null, 2)}\n`);
});
