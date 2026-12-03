import type { ContentRepository } from '@she/content';
import type { PerformanceMetrics, PointOfInterest, QualityMode, SceneDefinition, ViewerControl, ViewerEvent, ViewerType } from '@she/shared-types';
import type { ViewerManagerState } from '@she/viewer-core';

/** The subset of the orchestrator the UI talks to (lets tests inject a fake). */
export interface SceneManager {
  activate(scene: SceneDefinition): Promise<void>;
  reload(): Promise<void>;
  recover(): Promise<void>;
  resetCamera(): void;
  focusPOI(poi: PointOfInterest): Promise<void>;
  prepareNavigation(poi: PointOfInterest): void;
  prefetch(scene: SceneDefinition): void;
  setQualityMode(mode: QualityMode): void;
  getControls(): ViewerControl[];
  setControl(id: string, value: number | boolean | string | null): void;
  getMetrics(): PerformanceMetrics;
  liveViewerTypes(): ViewerType[];
  dispose(): void;
}

export interface SceneManagerInit {
  container: HTMLElement;
  reducedMotion: () => boolean;
  onState: (state: ViewerManagerState) => void;
  onEvent: (event: ViewerEvent, viewer: ViewerType) => void;
}

export interface AppServices {
  repository: ContentRepository;
  createSceneManager: (init: SceneManagerInit) => SceneManager;
  /** Whether the 3D canvas can be used at all (WebGL 2). Navigation and lists work regardless. */
  webglSupport: () => { supported: boolean; reason?: string };
}
