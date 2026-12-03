import { render } from '@testing-library/react';
import type { ContentRepository } from '@she/content';
import { parseScene } from '@she/content';
import type { Experience, LicenseRecord, PerformanceMetrics, PointOfInterest, QualityMode, SceneDefinition, ViewerControl, ViewerType } from '@she/shared-types';
import { emptyMetrics } from '@she/shared-types';
import type { ViewerManagerState } from '@she/viewer-core';
import { App } from '../App';
import type { AppServices, SceneManager, SceneManagerInit } from '../services';
import { createAppStore } from '../store';

export const experience: Experience = {
  schemaVersion: 1,
  id: 'tour',
  title: 'Tour',
  disclaimer: 'Independent examples, not a registered digital twin.',
  startSceneId: 'geo-01',
  sceneIds: ['geo-01', 'arch-01', 'pan-01'],
};

export const scenes: SceneDefinition[] = [
  parseScene({
    schemaVersion: 1,
    id: 'geo-01',
    type: 'geospatial',
    title: 'City overview',
    registration: 'georeferenced',
    assets: [{ id: 't', format: '3dtiles', url: 't/tileset.json', licenseId: 'lic-a' }],
    camera: { type: 'geographic', longitude: 174, latitude: -36, height: 500, heading: 0, pitch: -30, roll: 0 },
    hotspots: [
      { id: 'geo-museum', label: 'Museum', description: 'Go to the museum', anchor: { type: 'geographic', longitude: 174, latitude: -36, height: 0 }, action: { type: 'navigate', targetSceneId: 'arch-01' } },
      { id: 'geo-tower', label: 'Tower', anchor: { type: 'geographic', longitude: 174.01, latitude: -36, height: 0 }, action: { type: 'focus' } },
    ],
  }),
  parseScene({
    schemaVersion: 1,
    id: 'arch-01',
    type: 'mesh',
    title: 'Museum building',
    assets: [{ id: 'm', format: 'glb', url: 'm.glb', licenseId: 'lic-a', sizeBytes: 2048 }],
    camera: { type: 'local', position: [10, 10, 10], target: [0, 0, 0] },
    hotspots: [{ id: 'arch-pano', label: 'Gallery', anchor: { type: 'local', position: [0, 1, 0] }, action: { type: 'navigate', targetSceneId: 'pan-01', keepOrientation: true } }],
  }),
  parseScene({
    schemaVersion: 1,
    id: 'pan-01',
    type: 'panorama',
    title: 'Gallery 360',
    assets: [{ id: 'p', format: 'jpg', url: 'p.jpg', licenseId: 'lic-a' }],
    camera: { type: 'spherical', yaw: 0, pitch: 0, fov: 75 },
    hotspots: [{ id: 'pan-back', label: 'Back to map', anchor: { type: 'spherical', yaw: 10, pitch: 0 }, action: { type: 'navigate', targetSceneId: 'geo-01' } }],
  }),
];

export const licenses: LicenseRecord[] = [
  {
    id: 'lic-a',
    title: 'Asset A',
    kind: 'mesh',
    author: 'Someone',
    sourceUrl: 'https://example.org/a',
    license: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'Asset A by Someone, CC BY 4.0',
    downloadedAt: '2026-12-03',
    modifications: [],
    files: [],
  },
];

export class FakeRepository implements ContentRepository {
  failExperiences = 0;
  calls = 0;
  async listExperiences() {
    this.calls++;
    if (this.failExperiences > 0) {
      this.failExperiences--;
      throw new Error('Failed to load experiences.json (HTTP 503)');
    }
    return [experience];
  }
  async listScenes() {
    return scenes;
  }
  async getScene(id: string) {
    const s = scenes.find((x) => x.id === id);
    if (!s) throw new Error('not found');
    return s;
  }
  async listLicenses() {
    return licenses;
  }
}

export class FakeManager implements SceneManager {
  activated: string[] = [];
  qualityModes: QualityMode[] = [];
  focused: string[] = [];
  prepared: string[] = [];
  reloads = 0;
  recovers = 0;
  resets = 0;
  disposed = false;
  metrics: PerformanceMetrics = emptyMetrics('geospatial');
  controls: ViewerControl[] = [{ kind: 'toggle', id: 'measure', label: 'Measure distance', value: false }];
  controlCalls: [string, unknown][] = [];
  autoReady = true;
  private state: ViewerManagerState = {
    status: 'idle',
    sceneId: null,
    viewer: null,
    progress: null,
    error: null,
    qualityMode: 'auto',
    qualityLevel: 'balanced',
    generation: 0,
  };
  constructor(readonly init: SceneManagerInit) {}
  emitState(patch: Partial<ViewerManagerState>) {
    this.state = { ...this.state, ...patch };
    this.init.onState(this.state);
  }
  async activate(scene: SceneDefinition) {
    this.activated.push(scene.id);
    this.emitState({ status: 'loading', sceneId: scene.id, viewer: scene.type, progress: 0, error: null, generation: this.state.generation + 1 });
    if (this.autoReady) this.emitState({ status: 'ready', progress: 1 });
  }
  async reload() {
    this.reloads++;
    this.emitState({ status: 'ready', error: null });
  }
  async recover() {
    this.recovers++;
    this.emitState({ status: 'ready', error: null });
  }
  resetCamera() {
    this.resets++;
  }
  async focusPOI(poi: PointOfInterest) {
    this.focused.push(poi.id);
  }
  prepareNavigation(poi: PointOfInterest) {
    this.prepared.push(poi.id);
  }
  prefetch() {}
  setQualityMode(mode: QualityMode) {
    this.qualityModes.push(mode);
    this.emitState({ qualityMode: mode, qualityLevel: mode === 'auto' ? 'balanced' : mode });
  }
  getControls() {
    return this.controls;
  }
  setControl(id: string, value: unknown) {
    this.controlCalls.push([id, value]);
  }
  getMetrics() {
    return this.metrics;
  }
  liveViewerTypes(): ViewerType[] {
    return this.state.viewer ? [this.state.viewer] : [];
  }
  dispose() {
    this.disposed = true;
  }
}

export function renderApp(opts: { webgl?: boolean; repository?: FakeRepository } = {}) {
  const repository = opts.repository ?? new FakeRepository();
  const managers: FakeManager[] = [];
  const services: AppServices = {
    repository,
    webglSupport: () => (opts.webgl === false ? { supported: false, reason: 'WebGL 2 is not available.' } : { supported: true }),
    createSceneManager: (init) => {
      const m = new FakeManager(init);
      managers.push(m);
      return m;
    },
  };
  const store = createAppStore();
  const utils = render(<App services={services} store={store} />);
  return { ...utils, store, repository, managers, manager: () => managers[managers.length - 1]! };
}
