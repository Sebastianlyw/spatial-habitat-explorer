import type { IViewerAdapter, ViewerAdapterOptions } from '@she/shared-types';
import type { CesiumViewerConfig } from './cesium-viewer';

export type { CesiumViewerConfig };

/**
 * CesiumJS 1.148 tests `value instanceof OffscreenCanvas` without a typeof guard (material uniforms, texture
 * atlas). In browsers without OffscreenCanvas (Safari < 16.4, Playwright WebKit on Windows) that throws a
 * ReferenceError and the globe never renders. This installs an inert placeholder: nothing is an instance of it
 * and constructing it throws, so guarded feature detection elsewhere (PlayCanvas uses try/catch) still reports
 * "unsupported".
 */
export function ensureOffscreenCanvasGlobal(target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): boolean {
  if (typeof target.OffscreenCanvas !== 'undefined') return false;
  class OffscreenCanvasUnsupported {
    constructor() {
      throw new TypeError('OffscreenCanvas is not supported in this browser');
    }
    static [Symbol.hasInstance](): boolean {
      return false;
    }
  }
  Object.defineProperty(target, 'OffscreenCanvas', { value: OffscreenCanvasUnsupported, configurable: true, writable: true });
  return true;
}

/**
 * CesiumJS reads `window.CESIUM_BASE_URL` (Workers, Assets, Widgets, ThirdParty) when its modules load, so it
 * must be set *before* the engine is imported. This entry stays tiny and imports the engine lazily.
 */
export async function createCesiumViewer(
  options: ViewerAdapterOptions,
  config: CesiumViewerConfig & { baseUrl: string },
): Promise<IViewerAdapter> {
  (globalThis as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL = config.baseUrl;
  ensureOffscreenCanvasGlobal();
  const { CesiumViewer } = await import('./cesium-viewer');
  return new CesiumViewer(options, config);
}
