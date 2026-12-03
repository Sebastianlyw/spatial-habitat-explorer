import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type {
  CameraState,
  GeographicCameraState,
  GeographicCoordinate,
  IViewerAdapter,
  PerformanceMetrics,
  PointOfInterest,
  QualityProfile,
  SceneDefinition,
  ViewerAdapterOptions,
  ViewerControl,
} from '@she/shared-types';
import { emptyMetrics } from '@she/shared-types';
import { FrameStats, pixelRatioFor, QUALITY_PROFILES } from '@she/performance-monitor';
import { abortable, DisposableBag, enuToEcefMatrix, geodesicDistance, HotspotLayer, throwIfAborted, watchContextLoss } from '@she/viewer-core';

export interface CesiumViewerConfig {
  /** Optional Cesium ion token (public, domain-restricted). Without it the viewer uses OSM + ellipsoid. */
  ionToken?: string;
}

interface GeoOptions {
  imagery?: 'osm' | 'natural-earth' | 'ion';
  /** Show a "fictional data" banner text in the credits. */
  dataNote?: string;
}

type ImagerySource = 'ion' | 'osm' | 'natural-earth';

/**
 * Geospatial explorer (CesiumJS): imagery with attribution and offline fallback, 3D Tiles with SSE / cache
 * budgets, a geo-anchored GLB placed through an explicit WGS84 → ENU transform, POIs, fly-to, home and a
 * WGS84 geodesic distance tool.
 */
export class CesiumViewer implements IViewerAdapter {
  readonly type = 'geospatial' as const;
  private viewer!: Cesium.Viewer;
  private host!: HTMLElement;
  private readonly bag = new DisposableBag();
  private readonly stats = new FrameStats(120);
  private hotspots!: HotspotLayer;
  private profile: QualityProfile = QUALITY_PROFILES.balanced;
  private scene: SceneDefinition | null = null;
  private tileset: Cesium.Cesium3DTileset | null = null;
  private model: Cesium.Model | null = null;
  private poiEntities: Cesium.Entity[] = [];
  private imagery: ImagerySource = 'osm';
  private imageryErrors = 0;
  private running = false;
  private disposed = false;
  private loadProgress: number | null = null;
  private measuring = false;
  private measurePoints: Cesium.Cartographic[] = [];
  private measureEntities: Cesium.Entity[] = [];
  private lastMeasure: string | null = null;
  private terrainOffset = 0;
  private readonly scratch = new Cesium.Cartesian2();

  constructor(
    private readonly options: ViewerAdapterOptions,
    private readonly config: CesiumViewerConfig = {},
  ) {}

  async initialize(host: HTMLElement): Promise<void> {
    this.host = host;
    host.classList.add('she-cesium-host');
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.inset = '0';
    host.appendChild(container);
    if (this.config.ionToken) Cesium.Ion.defaultAccessToken = this.config.ionToken;

    this.viewer = new Cesium.Viewer(container, {
      baseLayer: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      animation: false,
      timeline: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      vrButton: false,
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      useBrowserRecommendedResolution: false,
      requestRenderMode: false,
      msaaSamples: 4,
      // Errors are surfaced by our own StatusOverlay; Cesium's panel would cover its Retry / Restore buttons.
      showRenderLoopErrors: false,
    });
    const v = this.viewer;
    v.scene.globe.depthTestAgainstTerrain = false;
    v.scene.globe.enableLighting = false;
    if (v.scene.skyAtmosphere) v.scene.skyAtmosphere.show = true;
    v.scene.rethrowRenderErrors = false;
    v.useDefaultRenderLoop = false;
    this.bag.add(v.scene.renderError.addEventListener((_s: unknown, err: unknown) => this.options.emit({ type: 'warning', message: `Render error: ${String(err)}` })));
    this.bag.add(v.scene.postRender.addEventListener(() => this.onPostRender()));
    this.bag.add(watchContextLoss(v.scene.canvas, () => this.options.emit({ type: 'context-lost' }), () => this.options.emit({ type: 'context-restored' })));
    v.scene.canvas.setAttribute('aria-hidden', 'true');
    host.tabIndex = 0;
    host.setAttribute('aria-label', 'Map view. Drag to rotate the globe, scroll to zoom, right-drag to tilt. Use the hotspot list to fly to places.');

    this.hotspots = new HotspotLayer(host, (poi) => this.activatePoi(poi));
    this.bag.add(() => this.hotspots.dispose());

    const handler = new Cesium.ScreenSpaceEventHandler(v.scene.canvas);
    handler.setInputAction((e: { position: Cesium.Cartesian2 }) => this.onClick(e.position), Cesium.ScreenSpaceEventType.LEFT_CLICK);
    this.bag.add(() => handler.destroy());
    this.bag.listen(host, 'keydown', (e: KeyboardEvent) => this.onKey(e));
  }

  // ---------------------------------------------------------------- imagery with fallback (GEO-01)

  private async setImagery(source: ImagerySource): Promise<void> {
    const layers = this.viewer.imageryLayers;
    layers.removeAll(true);
    this.imagery = source;
    this.imageryErrors = 0;
    let provider: Cesium.ImageryProvider;
    if (source === 'ion') {
      provider = await Cesium.IonImageryProvider.fromAssetId(2);
    } else if (source === 'osm') {
      provider = new Cesium.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' });
    } else {
      provider = await Cesium.TileMapServiceImageryProvider.fromUrl(Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'));
    }
    layers.addImageryProvider(provider);
    if (source !== 'natural-earth') {
      const remove = provider.errorEvent.addEventListener(() => {
        this.imageryErrors++;
        // Repeated tile failures → switch to the bundled offline imagery and tell the user why.
        if (this.imageryErrors === 8 && this.imagery === source && !this.disposed) {
          this.options.emit({ type: 'warning', message: `${source.toUpperCase()} imagery unavailable — switched to offline Natural Earth II.` });
          void this.setImagery('natural-earth');
        }
      });
      this.bag.add(remove);
    }
  }

  async loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void> {
    const opts = (scene.options ?? {}) as GeoOptions;
    this.loadProgress = 0.05;
    this.options.emit({ type: 'progress', progress: 0.05 });
    const wanted: ImagerySource = this.config.ionToken && opts.imagery === 'ion' ? 'ion' : opts.imagery === 'natural-earth' ? 'natural-earth' : 'osm';
    if (this.imagery !== wanted || this.viewer.imageryLayers.length === 0) {
      try {
        await abortable(this.setImagery(wanted), signal);
      } catch (e) {
        throwIfAborted(signal);
        this.options.emit({ type: 'warning', message: `Imagery failed (${String(e)}); using offline Natural Earth II.` });
        await this.setImagery('natural-earth');
      }
    }
    if (this.config.ionToken && !(this.viewer.terrainProvider instanceof Cesium.CesiumTerrainProvider)) {
      try {
        this.viewer.terrainProvider = await abortable(Cesium.createWorldTerrainAsync(), signal);
      } catch (e) {
        throwIfAborted(signal);
        this.options.emit({ type: 'warning', message: `World terrain unavailable (${String(e)}); using the WGS84 ellipsoid.` });
      }
    }

    this.clearContent();
    const tilesetAsset = scene.assets.find((a) => a.format === '3dtiles');
    const modelAsset = scene.assets.find((a) => a.format === 'glb' && a.anchor);
    const origin = tilesetAsset?.anchor ?? modelAsset?.anchor;
    this.terrainOffset = 0;
    if (origin && this.config.ionToken && this.viewer.terrainProvider instanceof Cesium.CesiumTerrainProvider) {
      // Sit the (ellipsoid-height) content on real terrain when world terrain is enabled.
      try {
        const [c] = await abortable(
          Cesium.sampleTerrainMostDetailed(this.viewer.terrainProvider, [Cesium.Cartographic.fromDegrees(origin.longitude, origin.latitude)]),
          signal,
        );
        this.terrainOffset = c?.height ?? 0;
      } catch {
        this.terrainOffset = 0;
      }
    }

    if (tilesetAsset) {
      const url = this.options.resolveUrl(tilesetAsset.url, scene);
      const ts = await abortable(
        Cesium.Cesium3DTileset.fromUrl(url, {
          maximumScreenSpaceError: this.profile.tilesScreenSpaceError,
          dynamicScreenSpaceError: true,
          foveatedScreenSpaceError: true,
          cacheBytes: this.profile.tilesCacheMB * 1024 * 1024,
          maximumCacheOverflowBytes: (this.profile.tilesCacheMB * 1024 * 1024) / 2,
          modelMatrix: tilesetAsset.anchor ? this.enuMatrix(tilesetAsset.anchor, tilesetAsset.headingDeg) : undefined,
        }),
        signal,
      ).catch((e) => {
        if (signal.aborted) throw e;
        throw new Error(`3D Tiles failed to load from ${url}: ${String((e as Error).message ?? e)}`);
      });
      if (signal.aborted) {
        ts.destroy();
        throwIfAborted(signal);
      }
      this.tileset = this.viewer.scene.primitives.add(ts);
      ts.loadProgress.addEventListener((pending: number, processing: number) => {
        if (this.loadProgress !== null && this.loadProgress < 1 && pending + processing > 0) {
          this.options.emit({ type: 'progress', progress: Math.min(0.9, this.loadProgress) });
        }
      });
    }
    this.loadProgress = 0.6;
    this.options.emit({ type: 'progress', progress: 0.6 });

    if (modelAsset?.anchor) {
      const url = this.options.resolveUrl(modelAsset.url, scene);
      const model = await abortable(
        Cesium.Model.fromGltfAsync({ url, modelMatrix: this.enuMatrix(modelAsset.anchor, modelAsset.headingDeg), id: 'anchored-model' }),
        signal,
      );
      if (signal.aborted) {
        model.destroy();
        throwIfAborted(signal);
      }
      this.model = this.viewer.scene.primitives.add(model);
    }

    for (const poi of scene.hotspots) {
      if (poi.anchor.type !== 'geographic') continue;
      const e = this.viewer.entities.add({
        id: `poi:${poi.id}`,
        position: this.toCartesian(poi.anchor),
        point: {
          pixelSize: 10,
          color: Cesium.Color.fromCssColorString('#38bdf8'),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      this.poiEntities.push(e);
    }
    this.scene = scene;
    this.hotspots.setHotspots(scene.hotspots);
    this.applyQuality();
    this.setCameraState(scene.camera);
    this.loadProgress = 1;
    this.options.emit({ type: 'progress', progress: 1 });
    this.options.emit({ type: 'controls-changed' });
  }

  /** ENU frame at a WGS84 anchor (our own geodesy, see viewer-core/geo.ts), with heading about Up. */
  private enuMatrix(anchor: GeographicCoordinate, headingDeg = 0): Cesium.Matrix4 {
    const origin = { ...anchor, height: anchor.height + this.terrainOffset };
    const m = Cesium.Matrix4.fromArray(enuToEcefMatrix(origin));
    if (!headingDeg) return m;
    // Heading is clockwise from north → rotation of −heading about the local Up (Z) axis.
    const rot = Cesium.Matrix4.fromRotation(Cesium.Matrix3.fromRotationZ(Cesium.Math.toRadians(-headingDeg)));
    return Cesium.Matrix4.multiply(m, rot, new Cesium.Matrix4());
  }

  private toCartesian(a: GeographicCoordinate): Cesium.Cartesian3 {
    return Cesium.Cartesian3.fromDegrees(a.longitude, a.latitude, a.height + this.terrainOffset);
  }

  private clearContent(): void {
    for (const e of this.poiEntities) this.viewer.entities.remove(e);
    this.poiEntities = [];
    this.clearMeasure();
    if (this.tileset) this.viewer.scene.primitives.remove(this.tileset); // primitives destroy on remove
    if (this.model) this.viewer.scene.primitives.remove(this.model);
    this.tileset = null;
    this.model = null;
  }

  // ---------------------------------------------------------------- interaction

  private onClick(position: Cesium.Cartesian2): void {
    if (this.measuring) {
      this.addMeasurePoint(position);
      return;
    }
    const picked = this.viewer.scene.pick(position) as { id?: Cesium.Entity | string } | undefined;
    const id = typeof picked?.id === 'string' ? picked.id : picked?.id?.id;
    if (typeof id === 'string' && id.startsWith('poi:')) {
      const poi = this.scene?.hotspots.find((h) => `poi:${h.id}` === id);
      if (poi) this.activatePoi(poi);
    } else if (id === 'anchored-model' || picked?.id === 'anchored-model') {
      this.options.emit({ type: 'object-select', name: 'Habitat Museum (geo-anchored GLB)', details: { Frame: 'ENU at anchor', Units: 'metres' } });
    }
  }

  private activatePoi(poi: PointOfInterest): void {
    this.hotspots.setSelected(poi.id);
    this.options.emit({ type: 'poi-select', poiId: poi.id });
    if (poi.action.type === 'navigate') this.options.emit({ type: 'poi-activate', poi });
    else void this.focusPOI(poi);
  }

  private onKey(e: KeyboardEvent): void {
    const cam = this.viewer.camera;
    const h = cam.positionCartographic.height;
    const move = Math.max(5, h * 0.05);
    switch (e.key) {
      case 'ArrowUp':
        cam.moveForward(move);
        break;
      case 'ArrowDown':
        cam.moveBackward(move);
        break;
      case 'ArrowLeft':
        cam.moveLeft(move);
        break;
      case 'ArrowRight':
        cam.moveRight(move);
        break;
      case '+':
      case '=':
        cam.zoomIn(h * 0.2);
        break;
      case '-':
        cam.zoomOut(h * 0.25);
        break;
      case 'q':
        cam.lookLeft(Cesium.Math.toRadians(5));
        break;
      case 'e':
        cam.lookRight(Cesium.Math.toRadians(5));
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  // ---------------------------------------------------------------- measurement (GEO-05)

  private addMeasurePoint(position: Cesium.Cartesian2): void {
    const scene = this.viewer.scene;
    let cart: Cesium.Cartesian3 | undefined;
    if (scene.pickPositionSupported) cart = scene.pickPosition(position);
    cart ??= this.viewer.camera.pickEllipsoid(position, scene.globe.ellipsoid);
    if (!cart) return;
    const c = Cesium.Cartographic.fromCartesian(cart);
    if (this.measurePoints.length >= 2) this.clearMeasure();
    this.measurePoints.push(c);
    this.measureEntities.push(
      this.viewer.entities.add({ position: cart, point: { pixelSize: 8, color: Cesium.Color.YELLOW, disableDepthTestDistance: Number.POSITIVE_INFINITY } }),
    );
    if (this.measurePoints.length === 2) {
      const [a, b] = this.measurePoints as [Cesium.Cartographic, Cesium.Cartographic];
      const toDeg = (p: Cesium.Cartographic) => ({ longitude: Cesium.Math.toDegrees(p.longitude), latitude: Cesium.Math.toDegrees(p.latitude) });
      const geo = geodesicDistance(toDeg(a), toDeg(b));
      const dh = b.height - a.height;
      this.lastMeasure = `${formatDistance(geo)} geodesic · Δh ${dh.toFixed(1)} m`;
      this.measureEntities.push(
        this.viewer.entities.add({
          polyline: {
            positions: [Cesium.Cartographic.toCartesian(a), Cesium.Cartographic.toCartesian(b)],
            width: 3,
            material: Cesium.Color.YELLOW,
            arcType: Cesium.ArcType.GEODESIC,
            clampToGround: false,
          },
          position: Cesium.Cartesian3.midpoint(Cesium.Cartographic.toCartesian(a), Cesium.Cartographic.toCartesian(b), new Cesium.Cartesian3()),
          label: {
            text: formatDistance(geo),
            font: '14px sans-serif',
            fillColor: Cesium.Color.BLACK,
            showBackground: true,
            backgroundColor: Cesium.Color.YELLOW,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            pixelOffset: new Cesium.Cartesian2(0, -16),
          },
        }),
      );
      this.options.emit({ type: 'controls-changed' });
    }
  }

  private clearMeasure(): void {
    for (const e of this.measureEntities) this.viewer.entities.remove(e);
    this.measureEntities = [];
    this.measurePoints = [];
  }

  // ---------------------------------------------------------------- render loop

  private renderFrame = () => {
    if (!this.running || this.disposed) return;
    this.rafId = requestAnimationFrame(this.renderFrame);
    this.viewer.resize();
    this.viewer.render();
  };
  private rafId: number | null = null;

  private onPostRender(): void {
    this.stats.tick(performance.now());
    const cameraPos = this.viewer.camera.positionWC;
    this.hotspots.update((poi) => {
      if (poi.anchor.type !== 'geographic') return null;
      const p = this.toCartesian(poi.anchor);
      // Horizon test: the point faces the camera if (camera − p) · surfaceNormal(p) > 0.
      const n = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(p, new Cesium.Cartesian3());
      const toCam = Cesium.Cartesian3.subtract(cameraPos, p, new Cesium.Cartesian3());
      if (Cesium.Cartesian3.dot(n, toCam) <= 0) return { x: 0, y: 0, visible: false };
      const w = Cesium.SceneTransforms.worldToWindowCoordinates(this.viewer.scene, p, this.scratch);
      if (!w) return { x: 0, y: 0, visible: false };
      const visible = w.x >= 0 && w.y >= 0 && w.x <= this.host.clientWidth && w.y <= this.host.clientHeight;
      return { x: w.x, y: w.y, visible };
    });
  }

  // ---------------------------------------------------------------- IViewerAdapter

  getCameraState(): CameraState {
    const c = this.viewer.camera;
    const p = c.positionCartographic;
    return {
      type: 'geographic',
      longitude: Cesium.Math.toDegrees(p.longitude),
      latitude: Cesium.Math.toDegrees(p.latitude),
      height: p.height,
      heading: Cesium.Math.toDegrees(c.heading),
      pitch: Cesium.Math.toDegrees(c.pitch),
      roll: Cesium.Math.toDegrees(c.roll),
    };
  }

  setCameraState(state: CameraState): void {
    if (state.type !== 'geographic') return;
    this.viewer.camera.cancelFlight();
    this.viewer.camera.setView(this.viewFor(state));
  }

  private viewFor(s: GeographicCameraState) {
    return {
      destination: Cesium.Cartesian3.fromDegrees(s.longitude, s.latitude, s.height + this.terrainOffset),
      orientation: { heading: Cesium.Math.toRadians(s.heading), pitch: Cesium.Math.toRadians(s.pitch), roll: Cesium.Math.toRadians(s.roll) },
    };
  }

  resetCamera(): void {
    if (!this.scene || this.scene.camera.type !== 'geographic') return;
    this.viewer.camera.flyTo({ ...this.viewFor(this.scene.camera), duration: this.options.reducedMotion() ? 0 : 1.2 });
  }

  focusPOI(poi: PointOfInterest): Promise<void> {
    this.hotspots.setSelected(poi.id);
    const duration = this.options.reducedMotion() ? 0 : 1.6;
    return new Promise((resolve) => {
      if (poi.camera?.type === 'geographic') {
        this.viewer.camera.flyTo({ ...this.viewFor(poi.camera), duration, complete: resolve, cancel: resolve });
      } else if (poi.anchor.type === 'geographic') {
        const target = this.toCartesian(poi.anchor);
        this.viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 120), {
          duration,
          offset: new Cesium.HeadingPitchRange(this.viewer.camera.heading, Cesium.Math.toRadians(-35), 450),
          complete: resolve,
          cancel: resolve,
        });
      } else resolve();
    });
  }

  setQuality(profile: QualityProfile): void {
    this.profile = profile;
    this.applyQuality();
  }

  /** GEO-04: screen-space error and cache budgets per quality level; resolution scale for DPR. */
  private applyQuality(): void {
    if (!this.viewer) return;
    const p = this.profile;
    this.viewer.resolutionScale = pixelRatioFor(p, globalThis.devicePixelRatio || 1);
    const globe = this.viewer.scene.globe;
    globe.maximumScreenSpaceError = p.level === 'low' ? 4 : p.level === 'balanced' ? 2 : 1.5;
    globe.tileCacheSize = p.level === 'low' ? 60 : p.level === 'balanced' ? 100 : 200;
    this.viewer.scene.postProcessStages.fxaa.enabled = p.antialias;
    if (this.tileset) {
      this.tileset.maximumScreenSpaceError = p.tilesScreenSpaceError;
      this.tileset.cacheBytes = p.tilesCacheMB * 1024 * 1024;
      this.tileset.maximumCacheOverflowBytes = (p.tilesCacheMB * 1024 * 1024) / 2;
    }
    if (this.model) this.model.shadows = p.shadows ? Cesium.ShadowMode.ENABLED : Cesium.ShadowMode.DISABLED;
  }

  resize(): void {
    this.viewer?.resize();
  }

  pause(): void {
    this.running = false;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  resume(): void {
    if (this.disposed || this.running) return;
    this.running = true;
    this.stats.resetClock();
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  getMetrics(): PerformanceMetrics {
    const s = this.stats.summary();
    const m = emptyMetrics('geospatial');
    return {
      ...m,
      fps: this.running ? s.fps : null,
      frameTimeMs: s.frameTimeMs,
      frameTimeP50: s.p50,
      frameTimeP95: s.p95,
      frameSamples: s.samples,
      loadProgress: this.loadProgress,
      // Cesium tracks tileset GPU/CPU memory from its own resource sizes — still an estimate.
      bufferMemoryEstimateBytes: this.tileset ? this.tileset.totalMemoryUsageInBytes : null,
      pixelRatio: this.viewer?.resolutionScale ?? null,
      resources: {
        primitives: this.viewer ? this.viewer.scene.primitives.length : 0,
        entities: this.viewer ? this.viewer.entities.values.length : 0,
        imageryLayers: this.viewer ? this.viewer.imageryLayers.length : 0,
        hotspots: this.hotspots?.count ?? 0,
      },
      notes: ['Draw calls are not exposed by CesiumJS public API.'],
    };
  }

  getControls(): ViewerControl[] {
    const controls: ViewerControl[] = [
      { kind: 'toggle', id: 'measure', label: 'Measure distance', value: this.measuring, description: 'Click two points. WGS84 ellipsoid geodesic (Vincenty); heights ignored.' },
      { kind: 'readout', id: 'measurement', label: 'Last measurement', value: this.lastMeasure ?? '—' },
      {
        kind: 'select',
        id: 'imagery',
        label: 'Base imagery',
        value: this.imagery,
        options: [
          { value: 'osm', label: 'OpenStreetMap' },
          { value: 'natural-earth', label: 'Natural Earth II (offline)' },
          ...(this.config.ionToken ? [{ value: 'ion', label: 'Cesium ion (Bing)' }] : []),
        ],
      },
      { kind: 'readout', id: 'sse', label: 'Tiles max SSE / cache', value: `${this.profile.tilesScreenSpaceError} px / ${this.profile.tilesCacheMB} MB` },
      { kind: 'readout', id: 'terrain', label: 'Terrain', value: this.config.ionToken ? 'Cesium World Terrain' : 'WGS84 ellipsoid (no token)' },
    ];
    return controls;
  }

  setControl(id: string, value: number | boolean | string | null): void {
    if (id === 'measure') {
      this.measuring = Boolean(value);
      if (!this.measuring) this.clearMeasure();
      this.host.classList.toggle('is-measuring', this.measuring);
    } else if (id === 'imagery' && (value === 'osm' || value === 'natural-earth' || value === 'ion')) {
      void this.setImagery(value);
    }
    this.options.emit({ type: 'controls-changed' });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pause();
    this.bag.dispose();
    try {
      if (this.viewer && !this.viewer.isDestroyed()) this.viewer.destroy();
    } catch (e) {
      console.warn('[cesium] destroy failed', e);
    }
    this.host?.replaceChildren();
  }
}

function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(3)} km` : `${m.toFixed(1)} m`;
}

