import { expect, test } from '@playwright/test';
import { managerState, waitForScene } from './helpers';

test.describe('static deployment', () => {
  test('serves app, content and assets under the Pages sub-path without 404s', async ({ page }) => {
    const failed: string[] = [];
    page.on('response', (r) => {
      if (r.status() >= 400 && r.url().includes('localhost')) failed.push(`${r.status()} ${r.url()}`);
    });
    await page.goto('./');
    await expect(page).toHaveURL(/#\/scene\/geo-01$/);
    await waitForScene(page, 'geo-01');
    await expect(page.getByRole('navigation', { name: 'Scenes' }).getByRole('link')).toHaveCount(6);
    expect(failed).toEqual([]);
  });

  test('deep links open the requested scene', async ({ page }) => {
    await page.goto('./#/scene/pan-02');
    await waitForScene(page, 'pan-02');
    await expect(page.getByRole('heading', { name: 'Church Museum — 360°' })).toBeVisible();
    await expect(page).toHaveTitle(/Church Museum/);
  });

  test('unknown scenes show a recoverable not-found state', async ({ page }) => {
    await page.goto('./#/scene/does-not-exist');
    await expect(page.getByText('Scene not found')).toBeVisible();
    await page.getByRole('link', { name: /start scene/ }).click();
    await waitForScene(page, 'geo-01');
  });
});

test.describe('viewer switching', () => {
  test('walks the main flow through all five viewers, then Back / Forward', async ({ page, browserName }) => {
    await page.goto('./#/scene/geo-01');
    await waitForScene(page, 'geo-01');
    const flow: [string, string][] = [
      ['Go to Habitat Museum — architecture', 'arch-01'],
      ['Go to Reality capture — apartment interior', 'scan-01'],
      ['Go to Museum of Ethnography — 360°', 'pan-01'],
      ['Go to Church Museum — 360°', 'pan-02'],
      ['Go to Church Museum — 360° video', 'vid-01'],
    ];
    const visited = ['geo-01'];
    for (const [button, sceneId] of flow) {
      // Playwright WebKit (Windows port) intermittently never buffers MP4 from the local server; Safari is checked on devices.
      if (browserName === 'webkit' && sceneId === 'vid-01') {
        test.info().annotations.push({ type: 'skipped-step', description: 'vid-01: WebKit Windows media stack' });
        continue;
      }
      await page.getByRole('list', { name: 'Hotspot list' }).getByRole('button', { name: button }).first().click();
      await expect(page).toHaveURL(new RegExp(`#/scene/${sceneId}$`));
      await waitForScene(page, sceneId);
      await expect(page.locator('.she-viewer-host:visible canvas').first()).toBeVisible();
      visited.push(sceneId);
    }
    // Only one engine renders; at most one other instance is kept warm.
    const live = await page.evaluate(() => (window as unknown as { __sheManager: { liveViewerTypes(): string[] } }).__sheManager.liveViewerTypes());
    expect(live.length).toBeLessThanOrEqual(2);
    const at = (n: number) => visited[visited.length - 1 - n]!;
    await page.goBack();
    await waitForScene(page, at(1));
    await page.goBack();
    await waitForScene(page, at(2));
    await page.goForward();
    await waitForScene(page, at(1));
  });

  test('canvas hotspots are focusable buttons that navigate', async ({ page }) => {
    await page.goto('./#/scene/arch-01');
    await waitForScene(page, 'arch-01');
    const hotspot = page.locator('.she-hotspot[data-poi-id="arch-poi-lobby"]');
    await expect(hotspot).toBeVisible();
    await hotspot.focus();
    await page.keyboard.press('Enter');
    await waitForScene(page, 'pan-01');
  });

  test('the scene list is keyboard operable', async ({ page }) => {
    await page.goto('./#/scene/geo-01');
    await waitForScene(page, 'geo-01');
    const link = page.getByRole('navigation', { name: 'Scenes' }).getByRole('link', { name: /Museum of Ethnography/ });
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await waitForScene(page, 'pan-01');
  });

  test('manual quality applies to the active viewer', async ({ page }) => {
    await page.goto('./#/scene/arch-01');
    await waitForScene(page, 'arch-01');
    await page.getByRole('combobox', { name: 'Quality' }).selectOption('high');
    await expect.poll(async () => (await managerState(page))?.qualityLevel).toBe('high');
    await expect(page.getByRole('checkbox', { name: /Ambient occlusion/ })).toBeChecked();
    await page.getByRole('combobox', { name: 'Quality' }).selectOption('low');
    await expect(page.getByRole('checkbox', { name: /Ambient occlusion/ })).not.toBeChecked();
    await page.getByRole('button', { name: /Reset view/ }).click();
  });
});

test.describe('resource errors', () => {
  test('a failing asset shows an error, and Retry recovers', async ({ page }) => {
    let block = true;
    await page.route('**/assets/mesh/habitat-museum.glb', (route) => (block ? route.fulfill({ status: 503, body: 'unavailable' }) : route.continue()));
    await page.goto('./#/scene/arch-01');
    const alert = page.getByTestId('status-error');
    await expect(alert).toBeVisible({ timeout: 60_000 });
    await expect(alert).toContainText('HTTP 503');
    block = false;
    await alert.getByRole('button', { name: 'Retry' }).click();
    await waitForScene(page, 'arch-01');
    await expect(alert).toBeHidden();
  });

  test('a failing manifest shows a content error, and Retry recovers', async ({ page }) => {
    let block = true;
    await page.route('**/content/experiences.json', (route) => (block ? route.fulfill({ status: 500, body: '' }) : route.continue()));
    await page.goto('./');
    await expect(page.getByText('Content failed to load')).toBeVisible();
    block = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await waitForScene(page, 'geo-01');
  });

  test('a missing video is reported', async ({ page, browserName }) => {
    // Playwright WebKit (Windows port) neither routes <video> requests nor exposes decoded frames; check on real Safari.
    test.skip(browserName === 'webkit', 'page.route does not intercept media requests in Playwright WebKit');
    await page.route('**/assets/video/church-orbit-360.mp4', (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto('./#/scene/vid-01');
    await expect(page.getByTestId('status-error')).toContainText(/Video failed to load/, { timeout: 60_000 });
  });
});

test.describe('stalled media', () => {
  test('a video that never loads times out with an error, and Retry recovers', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'page.route does not intercept media requests in Playwright WebKit');
    test.setTimeout(120_000);
    let hang = true;
    await page.route('**/assets/video/church-orbit-360.mp4', (route) => (hang ? undefined : route.continue()));
    await page.goto('./#/scene/vid-01');
    const alert = page.getByTestId('status-error');
    await expect(alert).toContainText(/did not finish loading/, { timeout: 45_000 });
    hang = false;
    await alert.getByRole('button', { name: 'Retry' }).click();
    await waitForScene(page, 'vid-01');
  });
});

test.describe('graphics context', () => {
  for (const sceneId of ['arch-01', 'pan-01', 'scan-01', 'geo-01']) {
    test(`recovers ${sceneId} after a lost WebGL context`, async ({ page }) => {
      await page.goto(`./#/scene/${sceneId}`);
      await waitForScene(page, sceneId);
      const lost = await page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('.she-viewer-host:not([style*="display: none"]) canvas');
        const gl = canvas?.getContext('webgl2') ?? null;
        const ext = gl?.getExtension('WEBGL_lose_context');
        ext?.loseContext();
        return Boolean(ext);
      });
      expect(lost).toBe(true);
      const alert = page.getByTestId('status-error');
      await expect(alert).toBeVisible();
      await alert.getByRole('button', { name: 'Restore 3D view' }).click();
      await waitForScene(page, sceneId);
      await expect(alert).toBeHidden();
    });
  }
});

test('the diagnostics "Simulate context loss" aid triggers the recovery path', async ({ page }) => {
  await page.goto('./#/scene/arch-01');
  await waitForScene(page, 'arch-01');
  await page.getByRole('button', { name: 'Diagnostics' }).click();
  await page.getByTestId('diagnostics').getByRole('button', { name: 'Simulate context loss' }).click();
  await page.getByTestId('status-error').getByRole('button', { name: 'Restore 3D view' }).click();
  await waitForScene(page, 'arch-01');
});
