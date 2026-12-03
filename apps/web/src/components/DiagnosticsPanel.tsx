import { useEffect, useState } from 'react';
import { formatBytes, formatNumber } from '@she/performance-monitor';
import type { PerformanceMetrics, ViewerType } from '@she/shared-types';
import { useAppStore } from '../context';

/**
 * Diagnostics: polls the active viewer's metrics twice per second (never per frame through React).
 * Unavailable metrics show N/A; memory figures are labelled as estimates, not measured GPU memory.
 */
/** Device testing aid: drops the visible viewer's WebGL context so the recovery path can be checked by hand. */
function simulateContextLoss(): void {
  const canvas = [...document.querySelectorAll<HTMLCanvasElement>('.she-viewer-host canvas')].find((c) => c.offsetParent !== null);
  const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
}

export function DiagnosticsPanel() {
  const manager = useAppStore((s) => s.manager);
  const qualityMode = useAppStore((s) => s.qualityMode);
  const qualityLevel = useAppStore((s) => s.qualityLevel);
  const status = useAppStore((s) => s.viewerStatus);
  const [m, setM] = useState<PerformanceMetrics | null>(null);
  const [live, setLive] = useState<ViewerType[]>([]);

  useEffect(() => {
    if (!manager) return;
    const tick = () => {
      setM(manager.getMetrics());
      setLive(manager.liveViewerTypes());
    };
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [manager]);

  const rows: [string, string][] = [
    ['Active viewer', m?.viewer ?? 'N/A'],
    ['Status', status],
    ['Quality', qualityMode === 'auto' ? `Auto → ${qualityLevel}` : qualityLevel],
    ['FPS', formatNumber(m?.fps, 0)],
    ['Frame time', m?.frameTimeMs != null ? `${m.frameTimeMs.toFixed(1)} ms` : 'N/A'],
    ['p50 / p95', m?.frameTimeP50 != null && m.frameTimeP95 != null ? `${m.frameTimeP50.toFixed(1)} / ${m.frameTimeP95.toFixed(1)} ms` : 'N/A'],
    ['Load progress', m?.loadProgress != null ? `${Math.round(m.loadProgress * 100)}%` : 'N/A'],
    ['Draw calls', formatNumber(m?.drawCalls)],
    ['Triangles', formatNumber(m?.triangles)],
    ['Gaussians', formatNumber(m?.gaussians)],
    ['Texture mem. (est.)', formatBytes(m?.textureMemoryEstimateBytes)],
    ['Buffer mem. (est.)', formatBytes(m?.bufferMemoryEstimateBytes)],
    ['Pixel ratio', m?.pixelRatio != null ? m.pixelRatio.toFixed(2) : 'N/A'],
    ['Live viewers', live.length ? live.join(', ') : 'none'],
  ];

  return (
    <section aria-labelledby="diag-heading" className="rounded-xl border border-slate-800 bg-slate-950/90 p-3 text-xs shadow-xl backdrop-blur" data-testid="diagnostics">
      <h2 id="diag-heading" className="mb-2 font-semibold uppercase tracking-wider text-slate-400">
        Diagnostics
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-400">{k}</dt>
            <dd className="text-right tabular-nums" data-metric={k}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      {m && Object.keys(m.resources).length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-slate-400">Engine resources</summary>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3">
            {Object.entries(m.resources).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-slate-500">{k}</dt>
                <dd className="text-right tabular-nums" data-resource={k}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {m?.notes?.map((n) => (
        <p key={n} className="mt-1 text-slate-500">
          {n}
        </p>
      ))}
      <p className="mt-1 text-slate-500">Memory values are estimates from resource sizes, not measured GPU memory.</p>
      <button type="button" onClick={simulateContextLoss} className="mt-2 rounded-md border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800">
        Simulate context loss
      </button>
    </section>
  );
}
