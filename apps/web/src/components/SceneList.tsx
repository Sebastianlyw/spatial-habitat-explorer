import { useAppStore } from '../context';
import { sceneHash } from '../routing';
import { VIEWER_ENGINES, VIEWER_LABELS } from '../hooks';

/** Keyboard-accessible scene navigation (plain links → hash routes, so Back / Forward / deep links work). */
export function SceneList({ onNavigate }: { onNavigate?: () => void }) {
  const scenes = useAppStore((s) => s.scenes);
  const experience = useAppStore((s) => s.experience);
  const activeId = useAppStore((s) => s.routeSceneId);

  return (
    <nav aria-label="Scenes" id="scene-list">
      <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wider text-slate-400">Scenes</h2>
      <ol className="space-y-1">
        {(experience?.sceneIds ?? []).map((id, i) => {
          const s = scenes.find((x) => x.id === id);
          if (!s) return null;
          const active = id === activeId;
          return (
            <li key={id}>
              <a
                href={sceneHash(id)}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={`block rounded-lg px-3 py-2 text-sm transition-colors ${
                  active ? 'bg-sky-600/25 text-white ring-1 ring-sky-500/60' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <span className="mr-2 text-xs text-slate-500">{i + 1}.</span>
                <span className="font-medium">{s.title}</span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  {VIEWER_LABELS[s.type]} · {VIEWER_ENGINES[s.type]}
                  {s.registration === 'independent-example' ? ' · independent example' : ''}
                </span>
              </a>
            </li>
          );
        })}
      </ol>
      {experience?.disclaimer && (
        <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100" role="note">
          {experience.disclaimer}
        </p>
      )}
    </nav>
  );
}
