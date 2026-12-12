import { defineConfig } from '@playwright/test';

const reuse = process.env.CV_E2E_URL;
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  use: { baseURL: reuse ?? 'http://localhost:4175', channel: 'chrome', locale: 'en-US', viewport: { width: 1440, height: 980 }, trace: 'retain-on-failure' },
  webServer: reuse ? undefined : { command: 'npm run dev -- --host localhost --port 4175 --strictPort', url: 'http://localhost:4175',
    reuseExistingServer: !process.env.CI, timeout: 90_000 },
});
