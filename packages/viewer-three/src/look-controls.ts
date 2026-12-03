import type * as THREE from 'three';
import { clamp, DisposableBag, wrapDegrees } from '@she/viewer-core';

/**
 * Look-around controls for inward-facing spheres (panorama / 360 video):
 * mouse drag + touch drag rotate, wheel + pinch change FOV, arrow keys / +/- for keyboard users.
 * Damped by default; reduced-motion disables inertia.
 */
export class LookControls {
  yaw = 0;
  pitch = 0;
  fov = 75;
  minFov = 30;
  maxFov = 100;
  private velYaw = 0;
  private velPitch = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchStart: { dist: number; fov: number } | null = null;
  private readonly bag = new DisposableBag();
  private moved = 0;
  private lastMoveTime = 0;

  constructor(
    private readonly element: HTMLElement,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly reducedMotion: () => boolean,
  ) {
    element.tabIndex = 0;
    element.style.touchAction = 'none';
    element.setAttribute('aria-roledescription', '360° view');
    element.setAttribute('aria-label', 'Panorama view. Use arrow keys to look around, plus and minus to zoom.');
    this.bag.listen(element, 'pointerdown', this.onDown);
    this.bag.listen(element, 'pointermove', this.onMove);
    this.bag.listen(element, 'pointerup', this.onUp);
    this.bag.listen(element, 'pointercancel', this.onUp);
    this.bag.listen(element, 'wheel', this.onWheel, { passive: false });
    this.bag.listen(element, 'keydown', this.onKey);
  }

  /** Total pointer travel of the last gesture in px — lets click handlers ignore drags. */
  get lastGestureTravel(): number {
    return this.moved;
  }

  set(yaw: number, pitch: number, fov = this.fov): void {
    this.yaw = wrapDegrees(yaw);
    this.pitch = clamp(pitch, -85, 85);
    this.fov = clamp(fov, this.minFov, this.maxFov);
    this.velYaw = this.velPitch = 0;
  }

  update(dt: number): void {
    if (!this.pointers.size && (this.velYaw || this.velPitch)) {
      this.yaw = wrapDegrees(this.yaw + this.velYaw * dt);
      this.pitch = clamp(this.pitch + this.velPitch * dt, -85, 85);
      const decay = Math.pow(0.02, dt);
      this.velYaw *= decay;
      this.velPitch *= decay;
      if (Math.abs(this.velYaw) < 0.5 && Math.abs(this.velPitch) < 0.5) this.velYaw = this.velPitch = 0;
    }
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = (-this.yaw * Math.PI) / 180;
    this.camera.rotation.x = (this.pitch * Math.PI) / 180;
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private degPerPixel(): number {
    return this.fov / Math.max(1, this.element.clientHeight);
  }

  private onDown = (e: PointerEvent) => {
    this.element.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.velYaw = this.velPitch = 0;
    this.moved = 0;
    this.lastMoveTime = e.timeStamp;
    if (this.pointers.size === 2) this.pinchStart = { dist: this.pinchDistance(), fov: this.fov };
  };

  private onMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.moved += Math.abs(dx) + Math.abs(dy);
    if (this.pointers.size === 2 && this.pinchStart) {
      const d = this.pinchDistance();
      this.fov = clamp((this.pinchStart.fov * this.pinchStart.dist) / Math.max(1, d), this.minFov, this.maxFov);
      return;
    }
    const k = this.degPerPixel();
    this.yaw = wrapDegrees(this.yaw - dx * k);
    this.pitch = clamp(this.pitch + dy * k, -85, 85);
    if (!this.reducedMotion()) {
      const dt = Math.max(1 / 120, (e.timeStamp - this.lastMoveTime) / 1000);
      this.velYaw = (-dx * k) / dt;
      this.velPitch = (dy * k) / dt;
    }
    this.lastMoveTime = e.timeStamp;
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchStart = null;
    if (this.reducedMotion()) this.velYaw = this.velPitch = 0;
    else {
      this.velYaw = clamp(this.velYaw, -240, 240);
      this.velPitch = clamp(this.velPitch, -240, 240);
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.fov = clamp(this.fov + Math.sign(e.deltaY) * 4, this.minFov, this.maxFov);
  };

  private onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 15 : 5;
    switch (e.key) {
      case 'ArrowLeft':
        this.yaw = wrapDegrees(this.yaw - step);
        break;
      case 'ArrowRight':
        this.yaw = wrapDegrees(this.yaw + step);
        break;
      case 'ArrowUp':
        this.pitch = clamp(this.pitch + step, -85, 85);
        break;
      case 'ArrowDown':
        this.pitch = clamp(this.pitch - step, -85, 85);
        break;
      case '+':
      case '=':
        this.fov = clamp(this.fov - 5, this.minFov, this.maxFov);
        break;
      case '-':
      case '_':
        this.fov = clamp(this.fov + 5, this.minFov, this.maxFov);
        break;
      default:
        return;
    }
    e.preventDefault();
    this.velYaw = this.velPitch = 0;
  };

  private pinchDistance(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 1;
  }

  dispose(): void {
    this.bag.dispose();
    this.pointers.clear();
  }
}
