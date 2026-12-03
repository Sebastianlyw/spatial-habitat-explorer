import * as THREE from 'three';
import type {
  CameraState,
  PointOfInterest,
  QualityProfile,
  SceneAsset,
  SceneDefinition,
  ViewerAdapterOptions,
  ViewerControl,
} from '@she/shared-types';
import { abortable, throwIfAborted } from '@she/viewer-core';
import { ThreeViewerBase } from './three-base';
import { LookControls } from './look-controls';
import { createInwardSphere, yawPitchToVector } from './sphere';

const RADIUS = 500;
const FADE_SECONDS = 0.45;

/** LRU texture cache; evicted textures are disposed (PAN-03: release old textures). */
export class TextureCache {
  private readonly map = new Map<string, Promise<THREE.Texture>>();
  private readonly loader = new THREE.ImageBitmapLoader();
  constructor(private readonly capacity = 6) {
    this.loader.setOptions({ imageOrientation: 'flipY' });
  }

  get size(): number {
    return this.map.size;
  }

  has(url: string): boolean {
    return this.map.has(url);
  }

  get(url: string, inUse: Set<string> = new Set()): Promise<THREE.Texture> {
    let p = this.map.get(url);
    if (p) {
      this.map.delete(url);
      this.map.set(url, p); // refresh recency
      return p;
    }
    p = this.loader.loadAsync(url).then((bitmap) => {
      const tex = new THREE.Texture(bitmap as ImageBitmap);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false; // already flipped by createImageBitmap
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      tex.userData.url = url;
      return tex;
    });
    this.map.set(url, p);
    p.catch(() => this.map.delete(url));
    this.evict(inUse);
    return p;
  }

  private evict(inUse: Set<string>): void {
    for (const [url, p] of this.map) {
      if (this.map.size <= this.capacity) break;
      if (inUse.has(url)) continue;
      this.map.delete(url);
      void p.then(disposeTexture, () => undefined);
    }
  }

  clear(): void {
    for (const p of this.map.values()) void p.then(disposeTexture, () => undefined);
    this.map.clear();
  }
}

function disposeTexture(t: THREE.Texture): void {
  t.dispose();
  const img = t.image as ImageBitmap | undefined;
  if (img && typeof img.close === 'function') img.close();
}

/** Equirectangular panorama with spherical hotspots, LOD swap (preview → full), crossfade and prefetch. */
export class PanoramaViewer extends ThreeViewerBase {
  readonly type = 'panorama' as const;
  protected camera = new THREE.PerspectiveCamera(75, 1, 0.1, 2000);
  private look!: LookControls;
  private readonly geometry = createInwardSphere(RADIUS);
  private front!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private back!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private fade: { t: number } | null = null;
  private readonly cache = new TextureCache(6);
  private shownUrl: string | null = null;
  private keepOrientation = false;
  private tier: 'preview' | 'full' = 'preview';
  private upgradeController: AbortController | null = null;

  constructor(options: ViewerAdapterOptions) {
    super(options);
  }

  protected async onInitialize(): Promise<void> {
    const mk = (renderOrder: number) => {
      const m = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false }));
      m.renderOrder = renderOrder;
      this.scene.add(m);
      return m;
    };
    this.back = mk(0);
    this.front = mk(1);
    this.front.visible = this.back.visible = false;
    this.look = new LookControls(this.host, this.camera, this.options.reducedMotion);
    this.bag.add(() => this.look.dispose());
    this.bag.add(() => this.cache.clear());
  }

  private urlsFor(scene: SceneDefinition): { preview?: SceneAsset; full?: SceneAsset } {
    return {
      preview: scene.assets.find((a) => a.role === 'preview'),
      full: scene.assets.find((a) => (a.role ?? 'primary') === 'primary'),
    };
  }

  async loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void> {
    this.upgradeController?.abort();
    const { preview, full } = this.urlsFor(scene);
    const first = preview ?? full;
    if (!first) throw new Error(`Panorama scene "${scene.id}" has no image asset`);
    this.options.emit({ type: 'progress', progress: 0.1 });
    this.loadProgress = 0.1;
    const firstUrl = this.options.resolveUrl(first.url, scene);
    const tex = await abortable(this.cache.get(firstUrl, this.inUse()), signal);
    throwIfAborted(signal);

    const keep = this.keepOrientation && this.currentScene !== null;
    this.keepOrientation = false;
    this.currentScene = scene;
    this.showTexture(tex, firstUrl);
    if (!keep && scene.camera.type === 'spherical') this.look.set(scene.camera.yaw, scene.camera.pitch, scene.camera.fov);
    this.hotspots.setHotspots(scene.hotspots);
    this.loadProgress = 1;
    this.options.emit({ type: 'progress', progress: 1 });
    // Upgrade to the full-resolution image in the background (does not block "ready").
    if (preview && full && this.tier === 'full') void this.upgrade(scene, full);
  }

  private inUse(): Set<string> {
    return new Set([this.shownUrl ?? '', (this.back.material.map?.userData.url as string) ?? ''].filter(Boolean));
  }

  private async upgrade(scene: SceneDefinition, full: SceneAsset): Promise<void> {
    const ctrl = new AbortController();
    this.upgradeController = ctrl;
    const url = this.options.resolveUrl(full.url, scene);
    try {
      const tex = await abortable(this.cache.get(url, this.inUse()), ctrl.signal);
      if (ctrl.signal.aborted || this.currentScene !== scene) return;
      this.showTexture(tex, url);
    } catch (e) {
      if (!ctrl.signal.aborted) this.options.emit({ type: 'warning', message: `High-resolution panorama failed to load; showing preview. (${String(e)})` });
    }
  }

  private showTexture(tex: THREE.Texture, url: string): void {
    if (this.shownUrl === url) return;
    const hadImage = this.front.visible && this.front.material.map;
    if (hadImage && !this.options.reducedMotion()) {
      // Crossfade: current image moves to the back sphere, new one fades in on the front.
      this.back.material.map = this.front.material.map;
      this.back.material.opacity = 1;
      this.back.material.needsUpdate = true;
      this.back.visible = true;
      this.front.material.opacity = 0;
      this.fade = { t: 0 };
    } else {
      this.back.visible = false;
      this.front.material.opacity = 1;
      this.fade = null;
    }
    this.front.material.map = tex;
    this.front.material.needsUpdate = true;
    this.front.visible = true;
    this.shownUrl = url;
  }

  prefetch(scene: SceneDefinition): void {
    const { preview, full } = this.urlsFor(scene);
    // Warm the preview of adjacent nodes; the full image is fetched once the node is shown.
    const pick = preview ?? full;
    if (pick) void this.cache.get(this.options.resolveUrl(pick.url, scene), this.inUse()).catch(() => undefined);
  }

  /** Cached texture count (diagnostics). */
  get cachedTextures(): number {
    return this.cache.size;
  }

  override beforeNavigate(poi: PointOfInterest): void {
    this.keepOrientation = poi.action.type === 'navigate' && !!poi.action.keepOrientation;
  }

  protected override onQualityChanged(profile: QualityProfile): void {
    const prev = this.tier;
    this.tier = profile.textureTier;
    if (prev !== this.tier && this.currentScene) {
      const { preview, full } = this.urlsFor(this.currentScene);
      const asset = this.tier === 'full' ? full : (preview ?? full);
      if (asset) void this.upgrade(this.currentScene, asset);
    }
  }

  protected update(dt: number): void {
    this.look.update(dt);
    if (this.fade) {
      this.fade.t = Math.min(1, this.fade.t + dt / FADE_SECONDS);
      this.front.material.opacity = this.fade.t;
      if (this.fade.t >= 1) {
        this.fade = null;
        this.back.visible = false;
        this.back.material.map = null;
      }
    }
  }

  protected projectPoi(poi: PointOfInterest) {
    if (poi.anchor.type !== 'spherical') return null;
    return this.projectWorld(yawPitchToVector(poi.anchor.yaw, poi.anchor.pitch, RADIUS * 0.9));
  }

  getCameraState(): CameraState {
    return { type: 'spherical', yaw: this.look.yaw, pitch: this.look.pitch, fov: this.look.fov };
  }

  setCameraState(state: CameraState): void {
    if (state.type === 'spherical' || state.type === 'video') this.look.set(state.yaw, state.pitch, state.fov);
  }

  async focusPOI(poi: PointOfInterest): Promise<void> {
    this.hotspots.setSelected(poi.id);
    if (poi.anchor.type === 'spherical') this.look.set(poi.anchor.yaw, poi.anchor.pitch);
  }

  getControls(): ViewerControl[] {
    const tierLabel = this.shownUrl?.includes('preview') ? 'Preview (1024×512)' : 'Full (4096×2048)';
    return [
      { kind: 'range', id: 'fov', label: 'Field of view', min: 30, max: 100, step: 1, value: Math.round(this.look.fov), unit: '°' },
      { kind: 'readout', id: 'resolution', label: 'Shown image', value: this.shownUrl ? tierLabel : 'N/A' },
      { kind: 'readout', id: 'cache', label: 'Cached panoramas', value: String(this.cache.size) },
    ];
  }

  setControl(id: string, value: number | boolean | string | null): void {
    if (id === 'fov') this.look.set(this.look.yaw, this.look.pitch, Number(value));
    this.options.emit({ type: 'controls-changed' });
  }

  protected onDispose(): void {
    this.upgradeController?.abort();
    this.front.material.map = null;
    this.back.material.map = null;
    // geometry is shared by both spheres; disposeObject in the base disposes it (idempotent).
  }
}
