// Hash routing (GitHub Pages friendly: no server rewrites). Format: #/scene/<sceneId>
// Back / Forward and deep links work through the browser's own history.

export function parseHash(hash: string): { sceneId: string | null } {
  const m = /^#\/scene\/([^/?#]+)/.exec(hash);
  return { sceneId: m ? decodeURIComponent(m[1]!) : null };
}

export function sceneHash(sceneId: string): string {
  return `#/scene/${encodeURIComponent(sceneId)}`;
}

export function navigateToScene(sceneId: string, opts: { replace?: boolean } = {}): void {
  const hash = sceneHash(sceneId);
  if (window.location.hash === hash) return;
  if (opts.replace) {
    window.history.replaceState(window.history.state, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = hash;
  }
}
