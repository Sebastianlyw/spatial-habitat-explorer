import * as THREE from 'three';
import type {
  CameraState,
  IViewerAdapter,
  PerformanceMetrics,
  PointOfInterest,
  QualityProfile,
  SceneDefinition,
  ViewerAdapterOptions,
  ViewerControl,
  ViewerType,
} from '@she/shared-types';
import { emptyMetrics } from '@she/shared-types';
import { FrameStats, pixelRatioFor, QUALITY_PROFILES } from '@she/performance-monitor';
import { DisposableBag, HotspotLayer, watchContextLoss } from '@she/viewer-core';

// ------------------------------------------------------------------ Shared renderer (one WebGL context for
// Mesh / Panorama / Video). Each adapter acquires a reference; the canvas is moved into the active host.

export interface SharedRenderer {
  renderer: THREE.WebGLRenderer;
  refs: number;
  lost: boolean;
  owner: ThreeViewerBase | null;
}

let current: SharedRenderer | null = null;
let rendererCount = 0;

export function acquireRenderer(): SharedRenderer {
  if (!current || current.lost) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.className = 'she-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    const sr: SharedRenderer = { renderer, refs: 0, lost: false, owner: null };
    rendererCount++;
    watchContextLoss(
      renderer.domElement,
      () => {
        sr.lost = true;
        sr.owner?.handleContextLost();
      },
      () => {
        /* three re-initialises state itself; the adapter is recreated by the orchestrator for a clean slate */
      },
    );
    current = sr;
  }
  current.refs++;
  return current;
}

export function releaseRenderer(sr: SharedRenderer): void {
  sr.refs--;
  if (sr.refs <= 0) {
    sr.renderer.setAnimationLoop(null);
    sr.renderer.dispose();
    sr.renderer.domElement.remove();
    rendererCount--;
    if (current === sr) current = null;
  }
}

/** Live shared renderers (diagnostics / leak tests). */
export const liveRendererCount = () => rendererCount;

// ------------------------------------------------------------------ Resource disposal

export function disposeMaterial(material: THREE.Material | THREE.Material[]): void {
  for (const m of Array.isArray(material) ? material : [material]) {
    for (const value of Object.values(m)) {
      if (value instanceof THREE.Texture) value.dispose();
    }
    m.dispose();
  }
}

/** Recursively dispose geometries, materials and textures of an object tree and detach it. */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) disposeMaterial(mesh.material);
    if ((obj as THREE.InstancedMesh).isInstancedMesh) (obj as THREE.InstancedMesh).dispose();
  });
  root.removeFromParent();
}

/** Texture/buffer memory estimate from what the renderer currently tracks (NOT measured GPU memory). */
export function estimateSceneMemory(scene: THREE.Object3D): { textures: number; buffers: number; triangles: number } {
  const seenTex = new Set<THREE.Texture>();
  const seenGeo = new Set<THREE.BufferGeometry>();
  let textures = 0;
  let buffers = 0;
  let triangles = 0;
  const addTex = (t: THREE.Texture | null | undefined) => {
    if (!t || seenTex.has(t)) return;
    seenTex.add(t);
    const img = t.image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | undefined;
    const w = img?.videoWidth ?? img?.width ?? 0;
    const h = img?.videoHeight ?? img?.height ?? 0;
    const bpp = t.type === THREE.FloatType ? 16 : t.type === THREE.HalfFloatType ? 8 : 4;
    textures += w * h * bpp * (t.generateMipmaps ? 4 / 3 : 1);
  };
  const visit = (obj: THREE.Object3D) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !seenGeo.has(mesh.geometry)) {
      seenGeo.add(mesh.geometry);
      for (const attr of Object.values(mesh.geometry.attributes)) buffers += (attr as THREE.BufferAttribute).array.byteLength;
      if (mesh.geometry.index) buffers += mesh.geometry.index.array.byteLength;
      const count = mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position?.count ?? 0;
      const instances = (obj as THREE.InstancedMesh).isInstancedMesh ? (obj as THREE.InstancedMesh).count : 1;
      triangles += (count / 3) * instances;
    }
    if (mesh.material) {
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        for (const v of Object.values(m)) if (v instanceof THREE.Texture) addTex(v);
      }
    }
  };
  scene.traverse(visit);
  const s = scene as THREE.Scene;
  if (s.isScene) {
    if (s.background instanceof THREE.Texture) addTex(s.background);
    if (s.environment) addTex(s.environment);
  }
  return { textures: Math.round(textures), buffers, triangles: Math.round(triangles) };
}

// ------------------------------------------------------------------ Base adapter

export abstract class ThreeViewerBase implements IViewerAdapter {
  abstract readonly type: ViewerType;
  protected host!: HTMLElement;
  protected shared!: SharedRenderer;
  protected readonly scene = new THREE.Scene();
  protected abstract camera: THREE.PerspectiveCamera;
  protected readonly bag = new DisposableBag();
  protected readonly stats = new FrameStats(120);
  protected hotspots!: HotspotLayer;
  protected profile: QualityProfile = QUALITY_PROFILES.balanced;
  protected currentScene: SceneDefinition | null = null;
  protected width = 1;
  protected height = 1;
  protected loadProgress: number | null = null;
  private rafId: number | null = null;
  private running = false;
  private disposed = false;

  constructor(protected readonly options: ViewerAdapterOptions) {}

  get renderer(): THREE.WebGLRenderer {
    return this.shared.renderer;
  }

  async initialize(host: HTMLElement): Promise<void> {
    this.host = host;
    host.classList.add('she-three-host');
    this.shared = acquireRenderer();
    this.hotspots = new HotspotLayer(host, (poi) => this.activatePoi(poi));
    this.bag.add(() => this.hotspots.dispose());
    await this.onInitialize();
  }

  protected abstract onInitialize(): Promise<void>;
  abstract loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void>;
  abstract getCameraState(): CameraState;
  abstract setCameraState(state: CameraState): void;
  abstract focusPOI(poi: PointOfInterest): Promise<void>;
  abstract getControls(): ViewerControl[];
  abstract setControl(id: string, value: number | boolean | string | null): void;
  /** Per-frame update before rendering (controls, animations). */
  protected abstract update(dt: number): void;
  protected abstract projectPoi(poi: PointOfInterest): { x: number; y: number; visible: boolean } | null;

  resetCamera(): void {
    if (this.currentScene) this.setCameraState(this.currentScene.camera);
  }

  protected activatePoi(poi: PointOfInterest): void {
    this.hotspots.setSelected(poi.id);
    this.options.emit({ type: 'poi-select', poiId: poi.id });
    if (poi.action.type === 'navigate') {
      this.beforeNavigate?.(poi);
      this.options.emit({ type: 'poi-activate', poi });
    } else {
      void this.focusPOI(poi);
    }
  }

  beforeNavigate?(poi: PointOfInterest): void;

  /** Called by the shared renderer when its WebGL context is lost while this adapter owns the canvas. */
  handleContextLost(): void {
    this.stop();
    this.options.emit({ type: 'context-lost' });
  }

  setQuality(profile: QualityProfile): void {
    this.profile = profile;
    if (this.shared.owner === this) this.applyRendererSettings();
    this.onQualityChanged(profile);
  }

  protected onQualityChanged(_profile: QualityProfile): void {}

  /** Renderer state is shared, so each adapter re-applies its settings when it takes ownership. */
  protected applyRendererSettings(): void {
    const r = this.renderer;
    r.setPixelRatio(pixelRatioFor(this.profile, globalThis.devicePixelRatio || 1));
    r.setSize(this.width, this.height, false);
    r.shadowMap.enabled = false;
    r.localClippingEnabled = false;
    r.toneMapping = THREE.NoToneMapping;
    r.toneMappingExposure = 1;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    if (this.shared.owner === this) this.renderer.setSize(this.width, this.height, false);
    this.onResize(this.width, this.height);
  }

  protected onResize(_w: number, _h: number): void {}

  pause(): void {
    this.stop();
  }

  resume(): void {
    if (this.disposed || this.running) return;
    if (this.shared.lost) {
      this.options.emit({ type: 'context-lost' });
      return;
    }
    // Take ownership of the shared canvas.
    this.shared.owner = this;
    const canvas = this.renderer.domElement;
    if (canvas.parentElement !== this.host) this.host.insertBefore(canvas, this.host.firstChild);
    const rect = this.host.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) this.resize(rect.width, rect.height);
    this.applyRendererSettings();
    this.running = true;
    this.stats.resetClock();
    let last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.stats.tick(now);
      this.update(dt);
      this.render();
      this.hotspots.update((p) => this.projectPoi(p));
    };
    this.rafId = requestAnimationFrame(loop);
  }

  protected stop(): void {
    this.running = false;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  protected render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /** Project a world position to host CSS pixels. */
  protected projectWorld(p: THREE.Vector3, tmp = new THREE.Vector3()): { x: number; y: number; visible: boolean } {
    tmp.copy(p).project(this.camera);
    const visible = tmp.z > -1 && tmp.z < 1 && Math.abs(tmp.x) <= 1.05 && Math.abs(tmp.y) <= 1.05;
    return { x: ((tmp.x + 1) / 2) * this.width, y: ((1 - tmp.y) / 2) * this.height, visible };
  }

  getMetrics(): PerformanceMetrics {
    const m = emptyMetrics(this.type);
    const s = this.stats.summary();
    const info = this.renderer.info;
    const mem = estimateSceneMemory(this.scene);
    return {
      ...m,
      fps: this.running ? s.fps : null,
      frameTimeMs: s.frameTimeMs,
      frameTimeP50: s.p50,
      frameTimeP95: s.p95,
      frameSamples: s.samples,
      loadProgress: this.loadProgress,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      textureMemoryEstimateBytes: mem.textures,
      bufferMemoryEstimateBytes: mem.buffers,
      pixelRatio: this.renderer.getPixelRatio(),
      resources: {
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        programs: info.programs?.length ?? 0,
        sceneObjects: countObjects(this.scene),
        hotspots: this.hotspots.count,
        sharedRenderers: liveRendererCount(),
      },
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.onDispose();
    for (const child of [...this.scene.children]) disposeObject(child);
    this.bag.dispose();
    if (this.shared.owner === this) {
      this.shared.owner = null;
      this.renderer.renderLists.dispose();
    }
    releaseRenderer(this.shared);
  }

  protected abstract onDispose(): void;
}

function countObjects(root: THREE.Object3D): number {
  let n = 0;
  root.traverse(() => n++);
  return n;
}
