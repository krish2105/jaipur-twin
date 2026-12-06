import { defineConfig } from '@playwright/test';

/**
 * Smoke test of the deployed site (e2e/live.spec.ts). No local servers: it talks to LIVE_URL
 * (default https://jaipur-twin.vercel.app) through the same real Chrome as `make ui-test`.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: 'live.spec.ts',
  timeout: 300_000,
  workers: 1,
  reporter: [['list']],
  use: {
    channel: 'chrome',
    headless: true,
    launchOptions: { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] },
  },
});
