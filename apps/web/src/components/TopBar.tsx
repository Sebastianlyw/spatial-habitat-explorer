import type { QualityMode } from '@she/shared-types';
import { useAppStore, useStoreApi } from '../context';
import { useActiveScene, VIEWER_ENGINES } from '../hooks';

const MODES: { value: QualityMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'low', label: 'Low' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'high', label: 'High' },
];

export function TopBar() {
  const api = useStoreApi();
  const scene = useActiveScene();
  const qualityMode = useAppStore((s) => s.qualityMode);
  const qualityLevel = useAppStore((s) => s.qualityLevel);
  const manager = useAppStore((s) => s.manager);
  const status = useAppStore((s) => s.viewerStatus);
  const diagnosticsOpen = useAppStore((s) => s.diagnosticsOpen);

  const setQuality = (mode: QualityMode) => {
    api.getState().set({ qualityMode: mode });
    manager?.setQualityMode(mode);
  };

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-950/95 px-3 md:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <img src="./favicon.svg" alt="" className="h-7 w-7" />
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold md:text-base">Spatial Habitat Explorer</h1>
          {scene && (
            <p className="truncate text-xs text-slate-400" aria-live="polite">
              {scene.title} · <span className="text-slate-500">{VIEWER_ENGINES[scene.type]}</span>
            </p>
          )}
        </div>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-slate-300">
          <span className="hidden sm:inline">Quality</span>
          <select
            aria-label="Quality"
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs"
            value={qualityMode}
            onChange={(e) => setQuality(e.target.value as QualityMode)}
          >
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.value === 'auto' && qualityMode === 'auto' ? `Auto (${qualityLevel})` : m.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-800 disabled:opacity-40"
          onClick={() => manager?.resetCamera()}
          disabled={!manager || status !== 'ready'}
          title="Reset camera to the scene's home view"
        >
          <span aria-hidden="true">⌂</span> <span className="hidden sm:inline">Reset view</span>
          <span className="sr-only sm:hidden">Reset view</span>
        </button>
        <button
          type="button"
          className="hidden rounded-md border border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-800 md:inline-block"
          aria-pressed={diagnosticsOpen}
          onClick={() => {
            const open = !diagnosticsOpen;
            api.getState().set({ diagnosticsOpen: open });
            try {
              localStorage.setItem('she.diagnostics', String(open));
            } catch {
              /* private mode */
            }
          }}
        >
          Diagnostics
        </button>
        <button
          type="button"
          className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-800"
          onClick={() => api.getState().set({ settingsOpen: true })}
          aria-haspopup="dialog"
        >
          <span aria-hidden="true">⚙</span> <span className="hidden sm:inline">Settings</span>
          <span className="sr-only sm:hidden">Settings</span>
        </button>
      </div>
    </header>
  );
}
