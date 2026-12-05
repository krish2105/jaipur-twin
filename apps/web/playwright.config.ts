import { defineConfig } from '@playwright/test';

/**
 * `make ui-test`: the Playwright probe (docs/05 section 15, docs/11 `perf`). It drives the real
 * Chrome installed on this machine (channel "chrome") so frame rates come from a real GPU, and
 * writes its measurements to eval/results/ui/ and eval/results/perf_<ts>.json.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 600_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    channel: 'chrome',
    headless: true,
    launchOptions: { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] },
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
