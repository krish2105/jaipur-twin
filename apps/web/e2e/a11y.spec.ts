/**
 * Accessibility probe (docs/09 "Accessibility", docs/11 a11y suite): axe checks on the panels in
 * Explore and EventFlow (English and Hindi), a keyboard walk, and the canvas's accessible name.
 * Writes eval/results/a11y_<YYYYMMDD-HHMM>.json (CLAUDE.md rule 10).
 */

import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const results: { views: Record<string, unknown>; keyboard?: unknown } = { views: {} };

type E = { stats(): { ready: boolean } };

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`/?probe=1&${query}`);
  await page.waitForFunction(() => (window as unknown as { __jaipurTwin?: E }).__jaipurTwin?.stats().ready, null, { timeout: 180_000 });
}

async function scan(page: Page, name: string): Promise<number> {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  results.views[name] = {
    serious_or_critical: serious.length,
    violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help })),
    passes: r.passes.length,
  };
  return serious.length;
}

test.describe.configure({ mode: 'serial' });

test('Explore and EventFlow panels have no serious axe violations, in English and Hindi', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, '');
  let serious = await scan(page, 'explore_en');
  await page.getByRole('button', { name: 'हिं' }).click();
  serious += await scan(page, 'explore_hi');
  await page.getByTestId('mode-eventflow').click();
  await expect(page.getByTestId('timeline')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('plan-with-ai').click();
  await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 30_000 });
  serious += await scan(page, 'eventflow_hi');
  await page.getByRole('button', { name: 'EN' }).click();
  serious += await scan(page, 'eventflow_en');
  expect(serious).toBe(0);
});

test('every control is reachable by keyboard with a visible focus, and the canvas is named', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, 'mode=eventflow');
  await expect(page.getByTestId('timeline')).toBeVisible({ timeout: 60_000 });
  const label = await page.locator('canvas').first().getAttribute('aria-label');
  const seen = new Set<string>();
  let unfocusedOutline = 0;
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      const visible = style.outlineStyle !== 'none' || style.boxShadow !== 'none';
      return { key: `${el.tagName}:${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30) ?? ''}`, visible };
    });
    if (!info) continue;
    seen.add(info.key);
    if (!info.visible) unfocusedOutline++;
  }
  results.keyboard = { canvas_label: label, distinct_controls_reached: seen.size, without_visible_focus: unfocusedOutline };
  expect(label).toBeTruthy();
  expect(seen.size).toBeGreaterThan(20);
  expect(unfocusedOutline).toBe(0);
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
  const serious = Object.values(results.views).reduce((n: number, v) => n + ((v as { serious_or_critical: number }).serious_or_critical ?? 0), 0);
  const body = {
    suite: 'a11y',
    git_sha: sha,
    timestamp: `${ist.toISOString().slice(0, 19)}+05:30`,
    models: [],
    dataset_version: 'n/a',
    is_synthetic: false,
    metrics: { serious_or_critical_violations_max: serious, views_scanned: Object.keys(results.views).length },
    n: Object.keys(results.views).length,
    split: 'Explore and EventFlow, English and Hindi, 1600x900',
    ...results,
  };
  mkdirSync(resolve(ROOT, 'eval/results'), { recursive: true });
  writeFileSync(resolve(ROOT, `eval/results/a11y_${stamp}.json`), `${JSON.stringify(body, null, 2)}\n`);
});
