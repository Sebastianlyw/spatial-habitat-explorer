import { expect, type Page } from '@playwright/test';

export type ManagerState = { status: string; sceneId: string | null; viewer: string | null; error: string | null; qualityLevel: string };

/** Read-only diagnostics hook exposed by default-services.ts. */
export async function managerState(page: Page): Promise<ManagerState | null> {
  return page.evaluate(() => {
    const m = (window as unknown as { __sheManager?: { getState(): ManagerState } }).__sheManager;
    return m ? m.getState() : null;
  });
}

/** Wait until the orchestrator reports the given scene as ready (fails fast on a load error). */
export async function waitForScene(page: Page, sceneId: string, timeout = 60_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await managerState(page);
        if (s?.status === 'error' && s.sceneId === sceneId) throw new Error(`Scene ${sceneId} failed: ${s.error}`);
        return s?.status === 'ready' && s.sceneId === sceneId;
      },
      { timeout, intervals: [250, 500, 1000] },
    )
    .toBe(true);
}

export async function cameraYaw(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __sheManager: { getActiveAdapter(): { getCameraState(): { yaw: number } } } }).__sheManager.getActiveAdapter().getCameraState().yaw,
  );
}
