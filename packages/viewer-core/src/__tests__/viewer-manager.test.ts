/**
 * @jest-environment jsdom
 */
import type { IViewerAdapter, QualityProfile, SceneDefinition, ViewerAdapterOptions, ViewerType } from '@she/shared-types';
import { emptyMetrics } from '@she/shared-types';
import { ViewerManager, type ViewerManagerState } from '../viewer-manager';

type Deferred = { resolve: () => void; reject: (e: unknown) => void };

class FakeAdapter implements IViewerAdapter {
  static instances: FakeAdapter[] = [];
  calls: string[] = [];
  signals: AbortSignal[] = [];
  pendingLoads: Deferred[] = [];
  autoResolve = true;
  failNext: Error | null = null;
  quality: QualityProfile | null = null;
  disposed = 0;
  p95: number | null = null;
  constructor(
    readonly type: ViewerType,
    readonly options: ViewerAdapterOptions,
  ) {
    FakeAdapter.instances.push(this);
  }
  async initialize(host: HTMLElement) {
    this.calls.push('initialize');
    host.dataset.fake = this.type;
  }
  loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void> {
    this.calls.push(`load:${scene.id}`);
    this.signals.push(signal);
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      return Promise.reject(e);
    }
    if (this.autoResolve) return Promise.resolve();
    return new Promise((resolve, reject) => this.pendingLoads.push({ resolve, reject }));
  }
  getCameraState() {
    return { type: 'local' as const, position: [0, 0, 0] as [number, number, number], target: [0, 0, 1] as [number, number, number] };
  }
  setCameraState() {}
  resetCamera() {
    this.calls.push('reset');
  }
  async focusPOI() {}
  setQuality(p: QualityProfile) {
    this.quality = p;
  }
  resize(w: number, h: number) {
    this.calls.push(`resize:${w}x${h}`);
  }
  pause() {
    this.calls.push('pause');
  }
  resume() {
    this.calls.push('resume');
  }
  getMetrics() {
    return { ...emptyMetrics(this.type), frameTimeP95: this.p95, frameSamples: 120 };
  }
  getControls() {
    return [];
  }
  setControl() {}
  dispose() {
    this.disposed++;
    this.calls.push('dispose');
  }
}

const scene = (id: string, type: ViewerType): SceneDefinition => ({
  schemaVersion: 1,
  id,
  type,
  title: id,
  registration: 'independent-example',
  assets: [{ id: 'a', format: 'glb', url: 'a.glb', licenseId: 'l' }],
  camera: { type: 'local', position: [0, 0, 5], target: [0, 0, 0] },
  hotspots: [],
});

function setup(keepAlive = 1) {
  FakeAdapter.instances = [];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const states: ViewerManagerState[] = [];
  const events: string[] = [];
  let now = 0;
  const factory = (type: ViewerType) => async (o: ViewerAdapterOptions) => new FakeAdapter(type, o);
  const manager = new ViewerManager({
    container,
    factories: { mesh: factory('mesh'), splat: factory('splat'), panorama: factory('panorama'), geospatial: factory('geospatial') },
    resolveUrl: (u) => u,
    onState: (s) => states.push(s),
    onEvent: (e) => events.push(e.type),
    keepAlive,
    qualityIntervalMs: 0,
    now: () => now,
  });
  return { manager, container, states, events, advance: (ms: number) => (now += ms), last: () => states[states.length - 1]! };
}

const byType = (t: ViewerType) => FakeAdapter.instances.filter((a) => a.type === t);

describe('ViewerManager lifecycle', () => {
  it('initialises, loads, resumes and reports loading → ready', async () => {
    const { manager, states, container } = setup();
    await manager.activate(scene('m1', 'mesh'));
    const a = byType('mesh')[0]!;
    expect(a.calls).toEqual(expect.arrayContaining(['initialize', 'load:m1', 'resume']));
    expect(a.quality?.level).toBe('balanced');
    expect(states.map((s) => s.status)).toEqual(['loading', 'ready']);
    expect(container.querySelectorAll('.she-viewer-host')).toHaveLength(1);
    manager.dispose();
  });

  it('reuses the same adapter for scenes of the same type', async () => {
    const { manager } = setup();
    await manager.activate(scene('m1', 'mesh'));
    await manager.activate(scene('m2', 'mesh'));
    expect(byType('mesh')).toHaveLength(1);
    expect(byType('mesh')[0]!.calls.filter((c) => c.startsWith('load'))).toEqual(['load:m1', 'load:m2']);
    manager.dispose();
  });

  it('runs only one viewer at a time and evicts beyond keepAlive', async () => {
    const { manager, container } = setup(1);
    await manager.activate(scene('m1', 'mesh'));
    await manager.activate(scene('s1', 'splat'));
    const mesh = byType('mesh')[0]!;
    expect(mesh.calls).toContain('pause');
    expect(mesh.disposed).toBe(0); // kept warm (keepAlive = 1)
    await manager.activate(scene('p1', 'panorama'));
    expect(mesh.disposed).toBe(1); // least recently used evicted
    expect(byType('splat')[0]!.disposed).toBe(0);
    expect(container.querySelectorAll('.she-viewer-host')).toHaveLength(2);
    const visible = [...container.querySelectorAll<HTMLElement>('.she-viewer-host')].filter((h) => h.style.display !== 'none');
    expect(visible.map((h) => h.dataset.viewer)).toEqual(['panorama']);
    expect(manager.liveViewerTypes().sort()).toEqual(['panorama', 'splat']);
    manager.dispose();
  });

  it('a newer activation wins: the old load is aborted and its late completion is ignored', async () => {
    const { manager, last } = setup();
    await manager.activate(scene('m0', 'mesh'));
    const a = byType('mesh')[0]!;
    a.autoResolve = false;
    const first = manager.activate(scene('m1', 'mesh'));
    await Promise.resolve();
    await Promise.resolve();
    const second = manager.activate(scene('m2', 'mesh'));
    await Promise.resolve();
    await Promise.resolve();
    expect(a.signals[1]!.aborted).toBe(true);
    expect(a.signals[2]!.aborted).toBe(false);
    a.pendingLoads[1]!.resolve(); // m2 completes
    await second;
    a.pendingLoads[0]!.resolve(); // stale m1 completes late
    await first;
    expect(last()).toMatchObject({ status: 'ready', sceneId: 'm2' });
    manager.dispose();
  });

  it('reports errors and retries with reload()', async () => {
    const { manager, last } = setup();
    await manager.activate(scene('m1', 'mesh'));
    const a = byType('mesh')[0]!;
    a.failNext = new Error('404 model.glb');
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await manager.activate(scene('m2', 'mesh'));
    err.mockRestore();
    expect(last()).toMatchObject({ status: 'error', error: '404 model.glb', sceneId: 'm2' });
    await manager.reload();
    expect(last()).toMatchObject({ status: 'ready', sceneId: 'm2' });
    manager.dispose();
  });

  it('reports a missing factory as an error state', async () => {
    const { manager, last } = setup();
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await manager.activate(scene('v1', 'video'));
    err.mockRestore();
    expect(last()).toMatchObject({ status: 'error', viewer: 'video' });
    manager.dispose();
  });

  it('forwards events from the active viewer and drops stale ones', async () => {
    const { manager, events, last } = setup();
    await manager.activate(scene('m1', 'mesh'));
    await manager.activate(scene('s1', 'splat'));
    const mesh = byType('mesh')[0]!;
    const splat = byType('splat')[0]!;
    mesh.options.emit({ type: 'warning', message: 'stale' });
    expect(events).toEqual([]);
    splat.options.emit({ type: 'poi-select', poiId: 'x' });
    expect(events).toEqual(['poi-select']);
    splat.options.emit({ type: 'context-lost' });
    expect(last().status).toBe('context-lost');
    await manager.recover();
    expect(splat.disposed).toBe(1);
    expect(byType('splat')).toHaveLength(2);
    expect(last()).toMatchObject({ status: 'ready', sceneId: 's1' });
    manager.dispose();
  });

  it('propagates manual quality and adapts automatically with cooldown', async () => {
    const { manager, advance, last } = setup();
    await manager.activate(scene('m1', 'mesh'));
    const a = byType('mesh')[0]!;
    manager.setQualityMode('high');
    expect(a.quality?.level).toBe('high');
    expect(last()).toMatchObject({ qualityMode: 'high', qualityLevel: 'high' });
    manager.setQualityMode('auto');
    a.p95 = 45;
    advance(5000);
    manager.evaluateQuality();
    expect(a.quality?.level).toBe('balanced');
    advance(1000);
    manager.evaluateQuality(); // within cooldown
    expect(a.quality?.level).toBe('balanced');
    advance(5000);
    manager.evaluateQuality();
    expect(a.quality?.level).toBe('low');
    manager.dispose();
  });

  it('pauses on hidden tabs and resumes when visible', async () => {
    const { manager } = setup();
    await manager.activate(scene('m1', 'mesh'));
    const a = byType('mesh')[0]!;
    const vis = jest.spyOn(document, 'visibilityState', 'get');
    vis.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(a.calls[a.calls.length - 1]).toBe('pause');
    vis.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(a.calls[a.calls.length - 1]).toBe('resume');
    vis.mockRestore();
    manager.dispose();
  });

  it('disposes everything once, and survives 20 switches without growing', async () => {
    const { manager, container } = setup(1);
    const types: ViewerType[] = ['mesh', 'splat', 'panorama', 'geospatial'];
    for (let i = 0; i < 20; i++) await manager.activate(scene(`s${i}`, types[i % types.length]!));
    expect(manager.liveViewerTypes()).toHaveLength(2);
    expect(container.querySelectorAll('.she-viewer-host')).toHaveLength(2);
    const live = FakeAdapter.instances.filter((x) => x.disposed === 0);
    expect(live).toHaveLength(2);
    manager.dispose();
    manager.dispose();
    expect(FakeAdapter.instances.every((x) => x.disposed === 1)).toBe(true);
    expect(container.querySelectorAll('.she-viewer-host')).toHaveLength(0);
    await manager.activate(scene('late', 'mesh')); // no-op after dispose
    expect(FakeAdapter.instances.every((x) => x.disposed === 1)).toBe(true);
  });
});
