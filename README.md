# Spatial Habitat Explorer

A web-first, multi-engine spatial visualisation platform. One React shell drives four rendering engines behind a single viewer interface:

| Mode | Engine | Scene | What it shows |
| --- | --- | --- | --- |
| **Map** | CesiumJS 1.148 | `geo-01` City overview | WGS84 globe, OSM imagery (offline Natural Earth II fallback), a 3D Tiles 1.1 district with 2 LOD levels, a geo-anchored GLB, geographic POIs, distance measurement |
| **Mesh** | Three.js r187 | `arch-01` Habitat Museum | Meshopt-compressed GLB, PBR + HDRI lighting, sun/shadows, exposure & tone mapping, GTAO post-process, section cut, object picking, instanced LOD trees |
| **Splat** | PlayCanvas 2.24 | `scan-01` Apartment interior | 661,466-Gaussian SOG capture, orbit / free-fly navigation, floor-proxy "walk to", low/high asset variants |
| **Panorama** | Three.js | `pan-01`, `pan-02` | Equirectangular 4K panoramas with preview-first loading, cross-fade, hotspot navigation that keeps orientation |
| **Video** (P1) | Three.js | `vid-01` | 360° MP4 on an inward sphere with play / seek / mute / fullscreen and time-windowed hotspots |

> **Independent examples, not a registered digital twin.** The district and the Habitat Museum are fictional procedural models placed at a real coordinate for demonstration. The Gaussian splat, panoramas and video show different, unrelated real places. Every non-geospatial scene carries `registration: "independent-example"` and is labelled so in the UI.

Live demo (after the first Pages deployment): `https://sebastianlyw.github.io/spatial-habitat-explorer/`

---

## Quick start

Requires Node ≥ 22 and pnpm 12 (`corepack enable`).

```bash
pnpm install --frozen-lockfile
pnpm dev                 # http://localhost:5173/spatial-habitat-explorer/
pnpm build && pnpm preview   # production build on http://localhost:4173/spatial-habitat-explorer/
```

| Script | Purpose |
| --- | --- |
| `pnpm typecheck` / `pnpm lint` | TypeScript 6 strict check, ESLint flat config |
| `pnpm test` | Jest: unit (`packages/*`) + React Testing Library (`apps/web`) |
| `pnpm validate:content` | Validates the shipped manifests, scene graph, licences and file checksums |
| `pnpm test:e2e` | Playwright desktop + mobile against the production build (run `pnpm build` first) |
| `pnpm benchmark` | Playwright benchmark → `docs/benchmark/results.json` |
| `pnpm assets` / `pnpm assets:fetch` | Regenerate procedural assets / download + optimise third-party assets (see [Asset pipeline](#asset-pipeline)) |

### Environment

| Variable | Default | Notes |
| --- | --- | --- |
| `VITE_BASE` | `/spatial-habitat-explorer/` | Deployment sub-path. |
| `VITE_CESIUM_ION_TOKEN` | *(unset)* | Optional. Enables Cesium World Terrain and ion imagery. Must be a **public, domain- and quota-restricted** browser token. Never put server secrets in `VITE_*` variables: they are embedded in the bundle. Without it the app uses OSM and an ellipsoid, which is the deployed configuration. |

---

## Using the app

- **Scenes**: the left list (desktop) or the bottom sheet (mobile, < 768 px) lists all scenes; the footer tabs jump to the first scene of each mode. Every scene has a deep link: `#/scene/<id>`. Browser Back / Forward work.
- **Hotspots** appear in the 3D view as focusable buttons and in the *Hotspots* panel. Use **Show** to fly the camera there and **Go →** to open the linked scene. Info hotspots show details in *Selection*.
- **Top bar**: Quality (`Auto` / `Low` / `Balanced` / `High`), *Reset view*, *Diagnostics*, *Settings* (reduce motion, diagnostics, asset credits).
- **Loading / errors**: a progress bar shows the loading of each scene. Failed resources show the error with **Retry**, and a lost WebGL context offers **Restore 3D view**.

### Controls

| Mode | Mouse / touch | Keyboard (viewport focused) |
| --- | --- | --- |
| Map | Left-drag pan, right-drag / pinch zoom, middle-drag / two-finger tilt | Arrows move, `+`/`-` zoom, `Q`/`E` turn |
| Mesh | Left-drag orbit, right-drag pan, wheel / pinch zoom, click to select a part (`Esc` clears) | Arrows pan (OrbitControls) |
| Splat | Orbit: drag rotate, right-drag pan, wheel zoom, double-click floor to walk. Fly: drag to look | Arrows orbit, `+`/`-` zoom, `WASD` move, `Q`/`E` down/up, `Shift` faster |
| Panorama / Video | Drag / swipe to look, wheel / pinch for field of view | Arrows look, `+`/`-` field of view; Video: `Space`/`K` play/pause |

*Reduce motion* (from the OS setting or the Settings dialog) turns off camera flights, inertia and cross-fades.

---

## Architecture

```
apps/web/                  React 19 + Vite 8 + Tailwind 4 + Zustand shell (hash routing)
  public/content/          versioned JSON manifests (experiences.json, scenes/*.json)
  public/assets/           optimised assets + licenses.json
packages/shared-types/     IViewerAdapter, SceneDefinition, PerformanceMetrics, …
packages/content/          Zod schemas, StaticContentRepository, (future) HttpContentRepository, asset URL resolution
packages/viewer-core/      ViewerManager orchestrator, lifecycle helpers, WGS84/ENU maths, hotspot DOM layer
packages/viewer-cesium/    CesiumJS adapter (lazy chunk)
packages/viewer-three/     Mesh, panorama and video adapters (shared WebGL renderer)
packages/viewer-playcanvas/ Gaussian splat adapter
packages/performance-monitor/ frame statistics (p50/p95), adaptive QualityController, memory estimates
tests/e2e/                 Playwright: deployment, routing, switching, errors, mobile, benchmark
tools/                     reproducible asset generation / download / optimisation scripts
```

- **One viewer interface.** Every engine implements `IViewerAdapter` (`init`, `loadScene`, `setQuality`, `focusPOI`, `getMetrics`, `dispose`, plus camera, controls and prefetch). The shell never touches an engine directly.
- **Orchestrator.** `ViewerManager` gives each scene activation a generation ID and an `AbortController`. Stale loads are cancelled and their events dropped. At most one engine renders. The most recently used other engine is kept warm (`keepAlive = 1`), and older ones are disposed (LRU). It also runs a `ResizeObserver`, pauses rendering when the tab is hidden, and handles WebGL context loss and restoration.
- **Code splitting.** Engines are dynamic imports. The initial JS is **110 KB gzip**, well under the 500 KB budget. Cesium (~1.1 MB gzip), Three.js and PlayCanvas load on first use.
- **Data-driven.** Scenes and hotspots are plain JSON validated with Zod at load time. Validation covers formats per viewer type, anchor and camera kinds, IDs, HTTPS-only absolute URLs, self-navigation and coordinate ranges. `validateExperienceGraph` checks dangling targets, reachability and licence references.
- **Adaptive quality.** The `Auto` mode uses sliding-window p95 frame times with hysteresis (downgrade above 25 ms, upgrade below 13.4 ms, 4 s cooldown, at least 60 samples). The quality profile sets DPR, shadows, AO, MSAA, Cesium SSE and tile cache, splat budget and texture tier. Each engine applies only the settings it supports.

Details: [docs/architecture.md](docs/architecture.md) · coordinate systems and units: [docs/coordinates.md](docs/coordinates.md).

---

## Requirement status

| ID | Status | Notes |
| --- | --- | --- |
| GEO-01..05 | ✅ | Globe + OSM/Natural Earth, 3D Tiles 1.1 with REPLACE LOD, ENU-anchored GLB, geographic POIs, Vincenty geodesic measure. World terrain only with an ion token. |
| ARC-01..04 | ✅ | GLB (meshopt / Draco / KTX2 decoders wired), PBR + HDRI, sun/shadows/tone mapping/GTAO, picking with metadata, section plane. |
| GS-01..03 | ✅ | SOG from the SuperSplat toolchain, orbit + fly, quality variants (50 % decimated "low" SOG). |
| GS-04 | ⛔ **Not available** | Streamed LOD needs chunked LOD data, which the public capture does not provide. The UI says "Not available" and offers no control for it. |
| GS-05 | ✅ (proxy) | Walking and collision use a horizontal floor proxy (`floorY`), not real surface collision. |
| PAN-01..03 | ✅ | Preview → 4K tier, cached textures, cross-fade, hotspots, orientation kept between linked panoramas. |
| VID-01/02 (P1) | ✅ | 360 video + timed hotspots. The clip is **synthetic** (a scrolling panorama rendered with ffmpeg), not captured footage. |
| VID-03, WebGPU, Mapbox, Spark | Future | Optional extensions, not started. |
| Backend / CMS (F-01..F-06) | Future | See [docs/backend-cms-todo.md](docs/backend-cms-todo.md). The `HttpContentRepository` stub already targets the planned endpoints. |

---

## Benchmark (real, measured)

Recorded by `pnpm benchmark` (`tests/e2e/benchmark.spec.ts`). The raw output is in [docs/benchmark/results.json](docs/benchmark/results.json).

**Environment:** Chromium 159 headless on Windows 11, 16 logical cores, **SwiftShader software WebGL** (ANGLE/Vulkan, no GPU), viewport 1280×800, DPR 1, *Balanced* quality. The network is a localhost `vite preview` of the production build; the browser cache was cold at start and warm within the run.

> ⚠️ Software rendering is CPU-bound, so FPS and frame times here are **far below** what a GPU produces. They show relative scene cost only, not the desktop target of 55–60 FPS. Re-run `pnpm benchmark` (headed, with the `--use-angle=swiftshader` launch args removed in `playwright.config.ts`) on target hardware before quoting device numbers. GPU device measurements are **not yet recorded**.

| Scene | First load (ms) | FPS | Frame p50 / p95 (ms) | Draw calls | Triangles / Gaussians | Texture est. |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| geo-01 Map (cold start incl. page load) | 1580 | 10.1 | 112.3 / 185.7 | N/A | N/A | N/A |
| arch-01 Mesh | 1588 | 17.1 | 50.1 / 66.7 | 61 | 118,276 tris | 0 (untextured PBR) |
| scan-01 Splat | 841 | 6.3 | 226.2 / 232.9 | 1 | 661,466 Gaussians | 42.3 MB |
| pan-01 Panorama (4K) | 99 | 60.0 | 16.7 / 16.8 | 1 | 3,968 tris | 33.6 MB |
| pan-02 Panorama (4K) | 22 | 60.0 | 16.7 / 16.7 | 1 | 3,968 tris | 33.6 MB |
| vid-01 360 Video | 315 | 19.4 | 50.0 / 66.7 | 1 | 3,968 tris | 8.4 MB |

| Budget | Target | Measured (this environment) |
| --- | --- | --- |
| UI shell visible | ≤ 2 s | **0.17 s** |
| First interactive preview | ≤ 5 s | **1.58 s** (Cesium globe + tiles) |
| Initial bundle | ≤ 500 KB gzip | **110 KB** gzip JS |
| Cached switch (pan-01 ⇄ pan-02) | ≤ 1 s | **11 ms / 14 ms** |
| Stability: 20 cross-engine switches | no sustained growth | three.js geometries 29 → 29, textures 11 → 5, programs 8 → 8; JS heap 68.0 MB → 68.0 MB; 2 live viewers, 1 canvas after the run. Cross-engine switch p50 760 ms, max 1.7 s. |

Texture and buffer values are **estimates** computed from dimensions and formats, not measured GPU memory. The diagnostics panel labels them that way and shows N/A where an engine does not report a metric (for example, Cesium draw calls).

---

## Asset pipeline

All third-party files are downloaded and optimised by `tools/fetch-assets.mjs`. Procedural assets are generated deterministically by `tools/generate-assets.mjs`. Both scripts write `apps/web/public/assets/licenses.json`, which records source, licence, author, modifications, byte sizes and SHA-256 for every file. `pnpm validate:content` checks those values against the deployed files.

| Asset | Source / author | Licence | Processing |
| --- | --- | --- | --- |
| Apartment interior splat | [SA3D_R&D_XP47](https://superspl.at/view?id=cdcec084), Stéphane Agullo ([sa3d.fr](https://sa3d.fr)) | **CC BY 4.0** | `@playcanvas/splat-transform` 3.13.1: SOG → PLY (37.0 MB) → NaN filter + Morton reorder → **SOG 7.98 MB** (661,466 Gaussians). Low variant: 50 % decimation → **4.06 MB** (330,733). |
| Museum of Ethnography panorama | [Poly Haven](https://polyhaven.com/a/museum_of_ethnography), Oliksiy Yakovlyev | CC0 | Tone-mapped, 4096×2048 JPEG (1.59 MB) + 1024×512 preview (77 KB) |
| Church Museum panorama | [Poly Haven](https://polyhaven.com/a/church_museum), Dario Barresi | CC0 | Same as above (1.51 MB / 68 KB) |
| Studio HDRI | [Poly Haven](https://polyhaven.com/a/brown_photostudio_02), Sergej Majboroda | CC0 | 1k Radiance HDR used for image-based lighting |
| 360 video | Derived from the Church Museum panorama | CC0 | ffmpeg: 20 s, 30 fps, 2048×1024 H.264, synthetic yaw scroll |
| Habitat Museum GLB | Procedural (`tools/generate-assets.mjs`) | CC0 | gltfpack meshopt + quantisation: 267 KB → **49 KB** |
| District 3D Tiles | Procedural, 187 buildings | CC0 | 1 root + 4 child tiles, REPLACE refinement |
| Base map | © OpenStreetMap contributors | ODbL (tile usage policy) | Streamed at runtime, credited in the Cesium credit bar |
| Fallback imagery | Natural Earth II (bundled with CesiumJS) | Public domain | Used automatically after repeated OSM tile errors |

CC BY attribution is shown in the app under **Settings → Asset credits**, next to each scene's assets, and in this README.

---

## Deployment

`.github/workflows/ci.yml` runs on every push and PR. The steps are `pnpm install --frozen-lockfile`, typecheck, lint, Jest, content validation, build, a check that no `*.map` or `.env*` file ships, and Playwright (desktop + mobile). On `main` only, it uploads `apps/web/dist` and deploys to GitHub Pages. Production source maps are disabled. Cesium's `Workers/`, `Assets/`, `Widgets/` and `ThirdParty/` folders are copied to `cesium/` under the base path.

One-time setup: under *Settings → Pages*, set Source to *GitHub Actions*. Large assets can move to a CDN later. If they do, verify HTTPS, CORS, `Range` support (video) and MIME types (`.sog`, `.glb`, `.hdr`).

## Seb Portal integration

The portal links to this app; it does not embed it (no Module Federation, shared state or proxy). `docs/portal-card.json` holds the card. It was added to `seb-portal/public/projects.json` with `status: "planned"`. The portal schema rejects a `demoUrl` unless `status` is `"live"`, so the URL is added and the status set to `live` after the first successful Pages deployment.

## Known limitations

- GS-04 (streamed splat LOD) is not available, and GS-05 collision is a floor plane only.
- No world terrain without an ion token; the ellipsoid is used.
- Benchmark numbers are from software rendering. GPU device runs (Chrome, Edge, Safari, iOS Safari) remain a manual checklist item.
- The 360 video is synthetic.
- Headless SwiftShader logs `glBlitFramebuffer` feedback-loop warnings for the panorama and video scenes. These are driver diagnostics with no visible effect.
