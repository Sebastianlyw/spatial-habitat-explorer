import { VIEWER_TYPES } from '@she/shared-types';
import { useAppStore } from '../context';
import { sceneHash } from '../routing';
import { useActiveScene, VIEWER_LABELS } from '../hooks';

/** [Map | Mesh | Splat | Panorama | Video] — jumps to the first scene of each viewer type. */
export function ModeTabs({ onNavigate }: { onNavigate?: () => void }) {
  const scenes = useAppStore((s) => s.scenes);
  const active = useActiveScene();
  return (
    <nav aria-label="Viewer modes" className="flex justify-center gap-1 overflow-x-auto p-1.5">
      {VIEWER_TYPES.map((type) => {
        const first = scenes.find((s) => s.type === type);
        const current = active?.type === type;
        const cls = `whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold md:text-sm ${
          current ? 'bg-sky-600 text-white' : 'text-slate-300 hover:bg-slate-800'
        }`;
        return first ? (
          <a key={type} href={sceneHash(first.id)} onClick={onNavigate} aria-current={current ? 'true' : undefined} className={cls}>
            {VIEWER_LABELS[type]}
          </a>
        ) : (
          <span key={type} className={`${cls} cursor-not-allowed opacity-40`} aria-disabled="true" title="No scene of this type">
            {VIEWER_LABELS[type]}
          </span>
        );
      })}
    </nav>
  );
}
