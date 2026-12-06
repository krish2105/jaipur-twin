/**
 * Phase 7 acceptance (MASTER_BUILD_PROMPT): the demo flow in docs/01 end to end with the network
 * off (no API running: the workspace reads the saved snapshot built with DEMO_MODE=offline),
 * screenshots of the workspace in English and Hindi, and colour never the only cue (over-line
 * heat-strip cells are hatched; legend and option states carry text or symbols).
 * Needs `make snapshot` first. Writes eval/results/ui/eventflow.json.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UI = resolve(ROOT, 'eval/results/ui');
const results: Record<string, unknown> = {};

type E = { stats(): { ready: boolean } };

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    // The live API is down on purpose: its refused connections are the test, not a failure.
    if (m.type() === 'error' && !m.text().includes('ERR_CONNECTION_REFUSED')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/?probe=1&${query}`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: E }).__jaipurTwin?.stats().ready, null, { timeout: 180_000 });
  return errors;
}

/** Share of pixels in the first over-line cell that are dark hatching (0 = flat colour). */
async function hatchShare(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector('.ef-heat canvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let red = 0;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r > 180 && g < 120 && b < 110) red++;
      if (r < 60 && g < 60 && b < 60 && data[i + 3]! > 200) dark++;
    }
    return red ? dark / (red + dark) : 0;
  });
}

test.describe.configure({ mode: 'serial' });

test('the demo flow runs end to end with the API down (DEMO_MODE=offline snapshot)', async ({ page }) => {
  const index = JSON.parse(readFileSync(resolve(ROOT, 'apps/web/public/cache/index.json'), 'utf8'));
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page, '');
  // 1. Landing: wordmark, building count from the manifest, headline.
  await expect(page.locator('.title-card')).toContainText('See the crowd before it arrives.');
  await expect(page.locator('.title-card')).toContainText('8,56,203');
  // 3. Switch to EventFlow: JLF 2027 Day 1 (with Makar Sankranti) loads from the snapshot.
  await page.getByTestId('mode-eventflow').click();
  await expect(page.getByTestId('workspace')).toHaveAttribute('data-scenario', 'jlf2027_d1', { timeout: 60_000 });
  await expect(page.getByTestId('offline-notice')).toBeVisible();
  await expect(page.getByTestId('synthetic-badge')).toBeVisible();
  // 4. Scrub the timeline into the afternoon; the heat strip shows over-line node-bins.
  const scrubber = page.getByTestId('scrubber');
  await scrubber.fill('40');
  await page.waitForTimeout(1500);
  const overBefore = Number(await page.getByTestId('timeline').getAttribute('data-over-cells'));
  const hatch = await hatchShare(page);
  await page.getByTestId('tab-breakpoint').click();
  const bpRows = await page.locator('[data-testid=breakpoint-tab] tbody tr').count();
  // 5. Plan with AI: ranked options with numbers and sources (recorded offline run).
  await page.getByTestId('tab-plan').click();
  await page.getByTestId('plan-with-ai').click();
  await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 30_000 });
  const cards = await page.getByTestId('option-card').count();
  const sources = await page.locator('[data-testid=option-card] .ef-source').allTextContents();
  // 6. Approve two: the re-simulation shows fewer risk periods on the scoreboard.
  const approveButtons = page.getByTestId('approve');
  for (let i = 0; i < Math.min(2, cards); i++) await approveButtons.nth(i).click();
  await expect(page.getByTestId('scoreboard')).toBeVisible({ timeout: 30_000 });
  const score = await page.locator('[data-testid=scoreboard] tbody tr').first().locator('td').allTextContents();
  const overAfter = Number(await page.getByTestId('timeline').getAttribute('data-over-cells'));
  mkdirSync(UI, { recursive: true });
  await page.screenshot({ path: resolve(UI, 'eventflow_jlf_en.png') });
  // 7. Evidence: eval metrics with files, provenance, the approval log, limits.
  await page.getByTestId('tab-evidence').click();
  await expect(page.getByTestId('evidence-tab')).toContainText('simulator');
  const decisions = await page.locator('[data-testid=decision-log] li').count();
  // Export the one-page brief.
  await page.getByTestId('tab-plan').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-brief').click()]);
  results.demo_flow = {
    snapshot_generated: index.generated,
    demo_mode: index.demo_mode,
    offline_notice: true,
    over_cells_at_start: overBefore,
    over_cells_after_approval: overAfter,
    heat_hatch_share: Math.round(hatch * 100) / 100,
    breakpoint_rows: bpRows,
    option_cards: cards,
    option_sources: sources,
    scoreboard_over_bins: score,
    approvals_logged: decisions,
    brief: download.suggestedFilename(),
    console_errors: errors,
  };
  expect(overBefore).toBeGreaterThan(0);
  expect(hatch).toBeGreaterThan(0.1);
  expect(bpRows).toBeGreaterThan(0);
  expect(cards).toBeGreaterThanOrEqual(2);
  for (const s of sources) expect(s).toMatch(/simulate-[0-9a-f]{16}/);
  expect(overAfter).toBeLessThan(overBefore);
  expect(decisions).toBeGreaterThanOrEqual(2);
  expect(download.suggestedFilename()).toBe('event-mobility-brief-jlf2027_d1.png');
  expect(errors).toEqual([]);
});

test('the workspace in Hindi, with Diwali evening, and traveller mode', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const errors = await open(page, 'mode=eventflow');
  await page.getByRole('button', { name: 'हिं' }).click();
  await page.getByTestId('scenario-diwali2026_evening').click();
  await expect(page.getByTestId('workspace')).toHaveAttribute('data-scenario', 'diwali2026_evening', { timeout: 60_000 });
  await page.getByTestId('scrubber').fill('52');
  await page.getByTestId('plan-with-ai').click();
  await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('synthetic-badge')).toContainText('कृत्रिम डेटा');
  await expect(page.getByTestId('plan-with-ai')).toContainText('AI से योजना बनाएँ');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: resolve(UI, 'eventflow_diwali_hi.png') });
  await page.getByTestId('mode-traveller').click();
  await expect(page.getByTestId('travel-advice')).toBeVisible({ timeout: 30_000 });
  const advice = await page.getByTestId('travel-advice').innerText();
  await page.screenshot({ path: resolve(UI, 'eventflow_traveller_hi.png') });
  results.hindi = { workspace: true, traveller_advice: advice, console_errors: errors };
  expect(advice.length).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test('kiosk mode asks what brings you here with large targets', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?kiosk=1');
  await expect(page.getByTestId('entry')).toBeVisible({ timeout: 60_000 });
  const heights = await page.locator('[data-testid=entry] button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  results.kiosk = { entry_buttons: heights.length, min_height_px: Math.min(...heights) };
  expect(heights.length).toBe(3);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(48);
});

test.afterAll(() => {
  mkdirSync(UI, { recursive: true });
  const ist = new Date(Date.now() + 330 * 60_000);
  writeFileSync(resolve(UI, 'eventflow.json'), `${JSON.stringify({ suite: 'eventflow_workspace', timestamp: `${ist.toISOString().slice(0, 19)}+05:30`, ...results }, null, 2)}\n`);
});
