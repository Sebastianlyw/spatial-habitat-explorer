import { useEffect } from 'react';
import { useAppStore, useStoreApi } from '../context';

/** Non-blocking warnings from viewers (fallback imagery, failed hi-res texture, playback issues). */
export function Notices() {
  const notices = useAppStore((s) => s.notices);
  const api = useStoreApi();
  useEffect(() => {
    if (!notices.length) return;
    const t = setTimeout(() => api.getState().dismissNotice(notices[0]!.id), 8000);
    return () => clearTimeout(t);
  }, [notices, api]);
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-20 flex max-w-sm flex-col gap-2" role="status" aria-live="polite">
      {notices.map((n) => (
        <div key={n.id} className="pointer-events-auto flex items-start gap-2 rounded-lg border border-amber-500/40 bg-slate-900/95 p-2.5 text-xs shadow-lg">
          <span className="flex-1">{n.message}</span>
          <button type="button" className="rounded px-1 hover:bg-slate-800" onClick={() => api.getState().dismissNotice(n.id)} aria-label="Dismiss notice">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
