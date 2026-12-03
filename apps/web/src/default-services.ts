import { StaticContentRepository, deployBaseUrl, resolveAssetUrl } from '@she/content';
import { ViewerManager, detectWebGL2 } from '@she/viewer-core';
import type { ViewerFactories } from '@she/shared-types';
import type { AppServices, SceneManager } from './services';

/**
 * Production wiring: static JSON content + the real orchestrator. Engines are dynamically imported the first
 * time a viewer type is needed, so the initial bundle only contains the shell.
 */
export function createDefaultServices(): AppServices {
  const base = deployBaseUrl(import.meta.env.BASE_URL, window.location);
  const repository = new StaticContentRepository({ contentBaseUrl: new URL('content/', base).href });
  const ionToken = import.meta.env.VITE_CESIUM_ION_TOKEN || undefined;

  const factories: ViewerFactories = {
    geospatial: async (o) => (await import('@she/viewer-cesium')).createCesiumViewer(o, { baseUrl: new URL('cesium/', base).href, ionToken }),
    mesh: async (o) => (await import('@she/viewer-three')).createMeshViewer(o),
    panorama: async (o) => (await import('@she/viewer-three')).createPanoramaViewer(o),
    video: async (o) => (await import('@she/viewer-three')).createVideoViewer(o),
    splat: async (o) => (await import('@she/viewer-playcanvas')).createSplatViewer(o),
  };

  return {
    repository,
    webglSupport: () => detectWebGL2(),
    createSceneManager: (init) => {
      const manager = new ViewerManager({
        container: init.container,
        factories,
        reducedMotion: init.reducedMotion,
        resolveUrl: (url, scene) => resolveAssetUrl(url, scene, base),
        onState: init.onState,
        onEvent: init.onEvent,
        keepAlive: 1,
      });
      const adapter: SceneManager = {
        activate: (s) => manager.activate(s),
        reload: () => manager.reload(),
        recover: () => manager.recover(),
        resetCamera: () => manager.resetCamera(),
        focusPOI: (p) => manager.focusPOI(p),
        prepareNavigation: (p) => manager.getActiveAdapter()?.beforeNavigate?.(p),
        prefetch: (s) => manager.prefetch(s),
        setQualityMode: (m) => manager.setQualityMode(m),
        getControls: () => manager.getControls(),
        setControl: (id, v) => manager.setControl(id, v),
        getMetrics: () => manager.getMetrics(),
        liveViewerTypes: () => manager.liveViewerTypes(),
        dispose: () => manager.dispose(),
      };
      // Debug / e2e hook (read-only diagnostics).
      (window as unknown as { __sheManager?: ViewerManager }).__sheManager = manager;
      return adapter;
    },
  };
}
