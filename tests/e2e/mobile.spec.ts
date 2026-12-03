import { expect, test } from '@playwright/test';
import { cameraYaw, waitForScene } from './helpers';

test('mobile layout: full-screen viewport with a collapsible bottom sheet and touch look-around', async ({ page }) => {
  await page.goto('./#/scene/pan-01');
  await waitForScene(page, 'pan-01');
  await expect(page.locator('[data-layout="mobile"]')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Scene navigation' })).toHaveCount(0);

  const sheet = page.getByTestId('bottom-sheet');
  const toggle = sheet.getByRole('button', { name: /Show details/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await sheet.getByRole('tab', { name: 'Scenes' }).click();
  await sheet.getByRole('link', { name: /Church Museum — 360° Panorama/ }).click();
  await waitForScene(page, 'pan-02');
  await expect(sheet.getByRole('button', { name: /Show details/ })).toHaveAttribute('aria-expanded', 'false');

  // A drag across the viewport rotates the panorama.
  const before = await cameraYaw(page);
  const box = (await page.getByTestId('viewport').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 150, box.y + box.height / 3, { steps: 8 });
  await page.mouse.up();
  expect(await cameraYaw(page)).not.toBe(before);
});

test('on-device benchmark runs every scene and produces a JSON report', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('./#/scene/geo-01');
  await waitForScene(page, 'geo-01');
  await page.getByRole('button', { name: /Settings/ }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Run device benchmark' }).click();
  const panel = page.getByTestId('device-benchmark');
  await expect(panel.getByRole('button', { name: 'Copy results (JSON)' })).toBeVisible({ timeout: 200_000 });
  const report = JSON.parse(await panel.getByRole('textbox', { name: 'Results' }).inputValue());
  expect(report.tool).toBe('spatial-habitat-explorer/device-benchmark@1');
  expect(report.scenes).toHaveLength(6);
  for (const s of report.scenes) expect(s.status).toBe('ok');
  expect(report.environment.touch).toBe(true);
});
