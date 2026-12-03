#!/usr/bin/env node
// Writes the versioned static content (experience + scene manifests) from the asset licence index, so file
// sizes / Gaussian counts in the manifests always match the deployed files. Re-run after `pnpm assets:fetch`.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const content = join(root, 'apps/web/public/content');
mkdirSync(join(content, 'scenes'), { recursive: true });
const lic = JSON.parse(readFileSync(join(root, 'apps/web/public/assets/licenses.json'), 'utf8')).assets;
const L = (id) => lic.find((a) => a.id === id);
const size = (id, suffix) => L(id).files.find((f) => f.path.endsWith(suffix)).bytes;
const w = (file, obj) => writeFileSync(join(content, file), JSON.stringify(obj, null, 2) + '\n');

// Fictional district origin (WGS84, ellipsoid height). Real coordinate, fictional buildings.
const O = { longitude: 174.7555, latitude: -36.8405, height: 0 };
const g = (dLon, dLat, h) => ({
  type: 'geographic',
  longitude: +(O.longitude + dLon).toFixed(6),
  latitude: +(O.latitude + dLat).toFixed(6),
  height: h,
});

w('experiences.json', {
  schemaVersion: 1,
  experiences: [
    {
      schemaVersion: 1,
      id: 'habitat-tour',
      title: 'Spatial Habitat Explorer',
      description: 'City overview → building → reality capture → 360° panorama → 360° video, across CesiumJS, Three.js and PlayCanvas.',
      disclaimer:
        'Independent examples, not a registered digital twin: the district and the Habitat Museum are fictional procedural models placed at a real coordinate for demonstration; the Gaussian splat, panoramas and video show different, unrelated real places.',
      startSceneId: 'geo-01',
      sceneIds: ['geo-01', 'arch-01', 'scan-01', 'pan-01', 'pan-02', 'vid-01'],
    },
  ],
});

w('scenes/geo-01.json', {
  schemaVersion: 1,
  id: 'geo-01',
  type: 'geospatial',
  title: 'City overview — Habitat District',
  description:
    'Fictional procedural district streamed as 3D Tiles (2 LOD levels) with a geo-anchored GLB placed via an explicit WGS84 → ENU transform. Base map: OpenStreetMap, falling back to bundled Natural Earth II offline imagery.',
  registration: 'georeferenced',
  assets: [
    { id: 'district', format: '3dtiles', url: '../../assets/tiles/district/tileset.json', licenseId: 'asset-tiles-district', role: 'tileset', anchor: { type: 'geographic', ...O } },
    {
      id: 'museum',
      format: 'glb',
      url: '../../assets/mesh/habitat-museum.glb',
      licenseId: 'asset-mesh-museum',
      role: 'anchored-model',
      anchor: { type: 'geographic', ...O },
      headingDeg: 0,
      sizeBytes: size('asset-mesh-museum', 'habitat-museum.glb'),
    },
  ],
  camera: { type: 'geographic', longitude: O.longitude + 0.0005, latitude: O.latitude - 0.0085, height: 520, heading: 0, pitch: -28, roll: 0 },
  hotspots: [
    {
      id: 'geo-poi-museum',
      label: 'Habitat Museum',
      description: 'Fictional museum building (geo-anchored GLB, ENU frame at the plaza). Opens the architectural viewer.',
      anchor: g(0, 0, 22),
      action: { type: 'navigate', targetSceneId: 'arch-01' },
      camera: { type: 'geographic', longitude: O.longitude + 0.0006, latitude: O.latitude - 0.0022, height: 160, heading: -10, pitch: -30, roll: 0 },
    },
    {
      id: 'geo-poi-capture',
      label: 'Reality capture example',
      description: 'Opens a real Gaussian-splat capture of a different, unrelated location (independent example).',
      anchor: g(-0.0018, 0.0012, 40),
      action: { type: 'navigate', targetSceneId: 'scan-01' },
    },
    {
      id: 'geo-poi-towers',
      label: 'District towers',
      description: 'Procedural blocks — zoom in to see the 3D Tiles LOD switch from massing blocks to individual buildings.',
      anchor: g(0.0022, 0.0018, 90),
      action: { type: 'focus' },
    },
  ],
});

w('scenes/arch-01.json', {
  schemaVersion: 1,
  id: 'arch-01',
  type: 'mesh',
  title: 'Habitat Museum — architecture',
  description: 'Meshopt-compressed GLB with PBR materials and HDRI lighting. Click building parts to inspect them; use the section cut to look inside floors.',
  registration: 'independent-example',
  assets: [
    { id: 'museum', format: 'glb', url: '../../assets/mesh/habitat-museum.glb', licenseId: 'asset-mesh-museum', role: 'primary', sizeBytes: size('asset-mesh-museum', 'habitat-museum.glb') },
    { id: 'studio-hdri', format: 'hdr', url: '../../assets/hdri/brown_photostudio_02_1k.hdr', licenseId: 'asset-hdri-studio', role: 'environment' },
  ],
  camera: { type: 'local', position: [48, 26, 58], target: [0, 7, 0], fov: 45 },
  options: { sectionMax: 18, sun: { azimuth: 140, elevation: 42 }, trees: 160 },
  hotspots: [
    {
      id: 'arch-poi-entrance',
      label: 'Enter reality capture',
      description: 'Entrance canopy. Continues to the Gaussian-splat capture (a different, real place).',
      anchor: { type: 'local', position: [0, 5.2, 16] },
      action: { type: 'navigate', targetSceneId: 'scan-01' },
    },
    {
      id: 'arch-poi-lobby',
      label: 'Gallery panorama',
      description: 'Ground-floor gallery. Opens a 360° museum panorama (independent example).',
      anchor: { type: 'local', position: [-9, 2.2, 6] },
      action: { type: 'navigate', targetSceneId: 'pan-01' },
    },
    {
      id: 'arch-poi-roof',
      label: 'Roof garden',
      description: 'Planted roof with a skylight over the atrium.',
      anchor: { type: 'local', position: [-4, 17.5, 0] },
      action: { type: 'focus' },
      camera: { type: 'local', position: [-22, 34, 26], target: [-4, 16, 0] },
    },
    {
      id: 'arch-poi-sculpture',
      label: 'Plaza sculpture',
      description: 'Brass sculpture on the entrance plaza.',
      anchor: { type: 'local', position: [-14, 6, 18] },
      action: { type: 'focus' },
      camera: { type: 'local', position: [-4, 5, 32], target: [-14, 3, 18] },
    },
    { id: 'arch-poi-map', label: 'Back to district map', anchor: { type: 'local', position: [13, 19, -8] }, action: { type: 'navigate', targetSceneId: 'geo-01' } },
  ],
});

const st = L('asset-splat-apartment').stats;
w('scenes/scan-01.json', {
  schemaVersion: 1,
  id: 'scan-01',
  type: 'splat',
  title: 'Reality capture — apartment interior',
  description:
    'Real Gaussian-splat capture “SA3D_R&D_XP47” by Stéphane Agullo (CC BY 4.0), cleaned and re-encoded to SOG with the SuperSplat toolchain. Independent example: not the Habitat Museum.',
  registration: 'independent-example',
  assets: [
    { id: 'apartment', format: 'sog', url: '../../assets/splats/apartment.sog', licenseId: 'asset-splat-apartment', role: 'primary', sizeBytes: size('asset-splat-apartment', 'apartment.sog') },
    {
      id: 'apartment-low',
      format: 'sog',
      url: '../../assets/splats/apartment-low.sog',
      licenseId: 'asset-splat-apartment',
      role: 'low-quality',
      sizeBytes: size('asset-splat-apartment', 'apartment-low.sog'),
    },
  ],
  // Verified visually: the capture is Y-down (rotation 180° about Z); interior floor ≈ y −0.2 after rotation.
  camera: { type: 'local', position: [2.5, 1.6, -2.5], target: [8, 1.0, -6.5], fov: 60 },
  options: {
    rotation: [0, 0, 180],
    floorY: -0.2,
    gaussianCount: st.gaussianCount,
    stats: {
      uncompressedPlyBytes: st.uncompressedPlyBytes,
      sogBytes: size('asset-splat-apartment', 'apartment.sog'),
      sogLowBytes: size('asset-splat-apartment', 'apartment-low.sog'),
      sourceSogBytes: st.sourceBytes,
    },
  },
  hotspots: [
    { id: 'scan-poi-pano', label: 'Explore panorama', description: 'Continue to a 360° museum panorama.', anchor: { type: 'local', position: [9.2, 1.3, -4.7] }, action: { type: 'navigate', targetSceneId: 'pan-01' } },
    { id: 'scan-poi-building', label: 'Back to building', anchor: { type: 'local', position: [3.2, 1.2, -6.8] }, action: { type: 'navigate', targetSceneId: 'arch-01' } },
  ],
});

const pano = (id, title, description, licenseId, file, hotspots) => ({
  schemaVersion: 1,
  id,
  type: 'panorama',
  title,
  description,
  registration: 'independent-example',
  assets: [
    { id: 'pano-preview', format: 'jpg', url: `../../assets/panorama/${file}-preview.jpg`, licenseId, role: 'preview', sizeBytes: size(licenseId, 'preview.jpg') },
    { id: 'pano-full', format: 'jpg', url: `../../assets/panorama/${file}-4k.jpg`, licenseId, role: 'primary', sizeBytes: size(licenseId, '4k.jpg') },
  ],
  camera: { type: 'spherical', yaw: 0, pitch: 0, fov: 75 },
  hotspots,
});

w(
  'scenes/pan-01.json',
  pano('pan-01', 'Museum of Ethnography — 360°', 'Equirectangular panorama (Poly Haven, CC0). Loads a 1024×512 preview first, then swaps to 4096×2048.', 'asset-pano-ethnography', 'pano-ethnography', [
    {
      id: 'pan1-next',
      label: 'Church museum',
      description: 'Jump to the second panorama node (view direction is kept).',
      anchor: { type: 'spherical', yaw: 60, pitch: -5 },
      action: { type: 'navigate', targetSceneId: 'pan-02', keepOrientation: true },
    },
    { id: 'pan1-building', label: 'Back to building', anchor: { type: 'spherical', yaw: -120, pitch: -8 }, action: { type: 'navigate', targetSceneId: 'arch-01' } },
    { id: 'pan1-cabinet', label: 'Display cabinets', description: 'Antique display cases with warm wood reflections.', anchor: { type: 'spherical', yaw: -35, pitch: -12 }, action: { type: 'info' } },
  ]),
);

w(
  'scenes/pan-02.json',
  pano('pan-02', 'Church Museum — 360°', 'Second panorama node (Poly Haven, CC0). Hotspots link back, or on to the 360° video.', 'asset-pano-church', 'pano-church', [
    { id: 'pan2-back', label: 'Museum of Ethnography', anchor: { type: 'spherical', yaw: -60, pitch: -5 }, action: { type: 'navigate', targetSceneId: 'pan-01', keepOrientation: true } },
    {
      id: 'pan2-video',
      label: 'Watch 360° video',
      description: 'Interactive 360° video of this room (synthetic, generated from the panorama).',
      anchor: { type: 'spherical', yaw: 20, pitch: 5 },
      action: { type: 'navigate', targetSceneId: 'vid-01' },
    },
  ]),
);

w('scenes/vid-01.json', {
  schemaVersion: 1,
  id: 'vid-01',
  type: 'video',
  title: 'Church Museum — 360° video',
  description:
    '20 s H.264 equirectangular clip generated from the CC0 panorama (yaw rotation + light cycle). Synthetic demo footage, not a real capture. Hotspots appear at set times.',
  registration: 'independent-example',
  assets: [{ id: 'orbit', format: 'mp4', url: '../../assets/video/church-orbit-360.mp4', licenseId: 'asset-video-church', role: 'primary', sizeBytes: size('asset-video-church', '.mp4') }],
  camera: { type: 'video', yaw: 0, pitch: 0, fov: 80 },
  options: { loop: true, autoplay: true },
  hotspots: [
    { id: 'vid-back', label: 'Back to panorama', anchor: { type: 'video', start: 0, end: 10, yaw: -30, pitch: -5 }, action: { type: 'navigate', targetSceneId: 'pan-02' } },
    { id: 'vid-map', label: 'Return to district map', anchor: { type: 'video', start: 8, end: 20, yaw: 30, pitch: -5 }, action: { type: 'navigate', targetSceneId: 'geo-01' } },
  ],
});

console.log('Wrote experiences.json and 6 scene manifests.');
