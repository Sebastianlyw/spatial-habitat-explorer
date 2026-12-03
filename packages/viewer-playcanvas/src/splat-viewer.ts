import * as pc from 'playcanvas';
import type {
  CameraState,
  IViewerAdapter,
  LocalCameraState,
  PerformanceMetrics,
  PointOfInterest,
  QualityProfile,
  SceneAsset,
  SceneDefinition,
  ViewerAdapterOptions,
  ViewerControl,
  Vec3,
} from '@she/shared-types';
import { emptyMetrics } from '@she/shared-types';
import { FrameStats, pixelRatioFor, QUALITY_PROFILES } from '@she/performance-monitor';
import { abortError, clamp, DisposableBag, HotspotLayer, watchContextLoss } from '@she/viewer-core';

interface SplatOptions {
  /** Euler rotation (degrees) applied to the splat — most 3DGS captures are Y-down. */
  rotation?: Vec3;
  /** Height of the walkable floor proxy plane in scene units (GS-05). */
  floorY?: number;
  /** Optional bounds for the orbit target. */
  bounds?: { min: Vec3; max: Vec3 };
}

type NavMode = 'orbit' | 'fly';

/**
 * Gaussian splat viewer (PlayCanvas engine). Loads SOG / PLY via the `gsplat` asset type, shows byte-level load
 * progress, picks an asset variant that fits the Gaussian budget of the quality profile, and offers orbit and
 * free-fly navigation with a floor proxy plane for click-to-move and simple collision.
 */
export class SplatViewer implements IViewerAdapter {
  readonly type = 'splat' as const;
  private app!: pc.Application;
  private canvas!: HTMLCanvasElement;
  private host!: HTMLElement;
  private cameraEntity!: pc.Entity;
  private splatEntity: pc.Entity | null = null;
  private asset: pc.Asset | null = null;
  private assetUrl: string | null = null;
  private readonly bag = new DisposableBag();
  private readonly stats = new FrameStats(120);
  private hotspots!: HotspotLayer;
  private profile: QualityProfile = QUALITY_PROFILES.balanced;
  private scene: SceneDefinition | null = null;
  private running = false;
  private disposed = false;
  private loadProgress: number | null = null;
  private gaussians: number | null = null;
  private assetBytes: number | null = null;
  private variant: 'primary' | 'low-quality' = 'primary';
  private swapController: AbortController | null = null;
  private opts: SplatOptions = {};
  // Navigation state: camera position + yaw/pitch (degrees) + orbit distance; target = pos + forward·distance.
  private readonly position = new pc.Vec3();
  private yaw = 0;
  private pitch = 0;
  private distance = 4;
  private mode: NavMode = 'orbit';
  private readonly keys = new Set<string>();
  private drag: { x: number; y: number; button: number; shift: boolean; moved: number } | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch: number | null = null;
  private tween: { from: LocalCameraState; to: LocalCameraState; t: number } | null = null;
  private lastTap = 0;

  constructor(private readonly options: ViewerAdapterOptions) {}

  async initialize(host: HTMLElement): Promise<void> {
    this.host = host;
    host.tabIndex = 0;
    host.style.touchAction = 'none';
    host.setAttribute(
      'aria-label',
      'Gaussian splat view. Drag to orbit, right-drag or shift-drag to pan, scroll to zoom, WASD to move, double-click the floor to walk there.',
    );
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'she-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    host.appendChild(this.canvas);
    const app = new pc.Application(this.canvas, {
      graphicsDeviceOptions: { antialias: false, alpha: false, powerPreference: 'high-performance' },
    });
    this.app = app;
    app.setCanvasFillMode(pc.FILLMODE_NONE);
    app.setCanvasResolution(pc.RESOLUTION_AUTO);
    app.autoRender = true;

    this.cameraEntity = new pc.Entity('camera');
    this.cameraEntity.addComponent('camera', {
      clearColor: new pc.Color(0.06, 0.07, 0.09),
      fov: 60,
      nearClip: 0.05,
      farClip: 500,
      toneMapping: pc.TONEMAP_LINEAR,
    });
    app.root.addChild(this.cameraEntity);

    const onUpdate = (dt: number) => this.update(dt);
    app.on('update', onUpdate);
    this.hotspots = new HotspotLayer(host, (poi) => this.activatePoi(poi));
    this.bag.add(() => this.hotspots.dispose());
    this.bag.add(watchContextLoss(this.canvas, () => this.options.emit({ type: 'context-lost' }), () => this.options.emit({ type: 'context-restored' })));
    this.bindInput();
    app.start();
    app.autoRender = false; // paused until resume()
    app.timeScale = 0;
  }

  // ---------------------------------------------------------------- loading

  private pickVariant(scene: SceneDefinition): SceneAsset {
    const primary = scene.assets.find((a) => (a.role ?? 'primary') === 'primary');
    const low = scene.assets.find((a) => a.role === 'low-quality');
    const count = Number((scene.options as { gaussianCount?: number } | undefined)?.gaussianCount ?? 0);
    const useLow = !!low && count > 0 && count > this.profile.splatBudget;
    this.variant = useLow ? 'low-quality' : 'primary';
    const asset = useLow ? low : (primary ?? low);
    if (!asset) throw new Error(`Splat scene "${scene.id}" has no SOG/PLY asset`);
    return asset;
  }

  async loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void> {
    this.swapController?.abort();
    this.opts = (scene.options ?? {}) as SplatOptions;
    const assetDef = this.pickVariant(scene);
    await this.loadAsset(scene, assetDef, signal);
    this.scene = scene;
    this.hotspots.setHotspots(scene.hotspots);
    this.setCameraState(scene.camera);
    this.options.emit({ type: 'controls-changed' });
  }

  private async loadAsset(scene: SceneDefinition, def: SceneAsset, signal: AbortSignal): Promise<void> {
    const url = this.options.resolveUrl(def.url, scene);
    this.loadProgress = 0;
    this.options.emit({ type: 'progress', progress: 0 });
    const asset = new pc.Asset(`splat-${def.id}`, 'gsplat', { url, filename: url.split('/').pop() });
    let lastEmit = 0;
    asset.on('progress', (received: number, total: number) => {
      if (!total) return;
      const p = received / total;
      this.assetBytes = total;
      if (p - lastEmit >= 0.02 || p >= 1) {
        lastEmit = p;
        this.loadProgress = p * 0.95;
        this.options.emit({ type: 'progress', progress: this.loadProgress });
      }
    });
    this.app.assets.add(asset);
    try {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(abortError());
        signal.addEventListener('abort', onAbort, { once: true });
        asset.once('load', () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        });
        asset.once('error', (err: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(new Error(`Gaussian splat failed to load: ${String(err)}`));
        });
        this.app.assets.load(asset);
      });
    } catch (e) {
      // Release the (possibly still loading) asset; a late 'load' then unloads itself.
      asset.once('load', () => this.releaseAsset(asset));
      this.releaseAsset(asset);
      throw e;
    }

    // Commit: replace the previous splat only now (no blank frame while loading).
    const entity = new pc.Entity('gsplat');
    entity.addComponent('gsplat', { asset });
    const r = this.opts.rotation ?? [0, 0, 180];
    entity.setLocalEulerAngles(r[0], r[1], r[2]);
    this.app.root.addChild(entity);
    const old = { entity: this.splatEntity, asset: this.asset };
    this.splatEntity = entity;
    this.asset = asset;
    this.assetUrl = url;
    if (old.entity) old.entity.destroy();
    if (old.asset) this.releaseAsset(old.asset);
    const res = asset.resource as { numSplats?: number; gsplatData?: { numSplats?: number } } | undefined;
    this.gaussians = res?.numSplats ?? res?.gsplatData?.numSplats ?? null;
    this.loadProgress = 1;
    this.options.emit({ type: 'progress', progress: 1 });
  }

  private releaseAsset(asset: pc.Asset): void {
    if (!this.app || this.disposed) return;
    asset.off('progress');
    this.app.assets.remove(asset);
    asset.unload();
  }

  setQuality(profile: QualityProfile): void {
    const prevVariant = this.variant;
    this.profile = profile;
    this.applyPixelRatio();
    if (this.scene && !this.disposed) {
      const next = this.pickVariant(this.scene);
      if (this.variant !== prevVariant) {
        // Swap variant in the background; keep showing the current splat meanwhile.
        this.swapController?.abort();
        const ctrl = new AbortController();
        this.swapController = ctrl;
        const scene = this.scene;
        void this.loadAsset(scene, next, ctrl.signal)
          .then(() => this.options.emit({ type: 'controls-changed' }))
          .catch((e) => {
            if ((e as Error).name !== 'AbortError') this.options.emit({ type: 'warning', message: String(e) });
          });
      }
    }
  }

  private applyPixelRatio(): void {
    if (!this.app) return;
    this.app.graphicsDevice.maxPixelRatio = pixelRatioFor(this.profile, globalThis.devicePixelRatio || 1);
    const scene = this.app.scene as unknown as { gsplat?: { splatBudget?: number } };
    if (scene.gsplat && 'splatBudget' in scene.gsplat) scene.gsplat.splatBudget = this.profile.splatBudget; // streamed LOD data only
    this.resize(this.host.clientWidth, this.host.clientHeight);
  }

  // ---------------------------------------------------------------- loop & input

  /** Camera forward for the current yaw/pitch, using the same Euler convention as Entity#setEulerAngles. */
  private forward(): pc.Vec3 {
    return new pc.Quat().setFromEulerAngles(this.pitch, this.yaw, 0).transformVector(new pc.Vec3(0, 0, -1));
  }

  private target(): pc.Vec3 {
    return this.position.clone().add(this.forward().mulScalar(this.distance));
  }

  private update(dt: number): void {
    if (!this.running) return;
    this.stats.tick(performance.now());
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / 0.9);
      const k = tw.t < 0.5 ? 2 * tw.t * tw.t : 1 - (-2 * tw.t + 2) ** 2 / 2;
      const lerp = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      this.lookAt(lerp(tw.from.position, tw.to.position), lerp(tw.from.target, tw.to.target));
      if (tw.t >= 1) this.tween = null;
    }
    // Keyboard movement (fly) / panning (orbit).
    const speed = (this.keys.has('shift') ? 4 : 1.5) * dt;
    const f = this.forward();
    const right = new pc.Vec3(-f.z, 0, f.x).normalize();
    const move = new pc.Vec3();
    if (this.keys.has('w')) move.add(this.mode === 'fly' ? f : new pc.Vec3(f.x, 0, f.z).normalize());
    if (this.keys.has('s')) move.sub(this.mode === 'fly' ? f : new pc.Vec3(f.x, 0, f.z).normalize());
    if (this.keys.has('d')) move.add(right);
    if (this.keys.has('a')) move.sub(right);
    if (this.keys.has('e')) move.y += 1;
    if (this.keys.has('q')) move.y -= 1;
    if (move.lengthSq() > 0) this.position.add(move.normalize().mulScalar(speed));
    this.applyCollision();
    this.cameraEntity.setPosition(this.position);
    this.cameraEntity.setEulerAngles(this.pitch, this.yaw, 0);
    this.hotspots.update((poi) => this.projectPoi(poi));
  }

  /** GS-05: the floor proxy prevents the camera from passing below the walkable plane. */
  private applyCollision(): void {
    const floor = this.opts.floorY;
    if (floor !== undefined && this.position.y < floor + 0.25) this.position.y = floor + 0.25;
  }

  private orbit(dYaw: number, dPitch: number): void {
    if (this.mode === 'orbit') {
      const t = this.target();
      this.yaw -= dYaw;
      this.pitch = clamp(this.pitch - dPitch, -89, 89);
      this.position.copy(t).sub(this.forward().mulScalar(this.distance));
    } else {
      this.yaw -= dYaw;
      this.pitch = clamp(this.pitch - dPitch, -89, 89);
    }
  }

  private pan(dx: number, dy: number): void {
    const f = this.forward();
    const right = new pc.Vec3(-f.z, 0, f.x).normalize();
    const up = new pc.Vec3().cross(right, f).normalize();
    const k = this.distance * 0.0015;
    this.position.add(right.mulScalar(-dx * k)).add(up.mulScalar(dy * k));
  }

  private zoom(factor: number): void {
    if (this.mode === 'orbit') {
      const t = this.target();
      this.distance = clamp(this.distance * factor, 0.3, 50);
      this.position.copy(t).sub(this.forward().mulScalar(this.distance));
    } else {
      this.position.add(this.forward().mulScalar((1 - factor) * 2));
    }
  }

  private lookAt(position: Vec3, target: Vec3): void {
    this.position.set(position[0], position[1], position[2]);
    const d = new pc.Vec3(target[0] - position[0], target[1] - position[1], target[2] - position[2]);
    this.distance = Math.max(0.3, d.length());
    d.normalize();
    this.pitch = (Math.asin(clamp(d.y, -1, 1)) * 180) / Math.PI;
    this.yaw = (Math.atan2(-d.x, -d.z) * 180) / Math.PI;
  }

  private bindInput(): void {
    const el = this.host;
    this.bag.listen(el, 'contextmenu', (e: Event) => e.preventDefault());
    this.bag.listen(el, 'pointerdown', (e: PointerEvent) => {
      el.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.tween = null;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      }
      this.drag = { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey, moved: 0 };
    });
    this.bag.listen(el, 'pointermove', (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2 && this.pinch) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        this.zoom(this.pinch / Math.max(1, d));
        this.pinch = d;
        return;
      }
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      this.drag.moved += Math.abs(dx) + Math.abs(dy);
      if (this.drag.button === 2 || this.drag.shift) this.pan(dx, dy);
      else this.orbit(dx * 0.25, dy * 0.25);
    });
    const end = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      const wasTap = this.drag && this.drag.moved < 5;
      this.drag = null;
      if (wasTap) {
        const now = performance.now();
        if (now - this.lastTap < 350) this.walkTo(e.clientX, e.clientY);
        this.lastTap = now;
      }
    };
    this.bag.listen(el, 'pointerup', end);
    this.bag.listen(el, 'pointercancel', end);
    this.bag.listen(el, 'wheel', (e: WheelEvent) => {
      e.preventDefault();
      this.zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1);
    }, { passive: false });
    this.bag.listen(el, 'keydown', (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'shift'].includes(k)) {
        this.keys.add(k);
        e.preventDefault();
      } else if (e.key === 'ArrowLeft') this.orbit(-5, 0);
      else if (e.key === 'ArrowRight') this.orbit(5, 0);
      else if (e.key === 'ArrowUp') this.orbit(0, -5);
      else if (e.key === 'ArrowDown') this.orbit(0, 5);
      else if (e.key === '+' || e.key === '=') this.zoom(1 / 1.15);
      else if (e.key === '-') this.zoom(1.15);
      else return;
      e.preventDefault();
    });
    this.bag.listen(el, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase()));
    this.bag.listen(el, 'blur', () => this.keys.clear());
  }

  /** Click-to-navigate on the floor proxy plane (ray / plane intersection). */
  private walkTo(clientX: number, clientY: number): void {
    const floor = this.opts.floorY;
    if (floor === undefined) return;
    const rect = this.host.getBoundingClientRect();
    const cam = this.cameraEntity.camera!;
    const near = cam.screenToWorld(clientX - rect.left, clientY - rect.top, cam.nearClip);
    const far = cam.screenToWorld(clientX - rect.left, clientY - rect.top, cam.farClip);
    const dir = far.clone().sub(near).normalize();
    if (Math.abs(dir.y) < 1e-4) return;
    const t = (floor - near.y) / dir.y;
    if (t <= 0 || t > 50) return;
    const hit = near.clone().add(dir.mulScalar(t));
    const eye: Vec3 = [hit.x, floor + 1.6, hit.z];
    const f = this.forward();
    const target: Vec3 = [eye[0] + f.x, eye[1] + f.y, eye[2] + f.z];
    this.animateTo({ type: 'local', position: eye, target });
  }

  private animateTo(to: LocalCameraState): void {
    if (this.options.reducedMotion()) {
      this.lookAt(to.position, to.target);
      this.tween = null;
      return;
    }
    this.tween = { from: this.getCameraState() as LocalCameraState, to, t: 0 };
  }

  private projectPoi(poi: PointOfInterest) {
    if (poi.anchor.type !== 'local') return null;
    const cam = this.cameraEntity.camera!;
    const w = new pc.Vec3(...poi.anchor.position);
    const view = new pc.Vec3();
    cam.viewMatrix.transformPoint(w, view);
    if (view.z >= -0.05) return { x: 0, y: 0, visible: false };
    const s = cam.worldToScreen(w, undefined, this.host.clientWidth, this.host.clientHeight);
    const visible = s.x >= -10 && s.y >= -10 && s.x <= this.host.clientWidth + 10 && s.y <= this.host.clientHeight + 10;
    return { x: s.x, y: s.y, visible };
  }

  private activatePoi(poi: PointOfInterest): void {
    this.hotspots.setSelected(poi.id);
    this.options.emit({ type: 'poi-select', poiId: poi.id });
    if (poi.action.type === 'navigate') this.options.emit({ type: 'poi-activate', poi });
    else void this.focusPOI(poi);
  }

  // ---------------------------------------------------------------- IViewerAdapter

  getCameraState(): CameraState {
    const t = this.target();
    return { type: 'local', position: [this.position.x, this.position.y, this.position.z], target: [t.x, t.y, t.z], fov: this.cameraEntity.camera?.fov };
  }

  setCameraState(state: CameraState): void {
    if (state.type !== 'local') return;
    this.tween = null;
    this.lookAt(state.position, state.target);
    if (state.fov && this.cameraEntity.camera) this.cameraEntity.camera.fov = state.fov;
  }

  resetCamera(): void {
    if (this.scene) this.setCameraState(this.scene.camera);
  }

  async focusPOI(poi: PointOfInterest): Promise<void> {
    this.hotspots.setSelected(poi.id);
    if (poi.camera?.type === 'local') this.animateTo(poi.camera);
    else if (poi.anchor.type === 'local') {
      const p = poi.anchor.position;
      const cur = this.position;
      const dir = new pc.Vec3(cur.x - p[0], cur.y - p[1], cur.z - p[2]).normalize().mulScalar(1.5);
      this.animateTo({ type: 'local', position: [p[0] + dir.x, p[1] + dir.y, p[2] + dir.z], target: p });
    }
  }

  resize(width: number, height: number): void {
    if (!this.app || width <= 0 || height <= 0) return;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.app.resizeCanvas(width, height);
  }

  pause(): void {
    this.running = false;
    if (!this.app) return;
    this.app.autoRender = false;
    this.app.timeScale = 0;
    this.keys.clear();
  }

  resume(): void {
    if (this.disposed || !this.app) return;
    this.running = true;
    this.stats.resetClock();
    this.app.timeScale = 1;
    this.app.autoRender = true;
    this.applyPixelRatio();
  }

  getMetrics(): PerformanceMetrics {
    const m = emptyMetrics('splat');
    const s = this.stats.summary();
    const appStats = this.app?.stats as unknown as { drawCalls?: { total?: number } } | undefined;
    const g = this.gaussians;
    return {
      ...m,
      fps: this.running ? s.fps : null,
      frameTimeMs: s.frameTimeMs,
      frameTimeP50: s.p50,
      frameTimeP95: s.p95,
      frameSamples: s.samples,
      loadProgress: this.loadProgress,
      drawCalls: appStats?.drawCalls?.total ?? null,
      gaussians: g,
      // Estimate: ~64 bytes of GPU texture data per Gaussian (SOG decoded into work buffers); not measured.
      textureMemoryEstimateBytes: g ? g * 64 : null,
      bufferMemoryEstimateBytes: this.assetBytes,
      pixelRatio: this.app?.graphicsDevice.maxPixelRatio ?? null,
      resources: {
        entities: this.app ? countEntities(this.app.root) : 0,
        assets: this.app ? this.app.assets.list().length : 0,
        hotspots: this.hotspots?.count ?? 0,
      },
      notes: ['Splat GPU memory is an estimate (64 B / Gaussian).'],
    };
  }

  getControls(): ViewerControl[] {
    const stats = (this.scene?.options as { stats?: Record<string, number> } | undefined)?.stats;
    const controls: ViewerControl[] = [
      {
        kind: 'select',
        id: 'mode',
        label: 'Navigation',
        value: this.mode,
        options: [
          { value: 'orbit', label: 'Orbit' },
          { value: 'fly', label: 'Free fly (WASD)' },
        ],
      },
      { kind: 'range', id: 'fov', label: 'Field of view', min: 30, max: 100, step: 1, value: Math.round(this.cameraEntity?.camera?.fov ?? 60), unit: '°' },
      {
        kind: 'readout',
        id: 'variant',
        label: 'Asset variant',
        value: this.variant === 'low-quality' ? 'Low (50% decimated SOG)' : 'Full SOG',
      },
      { kind: 'readout', id: 'gaussians', label: 'Gaussians', value: this.gaussians?.toLocaleString('en') ?? 'N/A' },
    ];
    if (stats?.uncompressedPlyBytes && stats.sogBytes) {
      controls.push({
        kind: 'readout',
        id: 'compression',
        label: 'Size: PLY → SOG',
        value: `${mb(stats.uncompressedPlyBytes)} → ${mb(stats.sogBytes)} (${(stats.uncompressedPlyBytes / stats.sogBytes).toFixed(1)}×)`,
      });
    }
    controls.push({ kind: 'readout', id: 'streaming', label: 'LOD streaming (GS-04)', value: 'Not available — needs chunked LOD data' });
    return controls;
  }

  setControl(id: string, value: number | boolean | string | null): void {
    if (id === 'mode') this.mode = value === 'fly' ? 'fly' : 'orbit';
    if (id === 'fov' && this.cameraEntity.camera) this.cameraEntity.camera.fov = Number(value);
    this.options.emit({ type: 'controls-changed' });
  }

  dispose(): void {
    if (this.disposed) return;
    this.swapController?.abort();
    this.running = false;
    this.bag.dispose();
    this.disposed = true;
    try {
      this.app?.destroy();
    } catch (e) {
      console.warn('[splat] destroy failed', e);
    }
    this.canvas?.remove();
    this.splatEntity = null;
    this.asset = null;
  }

  /** Currently shown asset URL (diagnostics/tests). */
  get currentAssetUrl(): string | null {
    return this.assetUrl;
  }
}

const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;

function countEntities(root: pc.Entity | pc.GraphNode): number {
  let n = 0;
  root.forEach(() => n++);
  return n;
}
