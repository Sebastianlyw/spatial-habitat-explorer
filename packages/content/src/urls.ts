import type { SceneAsset, SceneDefinition } from '@she/shared-types';

/**
 * Resolve an asset URL. Relative URLs resolve against the manifest URL (scene.sourceUrl), falling back to the
 * deployment base. Site-root absolute paths are rejected by the schema, so sub-path hosting keeps working.
 */
export function resolveAssetUrl(url: string, scene: Pick<SceneDefinition, 'sourceUrl'>, deployBase?: string): string {
  if (/^https:\/\//i.test(url) || url.startsWith('blob:') || url.startsWith('data:')) return url;
  const base = scene.sourceUrl ?? deployBase;
  if (!base) throw new Error(`Cannot resolve relative URL "${url}" without a manifest or deploy base URL`);
  return new URL(url, base).href;
}

/** Absolute deploy base from Vite's BASE_URL ("/spatial-habitat-explorer/") and the document location. */
export function deployBaseUrl(baseUrl: string, location: { href: string }): string {
  return new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`, location.href).href;
}

export function findAsset(scene: SceneDefinition, role: SceneAsset['role'] | SceneAsset['role'][]): SceneAsset | undefined {
  const roles = Array.isArray(role) ? role : [role];
  return scene.assets.find((a) => roles.includes(a.role ?? 'primary'));
}

export function requireAsset(scene: SceneDefinition, role: SceneAsset['role'] | SceneAsset['role'][]): SceneAsset {
  const a = findAsset(scene, role);
  if (!a) throw new Error(`Scene "${scene.id}" has no ${String(role)} asset`);
  return a;
}
