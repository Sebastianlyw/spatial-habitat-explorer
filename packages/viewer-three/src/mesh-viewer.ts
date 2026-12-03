import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type {
  CameraState,
  LocalCameraState,
  PointOfInterest,
  QualityProfile,
  SceneDefinition,
  ViewerAdapterOptions,
  ViewerControl,
} from '@she/shared-types';
import { abortable, fetchWithProgress, throttleProgress, throwIfAborted } from '@she/viewer-core';
import { disposeObject, ThreeViewerBase } from './three-base';

const TONE_MAPPINGS: Record<string, THREE.ToneMapping> = {
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
  none: THREE.NoToneMapping,
};

export interface MeshViewerConfig {
  /** Enable Draco + KTX2 decoders (their wasm is fetched lazily, only for assets that need it). Default true. */
  compressedFormats?: boolean;
}

interface Highlight {
  root: THREE.Object3D;
  originals: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
}

/**
 * Architectural viewer: GLB/glTF (meshopt / Draco / KTX2), PBR + HDRI IBL, orbit camera, raycast picking with
 * highlight, 3D POIs, sun / exposure / tone mapping, optional GTAO + MSAA, section plane, instancing and LOD.
 */
export class MeshViewer extends ThreeViewerBase {
  readonly type = 'mesh' as const;
  protected camera = new THREE.PerspectiveCamera(45, 1, 0.1, 3000);
  private controls!: OrbitControls;
  private composer: EffectComposer | null = null;
  private gtao: GTAOPass | null = null;
  private model: THREE.Group | null = null;
  private envMap: THREE.Texture | null = null;
  private readonly sun = new THREE.DirectionalLight(0xffffff, 2.2);
  private readonly hemi = new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 0.4);
  private readonly sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1000);
  private readonly raycaster = new THREE.Raycaster();
  private highlight: Highlight | null = null;
  private trees: { high: THREE.InstancedMesh; low: THREE.InstancedMesh; trunks: THREE.InstancedMesh } | null = null;
  private treeLod: 'high' | 'low' = 'high';
  private readonly lodCentre = new THREE.Vector3();
  private settings = {
    sunAzimuth: 135,
    sunElevation: 45,
    exposure: 1,
    toneMapping: 'aces',
    ao: false,
    shadows: true,
    sectionHeight: 20,
    sectionMax: 20,
  };
  private aoOverride: boolean | null = null;
  private shadowOverride: boolean | null = null;
  private tween: { from: LocalCameraState; to: LocalCameraState; t: number; duration: number } | null = null;
  private pointerDown: { x: number; y: number } | null = null;
  private dracoLoader: DRACOLoader | null = null;
  private ktx2Loader: KTX2Loader | null = null;

  constructor(
    options: ViewerAdapterOptions,
    private readonly config: MeshViewerConfig = {},
  ) {
    super(options);
  }

  protected async onInitialize(): Promise<void> {
    this.host.tabIndex = 0;
    this.host.setAttribute('aria-label', 'Architectural 3D view. Drag to orbit, scroll to zoom, arrow keys to orbit.');
    this.controls = new OrbitControls(this.camera, this.host);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 400;
    this.controls.listenToKeyEvents(this.host);
    this.bag.add(() => this.controls.dispose());

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 300 });
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target, this.hemi);
    this.scene.background = new THREE.Color(0xbfcad6);
    this.updateSun();

    this.bag.listen(this.host, 'pointerdown', (e: PointerEvent) => (this.pointerDown = { x: e.clientX, y: e.clientY }));
    this.bag.listen(this.host, 'pointerup', (e: PointerEvent) => {
      const d = this.pointerDown;
      this.pointerDown = null;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) this.pick(e);
    });
    this.bag.listen(this.host, 'keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') this.select(null);
    });
  }

  async loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void> {
    const modelAsset = scene.assets.find((a) => a.format === 'glb' || a.format === 'gltf');
    if (!modelAsset) throw new Error(`Scene "${scene.id}" has no GLB/glTF asset`);
    const hdrAsset = scene.assets.find((a) => a.format === 'hdr');
    this.loadProgress = 0;
    const progress = throttleProgress((p) => {
      this.loadProgress = p;
      this.options.emit({ type: 'progress', progress: p });
    });

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    if (this.config.compressedFormats !== false) {
      // three r187 resolves decoder files via import.meta.url, so the bundler ships them as lazy assets.
      this.dracoLoader ??= new DRACOLoader();
      this.ktx2Loader ??= new KTX2Loader().detectSupport(this.renderer);
      loader.setDRACOLoader(this.dracoLoader).setKTX2Loader(this.ktx2Loader);
    }

    const modelUrl = this.options.resolveUrl(modelAsset.url, scene);
    const hdrPromise = hdrAsset ? this.loadEnvironment(this.options.resolveUrl(hdrAsset.url, scene), signal) : Promise.resolve(null);
    const buffer = await fetchWithProgress(modelUrl, signal, (l, t) => progress(t ? (l / t) * 0.9 : 0.5));
    throwIfAborted(signal);
    const gltf: GLTF = await abortable(loader.parseAsync(buffer, modelUrl.slice(0, modelUrl.lastIndexOf('/') + 1)), signal);
    let env: THREE.Texture | null = null;
    try {
      env = await hdrPromise;
    } catch (e) {
      if (signal.aborted) throw e;
      this.options.emit({ type: 'warning', message: 'Environment map failed to load; using flat lighting.' });
    }
    if (signal.aborted) {
      disposeObject(gltf.scene);
      env?.dispose();
      throwIfAborted(signal);
    }

    // Commit: swap in the new content only once everything is ready (no half-loaded scene is shown).
    this.select(null);
    if (this.model) disposeObject(this.model);
    this.model = gltf.scene;
    this.model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          m.clippingPlanes = [this.sectionPlane];
          m.clipShadows = true;
          if ((m as THREE.MeshStandardMaterial).transparent) (m as THREE.MeshStandardMaterial).depthWrite = false;
        }
      }
    });
    this.scene.add(this.model);
    if (env) {
      this.envMap?.dispose();
      this.envMap = env;
      this.scene.environment = env;
      this.scene.environmentIntensity = 0.8;
    }

    const opts = (scene.options ?? {}) as { sectionMax?: number; sun?: { azimuth?: number; elevation?: number }; trees?: number };
    const box = new THREE.Box3().setFromObject(this.model);
    this.settings.sectionMax = opts.sectionMax ?? Math.ceil(box.max.y + 1);
    this.settings.sectionHeight = this.settings.sectionMax;
    if (opts.sun?.azimuth !== undefined) this.settings.sunAzimuth = opts.sun.azimuth;
    if (opts.sun?.elevation !== undefined) this.settings.sunElevation = opts.sun.elevation;
    this.updateSection();
    this.updateSun();
    this.buildSiteContext(box, opts.trees ?? 160);
    box.getCenter(this.lodCentre);

    this.currentScene = scene;
    this.hotspots.setHotspots(scene.hotspots);
    this.setCameraState(scene.camera);
    this.loadProgress = 1;
    progress(1);
    this.options.emit({ type: 'controls-changed' });
  }

  private async loadEnvironment(url: string, signal: AbortSignal): Promise<THREE.Texture> {
    const loader = new HDRLoader();
    const onAbort = () => loader.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const hdr = await loader.loadAsync(url);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const env = pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
      pmrem.dispose();
      return env;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** Instanced trees with a two-level mesh LOD (ARC-04). Deterministic layout for repeatable tests. */
  private buildSiteContext(box: THREE.Box3, count: number): void {
    if (this.trees) {
      for (const m of Object.values(this.trees)) disposeObject(m);
      this.trees = null;
    }
    if (count <= 0) return;
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x4f7a3a, roughness: 0.9 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b4330, roughness: 0.95 });
    const high = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.6, 3), canopyMat, count);
    const low = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.6, 0), canopyMat, count);
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.22, 2.4, 6).translate(0, 1.2, 0), trunkMat, count);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const margin = 6;
    let i = 0;
    while (i < count) {
      const x = (rnd() - 0.5) * 120;
      const z = (rnd() - 0.5) * 120;
      if (x > box.min.x - margin && x < box.max.x + margin && z > box.min.z - margin && z < box.max.z + margin + 8) continue;
      const scale = 0.8 + rnd() * 0.7;
      s.set(scale, scale * (0.9 + rnd() * 0.4), scale);
      p.set(x, 3 * scale, z);
      m.compose(p, q, s);
      high.setMatrixAt(i, m);
      low.setMatrixAt(i, m);
      p.set(x, 0, z);
      m.compose(p, q, new THREE.Vector3(scale, scale, scale));
      trunks.setMatrixAt(i, m);
      i++;
    }
    for (const mesh of [high, low, trunks]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'Site_Trees';
      mesh.userData.kind = 'landscape';
      this.scene.add(mesh);
    }
    low.visible = false;
    this.treeLod = 'high';
    this.trees = { high, low, trunks };
  }

  protected update(): void {
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + 1 / Math.max(1, tw.duration * 60));
      const k = tw.t < 0.5 ? 2 * tw.t * tw.t : 1 - (-2 * tw.t + 2) ** 2 / 2;
      this.camera.position.fromArray(tw.from.position).lerp(new THREE.Vector3().fromArray(tw.to.position), k);
      this.controls.target.fromArray(tw.from.target).lerp(new THREE.Vector3().fromArray(tw.to.target), k);
      if (tw.t >= 1) this.tween = null;
    }
    this.controls.update();
    // Mesh LOD with hysteresis: switch canopy detail by camera distance.
    if (this.trees) {
      const d = this.camera.position.distanceTo(this.lodCentre);
      const next = this.treeLod === 'high' ? (d > 140 ? 'low' : 'high') : d < 120 ? 'high' : 'low';
      if (next !== this.treeLod) {
        this.treeLod = next;
        this.trees.high.visible = next === 'high';
        this.trees.low.visible = next === 'low';
      }
    }
  }

  protected override render(): void {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  protected override applyRendererSettings(): void {
    super.applyRendererSettings();
    const r = this.renderer;
    r.shadowMap.enabled = this.shadowsEnabled();
    r.shadowMap.type = THREE.PCFShadowMap;
    r.localClippingEnabled = true;
    r.toneMapping = TONE_MAPPINGS[this.settings.toneMapping] ?? THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = this.settings.exposure;
    this.sun.castShadow = this.shadowsEnabled();
    this.rebuildComposer();
  }

  private shadowsEnabled(): boolean {
    return this.shadowOverride ?? this.profile.shadows;
  }

  private aoEnabled(): boolean {
    return this.aoOverride ?? this.profile.ambientOcclusion;
  }

  /** Post-processing chain: RenderPass → (GTAO) → OutputPass (tone mapping + sRGB), MSAA when antialias. */
  private rebuildComposer(): void {
    this.composer?.dispose();
    this.gtao?.dispose();
    this.composer = null;
    this.gtao = null;
    const needsComposer = this.aoEnabled();
    if (!needsComposer) return;
    const pr = this.renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(this.width * pr, this.height * pr, {
      type: THREE.HalfFloatType,
      samples: this.profile.antialias ? 4 : 0,
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(pr);
    composer.setSize(this.width, this.height);
    composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, this.width, this.height);
    this.gtao.blendIntensity = 0.9;
    composer.addPass(this.gtao);
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  protected override onResize(w: number, h: number): void {
    this.composer?.setSize(w, h);
  }

  protected override onQualityChanged(): void {
    this.options.emit({ type: 'controls-changed' });
  }

  private updateSun(): void {
    const az = (this.settings.sunAzimuth * Math.PI) / 180;
    const el = (this.settings.sunElevation * Math.PI) / 180;
    const r = 120;
    // Azimuth clockwise from north (-Z), matching the geo-anchored convention.
    this.sun.position.set(Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r, -Math.cos(az) * Math.cos(el) * r);
    this.sun.target.position.set(0, 0, 0);
  }

  private updateSection(): void {
    this.sectionPlane.constant = this.settings.sectionHeight >= this.settings.sectionMax ? 1e6 : this.settings.sectionHeight;
  }

  // ---------------------------------------------------------------- picking

  private pick(e: PointerEvent): void {
    if (!this.model) return;
    const rect = this.host.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster
      .intersectObject(this.model, true)
      .filter((h) => !this.renderer.localClippingEnabled || this.sectionPlane.distanceToPoint(h.point) >= 0);
    const hit = hits[0];
    if (!hit) {
      this.select(null);
      return;
    }
    // Walk up to the named node that carries semantic extras (floor, roof, entrance…).
    let obj: THREE.Object3D | null = hit.object;
    while (obj && obj.parent && obj.parent !== this.model && !obj.userData.kind) obj = obj.parent;
    this.select(obj);
  }

  private select(obj: THREE.Object3D | null): void {
    if (this.highlight) {
      for (const [mesh, mat] of this.highlight.originals) {
        disposeHighlight(mesh.material);
        mesh.material = mat;
      }
      this.highlight = null;
    }
    if (!obj) {
      this.options.emit({ type: 'object-select', name: null });
      return;
    }
    const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    let tris = 0;
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      originals.set(mesh, mesh.material);
      const tint = (m: THREE.Material) => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        c.userData.highlightClone = true;
        if ('emissive' in c) {
          c.emissive = new THREE.Color(0x2f6bff);
          c.emissiveIntensity = 0.45;
        }
        return c;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(tint) : tint(mesh.material);
      tris += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position?.count ?? 0) / 3;
    });
    this.highlight = { root: obj, originals };
    const ud = obj.userData as { kind?: string; level?: number; elevation?: number; poiId?: string };
    const details: Record<string, string> = { Triangles: Math.round(tris).toLocaleString('en') };
    if (ud.kind) details.Kind = ud.kind;
    if (ud.level !== undefined) details.Level = String(ud.level);
    if (ud.elevation !== undefined) details.Elevation = `${ud.elevation} m`;
    this.options.emit({ type: 'object-select', name: obj.name || 'Unnamed object', details });
    if (ud.poiId) {
      this.hotspots.setSelected(ud.poiId);
      this.options.emit({ type: 'poi-select', poiId: ud.poiId });
    }
  }

  // ---------------------------------------------------------------- camera

  getCameraState(): CameraState {
    return {
      type: 'local',
      position: this.camera.position.toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number],
      fov: this.camera.fov,
    };
  }

  setCameraState(state: CameraState): void {
    if (state.type !== 'local') return;
    this.tween = null;
    this.camera.position.fromArray(state.position);
    this.controls.target.fromArray(state.target);
    if (state.fov) {
      this.camera.fov = state.fov;
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
  }

  async focusPOI(poi: PointOfInterest): Promise<void> {
    this.hotspots.setSelected(poi.id);
    let to: LocalCameraState;
    if (poi.camera?.type === 'local') to = poi.camera;
    else if (poi.anchor.type === 'local') {
      const target = new THREE.Vector3().fromArray(poi.anchor.position);
      const dir = this.camera.position.clone().sub(target).normalize().multiplyScalar(18);
      to = { type: 'local', target: poi.anchor.position, position: target.clone().add(dir).toArray() as [number, number, number] };
    } else return;
    if (this.options.reducedMotion()) {
      this.setCameraState(to);
      return;
    }
    this.tween = { from: this.getCameraState() as LocalCameraState, to, t: 0, duration: 1 };
  }

  protected projectPoi(poi: PointOfInterest) {
    if (poi.anchor.type !== 'local') return null;
    const p = new THREE.Vector3().fromArray(poi.anchor.position);
    if (p.y > this.sectionPlane.constant) return { x: 0, y: 0, visible: false };
    return this.projectWorld(p);
  }

  // ---------------------------------------------------------------- controls

  getControls(): ViewerControl[] {
    return [
      { kind: 'range', id: 'sunAzimuth', label: 'Sun azimuth', min: 0, max: 360, step: 1, value: this.settings.sunAzimuth, unit: '°' },
      { kind: 'range', id: 'sunElevation', label: 'Sun elevation', min: 5, max: 85, step: 1, value: this.settings.sunElevation, unit: '°' },
      { kind: 'range', id: 'exposure', label: 'Exposure', min: 0.2, max: 2.5, step: 0.05, value: this.settings.exposure },
      {
        kind: 'select',
        id: 'toneMapping',
        label: 'Tone mapping',
        value: this.settings.toneMapping,
        options: [
          { value: 'aces', label: 'ACES Filmic' },
          { value: 'agx', label: 'AgX' },
          { value: 'neutral', label: 'Khronos Neutral' },
          { value: 'none', label: 'None (linear)' },
        ],
      },
      { kind: 'toggle', id: 'ao', label: 'Ambient occlusion (GTAO)', value: this.aoEnabled(), description: 'Screen-space AO post-process' },
      { kind: 'toggle', id: 'shadows', label: 'Sun shadows', value: this.shadowsEnabled() },
      {
        kind: 'range',
        id: 'sectionHeight',
        label: 'Section cut height',
        min: 0.5,
        max: this.settings.sectionMax,
        step: 0.5,
        value: this.settings.sectionHeight,
        unit: 'm',
      },
      { kind: 'readout', id: 'antialias', label: 'Anti-aliasing', value: this.aoEnabled() ? (this.profile.antialias ? 'MSAA 4× (composer)' : 'Off') : 'MSAA (default framebuffer)' },
      { kind: 'readout', id: 'treeLod', label: 'Tree LOD (instanced)', value: this.trees ? `${this.treeLod} · ${this.trees.high.count} instances` : 'N/A' },
    ];
  }

  setControl(id: string, value: number | boolean | string | null): void {
    switch (id) {
      case 'sunAzimuth':
      case 'sunElevation':
        this.settings[id] = Number(value);
        this.updateSun();
        break;
      case 'exposure':
        this.settings.exposure = Number(value);
        this.renderer.toneMappingExposure = this.settings.exposure;
        break;
      case 'toneMapping':
        this.settings.toneMapping = String(value);
        this.renderer.toneMapping = TONE_MAPPINGS[this.settings.toneMapping] ?? THREE.ACESFilmicToneMapping;
        this.scene.traverse((o) => {
          const mat = (o as THREE.Mesh).material;
          if (mat) for (const m of Array.isArray(mat) ? mat : [mat]) m.needsUpdate = true;
        });
        break;
      case 'ao':
        this.aoOverride = Boolean(value);
        this.rebuildComposer();
        break;
      case 'shadows':
        this.shadowOverride = Boolean(value);
        this.renderer.shadowMap.enabled = this.shadowsEnabled();
        this.sun.castShadow = this.shadowsEnabled();
        break;
      case 'sectionHeight':
        this.settings.sectionHeight = Number(value);
        this.updateSection();
        break;
      default:
        return;
    }
    this.options.emit({ type: 'controls-changed' });
  }

  override setQuality(profile: QualityProfile): void {
    // A new quality profile resets the manual AO / shadow overrides.
    this.aoOverride = null;
    this.shadowOverride = null;
    super.setQuality(profile);
  }

  protected onDispose(): void {
    this.select(null);
    this.composer?.dispose();
    this.gtao?.dispose();
    this.envMap?.dispose();
    this.scene.environment = null;
    this.dracoLoader?.dispose();
    this.ktx2Loader?.dispose();
    this.model = null;
    this.trees = null;
  }
}

function disposeHighlight(material: THREE.Material | THREE.Material[]): void {
  for (const m of Array.isArray(material) ? material : [material]) if (m.userData.highlightClone) m.dispose();
}
