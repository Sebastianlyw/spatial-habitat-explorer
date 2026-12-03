import * as THREE from 'three';
import type { CameraState, PointOfInterest, SceneDefinition, ViewerAdapterOptions, ViewerControl } from '@she/shared-types';
import { abortError, isVideoAnchorActive } from '@she/viewer-core';
import { ThreeViewerBase } from './three-base';
import { LookControls } from './look-controls';
import { createInwardSphere, yawPitchToVector } from './sphere';

/** A video load fails if no loading progress arrives for this long. */
export const VIDEO_STALL_MS = 20_000;

const RADIUS = 500;

const fmt = (s: number) => {
  if (!Number.isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

/**
 * Interactive 360° video: HTMLVideoElement + VideoTexture on an inward sphere, free look, play/pause, seek,
 * mute, fullscreen, time-based spherical hotspots and explicit playback error handling.
 */
export class VideoViewer extends ThreeViewerBase {
  readonly type = 'video' as const;
  protected camera = new THREE.PerspectiveCamera(75, 1, 0.1, 2000);
  private look!: LookControls;
  private video: HTMLVideoElement | null = null;
  private texture: THREE.VideoTexture | null = null;
  private sphere!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private ui!: {
    root: HTMLDivElement;
    play: HTMLButtonElement;
    mute: HTMLButtonElement;
    seek: HTMLInputElement;
    time: HTMLSpanElement;
    full: HTMLButtonElement;
    error: HTMLDivElement;
  };
  private wantsPlay = true;
  private keepOrientation = false;
  private seeking = false;

  constructor(options: ViewerAdapterOptions) {
    super(options);
  }

  protected async onInitialize(): Promise<void> {
    this.sphere = new THREE.Mesh(createInwardSphere(RADIUS), new THREE.MeshBasicMaterial());
    this.sphere.visible = false;
    this.scene.add(this.sphere);
    this.look = new LookControls(this.host, this.camera, this.options.reducedMotion);
    this.host.setAttribute('aria-label', '360° video. Arrow keys look around; use the player controls below.');
    this.bag.add(() => this.look.dispose());
    this.buildUi();
  }

  private buildUi(): void {
    const root = document.createElement('div');
    root.className = 'she-video-controls';
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'Video controls');
    const mkBtn = (label: string, text: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'she-video-btn';
      b.setAttribute('aria-label', label);
      b.textContent = text;
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      return b;
    };
    const play = mkBtn('Play', '▶');
    const mute = mkBtn('Unmute', '🔇');
    const full = mkBtn('Full screen', '⛶');
    const seek = document.createElement('input');
    seek.type = 'range';
    seek.min = '0';
    seek.max = '0';
    seek.step = '0.1';
    seek.value = '0';
    seek.className = 'she-video-seek';
    seek.setAttribute('aria-label', 'Seek');
    seek.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.seeking = true;
    });
    seek.addEventListener('keydown', (e) => e.stopPropagation());
    const time = document.createElement('span');
    time.className = 'she-video-time';
    time.textContent = '0:00 / 0:00';
    const error = document.createElement('div');
    error.className = 'she-video-error';
    error.setAttribute('role', 'alert');
    error.hidden = true;
    root.append(play, seek, time, mute, full);
    this.host.append(root, error);
    this.ui = { root, play, mute, seek, time, full, error };
    this.bag.add(() => {
      root.remove();
      error.remove();
    });

    this.bag.listen(play, 'click', () => this.togglePlay());
    this.bag.listen(mute, 'click', () => {
      if (!this.video) return;
      this.video.muted = !this.video.muted;
      this.syncUi();
    });
    this.bag.listen(seek, 'input', () => {
      if (this.video) this.video.currentTime = Number(seek.value);
    });
    this.bag.listen(seek, 'change', () => (this.seeking = false));
    this.bag.listen(full, 'click', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void this.host.requestFullscreen?.().catch(() => this.options.emit({ type: 'warning', message: 'Fullscreen is not available.' }));
    });
    this.bag.listen(this.host, 'keydown', (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        this.togglePlay();
      }
    });
  }

  private togglePlay(): void {
    if (!this.video) return;
    if (this.video.paused) {
      this.wantsPlay = true;
      void this.video.play().catch((e) => this.showError(`Playback failed: ${(e as Error).message}`));
    } else {
      this.wantsPlay = false;
      this.video.pause();
    }
    this.syncUi();
  }

  private syncUi(): void {
    const v = this.video;
    if (!v) return;
    this.ui.play.textContent = v.paused ? '▶' : '❚❚';
    this.ui.play.setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
    this.ui.mute.textContent = v.muted ? '🔇' : '🔊';
    this.ui.mute.setAttribute('aria-label', v.muted ? 'Unmute' : 'Mute');
    if (Number.isFinite(v.duration)) this.ui.seek.max = String(v.duration);
    if (!this.seeking) this.ui.seek.value = String(v.currentTime);
    this.ui.seek.setAttribute('aria-valuetext', `${fmt(v.currentTime)} of ${fmt(v.duration)}`);
    this.ui.time.textContent = `${fmt(v.currentTime)} / ${fmt(v.duration)}`;
    // HAVE_FUTURE_DATA (3) or better means playback can continue; anything less while playing is buffering.
    this.ui.root.classList.toggle('is-buffering', !v.paused && v.readyState < 3);
  }

  private showError(message: string | null): void {
    this.ui.error.hidden = !message;
    this.ui.error.textContent = message ?? '';
    if (message) this.options.emit({ type: 'warning', message });
  }

  async loadScene(scene: SceneDefinition, signal: AbortSignal): Promise<void> {
    const asset = scene.assets.find((a) => a.format === 'mp4' || a.format === 'webm');
    if (!asset) throw new Error(`Video scene "${scene.id}" has no video asset`);
    this.releaseVideo();
    this.showError(null);
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.playsInline = true;
    video.muted = true; // autoplay policies require muted start; the user can unmute
    video.loop = scene.options?.loop !== false;
    video.preload = 'auto';
    video.setAttribute('webkit-playsinline', 'true');
    this.video = video;

    const url = this.options.resolveUrl(asset.url, scene);
    await new Promise<void>((resolve, reject) => {
      // Watchdog: some engines can stall without firing `error`; fail visibly (→ Retry) instead of loading forever.
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      const stall = () => {
        cleanup();
        reject(new Error(`Video did not finish loading (no progress for ${Math.round(VIDEO_STALL_MS / 1000)} s). Check the connection and retry.`));
      };
      const arm = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(stall, VIDEO_STALL_MS);
      };
      const cleanup = () => {
        clearTimeout(stallTimer);
        video.removeEventListener('loadedmetadata', arm);
        video.removeEventListener('loadeddata', ok);
        video.removeEventListener('error', fail);
        video.removeEventListener('progress', prog);
        signal.removeEventListener('abort', abort);
      };
      const ok = () => {
        cleanup();
        resolve();
      };
      const fail = () => {
        cleanup();
        const code = video.error?.code;
        const reason = code === 4 ? 'format not supported or file missing' : code === 2 ? 'network error' : code === 3 ? 'decode error' : 'unknown error';
        reject(new Error(`Video failed to load (${reason}).`));
      };
      const abort = () => {
        cleanup();
        reject(abortError());
      };
      let lastBuffered = 0;
      const prog = () => {
        // Only real progress (more data buffered) resets the watchdog: WebKit can emit `progress` with no data.
        const end = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
        if (end > lastBuffered) {
          lastBuffered = end;
          arm();
        }
        if (video.duration > 0 && video.buffered.length) {
          const p = video.buffered.end(video.buffered.length - 1) / video.duration;
          this.loadProgress = p;
          this.options.emit({ type: 'progress', progress: Math.min(0.95, p) });
        }
      };
      video.addEventListener('loadeddata', ok);
      video.addEventListener('loadedmetadata', arm);
      video.addEventListener('error', fail);
      video.addEventListener('progress', prog);
      signal.addEventListener('abort', abort, { once: true });
      video.src = url;
      video.load();
      arm();
    }).catch((e) => {
      if (this.video === video) this.releaseVideo();
      throw e;
    });

    const onTime = () => this.syncUi();
    const onError = () => this.showError('Video playback error. Use “Retry” in the status bar or reload the scene.');
    for (const [ev, fn] of [
      ['timeupdate', onTime],
      ['play', onTime],
      ['pause', onTime],
      ['durationchange', onTime],
      ['volumechange', onTime],
      ['error', onError],
      ['waiting', onTime],
      ['playing', onTime],
      ['canplay', onTime],
    ] as const) {
      video.addEventListener(ev, fn);
    }

    this.texture = new THREE.VideoTexture(video);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.sphere.material.map = this.texture;
    this.sphere.material.needsUpdate = true;
    this.sphere.visible = true;

    const keep = this.keepOrientation && this.currentScene !== null;
    this.keepOrientation = false;
    this.currentScene = scene;
    if (!keep && scene.camera.type === 'video') {
      this.look.set(scene.camera.yaw, scene.camera.pitch, scene.camera.fov);
      if (scene.camera.time) video.currentTime = scene.camera.time;
    }
    this.hotspots.setHotspots(scene.hotspots);
    this.wantsPlay = scene.options?.autoplay !== false;
    this.loadProgress = 1;
    this.syncUi();
  }

  private releaseVideo(): void {
    this.sphere.material.map = null;
    this.sphere.visible = false;
    this.texture?.dispose();
    this.texture = null;
    if (this.video) {
      const v = this.video;
      v.pause();
      v.removeAttribute('src');
      v.load(); // releases the media resource / decoder
      this.video = null;
    }
  }

  override resume(): void {
    super.resume();
    if (this.video && this.wantsPlay && this.video.paused) {
      void this.video.play().catch(() => {
        // Autoplay can be blocked even when muted; show the play button state instead of failing.
        this.wantsPlay = false;
        this.syncUi();
      });
    }
  }

  override pause(): void {
    super.pause();
    this.video?.pause();
  }

  override beforeNavigate(poi: PointOfInterest): void {
    this.keepOrientation = poi.action.type === 'navigate' && !!poi.action.keepOrientation;
  }

  protected update(dt: number): void {
    this.look.update(dt);
  }

  protected projectPoi(poi: PointOfInterest) {
    if (poi.anchor.type !== 'video') return null;
    const t = this.video?.currentTime ?? 0;
    if (!isVideoAnchorActive(poi.anchor, t)) return { x: 0, y: 0, visible: false };
    return this.projectWorld(yawPitchToVector(poi.anchor.yaw, poi.anchor.pitch, RADIUS * 0.9));
  }

  getCameraState(): CameraState {
    return { type: 'video', yaw: this.look.yaw, pitch: this.look.pitch, fov: this.look.fov, time: this.video?.currentTime ?? 0 };
  }

  setCameraState(state: CameraState): void {
    if (state.type === 'video' || state.type === 'spherical') this.look.set(state.yaw, state.pitch, state.fov);
    if (state.type === 'video' && state.time !== undefined && this.video) this.video.currentTime = state.time;
  }

  async focusPOI(poi: PointOfInterest): Promise<void> {
    this.hotspots.setSelected(poi.id);
    if (poi.anchor.type === 'video') {
      this.look.set(poi.anchor.yaw, poi.anchor.pitch);
      if (this.video) this.video.currentTime = poi.anchor.start;
    }
  }

  getControls(): ViewerControl[] {
    const v = this.video;
    return [
      { kind: 'range', id: 'fov', label: 'Field of view', min: 30, max: 100, step: 1, value: Math.round(this.look.fov), unit: '°' },
      { kind: 'readout', id: 'resolution', label: 'Video', value: v ? `${v.videoWidth}×${v.videoHeight}, ${fmt(v.duration)}` : 'N/A' },
      { kind: 'action', id: 'restart', label: 'Restart video' },
    ];
  }

  setControl(id: string, value: number | boolean | string | null): void {
    if (id === 'fov') this.look.set(this.look.yaw, this.look.pitch, Number(value));
    if (id === 'restart' && this.video) {
      this.video.currentTime = 0;
      this.wantsPlay = true;
      void this.video.play().catch(() => undefined);
    }
    this.options.emit({ type: 'controls-changed' });
  }

  override getMetrics() {
    const m = super.getMetrics();
    m.resources.videoElements = this.video ? 1 : 0;
    return m;
  }

  protected onDispose(): void {
    this.releaseVideo();
  }
}
