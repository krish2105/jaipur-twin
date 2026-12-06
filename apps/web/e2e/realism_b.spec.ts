/**
 * Phase 4R, Session B acceptance (docs/16 section 13, the parts this session builds):
 * 1. Light rain at 19:00 in Johari Bazaar: umbrellas out, fewer people, slower traffic, head
 *    lights on, labels readable, frame rate within the tier target with people and vehicles on.
 * 2. A full 360° look-around at Hawa Mahal, Badi Chaupar and SMS Stadium: drag all the way round,
 *    walk five steps, save a panorama (watermarked), go back to the map.
 * 3. Frame rate per tier with rain, people and vehicles on; Lite on an emulated phone.
 * Writes eval/results/ui/realism_b.json. Measured numbers only.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UI = resolve(ROOT, 'eval/results/ui');
const JOHARI = '#26.92050,75.82780,90,350,14,1900';

type Life = { vehicles: Record<string, number>; parked: number; people: { near: number; far: number; umbrellas: number }; vehicleBudget: number; peopleBudget: number };
type Street = { active: boolean; bearing: number; pitch: number; steps: number; lat: number; lon: number } | null;
type E = {
  stats(): { ready: boolean; intervals: number[]; frames: number; labels: string[]; tier: string; life?: Life };
  setWeather(id: string, instant?: boolean): void;
  getView(): { eye: number };
  openCard(ref: string): Promise<{ x: number; z: number } | null>;
  search(text: string): Promise<{ name: string; x: number; z: number }[]>;
  lookAround(x?: number, z?: number): Promise<boolean>;
  streetState(): Street;
  exportPanorama(): Promise<{ width: number; height: number; watermark: string } | null>;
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

async function fps(page: Page, seconds: number) {
  return page.evaluate(async (s) => {
    const e = (window as unknown as { __jaipurTwin: E }).__jaipurTwin;
    const before = e.stats().frames;
    await new Promise((r) => setTimeout(r, s * 1000));
    const st = e.stats();
    const n = st.frames - before;
    const sorted = st.intervals.slice(-n).map((ms) => 1000 / ms).sort((a, b) => a - b);
    return { frames: n, median: Math.round((sorted[Math.floor(sorted.length / 2)] ?? 0) * 10) / 10, p5: Math.round((sorted[Math.floor(sorted.length * 0.05)] ?? 0) * 10) / 10, life: st.life, tier: st.tier, labels: st.labels.length };
  }, seconds);
}

/** Seconds of traffic movement per second of wall time (1 in clear weather, slower in rain). */
async function trafficRate(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const life = (window as unknown as { __jaipurTwin: { life: { trafficClock: { value: number } } } }).__jaipurTwin.life;
    const t0 = performance.now();
    const c0 = life.trafficClock.value;
    await new Promise((r) => setTimeout(r, 2000));
    return (life.trafficClock.value - c0) / ((performance.now() - t0) / 1000);
  });
}

test.describe.configure({ mode: 'serial' });

test('light rain at 19:00 in Johari Bazaar with people and vehicles, desktop High', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page, 'quality=high', JOHARI);
  await page.waitForTimeout(3000);
  const clear = await fps(page, 4);
  const clearRate = await trafficRate(page);
  await page.evaluate(() => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.setWeather('light_rain', true));
  await page.waitForTimeout(1500);
  const rainRate = await trafficRate(page);
  const rain = await fps(page, 12);
  const headlights = await page.evaluate(() => (window as unknown as { __jaipurTwin: { life: { vehicleLights: { value: number } } } }).__jaipurTwin.life.vehicleLights.value);
  mkdirSync(UI, { recursive: true });
  await page.screenshot({ path: resolve(UI, 'rain_johari_life_high.png') });
  // The same street at eye height.
  const entered = await page.evaluate(() => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.lookAround());
  await page.waitForTimeout(4000);
  const street = await fps(page, 6);
  await page.screenshot({ path: resolve(UI, 'rain_johari_street_high.png') });
  const peopleOut = (r: typeof clear) => (r.life?.people.near ?? 0) + (r.life?.people.far ?? 0);
  results.rain_johari_high = {
    viewport: '1600x900', clear: { fps_median: clear.median, people_out: peopleOut(clear), life: clear.life },
    rain: { fps_median: rain.median, fps_p5: rain.p5, people_out: peopleOut(rain), umbrellas: rain.life?.people.umbrellas, life: rain.life, labels_on_screen: rain.labels },
    traffic_rate_clear: round(clearRate, 2), traffic_rate_rain: round(rainRate, 2), headlights,
    street_level: { entered, fps_median: street.median, fps_p5: street.p5, people_near: street.life?.people.near, umbrellas: street.life?.people.umbrellas },
    console_errors: errors,
  };
  expect(rain.life?.people.umbrellas ?? 0).toBeGreaterThan(0);
  expect(peopleOut(rain)).toBeLessThan(peopleOut(clear) + 1);
  expect(rainRate).toBeLessThan(clearRate * 0.9);
  expect(headlights).toBe(1);
  expect(rain.labels).toBeGreaterThan(0);
  expect(rain.median).toBeGreaterThanOrEqual(55);
  expect(entered).toBe(true);
  expect(street.median).toBeGreaterThanOrEqual(55);
  expect(errors).toEqual([]);
});

const SPOTS = [
  { id: 'hawa_mahal', find: { ref: 'l:hawa_mahal' } },
  { id: 'badi_chaupar', find: { name: 'Badi Chaupar' } },
  { id: 'sms_stadium', find: { ref: 'l:sms_stadium' } },
] as const;

/** PNG width and height from the IHDR chunk. */
function pngSize(path: string): { width: number; height: number; bytes: number } {
  const b = readFileSync(path);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
}

for (const spot of SPOTS) {
  test(`look-around at ${spot.id}: 360°, five steps, panorama, back to the map`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const errors = await open(page, 'quality=high', '#26.92300,75.82450,1900,15,50');
    const point = await page.evaluate(async (f) => {
      const e = (window as unknown as { __jaipurTwin: E }).__jaipurTwin;
      if ('ref' in f) return e.openCard(f.ref);
      return (await e.search(f.name)).find((r) => r.name === f.name) ?? null;
    }, spot.find as { ref: string } | { name: string });
    expect(point).not.toBeNull();
    await page.keyboard.press('Escape');
    const entered = await page.evaluate((p) => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.lookAround(p.x, p.z), point!);
    expect(entered).toBe(true);
    await expect(page.getByTestId('street-bar')).toBeVisible();
    await page.waitForTimeout(3000);
    const state = () => page.evaluate(() => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.streetState());
    // Drag all the way round with the mouse, as a visitor would.
    let turned = 0;
    let last = (await state())!.bearing;
    for (let k = 0; k < 7 && turned < 360; k++) {
      await page.mouse.move(1400, 450);
      await page.mouse.down();
      await page.mouse.move(200, 470, { steps: 12 });
      await page.mouse.up();
      const now = (await state())!.bearing;
      turned += (now - last + 360) % 360;
      last = now;
    }
    await page.mouse.move(800, 450);
    await page.mouse.down();
    await page.mouse.move(800, 300, { steps: 6 });
    await page.mouse.up();
    const pitched = (await state())!.pitch;
    // Five steps with the arrow key; turn at a dead end.
    await page.locator('canvas').first().focus();
    const start = (await state())!;
    for (let k = 0; k < 20 && (await state())!.steps < 5; k++) {
      const before = (await state())!.steps;
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(550);
      if ((await state())!.steps === before) await page.keyboard.press('ArrowRight');
    }
    const end = (await state())!;
    const walked = Math.hypot((end.lat - start.lat) * 111_320, (end.lon - start.lon) * 111_320 * Math.cos((start.lat * Math.PI) / 180));
    const view = await fps(page, 5);
    await page.screenshot({ path: resolve(UI, `street_${spot.id}.png`) });
    // Save the panorama through the button.
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByTestId('street-panorama').click()]);
    const saved = resolve(UI, `panorama_${spot.id}.png`);
    copyFileSync((await download.path())!, saved);
    const png = pngSize(saved);
    const watermark = spot.id === 'hawa_mahal'
      ? await page.evaluate(async () => (await (window as unknown as { __jaipurTwin: E }).__jaipurTwin.exportPanorama())?.watermark ?? '')
      : null;
    // Back to the map.
    await page.getByTestId('street-back').click();
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({ street: (window as unknown as { __jaipurTwin: E }).__jaipurTwin.streetState(), eye: (window as unknown as { __jaipurTwin: E }).__jaipurTwin.getView().eye }));
    results[`look_${spot.id}`] = {
      turned_deg: Math.round(turned), pitch_after_drag: round(pitched), steps: end.steps, walked_m: Math.round(walked),
      fps_median: view.median, fps_p5: view.p5, people_near: view.life?.people.near, vehicles: view.life?.vehicles,
      panorama: { file: download.suggestedFilename(), ...png }, watermark, back_to_map: !after.street?.active, eye_after_m: Math.round(after.eye),
      console_errors: errors,
    };
    expect(turned).toBeGreaterThanOrEqual(360);
    expect(Math.abs(pitched)).toBeGreaterThan(1);
    expect(end.steps).toBeGreaterThanOrEqual(5);
    expect(walked).toBeGreaterThan(20);
    expect(png.width).toBe(4096);
    expect(png.height).toBe(2048);
    if (watermark !== null) expect(watermark).toBe('Generated view · Jaipur Twin · not a photograph');
    expect(after.street?.active).toBe(false);
    expect(after.eye).toBeGreaterThan(50);
    expect(view.median).toBeGreaterThanOrEqual(55);
    expect(errors).toEqual([]);
  });
}

test('frame rate per tier in rain with people and vehicles, Johari Bazaar 19:00', async ({ browser }) => {
  const rows: Record<string, unknown> = {};
  for (const tier of ['lite', 'low', 'medium', 'high', 'ultra']) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await context.newPage();
    const errors = await open(page, `quality=${tier}`, JOHARI);
    await page.evaluate(() => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.setWeather('light_rain', true));
    await page.waitForTimeout(3000);
    const r = await fps(page, 8);
    rows[tier] = { fps_median: r.median, fps_p5: r.p5, tier: r.tier, vehicles_drawn: Object.values(r.life?.vehicles ?? {}).reduce((a, b) => a + b, 0), vehicle_budget: r.life?.vehicleBudget, people: r.life?.people, people_budget: r.life?.peopleBudget, console_errors: errors };
    await context.close();
    expect(r.median, tier).toBeGreaterThanOrEqual(tier === 'ultra' ? 50 : 55);
    expect(Object.values(r.life?.vehicles ?? {}).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(r.life?.vehicleBudget ?? 0);
    expect((r.life?.people.near ?? 0) + (r.life?.people.far ?? 0)).toBeLessThanOrEqual(r.life?.peopleBudget ?? 0);
  }
  results.tiers_rain_desktop = { viewport: '1600x900', rows };
});

test('Lite on an emulated phone in rain stays at or above 30 fps', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const errors = await open(page, 'quality=lite', JOHARI);
  await page.evaluate(() => (window as unknown as { __jaipurTwin: E }).__jaipurTwin.setWeather('light_rain', true));
  await page.waitForTimeout(2000);
  const r = await fps(page, 12);
  await page.screenshot({ path: resolve(UI, 'rain_johari_phone_lite_b.png') });
  results.phone_lite_rain = { fps_median: r.median, fps_p5: r.p5, life: r.life, viewport: '390x844 @3x, touch, CPU slowed 4x', note: "Emulated phone on this machine's GPU, not a real phone", console_errors: errors };
  await context.close();
  expect(r.median).toBeGreaterThanOrEqual(30);
  expect(errors).toEqual([]);
});

test('generated models carry no plates, logos or brand names', () => {
  const src = (f: string) => readFileSync(resolve(ROOT, 'packages/engine/src', f), 'utf8');
  const parts = [...src('vehicles.ts').matchAll(/PART = \{([^}]*)\}/g), ...src('people.ts').matchAll(/BODY = \{([^}]*)\}/g)].map((m) => m[1]).join(' ');
  results.generated_content = { parts: parts.replace(/\s+/g, ' ').trim(), plate_logo_brand_parts: /plate|logo|brand|sign/i.test(parts) };
  expect(parts.length).toBeGreaterThan(0);
  expect(/plate|logo|brand|sign/i.test(parts)).toBe(false);
});

test.afterAll(() => {
  mkdirSync(UI, { recursive: true });
  const ist = new Date(Date.now() + 330 * 60_000);
  writeFileSync(resolve(UI, 'realism_b.json'), `${JSON.stringify({ suite: 'realism_session_b', timestamp: `${ist.toISOString().slice(0, 19)}+05:30`, ...results }, null, 2)}\n`);
});

