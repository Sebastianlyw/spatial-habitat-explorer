// Spherical (yaw/pitch) helpers for panoramas and 360 video.
// Convention: yaw 0 looks at the equirectangular image centre (−Z in a +Y-up world), yaw grows to the right;
// pitch grows upwards. Angles in degrees.
import type { Vec3 } from '@she/shared-types';

const DEG = Math.PI / 180;

export function yawPitchToDirection(yaw: number, pitch: number): Vec3 {
  const y = yaw * DEG;
  const p = pitch * DEG;
  return [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
}

export function directionToYawPitch([x, y, z]: Vec3): { yaw: number; pitch: number } {
  const len = Math.hypot(x, y, z) || 1;
  return { yaw: Math.atan2(x, -z) / DEG, pitch: Math.asin(Math.max(-1, Math.min(1, y / len))) / DEG };
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Wrap an angle into (-180, 180]. */
export function wrapDegrees(a: number): number {
  const r = ((((a + 180) % 360) + 360) % 360) - 180;
  return r === -180 ? 180 : r;
}

/** Equirectangular UV (u right, v up, both 0..1) for a yaw/pitch, matching a texture mapped on an inward sphere. */
export function yawPitchToEquirectUv(yaw: number, pitch: number): { u: number; v: number } {
  return { u: (((wrapDegrees(yaw) + 180) / 360) % 1 + 1) % 1, v: (pitch + 90) / 180 };
}

/** Video anchors are visible within [start, end] seconds. */
export function isVideoAnchorActive(anchor: { start: number; end: number }, time: number): boolean {
  return time >= anchor.start && time <= anchor.end;
}
