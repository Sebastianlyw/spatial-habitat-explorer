// Benchmark + stability run (Playwright project "benchmark"). Writes docs/benchmark/results.json.
// Numbers are only meaningful together with the recorded environment (GPU / renderer, DPR, viewport,
// network = localhost preview server). Headless CI uses SwiftShader (software WebGL) — far slower than a GPU.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { waitForScene } from './helpers';

const SCENES = ['geo-01', 'arch-01', 'scan-01', 'pan-01', 'pan-02', 'vid-01'];

type Metrics = {
  fps: number | null;
  frameTimeP50: number | null;
  frameTimeP95: number | null;
  drawCalls: number | null;
  triangles: number | null;
  gaussians: number | null;
  textureMemoryEstimateBytes: number | null;
  bufferMemoryEstimateBytes: number | null;
  pixelRatio: number | null;
  resources: Record<string, number>;
};

test('benchmark: per-scene frame times, cold vs cached switch, 20-switch stability', async ({ page, browserName }, testInfo) => {
  test.setTimeout(15 * 60_000);
  const tStart = Date.now();
  await page.goto('./');
  await page.getByRole('navigation', { name: 'Scenes' }).waitFor();
  const uiReadyMs = Date.now() - tStart;
  await waitForScene(page, 'geo-01', 120_000);
  const firstInteractiveMs = Date.now() - tStart;
  await page.getByRole('combobox', { name: 'Quality' }).selectOption('balanced');

  const env = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      userAgent: navigator.userAgent,
      renderer: ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown',
      devicePixelRatio: window.devicePixelRatio,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      hardwareConcurrency: navigator.hardwareConcurrency,
    };
  });

  const metrics = () =>
    page.evaluate(() => (window as unknown as { __sheManager: { getMetrics(): unknown } }).__sheManager.getMetrics()) as Promise<Metrics>;
  // Collect garbage first (needs --js-flags=--expose-gc) so the comparison shows retained memory, not pending garbage.
  const heap = () =>
    page.evaluate(async () => {
      const w = window as unknown as { gc?: () => void };
      for (let i = 0; i < 3; i++) {
        w.gc?.();
        await new Promise((r) => setTimeout(r, 100));
      }
      return (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
    });
  const goto = async (id: string) => {
    const t0 = Date.now();
    await page.evaluate((sid) => (window.location.hash = `#/scene/${sid}`), id);
    await waitForScene(page, id, 120_000);
    return Date.now() - t0;
  };

  // 1. Cold load per scene (first visit of each engine / asset), then a 5 s steady-state sample.
  const scenes: Record<string, unknown>[] = [];
  for (const id of SCENES) {
    // geo-01 is already shown by the initial page load: report that (true cold start) instead.
    const coldMs = id === 'geo-01' ? firstInteractiveMs : await goto(id);
    await page.waitForTimeout(5000);
    const m = await metrics();
    scenes.push({
      scene: id,
      coldLoadMs: coldMs,
      fps: m.fps && +m.fps.toFixed(1),
      frameTimeP50Ms: m.frameTimeP50 && +m.frameTimeP50.toFixed(1),
      frameTimeP95Ms: m.frameTimeP95 && +m.frameTimeP95.toFixed(1),
      drawCalls: m.drawCalls,
      triangles: m.triangles,
      gaussians: m.gaussians,
      textureMemoryEstimateBytes: m.textureMemoryEstimateBytes,
      bufferMemoryEstimateBytes: m.bufferMemoryEstimateBytes,
      pixelRatio: m.pixelRatio,
    });
  }

  // 2. Cached switch: pan-01 ⇄ pan-02 reuse the same adapter + texture cache.
  await goto('pan-01');
  const cachedSwitchMs = await goto('pan-02');
  const cachedBackMs = await goto('pan-01');

  // 3. Stability: 20 switches across engines; compare resource counters and JS heap.
  const cycle = ['arch-01', 'pan-01', 'scan-01', 'geo-01', 'vid-01'];
  await goto('arch-01');
  await page.waitForTimeout(1500);
  const startRes = (await metrics()).resources;
  const startHeap = await heap();
  const switchTimes: number[] = [];
  for (let i = 0; i < 20; i++) switchTimes.push(await goto(cycle[(i + 1) % cycle.length]!));
  await goto('arch-01');
  await page.waitForTimeout(1500);
  const endRes = (await metrics()).resources;
  const endHeap = await heap();
  const live = await page.evaluate(() => (window as unknown as { __sheManager: { liveViewerTypes(): string[] } }).__sheManager.liveViewerTypes());
  const viewerHosts = await page.locator('.she-viewer-host').count();
  const canvases = await page.locator('canvas').count();

  const sorted = [...switchTimes].sort((a, b) => a - b);
  const result = {
    recordedAt: new Date().toISOString(),
    browser: browserName,
    environment: env,
    startup: { uiReadyMs, firstInteractivePreviewMs: firstInteractiveMs },
    network: 'localhost (vite preview, production build); browser cache enabled within the run',
    qualityMode: 'balanced (manual)',
    caveat: env.renderer.toLowerCase().includes('swiftshader')
      ? 'Software rendering (SwiftShader): FPS/frame times are NOT representative of GPU devices. Re-run `pnpm benchmark` on target hardware.'
      : 'Hardware rendering.',
    scenes,
    cachedSwitch: { 'pan-01→pan-02 (ms)': cachedSwitchMs, 'pan-02→pan-01 (ms)': cachedBackMs },
    stability: {
      switches: 20,
      switchMsP50: sorted[Math.floor(sorted.length / 2)],
      switchMsMax: sorted[sorted.length - 1],
      liveViewersAfter: live,
      viewerHostsAfter: viewerHosts,
      canvasesAfter: canvases,
      threeResourcesBefore: startRes,
      threeResourcesAfter: endRes,
      jsHeapBeforeBytes: startHeap,
      jsHeapAfterBytes: endHeap,
      heapMeasuredAfterGc: true,
    },
  };
  const dir = join(process.cwd(), 'docs/benchmark');
  mkdirSync(dir, { recursive: true });
  const file = testInfo.project.name === 'benchmark' ? 'results.json' : `results-${testInfo.project.name.replace('benchmark-', '')}.json`;
  writeFileSync(join(dir, file), JSON.stringify(result, null, 2) + '\n');

  // Stability assertions: bounded engine instances / DOM, no growth of three.js GPU resource counts.
  expect(live.length).toBeLessThanOrEqual(2);
  expect(viewerHosts).toBeLessThanOrEqual(2);
  expect(endRes.geometries ?? 0).toBeLessThanOrEqual((startRes.geometries ?? 0) + 2);
  expect(endRes.textures ?? 0).toBeLessThanOrEqual((startRes.textures ?? 0) + 2);
});
