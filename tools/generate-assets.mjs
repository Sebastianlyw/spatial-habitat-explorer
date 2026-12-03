#!/usr/bin/env node
// Generates the self-authored (CC0, by this project) procedural assets:
//   1. tools/.cache/build/habitat-museum.raw.glb (compressed to apps/web/public/assets/mesh/habitat-museum.glb by fetch-assets.mjs)  – fictional museum building (PBR, named nodes)
//   2. apps/web/public/assets/tiles/district/*              – fictional district as 3D Tiles 1.1 (glTF content, 2 LOD levels)
// Deterministic (seeded PRNG) so the output is reproducible and can be used in repeatable tests.
//
// Coordinate conventions (documented in docs/coordinates.md):
//   glTF: metres, right-handed, +Y up. When geo-anchored in Cesium (ENU frame): +X = east, +Y = up, -Z = north.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GltfBuilder, GeometryBatch } from './lib/glb.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = (p) => {
  const full = join(root, 'apps/web/public/assets', p);
  mkdirSync(dirname(full), { recursive: true });
  return full;
};

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- 1. Museum building
function buildMuseum() {
  const g = new GltfBuilder({ copyright: 'CC0-1.0 — Spatial Habitat Explorer (procedural, fictional building)' });
  const M = {
    concrete: g.material('Concrete', { color: [0.72, 0.7, 0.66, 1], roughness: 0.85 }),
    slab: g.material('Slab', { color: [0.55, 0.54, 0.52, 1], roughness: 0.7 }),
    glass: g.material('Glass', { color: [0.55, 0.72, 0.8, 0.35], metallic: 0.1, roughness: 0.05, doubleSided: true }),
    timber: g.material('Timber', { color: [0.55, 0.36, 0.2, 1], roughness: 0.6 }),
    metal: g.material('Anodised Aluminium', { color: [0.82, 0.83, 0.85, 1], metallic: 1, roughness: 0.3 }),
    green: g.material('Roof Garden', { color: [0.25, 0.45, 0.2, 1], roughness: 0.95 }),
    ground: g.material('Plaza Paving', { color: [0.42, 0.42, 0.4, 1], roughness: 0.9 }),
    brass: g.material('Brass', { color: [0.9, 0.7, 0.35, 1], metallic: 1, roughness: 0.25 }),
    exhibit: g.material('Exhibit Plinth', { color: [0.95, 0.95, 0.93, 1], roughness: 0.5 }),
  };
  const W = 30; // x extent
  const D = 20; // z extent
  const FLOOR_H = 4;
  const FLOORS = 4;
  const children = [];

  const plaza = new GeometryBatch().box([-30, -0.2, -25], [30, 0, 25]);
  children.push(g.node({ name: 'Plaza', mesh: g.mesh('Plaza', [{ geometry: plaza, material: M.ground }]) }));

  for (let f = 0; f < FLOORS; f++) {
    const y = f * FLOOR_H;
    const slab = new GeometryBatch().box([-W / 2, y, -D / 2], [W / 2, y + 0.3, D / 2]);
    const cols = new GeometryBatch();
    for (let x = -W / 2 + 1; x <= W / 2 - 1; x += 7) {
      for (const z of [-D / 2 + 1, D / 2 - 1]) cols.cylinder(x, z, 0.35, y + 0.3, y + FLOOR_H, 10);
    }
    const glass = new GeometryBatch()
      .box([-W / 2 + 0.2, y + 0.3, D / 2 - 0.25], [W / 2 - 0.2, y + FLOOR_H, D / 2 - 0.2])
      .box([-W / 2 + 0.2, y + 0.3, -D / 2 + 0.2], [W / 2 - 0.2, y + FLOOR_H, -D / 2 + 0.25])
      .box([W / 2 - 0.25, y + 0.3, -D / 2 + 0.2], [W / 2 - 0.2, y + FLOOR_H, D / 2 - 0.2])
      .box([-W / 2 + 0.2, y + 0.3, -D / 2 + 0.2], [-W / 2 + 0.25, y + FLOOR_H, D / 2 - 0.2]);
    const fins = new GeometryBatch();
    for (let x = -W / 2; x <= W / 2; x += 1.5) {
      fins.box([x - 0.06, y + 0.3, D / 2], [x + 0.06, y + FLOOR_H, D / 2 + 0.6]);
      fins.box([x - 0.06, y + 0.3, -D / 2 - 0.6], [x + 0.06, y + FLOOR_H, -D / 2]);
    }
    const exhibits = new GeometryBatch();
    const rnd = mulberry32(100 + f);
    for (let i = 0; i < 6; i++) {
      const ex = -W / 2 + 4 + rnd() * (W - 8);
      const ez = -D / 2 + 4 + rnd() * (D - 8);
      exhibits.box([ex - 0.6, y + 0.3, ez - 0.6], [ex + 0.6, y + 1.2, ez + 0.6]);
    }
    const mesh = g.mesh(`Floor_${f + 1}`, [
      { geometry: slab, material: M.slab },
      { geometry: cols, material: M.concrete },
      { geometry: fins, material: M.timber },
      { geometry: exhibits, material: M.exhibit },
      { geometry: glass, material: M.glass },
    ]);
    children.push(
      g.node({
        name: `Floor_${f + 1}`,
        mesh,
        extras: { kind: 'floor', level: f + 1, elevation: y, poiId: f === 0 ? 'arch-poi-lobby' : undefined },
      }),
    );
  }

  const roofY = FLOORS * FLOOR_H;
  const roof = new GeometryBatch().box([-W / 2 - 0.8, roofY, -D / 2 - 0.8], [W / 2 + 0.8, roofY + 0.5, D / 2 + 0.8]);
  const garden = new GeometryBatch().box([-W / 2 + 1, roofY + 0.5, -D / 2 + 1], [W / 2 - 8, roofY + 0.9, D / 2 - 1]);
  const skylight = new GeometryBatch().box([W / 2 - 7, roofY + 0.5, -4], [W / 2 - 1, roofY + 2.5, 4]);
  children.push(
    g.node({
      name: 'Roof',
      mesh: g.mesh('Roof', [
        { geometry: roof, material: M.concrete },
        { geometry: garden, material: M.green },
        { geometry: skylight, material: M.glass },
      ]),
      extras: { kind: 'roof', poiId: 'arch-poi-roof' },
    }),
  );

  const canopy = new GeometryBatch()
    .box([-6, 4.2, D / 2 + 0.6], [6, 4.5, D / 2 + 6])
    .cylinder(-5.5, D / 2 + 5.5, 0.15, 0, 4.2, 8)
    .cylinder(5.5, D / 2 + 5.5, 0.15, 0, 4.2, 8);
  children.push(
    g.node({
      name: 'Entrance_Canopy',
      mesh: g.mesh('Entrance_Canopy', [{ geometry: canopy, material: M.metal }]),
      extras: { kind: 'entrance', poiId: 'arch-poi-entrance' },
    }),
  );

  const sculpture = new GeometryBatch();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    sculpture.box([-0.15, 0.5 + i * 0.6, -1.8], [0.15, 0.8 + i * 0.6, 1.8], a);
  }
  sculpture.cylinder(0, 0, 1.2, 0, 0.5, 16);
  children.push(
    g.node({
      name: 'Plaza_Sculpture',
      translation: [-14, 0, 18],
      mesh: g.mesh('Plaza_Sculpture', [{ geometry: sculpture, material: M.brass }]),
      extras: { kind: 'artwork', poiId: 'arch-poi-sculpture' },
    }),
  );

  g.node({ name: 'Habitat_Museum', children, extras: { units: 'metre', upAxis: '+Y', northAxis: '-Z' } }, { root: true });
  return g.toGLB();
}

// ---------------------------------------------------------------- 2. District 3D Tiles
// ENU helpers: (east, north, up) -> glTF (x, y, z) = (e, u, -n)
const enuBox = (batch, e0, n0, u0, e1, n1, u1) => batch.box([e0, u0, -n1], [e1, u1, -n0]);

function buildDistrict() {
  const rnd = mulberry32(42);
  const HALF = 300; // metres, district spans 600 x 600
  const lots = [];
  for (let e = -HALF + 20; e < HALF - 20; e += 40) {
    for (let n = -HALF + 20; n < HALF - 20; n += 40) {
      if (Math.abs(e) < 60 && Math.abs(n) < 60) continue; // keep the museum plaza clear
      const w = 14 + rnd() * 16;
      const d = 14 + rnd() * 16;
      const h = 8 + rnd() * rnd() * 70;
      lots.push({ e, n, w, d, h, tone: rnd() });
    }
  }

  const quadrants = [
    { id: 'sw', test: (l) => l.e < 0 && l.n < 0, box: [-HALF, -HALF, 0, 0] },
    { id: 'se', test: (l) => l.e >= 0 && l.n < 0, box: [0, -HALF, HALF, 0] },
    { id: 'nw', test: (l) => l.e < 0 && l.n >= 0, box: [-HALF, 0, 0, HALF] },
    { id: 'ne', test: (l) => l.e >= 0 && l.n >= 0, box: [0, 0, HALF, HALF] },
  ];

  // LOD0: one extruded block per 2x2 group of lots (coarse massing), single material.
  const lod0 = new GltfBuilder({ copyright: 'CC0-1.0 — Spatial Habitat Explorer (fictional district)' });
  const massing = lod0.material('Massing', { color: [0.78, 0.76, 0.72, 1], roughness: 0.9 });
  const coarse = new GeometryBatch();
  for (let e = -HALF; e < HALF; e += 80) {
    for (let n = -HALF; n < HALF; n += 80) {
      const group = lots.filter((l) => l.e >= e && l.e < e + 80 && l.n >= n && l.n < n + 80);
      if (!group.length) continue;
      const h = group.reduce((s, l) => s + l.h, 0) / group.length;
      enuBox(coarse, e + 8, n + 8, 0, e + 72, n + 72, h);
    }
  }
  lod0.node({ name: 'District_LOD0', mesh: lod0.mesh('District_LOD0', [{ geometry: coarse, material: massing }]) }, { root: true });
  writeFileSync(out('tiles/district/lod0.glb'), lod0.toGLB());

  // LOD1: individual buildings with podium + tower + roof plant, per quadrant.
  const maxH = Math.max(...lots.map((l) => l.h)) + 4;
  for (const q of quadrants) {
    const g = new GltfBuilder({ copyright: 'CC0-1.0 — Spatial Habitat Explorer (fictional district)' });
    const light = g.material('Facade Light', { color: [0.86, 0.84, 0.8, 1], roughness: 0.8 });
    const dark = g.material('Facade Glass', { color: [0.35, 0.45, 0.52, 1], metallic: 0.4, roughness: 0.2 });
    const plant = g.material('Roof Plant', { color: [0.5, 0.5, 0.52, 1], metallic: 0.6, roughness: 0.4 });
    const a = new GeometryBatch();
    const b = new GeometryBatch();
    const c = new GeometryBatch();
    for (const l of lots.filter(q.test)) {
      const target = l.tone > 0.5 ? a : b;
      const podium = Math.min(6, l.h);
      enuBox(target, l.e - l.w / 2, l.n - l.d / 2, 0, l.e + l.w / 2, l.n + l.d / 2, podium);
      if (l.h > podium) enuBox(target, l.e - l.w / 3, l.n - l.d / 3, podium, l.e + l.w / 3, l.n + l.d / 3, l.h);
      enuBox(c, l.e - 2, l.n - 2, l.h, l.e + 2, l.n + 2, l.h + 2.5);
    }
    g.node(
      {
        name: `District_${q.id}`,
        mesh: g.mesh(`District_${q.id}`, [
          { geometry: a, material: light },
          { geometry: b, material: dark },
          { geometry: c, material: plant },
        ]),
      },
      { root: true },
    );
    writeFileSync(out(`tiles/district/lod1-${q.id}.glb`), g.toGLB());
  }

  const boxFor = ([e0, n0, e1, n1]) => [
    (e0 + e1) / 2, (n0 + n1) / 2, maxH / 2,
    (e1 - e0) / 2, 0, 0,
    0, (n1 - n0) / 2, 0,
    0, 0, maxH / 2,
  ];
  const tileset = {
    asset: { version: '1.1', generator: 'spatial-habitat-explorer/tools/generate-assets.mjs' },
    extras: {
      note: 'Fictional procedural district. Local ENU frame (metres). Root transform is applied at runtime by the Cesium adapter from the scene manifest origin.',
      license: 'CC0-1.0',
    },
    geometricError: 400,
    root: {
      boundingVolume: { box: boxFor([-HALF, -HALF, HALF, HALF]) },
      geometricError: 60,
      refine: 'REPLACE',
      content: { uri: 'lod0.glb' },
      children: quadrants.map((q) => ({
        boundingVolume: { box: boxFor(q.box) },
        geometricError: 0,
        content: { uri: `lod1-${q.id}.glb` },
      })),
    },
  };
  writeFileSync(out('tiles/district/tileset.json'), JSON.stringify(tileset, null, 2) + '\n');
  return lots.length;
}

const rawDir = join(root, 'tools/.cache/build');
mkdirSync(rawDir, { recursive: true });
// Uncompressed source GLB stays out of the deployed folder; fetch-assets.mjs meshopt-compresses it with gltfpack.
writeFileSync(join(rawDir, 'habitat-museum.raw.glb'), buildMuseum());
const n = buildDistrict();
console.log(`Generated museum GLB and district tileset (${n} buildings).`);
