// Domain + engine-neutral contract types shared by the shell, the content layer and every viewer adapter.
// Business model: Experience → Scene → Asset / PointOfInterest.

export type ViewerType = 'geospatial' | 'mesh' | 'splat' | 'panorama' | 'video';
export const VIEWER_TYPES: readonly ViewerType[] = ['geospatial', 'mesh', 'splat', 'panorama', 'video'];

export type Vec3 = [number, number, number];

/** Typed coordinate expressions. Only convert between kinds when a real transformation/registration exists. */
export interface GeographicCoordinate {
  type: 'geographic';
  /** WGS84 degrees / metres above the ellipsoid. */
  longitude: number;
  latitude: number;
  height: number;
}
export interface LocalCoordinate {
  type: 'local';
  /** Scene-local metres; +Y up unless the scene states otherwise. */
  position: Vec3;
}
export interface SphericalCoordinate {
  type: 'spherical';
  /** Degrees. yaw 0 = image centre, positive to the right; pitch positive up. */
  yaw: number;
  pitch: number;
}
export interface VideoCoordinate {
  type: 'video';
  /** Seconds. The anchor is visible in [start, end]. */
  start: number;
  end: number;
  yaw: number;
  pitch: number;
}
export type Anchor = GeographicCoordinate | LocalCoordinate | SphericalCoordinate | VideoCoordinate;

export interface GeographicCameraState {
  type: 'geographic';
  longitude: number;
  latitude: number;
  height: number;
  /** Degrees. */
  heading: number;
  pitch: number;
  roll: number;
}
export interface LocalCameraState {
  type: 'local';
  position: Vec3;
  target: Vec3;
  fov?: number;
}
export interface SphericalCameraState {
  type: 'spherical';
  yaw: number;
  pitch: number;
  fov: number;
}
export interface VideoCameraState {
  type: 'video';
  yaw: number;
  pitch: number;
  fov: number;
  time?: number;
}
export type CameraState = GeographicCameraState | LocalCameraState | SphericalCameraState | VideoCameraState;

export type AssetFormat =
  | 'glb'
  | 'gltf'
  | '3dtiles'
  | 'sog'
  | 'ply'
  | 'compressed.ply'
  | 'hdr'
  | 'jpg'
  | 'png'
  | 'webp'
  | 'mp4'
  | 'webm';

export type AssetRole =
  | 'primary'
  | 'environment'
  | 'preview'
  | 'tileset'
  | 'anchored-model'
  | 'low-quality';

export interface SceneAsset {
  id: string;
  format: AssetFormat;
  /** Relative to the manifest URL (or absolute https). Never site-root absolute. */
  url: string;
  licenseId: string;
  role?: AssetRole;
  /** Optional geo-anchor for anchored models (GEO-03). */
  anchor?: GeographicCoordinate;
  /** Optional heading in degrees for anchored models (clockwise from north). */
  headingDeg?: number;
  sizeBytes?: number;
}

export type HotspotAction =
  | { type: 'navigate'; targetSceneId: string; keepOrientation?: boolean }
  | { type: 'info' }
  | { type: 'focus' };

export interface PointOfInterest {
  id: string;
  label: string;
  description?: string;
  anchor: Anchor;
  action: HotspotAction;
  /** Optional camera to fly to when the POI is focused. */
  camera?: CameraState;
}

export type Registration = 'independent-example' | 'georeferenced' | 'co-registered';

export interface SceneDefinition {
  schemaVersion: 1;
  id: string;
  type: ViewerType;
  title: string;
  description?: string;
  /** Whether the scene is spatially registered to the others. Default: independent example. */
  registration: Registration;
  assets: SceneAsset[];
  camera: CameraState;
  hotspots: PointOfInterest[];
  /** Free-form viewer options (validated per viewer). */
  options?: Record<string, unknown>;
  /** Absolute URL of the manifest the scene was loaded from (set by the repository). */
  sourceUrl?: string;
}

export interface Experience {
  schemaVersion: 1;
  id: string;
  title: string;
  description?: string;
  disclaimer?: string;
  startSceneId: string;
  sceneIds: string[];
}

export interface LicenseFile {
  path: string;
  bytes: number;
  sha256: string;
}
export interface LicenseRecord {
  id: string;
  title: string;
  kind: string;
  author: string | null;
  sourceUrl: string;
  downloadUrl?: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  downloadedAt: string | null;
  modifications: string[];
  stats?: Record<string, number | string>;
  files: LicenseFile[];
}

// ------------------------------------------------------------------ Quality & metrics

export type QualityLevel = 'low' | 'balanced' | 'high';
export type QualityMode = 'auto' | QualityLevel;

export interface QualityProfile {
  level: QualityLevel;
  /** Multiplier on window.devicePixelRatio, clamped by maxPixelRatio. */
  pixelRatioScale: number;
  maxPixelRatio: number;
  shadows: boolean;
  /** Ambient occlusion post-process (GTAO). */
  ambientOcclusion: boolean;
  antialias: boolean;
  /** Cesium 3D Tiles maximumScreenSpaceError (higher = coarser). */
  tilesScreenSpaceError: number;
  /** Cesium tile cache budget in MB. */
  tilesCacheMB: number;
  /** Gaussian budget; the splat viewer picks the asset variant fitting this budget. */
  splatBudget: number;
  /** Panorama texture tier. */
  textureTier: 'preview' | 'full';
}

export interface PerformanceMetrics {
  viewer: ViewerType | null;
  fps: number | null;
  frameTimeMs: number | null;
  frameTimeP50: number | null;
  frameTimeP95: number | null;
  /** Number of frame samples in the current window. */
  frameSamples: number;
  /** 0..1, null if unknown. */
  loadProgress: number | null;
  drawCalls: number | null;
  triangles: number | null;
  gaussians: number | null;
  /** Estimates derived from resource sizes, NOT measured GPU memory. */
  textureMemoryEstimateBytes: number | null;
  bufferMemoryEstimateBytes: number | null;
  /** Engine resource counters (geometries, textures, entities…) for leak detection. */
  resources: Record<string, number>;
  pixelRatio: number | null;
  notes?: string[];
}

export const emptyMetrics = (viewer: ViewerType | null = null): PerformanceMetrics => ({
  viewer,
  fps: null,
  frameTimeMs: null,
  frameTimeP50: null,
  frameTimeP95: null,
  frameSamples: 0,
  loadProgress: null,
  drawCalls: null,
  triangles: null,
  gaussians: null,
  textureMemoryEstimateBytes: null,
  bufferMemoryEstimateBytes: null,
  resources: {},
  pixelRatio: null,
});

// ------------------------------------------------------------------ Viewer adapter contract

/** Generic, viewer-specific controls rendered by the shell (keyboard accessible, not canvas-only). */
export type ViewerControl =
  | {
      kind: 'range';
      id: string;
      label: string;
      min: number;
      max: number;
      step: number;
      value: number;
      unit?: string;
    }
  | { kind: 'toggle'; id: string; label: string; value: boolean; description?: string }
  | { kind: 'select'; id: string; label: string; value: string; options: { value: string; label: string }[] }
  | { kind: 'action'; id: string; label: string; description?: string }
  | { kind: 'readout'; id: string; label: string; value: string };

export type ViewerEvent =
  | { type: 'progress'; progress: number }
  | { type: 'poi-activate'; poi: PointOfInterest }
  | { type: 'poi-select'; poiId: string | null }
  | { type: 'object-select'; name: string | null; details?: Record<string, string> }
  | { type: 'controls-changed' }
  | { type: 'context-lost' }
  | { type: 'context-restored' }
  | { type: 'warning'; message: string };

export interface ViewerAdapterOptions {
  /** Emits low-frequency events to the orchestrator; never called per frame. */
  emit: (event: ViewerEvent) => void;
  reducedMotion: () => boolean;
  /** Resolve an asset URL relative to the scene manifest / deploy base. */
  resolveUrl: (url: string, scene: SceneDefinition) => string;
}

export interface IViewerAdapter {
  readonly type: ViewerType;
  initialize(host: HTMLElement): Promise<void>;
  loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void>;
  getCameraState(): CameraState;
  setCameraState(state: CameraState): void;
  resetCamera(): void;
  focusPOI(poi: PointOfInterest): Promise<void>;
  setQuality(profile: QualityProfile): void;
  resize(width: number, height: number): void;
  pause(): void;
  resume(): void;
  getMetrics(): PerformanceMetrics;
  getControls(): ViewerControl[];
  setControl(id: string, value: number | boolean | string | null): void;
  /** Optional: warm caches for scenes reachable from the current one (PAN-03). */
  prefetch?(scene: SceneDefinition): void;
  /** Optional: called before a hotspot navigates away (e.g. keep panorama orientation, PAN-02). */
  beforeNavigate?(poi: PointOfInterest): void;
  dispose(): void;
}

export type ViewerFactory = (options: ViewerAdapterOptions) => Promise<IViewerAdapter>;
export type ViewerFactories = Partial<Record<ViewerType, ViewerFactory>>;
