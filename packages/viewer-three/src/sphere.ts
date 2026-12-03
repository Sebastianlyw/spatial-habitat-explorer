import * as THREE from 'three';

/**
 * Inward-facing sphere for equirectangular media. The geometry is mirrored on X and rotated so that the
 * image centre (u = 0.5) lies at −Z (yaw 0) and u increases to the right (+X, yaw 90°).
 */
export function createInwardSphere(radius = 500, widthSegments = 64, heightSegments = 32): THREE.SphereGeometry {
  const g = new THREE.SphereGeometry(radius, widthSegments, heightSegments);
  g.scale(-1, 1, 1);
  g.rotateY(-Math.PI / 2);
  return g;
}

export function yawPitchToVector(yaw: number, pitch: number, radius: number, target = new THREE.Vector3()): THREE.Vector3 {
  const y = THREE.MathUtils.degToRad(yaw);
  const p = THREE.MathUtils.degToRad(pitch);
  return target.set(Math.sin(y) * Math.cos(p) * radius, Math.sin(p) * radius, -Math.cos(y) * Math.cos(p) * radius);
}
