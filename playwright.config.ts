import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  snapshotPathTemplate:
    '{testDir}/__snapshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      maxDiffPixelRatio: 0.015,
      threshold: 0.2,
      stylePath: './e2e/visual-regression.css',
    },
  },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5173',
    trace: 'on-first-retry',
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
  },
  webServer: {
    command: 'pnpm --filter @yesson/web dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'firefox-smoke',
      testMatch: /ms12-cross-browser-smoke\.spec\.ts/,
      use: {
        ...devices['Desktop Firefox'],
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'webkit-smoke',
      testMatch: /ms12-cross-browser-smoke\.spec\.ts/,
      use: {
        ...devices['Desktop Safari'],
        deviceScaleFactor: 1,
      },
    },
  ],
});
