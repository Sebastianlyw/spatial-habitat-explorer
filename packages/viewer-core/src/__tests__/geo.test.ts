import {
  ecefDistance,
  ecefToEnu,
  ecefToGeodetic,
  enuToEcef,
  enuToEcefMatrix,
  enuToGltf,
  geodesicDistance,
  geodeticToEcef,
  gltfToEnu,
  modelLocalToGeographic,
  rotateEnuByHeading,
  WGS84,
} from '../geo';
import type { Vec3 } from '@she/shared-types';

const close = (a: number, b: number, eps: number) => expect(Math.abs(a - b)).toBeLessThan(eps);
const dms = (d: number, m: number, s: number) => Math.sign(d) * (Math.abs(d) + m / 60 + s / 3600);

describe('WGS84 ⇄ ECEF', () => {
  it('maps the equator / prime meridian to (a, 0, 0)', () => {
    const [x, y, z] = geodeticToEcef({ longitude: 0, latitude: 0, height: 0 });
    close(x, WGS84.a, 1e-6);
    close(y, 0, 1e-6);
    close(z, 0, 1e-6);
  });

  it('maps the north pole to (0, 0, b) and heights add radially', () => {
    const [x, y, z] = geodeticToEcef({ longitude: 0, latitude: 90, height: 100 });
    close(x, 0, 1e-6);
    close(y, 0, 1e-6);
    close(z, WGS84.b + 100, 1e-6);
  });

  it('round-trips arbitrary points with sub-millimetre error', () => {
    const pts = [
      { longitude: 174.7555, latitude: -36.8405, height: 0 },
      { longitude: -122.4194, latitude: 37.7749, height: 52.3 },
      { longitude: 2.2945, latitude: 48.8584, height: 330 },
      { longitude: 139.6917, latitude: 35.6895, height: -20 },
      { longitude: 0, latitude: -89.9, height: 2800 },
      { longitude: 179.999, latitude: 0.001, height: 8848 },
    ];
    for (const p of pts) {
      const g = ecefToGeodetic(geodeticToEcef(p));
      close(g.longitude, p.longitude, 1e-9);
      close(g.latitude, p.latitude, 1e-9);
      close(g.height, p.height, 1e-3);
    }
  });

  it('handles points on the polar axis', () => {
    const g = ecefToGeodetic([0, 0, WGS84.b + 10]);
    expect(g.latitude).toBe(90);
    close(g.height, 10, 1e-6);
  });
});

describe('ENU', () => {
  const origin = { longitude: 174.7555, latitude: -36.8405, height: 10 };

  it('round-trips ECEF ⇄ ENU', () => {
    const enu: Vec3 = [123.4, -56.7, 8.9];
    const back = ecefToEnu(enuToEcef(enu, origin), origin);
    back.forEach((v, i) => close(v, enu[i]!, 1e-6));
  });

  it('puts a point moved north at positive N and up at positive U', () => {
    const north = geodeticToEcef({ ...origin, latitude: origin.latitude + 0.001 });
    const [e, n] = ecefToEnu(north, origin);
    close(e, 0, 1e-3);
    expect(n).toBeGreaterThan(110); // ~111 m per 0.001°
    expect(n).toBeLessThan(112);
    const up = ecefToEnu(geodeticToEcef({ ...origin, height: origin.height + 50 }), origin);
    close(up[2], 50, 1e-6);
  });

  it('builds an orthonormal column-major ENU→ECEF matrix whose translation is the origin', () => {
    const m = enuToEcefMatrix(origin);
    expect(m).toHaveLength(16);
    const col = (c: number): Vec3 => [m[c * 4]!, m[c * 4 + 1]!, m[c * 4 + 2]!];
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const [e, n, u] = [col(0), col(1), col(2)];
    close(dot(e, e), 1, 1e-12);
    close(dot(n, n), 1, 1e-12);
    close(dot(u, u), 1, 1e-12);
    close(dot(e, n), 0, 1e-12);
    close(dot(e, u), 0, 1e-12);
    const o = geodeticToEcef(origin);
    col(3).forEach((v, i) => close(v, o[i]!, 1e-6));
    expect(m[15]).toBe(1);
    // Applying the matrix to an ENU vector equals enuToEcef.
    const p: Vec3 = [10, 20, 30];
    const applied = [0, 1, 2].map((i) => m[i]! * p[0] + m[4 + i]! * p[1] + m[8 + i]! * p[2] + m[12 + i]!);
    const expected = enuToEcef(p, origin);
    applied.forEach((v, i) => close(v, expected[i]!, 1e-6));
  });
});

describe('glTF axis convention', () => {
  it('maps glTF +Y up to ENU up and −Z to north', () => {
    expect(gltfToEnu([0, 1, 0])).toEqual([0, -0, 1]);
    expect(gltfToEnu([0, 0, -1])).toEqual([0, 1, 0]);
    expect(gltfToEnu([1, 0, 0])).toEqual([1, -0, 0]);
    expect(enuToGltf(gltfToEnu([3, 4, 5]))).toEqual([3, 4, 5]);
  });

  it('rotates by heading clockwise from north', () => {
    const r = rotateEnuByHeading([0, 1, 0], 90); // north rotated 90° clockwise → east
    close(r[0], 1, 1e-12);
    close(r[1], 0, 1e-12);
  });

  it('places a point 100 m along glTF −Z of an anchored model 100 m north of the anchor', () => {
    const anchor = { longitude: 174.7555, latitude: -36.8405, height: 0 };
    const g = modelLocalToGeographic([0, 0, -100], anchor);
    expect(g.latitude).toBeGreaterThan(anchor.latitude);
    close(geodesicDistance(anchor, g), 100, 0.05);
    close(g.height, 0, 0.01);
  });
});

describe('geodesic distance (Vincenty)', () => {
  it('matches the classic Flinders Peak → Buninyong reference (54 972.271 m)', () => {
    const flinders = { latitude: dms(-37, 57, 3.7203), longitude: dms(144, 25, 29.5244) };
    const buninyong = { latitude: dms(-37, 39, 10.1561), longitude: dms(143, 55, 35.3839) };
    close(geodesicDistance(flinders, buninyong), 54972.271, 0.01);
  });

  it('returns 0 for identical points and is symmetric', () => {
    const a = { longitude: 10, latitude: 20 };
    const b = { longitude: 11, latitude: 21 };
    expect(geodesicDistance(a, a)).toBe(0);
    close(geodesicDistance(a, b), geodesicDistance(b, a), 1e-6);
  });

  it('falls back for nearly antipodal points', () => {
    const d = geodesicDistance({ longitude: 0, latitude: 0 }, { longitude: 179.7, latitude: 0.5 });
    expect(d).toBeGreaterThan(19_900_000);
    expect(d).toBeLessThan(20_100_000);
  });

  it('chord distance includes height', () => {
    close(ecefDistance({ longitude: 0, latitude: 0, height: 0 }, { longitude: 0, latitude: 0, height: 50 }), 50, 1e-6);
  });
});
