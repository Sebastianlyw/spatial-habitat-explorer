import { useMemo } from 'react';
import type { ViewerControl } from '@she/shared-types';
import { useAppStore } from '../context';

/** Generic renderer for viewer-specific controls (sun, exposure, section cut, measure, nav mode…). */
export function ViewerControls() {
  const manager = useAppStore((s) => s.manager);
  const version = useAppStore((s) => s.controlsVersion);
  const status = useAppStore((s) => s.viewerStatus);
  const sceneId = useAppStore((s) => s.loadedSceneId);
  const controls = useMemo<ViewerControl[]>(
    () => (manager && status === 'ready' ? manager.getControls() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read when the viewer reports changes
    [manager, version, status, sceneId],
  );
  if (!controls.length) return null;

  return (
    <section aria-labelledby="controls-heading">
      <h3 id="controls-heading" className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        Viewer controls
      </h3>
      <div className="space-y-3 text-sm">
        {controls.map((c) => {
          const id = `ctl-${c.id}`;
          switch (c.kind) {
            case 'range':
              return (
                <div key={c.id}>
                  <label htmlFor={id} className="flex justify-between text-xs text-slate-300">
                    <span>{c.label}</span>
                    <span className="tabular-nums text-slate-400">
                      {c.value}
                      {c.unit ?? ''}
                    </span>
                  </label>
                  <input
                    id={id}
                    type="range"
                    className="w-full accent-sky-500"
                    min={c.min}
                    max={c.max}
                    step={c.step}
                    value={c.value}
                    onChange={(e) => manager?.setControl(c.id, Number(e.target.value))}
                  />
                </div>
              );
            case 'toggle':
              return (
                <label key={c.id} className="flex items-start gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-sky-500"
                    checked={c.value}
                    onChange={(e) => manager?.setControl(c.id, e.target.checked)}
                  />
                  <span>
                    {c.label}
                    {c.description && <span className="block text-slate-500">{c.description}</span>}
                  </span>
                </label>
              );
            case 'select':
              return (
                <label key={c.id} className="block text-xs text-slate-300">
                  {c.label}
                  <select
                    className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5"
                    value={c.value}
                    onChange={(e) => manager?.setControl(c.id, e.target.value)}
                  >
                    {c.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            case 'action':
              return (
                <button
                  key={c.id}
                  type="button"
                  className="rounded-md border border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-800"
                  onClick={() => manager?.setControl(c.id, null)}
                  title={c.description}
                >
                  {c.label}
                </button>
              );
            case 'readout':
              return (
                <div key={c.id} className="flex justify-between gap-3 text-xs">
                  <span className="text-slate-400">{c.label}</span>
                  <span className="text-right text-slate-200">{c.value}</span>
                </div>
              );
          }
        })}
      </div>
    </section>
  );
}
