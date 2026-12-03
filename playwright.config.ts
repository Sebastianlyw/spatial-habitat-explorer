import { defineConfig, devices } from '@playwright/test';

const BASE_PATH = '/spatial-habitat-explorer/';
const PORT = 4173;

// GPU note: headless Chromium renders WebGL through SwiftShader (software). Functional tests only assert
// DOM state and that a canvas exists; numbers from the benchmark project are recorded with that caveat.
// Hardware-GPU projects (local only, headed): `pnpm test:gpu` / `pnpm benchmark:gpu`.
// Exact heap numbers + manual GC for the leak check; prefer the discrete GPU on hybrid-graphics machines.
const memArgs = ['--js-flags=--expose-gc', '--enable-precise-memory-info'];
const hwArgs = ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--force_high_performance_gpu', ...memArgs];
const hwGpu = { headless: false, launchOptions: { args: hwArgs } };
const gpuArgs = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...memArgs];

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
    // Tracing records every frame of heavy software-rendered scenes and can push them past the timeout; trace retries only.
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    launchOptions: { args: gpuArgs },
  },
  projects: [
    { name: 'desktop', testIgnore: /benchmark|mobile/, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', testMatch: /mobile/, use: { ...devices['Pixel 7'] } },
    { name: 'benchmark', testMatch: /benchmark/, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    // Real GPU, real browsers. Not run in CI (runners have no GPU).
    { name: 'gpu-edge', testIgnore: /benchmark|mobile/, use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1440, height: 900 }, ...hwGpu } },
    { name: 'gpu-chromium', testIgnore: /benchmark|mobile/, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, ...hwGpu } },
    { name: 'gpu-webkit', testIgnore: /benchmark|mobile/, use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 }, headless: false, launchOptions: { args: [] } } },
    { name: 'benchmark-gpu-edge', testMatch: /benchmark/, use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1280, height: 800 }, ...hwGpu } },
    { name: 'benchmark-gpu-chromium', testMatch: /benchmark/, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, ...hwGpu } },
  ],
  webServer: {
    // Serves the production build under the GitHub Pages sub-path to verify static deployment paths.
    command: 'pnpm --filter @she/web preview',
    url: `http://localhost:${PORT}${BASE_PATH}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
