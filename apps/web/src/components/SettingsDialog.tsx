import { formatBytes } from '@she/performance-monitor';
import { useAppStore, useStoreApi } from '../context';
import { Dialog } from './Dialog';
import { startDeviceBenchmark } from './BenchmarkPanel';

const persist = (key: string, v: boolean) => {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* ignore */
  }
};

export function SettingsDialog() {
  const api = useStoreApi();
  const open = useAppStore((s) => s.settingsOpen);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const diagnosticsOpen = useAppStore((s) => s.diagnosticsOpen);
  const close = () => api.getState().set({ settingsOpen: false });

  return (
    <Dialog open={open} title="Settings" onClose={close}>
      <div className="space-y-4 text-sm">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 accent-sky-500"
            checked={reducedMotion}
            onChange={(e) => {
              api.getState().set({ reducedMotion: e.target.checked });
              persist('she.reducedMotion', e.target.checked);
            }}
          />
          <span>
            Reduce motion
            <span className="block text-xs text-slate-400">Camera fly-tos jump instantly, no inertia or crossfades. Defaults to your system setting.</span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 accent-sky-500"
            checked={diagnosticsOpen}
            onChange={(e) => {
              api.getState().set({ diagnosticsOpen: e.target.checked });
              persist('she.diagnostics', e.target.checked);
            }}
          />
          <span>
            Show diagnostics panel
            <span className="block text-xs text-slate-400">FPS, frame time p50/p95, draw calls, Gaussians and estimated memory.</span>
          </span>
        </label>
        <div className="rounded-lg bg-slate-800/60 p-3 text-xs text-slate-300">
          <p className="mb-1 font-semibold text-slate-200">Keyboard</p>
          <ul className="list-inside list-disc space-y-0.5">
            <li>Tab to the 3D view, then use the arrow keys to orbit or look around and +/− to zoom.</li>
            <li>Splat view: W A S D to move, Q / E down / up, Shift to move faster.</li>
            <li>360° video: Space plays or pauses.</li>
            <li>Every hotspot is also listed in the Hotspots panel.</li>
          </ul>
        </div>
        <div className="rounded-lg border border-slate-700 p-3 text-xs">
          <p className="mb-1 font-semibold text-slate-200">Device benchmark</p>
          <p className="mb-2 text-slate-400">Loads every scene, measures FPS and frame times for 5 s each (about a minute), then lets you copy the results as JSON. Nothing is uploaded.</p>
          <button type="button" className="rounded-md bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500" onClick={() => void startDeviceBenchmark(api)}>
            Run device benchmark
          </button>
        </div>
        <button
          type="button"
          className="rounded-md border border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-800"
          onClick={() => api.getState().set({ settingsOpen: false, creditsOpen: true })}
        >
          Asset credits &amp; licences…
        </button>
      </div>
    </Dialog>
  );
}

export function CreditsDialog() {
  const api = useStoreApi();
  const open = useAppStore((s) => s.creditsOpen);
  const licenses = useAppStore((s) => s.licenses);
  return (
    <Dialog open={open} title="Asset credits & licences" onClose={() => api.getState().set({ creditsOpen: false })}>
      <ul className="space-y-3 text-sm">
        {licenses.map((l) => (
          <li key={l.id} className="rounded-lg border border-slate-800 p-3">
            <p className="font-medium">{l.title}</p>
            <p className="text-xs text-slate-300">{l.attribution}</p>
            <p className="mt-1 text-xs text-slate-400">
              Licence:{' '}
              <a className="text-sky-400 underline" href={l.licenseUrl} target="_blank" rel="noreferrer">
                {l.license}
              </a>
              {l.sourceUrl.startsWith('http') && (
                <>
                  {' · '}
                  <a className="text-sky-400 underline" href={l.sourceUrl} target="_blank" rel="noreferrer">
                    source
                  </a>
                </>
              )}
              {l.downloadedAt && ` · downloaded ${l.downloadedAt}`}
              {l.files.length > 0 && ` · ${formatBytes(l.files.reduce((s, f) => s + f.bytes, 0))}`}
            </p>
            {l.modifications.length > 0 && <p className="mt-1 text-xs text-slate-500">Changes: {l.modifications.join(' ')}</p>}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
