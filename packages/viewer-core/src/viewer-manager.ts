import type {
  IViewerAdapter,
  PerformanceMetrics,
  PointOfInterest,
  QualityLevel,
  QualityMode,
  SceneDefinition,
  ViewerAdapterOptions,
  ViewerEvent,
  ViewerFactories,
  ViewerType,
} from '@she/shared-types';
import { emptyMetrics } from '@she/shared-types';
import { QualityController, profileFor } from '@she/performance-monitor';
import { isAbortError } from './lifecycle';

export type ViewerStatus = 'idle' | 'loading' | 'ready' | 'error' | 'context-lost';

export interface ViewerManagerState {
  status: ViewerStatus;
  sceneId: string | null;
  viewer: ViewerType | null;
  progress: number | null;
  error: string | null;
  qualityMode: QualityMode;
  qualityLevel: QualityLevel;
  /** Monotonic counter of activations — useful for diagnostics and tests. */
  generation: number;
}

export interface ViewerManagerOptions {
  container: HTMLElement;
  factories: ViewerFactories;
  resolveUrl: ViewerAdapterOptions['resolveUrl'];
  reducedMotion?: () => boolean;
  onState?: (state: ViewerManagerState) => void;
  onEvent?: (event: ViewerEvent, viewer: ViewerType) => void;
  /** Paused adapters kept warm besides the active one (fast switching). Others are disposed. Default 1. */
  keepAlive?: number;
  /** Auto-quality evaluation interval (ms). Default 1000. 0 disables the timer (tests drive it manually). */
  qualityIntervalMs?: number;
  now?: () => number;
  document?: Document;
}

interface Slot {
  type: ViewerType;
  adapter: IViewerAdapter;
  host: HTMLElement;
  lastUsed: number;
}

/**
 * Scene orchestrator. Owns the adapter instances and their host elements and guarantees that:
 *  - only one adapter renders at a time (the others are paused or disposed);
 *  - a newer activation always wins: older loads are aborted (AbortController) and their late results or
 *    events are dropped (generation id);
 *  - resources are released deterministically (dispose is idempotent).
 */
export class ViewerManager {
  private readonly slots = new Map<ViewerType, Slot>();
  private readonly pending = new Map<ViewerType, Promise<Slot>>();
  private active: Slot | null = null;
  private currentScene: SceneDefinition | null = null;
  private generation = 0;
  private abort: AbortController | null = null;
  private readonly quality = new QualityController();
  private readonly resizeObserver: ResizeObserver | null;
  private qualityTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  private state: ViewerManagerState;
  private readonly now: () => number;
  private readonly doc: Document;
  private hidden = false;
  /** Monotonic use counter for LRU eviction (deterministic, unlike timestamps). */
  private useCounter = 0;

  constructor(private readonly opts: ViewerManagerOptions) {
    this.now = opts.now ?? (() => performance.now());
    this.doc = opts.document ?? document;
    this.state = {
      status: 'idle',
      sceneId: null,
      viewer: null,
      progress: null,
      error: null,
      qualityMode: this.quality.getMode(),
      qualityLevel: this.quality.getLevel(),
      generation: 0,
    };
    this.resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const r = entries[0]?.contentRect;
            if (r) this.resizeActive(r.width, r.height);
          })
        : null;
    this.resizeObserver?.observe(opts.container);
    this.doc.addEventListener('visibilitychange', this.onVisibility);
    const interval = opts.qualityIntervalMs ?? 1000;
    if (interval > 0) this.qualityTimer = setInterval(() => this.evaluateQuality(), interval);
  }

  getState(): ViewerManagerState {
    return this.state;
  }

  private setState(patch: Partial<ViewerManagerState>): void {
    this.state = { ...this.state, ...patch };
    this.opts.onState?.(this.state);
  }

  getActiveAdapter(): IViewerAdapter | null {
    return this.active?.adapter ?? null;
  }

  getCurrentScene(): SceneDefinition | null {
    return this.currentScene;
  }

  /** Types that currently hold a live adapter instance (active or warm). */
  liveViewerTypes(): ViewerType[] {
    return [...this.slots.keys()];
  }

  async activate(scene: SceneDefinition): Promise<void> {
    if (this.disposed) return;
    const gen = ++this.generation;
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    this.currentScene = scene;
    this.setState({ status: 'loading', sceneId: scene.id, viewer: scene.type, progress: 0, error: null, generation: gen });

    const stale = () => gen !== this.generation || this.disposed;
    try {
      // Pause the previous viewer immediately so only one render loop runs.
      if (this.active && this.active.type !== scene.type) this.active.adapter.pause();
      const slot = await this.ensureSlot(scene.type);
      if (stale()) return;
      this.show(slot);
      this.active = slot;
      slot.lastUsed = ++this.useCounter;
      const rect = this.opts.container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) slot.adapter.resize(rect.width, rect.height);
      slot.adapter.setQuality(this.quality.getProfile());
      await slot.adapter.loadScene(scene, controller.signal);
      if (stale()) return;
      if (!this.hidden) slot.adapter.resume();
      this.setState({ status: 'ready', progress: 1 });
      this.evict();
    } catch (e) {
      if (stale() || isAbortError(e)) return;
      console.error(`[viewer-manager] failed to load scene "${scene.id}"`, e);
      this.setState({ status: 'error', error: describeError(e), progress: null });
    }
  }

  /** Retry the current scene (after an error). */
  reload(): Promise<void> {
    return this.currentScene ? this.activate(this.currentScene) : Promise.resolve();
  }

  /** Recover from a lost WebGL context: dispose and recreate the active adapter, then reload. */
  async recover(): Promise<void> {
    const scene = this.currentScene;
    if (!scene) return;
    this.disposeSlot(scene.type);
    await this.activate(scene);
  }

  resetCamera(): void {
    this.active?.adapter.resetCamera();
  }

  async focusPOI(poi: PointOfInterest): Promise<void> {
    await this.active?.adapter.focusPOI(poi);
  }

  getControls() {
    return this.active?.adapter.getControls() ?? [];
  }

  setControl(id: string, value: number | boolean | string | null): void {
    this.active?.adapter.setControl(id, value);
  }

  prefetch(scene: SceneDefinition): void {
    const slot = this.slots.get(scene.type);
    slot?.adapter.prefetch?.(scene);
  }

  setQualityMode(mode: QualityMode): void {
    const level = this.quality.setMode(mode, this.now());
    for (const s of this.slots.values()) s.adapter.setQuality(profileFor(level));
    this.setState({ qualityMode: mode, qualityLevel: level });
  }

  /** Auto quality tick: sliding-window p95 with hysteresis + cooldown (see QualityController). */
  evaluateQuality(): void {
    if (!this.active || this.state.status !== 'ready' || this.hidden) return;
    const m = this.active.adapter.getMetrics();
    const d = this.quality.evaluate(m.frameTimeP95, m.frameSamples, this.now());
    if (d.changed) {
      this.active.adapter.setQuality(profileFor(d.level));
      this.setState({ qualityLevel: d.level });
    }
  }

  getMetrics(): PerformanceMetrics {
    if (!this.active) return emptyMetrics(null);
    try {
      return this.active.adapter.getMetrics();
    } catch {
      return emptyMetrics(this.active.type);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort?.abort();
    if (this.qualityTimer) clearInterval(this.qualityTimer);
    this.resizeObserver?.disconnect();
    this.doc.removeEventListener('visibilitychange', this.onVisibility);
    for (const type of [...this.slots.keys()]) this.disposeSlot(type);
    this.active = null;
  }

  // ---------------------------------------------------------------- internals

  private async ensureSlot(type: ViewerType): Promise<Slot> {
    const existing = this.slots.get(type);
    if (existing) return existing;
    const inflight = this.pending.get(type);
    if (inflight) return inflight;
    const factory = this.opts.factories[type];
    if (!factory) throw new Error(`No viewer registered for "${type}"`);
    const p = (async () => {
      const host = this.doc.createElement('div');
      host.className = 'she-viewer-host';
      host.dataset.viewer = type;
      Object.assign(host.style, { position: 'absolute', inset: '0', display: 'none' });
      this.opts.container.appendChild(host);
      let adapter: IViewerAdapter | null = null;
      try {
        adapter = await factory({
          emit: (event) => this.onAdapterEvent(type, event),
          reducedMotion: this.opts.reducedMotion ?? (() => false),
          resolveUrl: this.opts.resolveUrl,
        });
        await adapter.initialize(host);
      } catch (e) {
        adapter?.dispose();
        host.remove();
        throw e;
      }
      const slot: Slot = { type, adapter, host, lastUsed: ++this.useCounter };
      if (this.disposed) {
        adapter.dispose();
        host.remove();
        throw Object.assign(new Error('disposed'), { name: 'AbortError' });
      }
      this.slots.set(type, slot);
      return slot;
    })();
    this.pending.set(type, p);
    try {
      return await p;
    } finally {
      this.pending.delete(type);
    }
  }

  private show(slot: Slot): void {
    for (const s of this.slots.values()) {
      const visible = s === slot;
      s.host.style.display = visible ? 'block' : 'none';
      s.host.setAttribute('aria-hidden', visible ? 'false' : 'true');
      if (!visible) s.adapter.pause();
    }
  }

  private evict(): void {
    const keep = this.opts.keepAlive ?? 1;
    const others = [...this.slots.values()].filter((s) => s !== this.active).sort((a, b) => b.lastUsed - a.lastUsed);
    for (const s of others.slice(keep)) this.disposeSlot(s.type);
  }

  private disposeSlot(type: ViewerType): void {
    const slot = this.slots.get(type);
    if (!slot) return;
    this.slots.delete(type);
    if (this.active === slot) this.active = null;
    try {
      slot.adapter.dispose();
    } catch (e) {
      console.warn(`[viewer-manager] dispose failed for ${type}`, e);
    }
    slot.host.remove();
  }

  private onAdapterEvent(type: ViewerType, event: ViewerEvent): void {
    // Drop events from viewers that are no longer active (stale callbacks).
    if (this.disposed || this.active?.type !== type && !(this.state.status === 'loading' && this.state.viewer === type)) return;
    if (event.type === 'progress' && this.state.status === 'loading') {
      this.setState({ progress: event.progress });
    } else if (event.type === 'context-lost') {
      this.setState({ status: 'context-lost', error: 'The graphics context was lost (GPU reset or too many WebGL contexts).' });
    } else if (event.type === 'context-restored' && this.state.status === 'context-lost') {
      void this.recover();
    }
    this.opts.onEvent?.(event, type);
  }

  private resizeActive(w: number, h: number): void {
    if (w > 0 && h > 0) this.active?.adapter.resize(w, h);
  }

  private onVisibility = () => {
    this.hidden = this.doc.visibilityState === 'hidden';
    if (!this.active) return;
    if (this.hidden) this.active.adapter.pause();
    else if (this.state.status === 'ready') this.active.adapter.resume();
  };
}

export function describeError(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  return 'Unknown error';
}
