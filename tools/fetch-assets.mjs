#!/usr/bin/env node
// Reproducible asset pipeline. Downloads the licensed third-party sources, runs the optimisation steps and
// (re)writes apps/web/public/assets/licenses.json with source, author, licence, download date, modifications,
// size and SHA-256 checksum for every deployed file.
//
// Tooling (kept out of the app bundle) lives in tools/.cache:
//   cd tools/.cache && npm i sharp ffmpeg-static gltfpack @playcanvas/splat-transform
//   (ffmpeg-static needs its install script: `npm install-scripts approve ffmpeg-static && npm rebuild ffmpeg-static`)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cache = join(root, 'tools/.cache');
const sources = join(cache, 'sources');
const build = join(cache, 'build');
const pub = join(root, 'apps/web/public');
const assets = join(pub, 'assets');
for (const d of [sources, build]) mkdirSync(d, { recursive: true });

const require = createRequire(join(cache, 'package.json'));
const bin = (name) => join(cache, 'node_modules/.bin', process.platform === 'win32' ? `${name}.cmd` : name);
const run = (cmd, args) => {
  console.log(`$ ${[cmd, ...args].map((a) => (a.startsWith(root) ? relative(root, a) : a)).join(' ')}`);
  // .cmd shims need a shell on Windows; quote arguments that contain shell metacharacters.
  const shell = cmd.endsWith('.cmd');
  const q = (a) => (shell && /[\s&()^|<>%]/.test(a) ? `"${a}"` : a);
  return execFileSync(shell ? q(cmd) : cmd, args.map(q), { stdio: ['ignore', 'pipe', 'inherit'], shell }).toString();
};
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const today = new Date().toISOString().slice(0, 10);

async function download(url, file) {
  const target = join(sources, file);
  if (existsSync(target)) return target;
  console.log(`↓ ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed ${res.status} ${url}`);
  writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  return target;
}

const out = (p) => {
  const full = join(assets, p);
  mkdirSync(dirname(full), { recursive: true });
  return full;
};
const fileEntry = (full) => ({
  path: relative(pub, full).replaceAll('\\', '/'),
  bytes: statSync(full).size,
  sha256: sha256(full),
});

const licenses = [];

// ------------------------------------------------------------------ Gaussian splat (GS-01..03)
{
  const src = await download(
    'https://raw.githubusercontent.com/playcanvas/engine/main/examples/assets/splats/apartment.sog',
    'apartment.sog',
  );
  const st = bin('splat-transform');
  const info = JSON.parse(run(st, ['-q', src, '--info', 'json', 'null']).replace(/^[^{]*/, ''));
  // Uncompressed PLY: the reference size for the "raw vs compressed" comparison (not deployed).
  const rawPly = join(build, 'apartment.raw.ply');
  run(st, ['-q', '-w', src, rawPly]);
  // Balanced/High: NaN/degenerate filtering, Morton reorder, SOG re-encode.
  const hi = out('splats/apartment.sog');
  run(st, ['-q', '-w', rawPly, '-N', '-m', hi]);
  // Low: 50% uniform decimation (Gaussian budget for low-end devices) then SOG.
  const decimated = join(build, 'apartment.decimated.ply');
  run(st, ['-q', '-w', rawPly, '-N', '-d', '50%', decimated]);
  const lo = out('splats/apartment-low.sog');
  run(st, ['-q', '-w', decimated, '-m', lo]);
  const loInfo = JSON.parse(run(st, ['-q', lo, '--info', 'json', 'null']).replace(/^[^{]*/, ''));
  const hiInfo = JSON.parse(run(st, ['-q', hi, '--info', 'json', 'null']).replace(/^[^{]*/, ''));
  licenses.push({
    id: 'asset-splat-apartment',
    title: 'SA3D_R&D_XP47 (apartment interior Gaussian splat)',
    kind: 'gaussian-splat',
    author: 'Stéphane Agullo (https://sa3d.fr)',
    sourceUrl: 'https://superspl.at/view?id=cdcec084',
    downloadUrl: 'https://raw.githubusercontent.com/playcanvas/engine/main/examples/assets/splats/apartment.sog',
    license: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: '“SA3D_R&D_XP47” by Stéphane Agullo, CC BY 4.0, via SuperSplat / PlayCanvas examples.',
    downloadedAt: today,
    modifications: [
      'SuperSplat toolchain (@playcanvas/splat-transform 3.13.1): decoded SOG → PLY, removed NaN/degenerate Gaussians (-N), Morton-reordered (-m), re-encoded SOG.',
      'Low profile variant: 50% uniform decimation (-d 50%) before SOG encoding.',
    ],
    stats: {
      format: 'sog',
      sourceFormat: info.format,
      gaussianCount: hiInfo.numGaussians,
      gaussianCountLow: loInfo.numGaussians,
      sourceGaussianCount: info.numGaussians,
      shBands: info.shBands,
      uncompressedPlyBytes: statSync(rawPly).size,
      sourceBytes: statSync(src).size,
    },
    files: [fileEntry(hi), fileEntry(lo)],
  });
}

// ------------------------------------------------------------------ Panoramas (PAN-01..03) + HDRI (ARC-01)
const sharp = require('sharp');
const panoramas = [
  { id: 'museum_of_ethnography', node: 'pano-ethnography', author: 'Oliksiy Yakovlyev' },
  { id: 'church_museum', node: 'pano-church', author: null },
];
for (const p of panoramas) {
  const meta = await (await fetch(`https://api.polyhaven.com/info/${p.id}`)).json();
  const files = await (await fetch(`https://api.polyhaven.com/files/${p.id}`)).json();
  const src = await download(files.tonemapped.url, `${p.id}.jpg`);
  const hi = out(`panorama/${p.node}-4k.jpg`);
  const lo = out(`panorama/${p.node}-preview.jpg`);
  await sharp(src).resize(4096, 2048).jpeg({ quality: 82, mozjpeg: true }).toFile(hi);
  await sharp(src).resize(1024, 512).jpeg({ quality: 70, mozjpeg: true }).toFile(lo);
  licenses.push({
    id: `asset-${p.node}`,
    title: `${meta.name} (Poly Haven HDRI, tonemapped)`,
    kind: 'panorama',
    author: Object.keys(meta.authors ?? {}).join(', ') || p.author,
    sourceUrl: `https://polyhaven.com/a/${p.id}`,
    downloadUrl: files.tonemapped.url,
    license: 'CC0-1.0',
    licenseUrl: 'https://polyhaven.com/license',
    attribution: `${meta.name} by ${Object.keys(meta.authors ?? {}).join(', ')}, Poly Haven (CC0).`,
    downloadedAt: today,
    modifications: ['Resized to 4096×2048 (high) and 1024×512 (preview) equirectangular JPEG with sharp/mozjpeg.'],
    stats: { sourceBytes: statSync(src).size, width: 4096, height: 2048 },
    files: [fileEntry(hi), fileEntry(lo)],
  });
}
{
  const url = 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/brown_photostudio_02_1k.hdr';
  const src = await download(url, 'brown_photostudio_02_1k.hdr');
  const dst = out('hdri/brown_photostudio_02_1k.hdr');
  writeFileSync(dst, readFileSync(src));
  licenses.push({
    id: 'asset-hdri-studio',
    title: 'Brown Photostudio 02 (1k HDRI)',
    kind: 'hdri',
    author: 'Sergej Majboroda',
    sourceUrl: 'https://polyhaven.com/a/brown_photostudio_02',
    downloadUrl: url,
    license: 'CC0-1.0',
    licenseUrl: 'https://polyhaven.com/license',
    attribution: 'Brown Photostudio 02 by Sergej Majboroda, Poly Haven (CC0).',
    downloadedAt: today,
    modifications: ['None (1k Radiance HDR used for image-based lighting).'],
    files: [fileEntry(dst)],
  });
}

// ------------------------------------------------------------------ 360 video (VID-01/02, P1)
{
  const ffmpeg = require('ffmpeg-static');
  const src = join(sources, 'church_museum.jpg');
  const frame = join(build, 'video-source.jpg');
  await sharp(src).resize(2048, 1024).jpeg({ quality: 90 }).toFile(frame);
  const dst = out('video/church-orbit-360.mp4');
  // A self-made equirectangular clip: horizontal scroll of an equirect image == continuous yaw rotation,
  // plus a slow brightness "day cycle" so time-based hotspots have something to correspond to.
  run(ffmpeg, [
    '-y', '-loglevel', 'error', '-loop', '1', '-i', frame, '-t', '20', '-r', '30',
    '-vf', "scroll=horizontal=0.0015,eq=brightness='0.06*sin(2*PI*t/20)',format=yuv420p",
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '28', '-movflags', '+faststart', '-an', dst,
  ]);
  licenses.push({
    id: 'asset-video-church',
    title: 'Church Museum orbit (synthetic 360° video)',
    kind: 'video',
    author: 'Spatial Habitat Explorer (derived from Poly Haven “Church Museum”, CC0)',
    sourceUrl: 'https://polyhaven.com/a/church_museum',
    license: 'CC0-1.0',
    licenseUrl: 'https://polyhaven.com/license',
    attribution: 'Derived from Church Museum, Poly Haven (CC0).',
    downloadedAt: today,
    modifications: [
      'Generated with ffmpeg 6.1 (ffmpeg-static): 20 s, 30 fps, 2048×1024 H.264 MP4, faststart, no audio; horizontal scroll (yaw rotation) and brightness modulation. Not real captured footage.',
    ],
    files: [fileEntry(dst)],
  });
}

// ------------------------------------------------------------------ Procedural mesh + 3D Tiles (ARC, GEO)
{
  run(process.execPath, [join(root, 'tools/generate-assets.mjs')]);
  const raw = join(build, 'habitat-museum.raw.glb');
  const dst = out('mesh/habitat-museum.glb');
  // Meshopt (EXT_meshopt_compression) + quantisation; keep node names, materials and extras (POI ids).
  run(bin('gltfpack'), ['-i', raw, '-o', dst, '-cc', '-kn', '-km', '-ke']);
  licenses.push({
    id: 'asset-mesh-museum',
    title: 'Habitat Museum (fictional building, procedural GLB)',
    kind: 'mesh',
    author: 'Spatial Habitat Explorer — tools/generate-assets.mjs',
    sourceUrl: 'tools/generate-assets.mjs',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Original procedural asset (fictional).',
    downloadedAt: today,
    modifications: ['gltfpack -cc (meshopt compression + quantisation), node names / extras preserved.'],
    stats: { uncompressedBytes: statSync(raw).size, units: 'metre', upAxis: '+Y', northAxis: '-Z (when geo-anchored)' },
    files: [fileEntry(dst)],
  });
  const tileFiles = ['tileset.json', 'lod0.glb', 'lod1-sw.glb', 'lod1-se.glb', 'lod1-nw.glb', 'lod1-ne.glb'].map((f) =>
    fileEntry(join(assets, 'tiles/district', f)),
  );
  licenses.push({
    id: 'asset-tiles-district',
    title: 'Fictional district (3D Tiles 1.1, 2 LOD levels)',
    kind: '3d-tiles',
    author: 'Spatial Habitat Explorer — tools/generate-assets.mjs',
    sourceUrl: 'tools/generate-assets.mjs',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Original procedural asset (fictional buildings; not a survey of the real location).',
    downloadedAt: today,
    modifications: ['Generated deterministically (seeded PRNG).'],
    files: tileFiles,
  });
}

// ------------------------------------------------------------------ Runtime services (not files)
licenses.push(
  {
    id: 'service-osm',
    title: 'OpenStreetMap standard tiles',
    kind: 'map-service',
    author: 'OpenStreetMap contributors',
    sourceUrl: 'https://www.openstreetmap.org/copyright',
    license: 'ODbL-1.0 (data) — tile usage policy applies',
    licenseUrl: 'https://operations.osmfoundation.org/policies/tiles/',
    attribution: '© OpenStreetMap contributors',
    downloadedAt: null,
    modifications: ['Streamed at runtime; attribution shown in the Cesium credit bar.'],
    files: [],
  },
  {
    id: 'service-natural-earth',
    title: 'Natural Earth II (bundled with CesiumJS)',
    kind: 'map-fallback',
    author: 'Natural Earth / Cesium',
    sourceUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
    license: 'Public domain',
    licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
    attribution: 'Natural Earth II imagery (public domain), offline fallback.',
    downloadedAt: null,
    modifications: ['Used when OSM tiles are unavailable.'],
    files: [],
  },
);

writeFileSync(
  join(assets, 'licenses.json'),
  JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), assets: licenses }, null, 2) + '\n',
);
console.log(`Wrote licenses.json with ${licenses.length} entries.`);
