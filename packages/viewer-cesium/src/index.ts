import type { IViewerAdapter, ViewerAdapterOptions } from '@she/shared-types';
import type { CesiumViewerConfig } from './cesium-viewer';

export type { CesiumViewerConfig };

/**
 * CesiumJS reads `window.CESIUM_BASE_URL` (Workers, Assets, Widgets, ThirdParty) when its modules load, so it
 * must be set *before* the engine is imported. This entry stays tiny and imports the engine lazily.
 */
export async function createCesiumViewer(
  options: ViewerAdapterOptions,
  config: CesiumViewerConfig & { baseUrl: string },
): Promise<IViewerAdapter> {
  (globalThis as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL = config.baseUrl;
  const { CesiumViewer } = await import('./cesium-viewer');
  return new CesiumViewer(options, config);
}
