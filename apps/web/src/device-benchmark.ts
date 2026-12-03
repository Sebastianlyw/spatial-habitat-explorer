// On-device benchmark: visits every scene, waits until it is ready, samples the viewer's own metrics and
// returns a JSON-serialisable report together with the device environment. Runs in any browser (phones,
// Safari) without tooling. The person copies the JSON; nothing is uploaded.
import type { PerformanceMetrics } from '@she/shared-types';

export interface BenchmarkStatus {
  status: string;
  sceneId: string | null;
  error: string | null;
}

export interface DeviceBenchmarkDeps {
  sceneIds: string[];
  navigate(sceneId: string): void;
  getStatus(): BenchmarkStatus;
  getMetrics(): PerformanceMetrics | null;
  environment(): Record<string, unknown>;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Steady-state sampling time per scene. */
  sampleMs?: number;
  /** Give up on a scene that is not ready after this long. */
  timeoutMs?: number;
  onProgress?(message: string): void;
  signal?: AbortSignal;
}

export interface SceneBenchmark {
  scene: string;
  status: 'ok' | 'error' | 'timeout';
  error?: string;
  loadMs: number | null;
  fps: number | null;
  frameTimeP50Ms: number | null;
  frameTimeP95Ms: number | null;
  drawCalls: number | null;
  triangles: number | null;
  gaussians: number | null;
  textureMemoryEstimateBytes: number | null;
  pixelRatio: number | null;
}

export interface DeviceBenchmarkResult {
  tool: 'spatial-habitat-explorer/device-benchmark@1';
  recordedAt: string;
  environment: Record<string, unknown>;
  sampleMs: number;
  scenes: SceneBenchmark[];
  cachedSwitchMs: number | null;
}

const round = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

function aborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Benchmark cancelled', 'AbortError');
}

async function waitReady(d: DeviceBenchmarkDeps, id: string, timeoutMs: number): Promise<{ state: 'ok' | 'error' | 'timeout'; ms: number; error?: string }> {
  const t0 = d.now();
  for (;;) {
    aborted(d.signal);
    const s = d.getStatus();
    if (s.sceneId === id && s.status === 'ready') return { state: 'ok', ms: d.now() - t0 };
    if (s.sceneId === id && (s.status === 'error' || s.status === 'context-lost')) return { state: 'error', ms: d.now() - t0, error: s.error ?? s.status };
    if (d.now() - t0 > timeoutMs) return { state: 'timeout', ms: d.now() - t0 };
    await d.sleep(100);
  }
}

export async function runDeviceBenchmark(d: DeviceBenchmarkDeps): Promise<DeviceBenchmarkResult> {
  const sampleMs = d.sampleMs ?? 5000;
  const timeoutMs = d.timeoutMs ?? 60_000;
  const scenes: SceneBenchmark[] = [];
  for (const [i, id] of d.sceneIds.entries()) {
    d.onProgress?.(`Scene ${i + 1}/${d.sceneIds.length}: loading ${id}…`);
    d.navigate(id);
    const r = await waitReady(d, id, timeoutMs);
    if (r.state !== 'ok') {
      scenes.push({ scene: id, status: r.state, error: r.error, loadMs: null, fps: null, frameTimeP50Ms: null, frameTimeP95Ms: null, drawCalls: null, triangles: null, gaussians: null, textureMemoryEstimateBytes: null, pixelRatio: null });
      continue;
    }
    d.onProgress?.(`Scene ${i + 1}/${d.sceneIds.length}: measuring ${id}…`);
    await d.sleep(sampleMs);
    aborted(d.signal);
    const m = d.getMetrics();
    scenes.push({
      scene: id,
      status: 'ok',
      loadMs: Math.round(r.ms),
      fps: round(m?.fps),
      frameTimeP50Ms: round(m?.frameTimeP50),
      frameTimeP95Ms: round(m?.frameTimeP95),
      drawCalls: m?.drawCalls ?? null,
      triangles: m?.triangles ?? null,
      gaussians: m?.gaussians ?? null,
      textureMemoryEstimateBytes: m?.textureMemoryEstimateBytes ?? null,
      pixelRatio: round(m?.pixelRatio, 2),
    });
  }

  // Cached switch: return to the previous scene of the same viewer type (the engine is still warm).
  let cachedSwitchMs: number | null = null;
  if (d.sceneIds.length >= 2) {
    const back = d.sceneIds[d.sceneIds.length - 2]!;
    d.onProgress?.('Measuring a cached switch…');
    d.navigate(back);
    const r = await waitReady(d, back, timeoutMs);
    if (r.state === 'ok') cachedSwitchMs = Math.round(r.ms);
  }

  d.onProgress?.('Done.');
  return {
    tool: 'spatial-habitat-explorer/device-benchmark@1',
    recordedAt: new Date().toISOString(),
    environment: d.environment(),
    sampleMs,
    scenes,
    cachedSwitchMs,
  };
}

/** Device facts that make the numbers interpretable. Fields a browser does not expose are null. */
export function collectEnvironment(): Record<string, unknown> {
  let renderer: string | null;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    renderer = gl ? String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'WebGL 2 unavailable';
  } catch {
    renderer = null;
  }
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { effectiveType?: string } };
  return {
    userAgent: navigator.userAgent,
    renderer,
    devicePixelRatio: window.devicePixelRatio,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    screen: `${window.screen.width}x${window.screen.height}`,
    touch: navigator.maxTouchPoints > 0,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemoryGB: nav.deviceMemory ?? null,
    connection: nav.connection?.effectiveType ?? null,
    page: window.location.origin + window.location.pathname,
  };
}
