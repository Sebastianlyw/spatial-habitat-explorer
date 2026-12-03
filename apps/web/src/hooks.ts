import { useCallback, useEffect, useState } from 'react';
import { validateExperienceGraph } from '@she/content';
import type { PointOfInterest, SceneDefinition, ViewerType } from '@she/shared-types';
import { useAppStore, useServices, useStoreApi } from './context';
import { navigateToScene, parseHash } from './routing';

export const VIEWER_LABELS: Record<ViewerType, string> = {
  geospatial: 'Map',
  mesh: 'Mesh',
  splat: 'Splat',
  panorama: 'Panorama',
  video: 'Video',
};

export const VIEWER_ENGINES: Record<ViewerType, string> = {
  geospatial: 'CesiumJS',
  mesh: 'Three.js',
  splat: 'PlayCanvas',
  panorama: 'Three.js',
  video: 'Three.js',
};

export function useActiveScene(): SceneDefinition | null {
  return useAppStore((s) => s.scenes.find((x) => x.id === s.routeSceneId) ?? null);
}

/** Loads the experience, its scenes and licences through the repository (static JSON in the MVP). */
export function useContentLoader(): { retry: () => void } {
  const { repository } = useServices();
  const api = useStoreApi();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    api.getState().set({ contentStatus: 'loading', contentError: null });
    (async () => {
      const experiences = await repository.listExperiences(ctrl.signal);
      const experience = experiences[0]!;
      const [scenes, licenses] = await Promise.all([
        repository.listScenes(experience.id, ctrl.signal),
        repository.listLicenses(ctrl.signal).catch((e) => {
          if (ctrl.signal.aborted) throw e;
          api.getState().notify('Asset licence index could not be loaded.');
          return [];
        }),
      ]);
      const issues = validateExperienceGraph(experience, scenes, licenses.length ? licenses : undefined);
      if (issues.length) console.warn('[content] experience graph issues:\n' + issues.join('\n'));
      api.getState().set({ experience, scenes, licenses, contentStatus: 'ready' });
    })().catch((e: unknown) => {
      if (ctrl.signal.aborted) return;
      api.getState().set({ contentStatus: 'error', contentError: e instanceof Error ? e.message : String(e) });
    });
    return () => ctrl.abort();
  }, [repository, api, attempt]);

  return { retry: useCallback(() => setAttempt((a) => a + 1), []) };
}

/** Keeps the store in sync with the URL hash; redirects an empty hash to the start scene. */
export function useHashRoute(): void {
  const api = useStoreApi();
  const experience = useAppStore((s) => s.experience);

  useEffect(() => {
    const sync = () => {
      const { sceneId } = parseHash(window.location.hash);
      const st = api.getState();
      if (!sceneId) {
        if (st.experience) navigateToScene(st.experience.startSceneId, { replace: true });
        return;
      }
      if (st.routeSceneId !== sceneId) api.getState().set({ routeSceneId: sceneId, selectedPoiId: null, selectedObject: null });
    };
    // Listen first: the redirect in sync() dispatches a synthetic hashchange synchronously.
    window.addEventListener('hashchange', sync);
    sync();
    return () => window.removeEventListener('hashchange', sync);
  }, [api, experience]);
}

export function useSceneActions() {
  const api = useStoreApi();

  const goToScene = useCallback((sceneId: string) => {
    navigateToScene(sceneId);
  }, []);

  /** Unified POI activation for canvas hotspots and the accessible hotspot list. */
  const activatePoi = useCallback(
    (poi: PointOfInterest) => {
      const st = api.getState();
      st.set({ selectedPoiId: poi.id });
      if (poi.action.type === 'navigate') {
        st.manager?.prepareNavigation(poi);
        navigateToScene(poi.action.targetSceneId);
      } else {
        void st.manager?.focusPOI(poi);
      }
    },
    [api],
  );

  const focusPoi = useCallback(
    (poi: PointOfInterest) => {
      const st = api.getState();
      st.set({ selectedPoiId: poi.id });
      void st.manager?.focusPOI(poi);
    },
    [api],
  );

  return { goToScene, activatePoi, focusPoi };
}

export function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const on = () => setMatches(mql.matches);
    on();
    mql.addEventListener?.('change', on);
    return () => mql.removeEventListener?.('change', on);
  }, [query]);
  return matches;
}
