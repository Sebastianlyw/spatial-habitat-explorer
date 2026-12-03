# Architecture

## Layers

```
┌──────────────────────── apps/web (React shell) ───────────────────────────┐
│ App ─ TopBar · SceneList · ModeTabs · PoiPanel · ViewerControls ·         │
│       DiagnosticsPanel · StatusOverlay · Notices · Settings/Credits       │
│ Zustand store (content, route, viewer state, quality, selection, prefs)   │
│ hooks: useContentLoader · useHashRoute · useSceneActions                  │
│ Viewport ── creates ──► SceneManager (services.ts interface)               │
└──────────────────────────────┬────────────────────────────────────────────┘
                               │ default-services.ts wires:
          ┌────────────────────┼──────────────────────────────┐
          ▼                    ▼                              ▼
 @she/content          @she/viewer-core                @she/performance-monitor
 StaticContentRepo     ViewerManager (orchestrator)     FrameStats · QualityController
 Zod schemas           DisposableBag · abortable        memory estimates
 resolveAssetUrl       geo (WGS84/ENU) · HotspotLayer
                               │ ViewerFactories (dynamic import)
        ┌──────────────┬───────┴────────┬──────────────────┐
        ▼              ▼                ▼                  ▼
 viewer-cesium   viewer-three:     viewer-three:      viewer-playcanvas
 CesiumViewer    MeshViewer        Panorama/Video     SplatViewer
```

The shell depends only on `SceneManager` and `ContentRepository`. Tests inject fakes for both (`apps/web/src/__tests__/test-utils.tsx`).

## Viewer lifecycle

`ViewerManager.activate(scene)`:

1. Increments `generation` and aborts the previous `AbortController`. Events from adapters of an older generation are ignored.
2. Picks or creates the adapter for `scene.type`. Each type has its own host `<div class="she-viewer-host" data-viewer>`. Other hosts are hidden and their adapters `pause()`.
3. Calls `adapter.init(host, signal)` once, then `adapter.loadScene(scene, signal)`. Progress events become `state.progress`.
4. On success the state becomes `ready`. If a newer activation exists, the result is discarded. Aborts are swallowed; any other error leads to `error` with a message, and `reload()` retries the same scene.
5. LRU eviction disposes engines beyond `keepAlive` (default 1 warm engine besides the active one).

Each adapter owns a `DisposableBag`: listeners, observers, rAF handles, GPU resources and object URLs are released in reverse order. `dispose()` is idempotent.

Other concerns:

- **Visibility:** `document.visibilitychange` pauses or resumes the active adapter.
- **Resize:** one `ResizeObserver` on the container calls `adapter.resize()`.
- **Context loss:** `watchContextLoss` emits `context-lost`, and the manager moves to the `context-lost` state. The overlay offers *Restore 3D view*, which calls `recover()` to dispose the adapter and rebuild it.

Three.js viewers share one `WebGLRenderer` (reference-counted). The canvas moves into the active host, so mesh, panorama and video never hold three WebGL contexts at once.

## Content

```
public/content/experiences.json        { schemaVersion, experiences: [ { id, startSceneId, sceneIds, disclaimer } ] }
public/content/scenes/<id>.json         SceneDefinition (schemaVersion 1)
public/assets/licenses.json             LicenseRecord[] with per-file bytes + sha256
```

Asset URLs in manifests are relative to the manifest file, so the same content works under any deploy base. `StaticContentRepository` caches successful loads per URL and never caches failures, so *Retry* really refetches. Each caller can abandon a request through its own `AbortSignal` without cancelling the shared fetch.

Migrating to an API (F-01) swaps in `HttpContentRepository`, which already uses the planned endpoints and the same Zod validation.

## Quality

| Profile | DPR (scale, cap) | Shadows | AO | MSAA | Cesium SSE | Tile cache | Splat budget | Panorama tier |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Low | ×0.6, ≤ 1.0 | off | off | off | 32 | 128 MB | 400 k | preview |
| Balanced | ×1, ≤ 1.5 | on | off | on | 16 | 256 MB | 1 M | full |
| High | ×1, ≤ 2.0 | on | on | on | 8 | 512 MB | 3 M | full |

(See `packages/performance-monitor/src/quality.ts` for the exact values.)

In `Auto`, the `QualityController` evaluates the p95 frame time once per second. It needs at least 60 samples. It moves down one level above 1.5 × 16.7 ms and up one level below 0.8 × 16.7 ms, with a 4 s cooldown after each change. A manual selection overrides it.

## Routing

Routing is hash-based (`#/scene/<id>`), so it works on static hosting with no rewrites. An empty hash redirects (replace) to the experience start scene. Unknown IDs show a "Scene not found" state with a link back to the start scene.

## Security notes

- No server secrets exist. The only optional build variable (`VITE_CESIUM_ION_TOKEN`) is a public, restricted browser token.
- Absolute asset URLs must be HTTPS (schema rule). CI fails if source maps or `.env` files end up in `dist`.
- `window.__sheManager` is a read-only diagnostics hook used by Playwright and the benchmark. It exposes nothing beyond what the UI shows.
