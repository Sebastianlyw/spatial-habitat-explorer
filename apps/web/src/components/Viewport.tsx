import { useEffect, useMemo, useRef } from 'react';
import type { ViewerEvent } from '@she/shared-types';
import { useAppStore, useServices, useStoreApi } from '../context';
import { useActiveScene, useSceneActions } from '../hooks';
import { StatusOverlay } from './StatusOverlay';

/**
 * Hosts the engine canvases. Creates the scene orchestrator once and forwards route changes to it.
 * The canvas is never the only way to act: every hotspot is also reachable from the hotspot list.
 */
export function Viewport() {
  const services = useServices();
  const api = useStoreApi();
  const containerRef = useRef<HTMLDivElement>(null);
  const scene = useActiveScene();
  const scenes = useAppStore((s) => s.scenes);
  const manager = useAppStore((s) => s.manager);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const { activatePoi } = useSceneActions();
  const webgl = useMemo(() => services.webglSupport(), [services]);
  const activateRef = useRef(activatePoi);
  activateRef.current = activatePoi;
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;

  useEffect(() => {
    if (!webgl.supported || !containerRef.current) return;
    const m = services.createSceneManager({
      container: containerRef.current,
      reducedMotion: () => reducedRef.current,
      onState: (s) =>
        api.getState().set({
          viewerStatus: s.status,
          viewerProgress: s.progress,
          viewerError: s.error,
          viewerType: s.viewer,
          loadedSceneId: s.status === 'ready' ? s.sceneId : api.getState().loadedSceneId,
          qualityMode: s.qualityMode,
          qualityLevel: s.qualityLevel,
        }),
      onEvent: (e: ViewerEvent) => {
        const st = api.getState();
        switch (e.type) {
          case 'poi-activate':
            activateRef.current(e.poi);
            break;
          case 'poi-select':
            st.set({ selectedPoiId: e.poiId });
            break;
          case 'object-select':
            st.set({ selectedObject: e.name ? { name: e.name, details: e.details } : null });
            break;
          case 'controls-changed':
            st.set({ controlsVersion: st.controlsVersion + 1 });
            break;
          case 'warning':
            st.notify(e.message);
            break;
          default:
            break;
        }
      },
    });
    m.setQualityMode(api.getState().qualityMode);
    api.getState().set({ manager: m });
    return () => {
      m.dispose();
      api.getState().set({ manager: null });
    };
  }, [services, api, webgl.supported]);

  // Route → orchestrator. Newer activations cancel older ones inside the manager (abort + generation id).
  useEffect(() => {
    if (!manager || !scene) return;
    let cancelled = false;
    void manager.activate(scene).then(() => {
      if (cancelled) return;
      // PAN-03: warm the caches of adjacent nodes the viewer can reuse.
      for (const h of scene.hotspots) {
        if (h.action.type !== 'navigate') continue;
        const target = scenes.find((s) => s.id === (h.action as { targetSceneId: string }).targetSceneId);
        if (target && target.type === scene.type) manager.prefetch(target);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [manager, scene, scenes]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-900" data-testid="viewport">
      <div ref={containerRef} className="absolute inset-0" />
      {!webgl.supported && (
        <div role="alert" className="absolute inset-0 flex items-center justify-center p-6 text-center">
          <div className="max-w-md rounded-xl bg-slate-800/90 p-5">
            <h2 className="mb-2 text-lg font-semibold">3D view unavailable</h2>
            <p className="text-sm text-slate-300">
              {webgl.reason ?? 'WebGL 2 is not supported.'} You can still browse scenes, hotspots and asset details from the lists.
            </p>
          </div>
        </div>
      )}
      {webgl.supported && <StatusOverlay />}
    </div>
  );
}
