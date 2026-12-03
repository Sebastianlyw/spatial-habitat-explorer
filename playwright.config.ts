import { defineConfig, devices } from '@playwright/test';

const BASE_PATH = '/spatial-habitat-explorer/';
const PORT = 4173;

// GPU note: headless Chromium renders WebGL through SwiftShader (software). Functional tests only assert
// DOM state and that a canvas exists; numbers from the benchmark project are recorded with that caveat.
const gpuArgs = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${PORT}${BASE_PATH}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { args: gpuArgs },
  },
  projects: [
    { name: 'desktop', testIgnore: /benchmark|mobile/, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', testMatch: /mobile/, use: { ...devices['Pixel 7'] } },
    { name: 'benchmark', testMatch: /benchmark/, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    // Serves the production build under the GitHub Pages sub-path to verify static deployment paths.
    command: 'pnpm --filter @she/web preview',
    url: `http://localhost:${PORT}${BASE_PATH}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
