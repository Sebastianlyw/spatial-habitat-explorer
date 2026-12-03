import * as THREE from 'three';
import { createInwardSphere, yawPitchToVector } from '../sphere';
import { yawPitchToDirection } from '@she/viewer-core';

/** Finds the vertex direction for a given UV on the generated sphere. */
function directionAtUv(g: THREE.BufferGeometry, u: number, v: number): THREE.Vector3 {
  const uv = g.getAttribute('uv');
  const pos = g.getAttribute('position');
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < uv.count; i++) {
    const d = (uv.getX(i) - u) ** 2 + (uv.getY(i) - v) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return new THREE.Vector3(pos.getX(best), pos.getY(best), pos.getZ(best)).normalize();
}

describe('inward equirectangular sphere', () => {
  const g = createInwardSphere(1, 64, 32);

  it('puts the image centre (u 0.5) at yaw 0 (−Z)', () => {
    const d = directionAtUv(g, 0.5, 0.5);
    expect(d.z).toBeCloseTo(-1, 2);
  });

  it('maps u 0.75 to yaw +90° (+X) so the image is not mirrored from inside', () => {
    const d = directionAtUv(g, 0.75, 0.5);
    expect(d.x).toBeCloseTo(1, 2);
  });

  it('maps the top of the image to up', () => {
    expect(directionAtUv(g, 0.5, 1).y).toBeCloseTo(1, 2);
  });

  it('agrees with the hotspot direction helper', () => {
    const v = yawPitchToVector(35, 20, 1);
    const d = yawPitchToDirection(35, 20);
    expect(v.x).toBeCloseTo(d[0]);
    expect(v.y).toBeCloseTo(d[1]);
    expect(v.z).toBeCloseTo(d[2]);
  });
});
