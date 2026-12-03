// WGS84 / ECEF / ENU conversions (GEO-03). Pure functions, no engine dependency, unit tested.
//
// Conventions
//   Geographic: longitude/latitude in degrees, height in metres above the WGS84 ellipsoid (not MSL).
//   ECEF:       metres, Earth-centred Earth-fixed, +X through (0°,0°), +Z through the north pole.
//   ENU:        metres, local tangent plane at an origin: +X east, +Y north, +Z up.
//   glTF:       metres, +Y up. Geo-anchored models map glTF (x, y, z) → ENU (x, -z, y), i.e. -Z is north.

import type { GeographicCoordinate, Vec3 } from '@she/shared-types';

export const WGS84 = {
  a: 6378137.0,
  f: 1 / 298.257223563,
  get b() {
    return this.a * (1 - this.f);
  },
  get e2() {
    return this.f * (2 - this.f);
  },
} as const;

const DEG = Math.PI / 180;

export interface Geodetic {
  longitude: number;
  latitude: number;
  height: number;
}

export function geodeticToEcef({ longitude, latitude, height }: Geodetic): Vec3 {
  const lon = longitude * DEG;
  const lat = latitude * DEG;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const N = WGS84.a / Math.sqrt(1 - WGS84.e2 * sinLat * sinLat);
  return [(N + height) * cosLat * Math.cos(lon), (N + height) * cosLat * Math.sin(lon), (N * (1 - WGS84.e2) + height) * sinLat];
}

/** ECEF → geodetic using Bowring's initial guess refined iteratively (sub-millimetre for terrestrial heights). */
export function ecefToGeodetic([x, y, z]: Vec3): Geodetic {
  const { a, e2 } = WGS84;
  const b = WGS84.b;
  const ep2 = (a * a - b * b) / (b * b);
  const p = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  if (p < 1e-9) {
    // On the polar axis.
    const latitude = z >= 0 ? 90 : -90;
    return { longitude: 0, latitude, height: Math.abs(z) - b };
  }
  const theta = Math.atan2(z * a, p * b);
  let lat = Math.atan2(z + ep2 * b * Math.sin(theta) ** 3, p - e2 * a * Math.cos(theta) ** 3);
  let h = 0;
  for (let i = 0; i < 5; i++) {
    const sinLat = Math.sin(lat);
    const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
    h = p / Math.cos(lat) - N;
    lat = Math.atan2(z, p * (1 - (e2 * N) / (N + h)));
  }
  return { longitude: lon / DEG, latitude: lat / DEG, height: h };
}

/** Rotation rows (east, north, up) expressed in ECEF for an origin. */
export function enuBasis({ longitude, latitude }: Pick<Geodetic, 'longitude' | 'latitude'>): { east: Vec3; north: Vec3; up: Vec3 } {
  const lon = longitude * DEG;
  const lat = latitude * DEG;
  const sl = Math.sin(lon);
  const cl = Math.cos(lon);
  const sp = Math.sin(lat);
  const cp = Math.cos(lat);
  return {
    east: [-sl, cl, 0],
    north: [-sp * cl, -sp * sl, cp],
    up: [cp * cl, cp * sl, sp],
  };
}

/** Column-major 4×4 matrix (WebGL / Cesium Matrix4.fromArray order) taking ENU metres to ECEF. */
export function enuToEcefMatrix(origin: Geodetic): number[] {
  const { east, north, up } = enuBasis(origin);
  const o = geodeticToEcef(origin);
  return [...east, 0, ...north, 0, ...up, 0, ...o, 1];
}

export function ecefToEnu(point: Vec3, origin: Geodetic): Vec3 {
  const o = geodeticToEcef(origin);
  const d: Vec3 = [point[0] - o[0], point[1] - o[1], point[2] - o[2]];
  const { east, north, up } = enuBasis(origin);
  const dot = (v: Vec3) => v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
  return [dot(east), dot(north), dot(up)];
}

export function enuToEcef([e, n, u]: Vec3, origin: Geodetic): Vec3 {
  const o = geodeticToEcef(origin);
  const { east, north, up } = enuBasis(origin);
  return [0, 1, 2].map((i) => o[i]! + e * east[i]! + n * north[i]! + u * up[i]!) as Vec3;
}

export const gltfToEnu = ([x, y, z]: Vec3): Vec3 => [x, -z, y];
export const enuToGltf = ([e, n, u]: Vec3): Vec3 => [e, u, -n];

/** Rotate ENU vector by a heading (degrees clockwise from north) about the up axis. */
export function rotateEnuByHeading([e, n, u]: Vec3, headingDeg: number): Vec3 {
  const h = headingDeg * DEG;
  const c = Math.cos(h);
  const s = Math.sin(h);
  return [e * c + n * s, -e * s + n * c, u];
}

/** Position of a point given in a geo-anchored glTF model's local frame. */
export function modelLocalToGeographic(local: Vec3, anchor: Geodetic, headingDeg = 0): GeographicCoordinate {
  const enu = rotateEnuByHeading(gltfToEnu(local), headingDeg);
  const g = ecefToGeodetic(enuToEcef(enu, anchor));
  return { type: 'geographic', ...g };
}

/**
 * Vincenty inverse formula on the WGS84 ellipsoid — geodesic distance in metres (heights ignored).
 * Falls back to a spherical great-circle distance for nearly antipodal points where Vincenty fails to converge.
 */
export function geodesicDistance(p1: Pick<Geodetic, 'longitude' | 'latitude'>, p2: Pick<Geodetic, 'longitude' | 'latitude'>): number {
  const { a, f } = WGS84;
  const b = WGS84.b;
  const L = (p2.longitude - p1.longitude) * DEG;
  const U1 = Math.atan((1 - f) * Math.tan(p1.latitude * DEG));
  const U2 = Math.atan((1 - f) * Math.tan(p2.latitude * DEG));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);
  let lambda = L;
  for (let iter = 0; iter < 200; iter++) {
    const sinL = Math.sin(lambda);
    const cosL = Math.cos(lambda);
    const sinSigma = Math.sqrt((cosU2 * sinL) ** 2 + (cosU1 * sinU2 - sinU1 * cosU2 * cosL) ** 2);
    if (sinSigma === 0) return 0;
    const cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosL;
    const sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinL) / sinSigma;
    const cos2Alpha = 1 - sinAlpha * sinAlpha;
    const cos2SigmaM = cos2Alpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cos2Alpha : 0;
    const C = (f / 16) * cos2Alpha * (4 + f * (4 - 3 * cos2Alpha));
    const prev = lambda;
    lambda = L + (1 - C) * f * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
    if (Math.abs(lambda - prev) < 1e-12) {
      const u2 = (cos2Alpha * (a * a - b * b)) / (b * b);
      const A = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
      const B = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
      const dSigma =
        B *
        sinSigma *
        (cos2SigmaM +
          (B / 4) * (cosSigma * (-1 + 2 * cos2SigmaM ** 2) - (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
      return b * A * (sigma - dSigma);
    }
  }
  // Non-convergence (antipodal): great-circle on the mean sphere.
  const R = (2 * a + b) / 3;
  const dLat = (p2.latitude - p1.latitude) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1.latitude * DEG) * Math.cos(p2.latitude * DEG) * Math.sin(L / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Straight-line (chord) distance between two geodetic points including height, in metres. */
export function ecefDistance(p1: Geodetic, p2: Geodetic): number {
  const a = geodeticToEcef(p1);
  const b = geodeticToEcef(p2);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
