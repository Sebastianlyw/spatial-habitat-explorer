import { useState } from 'react';
import type { StoreApi } from 'zustand';
import { useAppStore, useStoreApi } from '../context';
import { collectEnvironment, runDeviceBenchmark, type DeviceBenchmarkResult } from '../device-benchmark';
import { navigateToScene } from '../routing';
import type { AppState } from '../store';

let controller: AbortController | null = null;

/** Starts the on-device benchmark over every scene of the experience (Settings → Run device benchmark). */
export async function startDeviceBenchmark(api: StoreApi<AppState>, opts: { sampleMs?: number } = {}): Promise<void> {
  const st = api.getState();
  if (!st.experience || st.benchmark.state === 'running') return;
  controller?.abort();
  const ctrl = new AbortController();
  controller = ctrl;
  st.set({ settingsOpen: false, sheetOpen: false, benchmark: { state: 'running', message: 'Starting…', result: null, error: null } });
  const update = (message: string) => api.getState().set({ benchmark: { ...api.getState().benchmark, message } });
  try {
    const result = await runDeviceBenchmark({
      sceneIds: st.experience.sceneIds,
      navigate: (id) => navigateToScene(id),
      getStatus: () => {
        const s = api.getState();
        return { status: s.viewerStatus, sceneId: s.viewerStatus === 'ready' ? s.loadedSceneId : s.routeSceneId, error: s.viewerError };
      },
      getMetrics: () => api.getState().manager?.getMetrics() ?? null,
      environment: () => ({ ...collectEnvironment(), qualityMode: api.getState().qualityMode, qualityLevelAtEnd: api.getState().qualityLevel }),
      now: () => performance.now(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      sampleMs: opts.sampleMs,
      onProgress: update,
      signal: ctrl.signal,
    });
    api.getState().set({ benchmark: { state: 'done', message: 'Done.', result, error: null } });
  } catch (e) {
    const cancelled = (e as Error).name === 'AbortError';
    api.getState().set({ benchmark: { state: cancelled ? 'idle' : 'error', message: '', result: null, error: cancelled ? null : (e as Error).message } });
  } finally {
    if (controller === ctrl) controller = null;
  }
}

function summary(r: DeviceBenchmarkResult): string {
  return r.scenes.map((s) => `${s.scene}: ${s.status === 'ok' ? `${s.fps ?? 'N/A'} FPS, p95 ${s.frameTimeP95Ms ?? 'N/A'} ms, load ${s.loadMs} ms` : s.status}`).join('\n');
}

/** Progress while running; the JSON report with a copy button when done. */
export function BenchmarkPanel() {
  const api = useStoreApi();
  const b = useAppStore((s) => s.benchmark);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle');
  if (b.state === 'idle') return null;
  const json = b.result ? JSON.stringify(b.result, null, 2) : '';
  const close = () => {
    controller?.abort();
    setCopied('idle');
    api.getState().set({ benchmark: { state: 'idle', message: '', result: null, error: null } });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  };
  return (
    <section
      aria-labelledby="bench-heading"
      aria-live="polite"
      data-testid="device-benchmark"
      className="absolute top-3 left-1/2 z-30 w-[min(420px,calc(100%-24px))] -translate-x-1/2 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-xs shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="bench-heading" className="font-semibold uppercase tracking-wider text-slate-300">
          Device benchmark
        </h2>
        <button type="button" onClick={close} className="rounded-md border border-slate-700 px-2 py-1 hover:bg-slate-800">
          {b.state === 'running' ? 'Cancel' : 'Close'}
        </button>
      </div>
      {b.state === 'running' && <p>{b.message} Keep this tab in front and don’t touch the view.</p>}
      {b.state === 'error' && <p className="text-red-300">Benchmark failed: {b.error}</p>}
      {b.state === 'done' && b.result && (
        <>
          <pre className="mb-2 whitespace-pre-wrap text-slate-300">{summary(b.result)}</pre>
          <div className="mb-2 flex items-center gap-2">
            <button type="button" onClick={copy} className="rounded-md bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500">
              Copy results (JSON)
            </button>
            {copied === 'ok' && <span className="text-emerald-300">Copied.</span>}
            {copied === 'failed' && <span className="text-amber-300">Copy blocked: select the text below instead.</span>}
          </div>
          <label className="block text-slate-400">
            Results
            <textarea readOnly value={json} rows={6} className="mt-1 w-full rounded border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-slate-200" onFocus={(e) => e.currentTarget.select()} />
          </label>
        </>
      )}
    </section>
  );
}
