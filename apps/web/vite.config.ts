import { realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

const here = dirname(fileURLToPath(import.meta.url));
// pnpm links each dependency into the consuming package's node_modules.
const pkgDir = (fromPackage: string, name: string) => realpathSync(join(here, '../../packages', fromPackage, 'node_modules', name));

// Engines are dependencies of the viewer packages (pnpm strict layout), so resolve their static files there.
const cesiumBuild = join(pkgDir('viewer-cesium', 'cesium'), 'Build/Cesium');
const rel = (p: string) => relative(here, p).replaceAll('\\', '/');

// GitHub Pages project site path. Override with VITE_BASE=/ for root hosting.
const base = process.env.VITE_BASE ?? '/spatial-habitat-explorer/';

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    viteStaticCopy({
      targets: [
        // CesiumJS runtime files (CESIUM_BASE_URL = <base>cesium/). Glob keeps sub-folders; stripBase drops the
        // node_modules path so they land at cesium/Workers, cesium/Assets, ...
        {
          src: `${rel(cesiumBuild)}/{Workers,ThirdParty,Assets,Widgets}/**/*`,
          dest: 'cesium',
          rename: { stripBase: rel(cesiumBuild).split('/').filter((p) => p !== '..').length },
        },
        // three.js Draco / KTX2 decoders need no copy: r187 loaders reference them via import.meta.url, so Vite
        // emits them as hashed assets that are only fetched when a compressed asset is actually loaded.
      ],
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false, // no production source maps (spec §07)
    chunkSizeWarningLimit: 6000, // engine chunks are lazy-loaded; the initial bundle is checked separately
    assetsInlineLimit: 0,
  },
  server: { port: 5173 },
  preview: { port: 4173 },
});
