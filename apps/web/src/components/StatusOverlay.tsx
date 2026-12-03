import { useAppStore } from '../context';
import { useActiveScene } from '../hooks';

/** loading → ready → error / context-lost states with progress, retry and recovery. */
export function StatusOverlay() {
  const status = useAppStore((s) => s.viewerStatus);
  const progress = useAppStore((s) => s.viewerProgress);
  const error = useAppStore((s) => s.viewerError);
  const manager = useAppStore((s) => s.manager);
  const routeSceneId = useAppStore((s) => s.routeSceneId);
  const contentReady = useAppStore((s) => s.contentStatus === 'ready');
  const scene = useActiveScene();

  if (contentReady && routeSceneId && !scene) {
    return (
      <div role="alert" className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-6">
        <div className="max-w-sm rounded-xl bg-slate-800 p-5 text-center">
          <h2 className="mb-2 font-semibold">Scene not found</h2>
          <p className="mb-4 text-sm text-slate-300">There is no scene called “{routeSceneId}”.</p>
          <a className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold hover:bg-sky-500" href="#/">
            Go to the start scene
          </a>
        </div>
      </div>
    );
  }

  if (status === 'loading') {
    const pct = progress === null ? null : Math.round(progress * 100);
    return (
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10" data-testid="status-loading">
        <div
          className="h-1 bg-sky-400 transition-[width] duration-200"
          style={{ width: `${pct ?? 15}%` }}
          role="progressbar"
          aria-label="Loading scene"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
        />
        <div className="m-3 inline-flex items-center gap-2 rounded-lg bg-slate-900/85 px-3 py-1.5 text-xs text-slate-200 shadow">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-sky-400" aria-hidden="true" />
          Loading {scene?.title ?? 'scene'}… {pct !== null ? `${pct}%` : ''}
        </div>
      </div>
    );
  }

  if (status === 'error' || status === 'context-lost') {
    const lost = status === 'context-lost';
    return (
      <div role="alert" className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/75 p-6" data-testid="status-error">
        <div className="max-w-md rounded-xl border border-red-500/40 bg-slate-800 p-5">
          <h2 className="mb-2 font-semibold text-red-300">{lost ? 'Graphics context lost' : 'Scene failed to load'}</h2>
          <p className="mb-4 break-words text-sm text-slate-300">{error}</p>
          <button
            type="button"
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold hover:bg-sky-500"
            onClick={() => void (lost ? manager?.recover() : manager?.reload())}
          >
            {lost ? 'Restore 3D view' : 'Retry'}
          </button>
        </div>
      </div>
    );
  }
  return null;
}
