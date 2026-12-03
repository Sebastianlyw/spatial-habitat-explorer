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
