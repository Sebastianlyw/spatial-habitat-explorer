import { formatBytes } from '@she/performance-monitor';
import type { PointOfInterest } from '@she/shared-types';
import { useAppStore } from '../context';
import { useActiveScene, useSceneActions } from '../hooks';

const anchorText = (p: PointOfInterest) => {
  const a = p.anchor;
  switch (a.type) {
    case 'geographic':
      return `${a.latitude.toFixed(5)}°, ${a.longitude.toFixed(5)}°, ${a.height} m (WGS84)`;
    case 'local':
      return `x ${a.position[0]}, y ${a.position[1]}, z ${a.position[2]} m (local)`;
    case 'spherical':
      return `yaw ${a.yaw}°, pitch ${a.pitch}°`;
    case 'video':
      return `${a.start}–${a.end} s · yaw ${a.yaw}°, pitch ${a.pitch}°`;
  }
};

/** Hotspot list (accessible alternative to canvas hotspots), selection details and scene asset info. */
export function PoiPanel() {
  const scene = useActiveScene();
  const scenes = useAppStore((s) => s.scenes);
  const selectedPoiId = useAppStore((s) => s.selectedPoiId);
  const selectedObject = useAppStore((s) => s.selectedObject);
  const licenses = useAppStore((s) => s.licenses);
  const { activatePoi, focusPoi } = useSceneActions();
  if (!scene) return null;
  const selected = scene.hotspots.find((h) => h.id === selectedPoiId) ?? null;

  return (
    <div className="space-y-5">
      <section aria-labelledby="scene-heading">
        <h2 id="scene-heading" className="text-base font-semibold">
          {scene.title}
        </h2>
        {scene.description && <p className="mt-1 text-sm leading-relaxed text-slate-300">{scene.description}</p>}
        <p className="mt-2 inline-block rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
          {scene.registration === 'independent-example'
            ? 'Independent example — not spatially registered to the other scenes'
            : scene.registration === 'georeferenced'
              ? 'Georeferenced (WGS84) — fictional content'
              : 'Co-registered'}
        </p>
      </section>

      <section aria-labelledby="hotspot-heading">
        <h3 id="hotspot-heading" className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Hotspots ({scene.hotspots.length})
        </h3>
        <ul className="space-y-1.5" aria-label="Hotspot list">
          {scene.hotspots.map((h) => {
            const target = h.action.type === 'navigate' ? scenes.find((s) => s.id === (h.action as { targetSceneId: string }).targetSceneId) : null;
            const isSel = h.id === selectedPoiId;
            return (
              <li key={h.id} className={`rounded-lg border ${isSel ? 'border-sky-500/70 bg-sky-500/10' : 'border-slate-800'} p-2`}>
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${h.action.type === 'navigate' ? 'bg-amber-400' : 'bg-sky-400'}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{h.label}</span>
                  <button type="button" className="rounded px-2 py-1 text-xs text-slate-300 hover:bg-slate-700" onClick={() => focusPoi(h)} aria-label={`Show ${h.label}`}>
                    Show
                  </button>
                  {target && (
                    <button
                      type="button"
                      className="rounded bg-amber-500/90 px-2 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                      onClick={() => activatePoi(h)}
                      aria-label={`Go to ${target.title}`}
                    >
                      Go →
                    </button>
                  )}
                </div>
                {target && <p className="mt-1 pl-4.5 text-xs text-slate-400">Opens: {target.title}</p>}
              </li>
            );
          })}
        </ul>
      </section>

      {(selected || selectedObject) && (
        <section aria-labelledby="selection-heading" aria-live="polite">
          <h3 id="selection-heading" className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Selection
          </h3>
          {selected && (
            <div className="rounded-lg bg-slate-800/70 p-3 text-sm">
              <p className="font-medium">{selected.label}</p>
              {selected.description && <p className="mt-1 text-slate-300">{selected.description}</p>}
              <p className="mt-1 text-xs text-slate-400">Anchor: {anchorText(selected)}</p>
            </div>
          )}
          {selectedObject && (
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-slate-800/70 p-3 text-xs">
              <dt className="text-slate-400">Object</dt>
              <dd className="font-medium">{selectedObject.name}</dd>
              {Object.entries(selectedObject.details ?? {}).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-slate-400">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      <section aria-labelledby="assets-heading">
        <h3 id="assets-heading" className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Assets &amp; licences
        </h3>
        <ul className="space-y-1.5 text-xs">
          {scene.assets.map((a) => {
            const lic = licenses.find((l) => l.id === a.licenseId);
            return (
              <li key={a.id} className="rounded-lg border border-slate-800 p-2">
                <p className="font-medium text-slate-200">
                  {a.id} <span className="text-slate-500">· {a.format.toUpperCase()}</span>
                  {a.sizeBytes !== undefined && <span className="text-slate-500"> · {formatBytes(a.sizeBytes)}</span>}
                </p>
                {lic ? (
                  <p className="mt-0.5 text-slate-400">
                    {lic.attribution}{' '}
                    <a className="text-sky-400 underline" href={lic.licenseUrl} target="_blank" rel="noreferrer">
                      {lic.license}
                    </a>
                  </p>
                ) : (
                  <p className="mt-0.5 text-slate-500">Licence: {a.licenseId}</p>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
