import type { Experience, LicenseRecord, SceneDefinition } from '@she/shared-types';
import { parseExperienceIndex, parseLicenseIndex, parseScene } from './validation';

export interface ContentRepository {
  listExperiences(signal?: AbortSignal): Promise<Experience[]>;
  listScenes(experienceId: string, signal?: AbortSignal): Promise<SceneDefinition[]>;
  getScene(id: string, signal?: AbortSignal): Promise<SceneDefinition>;
  listLicenses(signal?: AbortSignal): Promise<LicenseRecord[]>;
}

export class ContentNotFoundError extends Error {
  constructor(readonly kind: 'experience' | 'scene', readonly id: string) {
    super(`${kind} "${id}" not found`);
    this.name = 'ContentNotFoundError';
  }
}

export class ContentFetchError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`Failed to load ${url} (HTTP ${status})`);
    this.name = 'ContentFetchError';
  }
}

export type FetchLike = (input: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface StaticContentRepositoryOptions {
  /** Absolute base URL of the content folder, e.g. `${location.origin}${import.meta.env.BASE_URL}content/`. */
  contentBaseUrl: string;
  /** Absolute URL of licenses.json. Defaults to `../assets/licenses.json` relative to the content base. */
  licensesUrl?: string;
  fetch?: FetchLike;
}

/**
 * MVP repository: versioned static JSON served next to the app (or a CDN), validated with Zod.
 * Successful results are cached; failed / aborted requests are not, so "Retry" really retries.
 */
export class StaticContentRepository implements ContentRepository {
  private readonly base: string;
  private readonly licensesUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly cache = new Map<string, Promise<unknown>>();

  constructor(options: StaticContentRepositoryOptions) {
    this.base = options.contentBaseUrl.endsWith('/') ? options.contentBaseUrl : `${options.contentBaseUrl}/`;
    this.licensesUrl = options.licensesUrl ?? new URL('../assets/licenses.json', this.base).href;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  sceneUrl(id: string): string {
    return new URL(`scenes/${encodeURIComponent(id)}.json`, this.base).href;
  }

  private load<T>(url: string, parse: (data: unknown, source: string) => T, signal?: AbortSignal, notFound?: () => Error): Promise<T> {
    // Manifests are small and shared between callers, so the request itself is not bound to one caller's
    // signal; each caller can still abandon its wait (withAbort). Heavy assets are cancelled by the adapters.
    let p = this.cache.get(url) as Promise<T> | undefined;
    if (!p) {
      p = (async () => {
        const res = await this.fetchImpl(url);
        if (res.status === 404 && notFound) throw notFound();
        if (!res.ok) throw new ContentFetchError(url, res.status);
        return parse(await res.json(), url);
      })();
      this.cache.set(url, p);
      p.catch(() => this.cache.delete(url));
    }
    return withAbort(p, signal);
  }

  listExperiences(signal?: AbortSignal): Promise<Experience[]> {
    return this.load(new URL('experiences.json', this.base).href, parseExperienceIndex, signal);
  }

  async getExperience(id: string, signal?: AbortSignal): Promise<Experience> {
    const all = await this.listExperiences(signal);
    const e = all.find((x) => x.id === id);
    if (!e) throw new ContentNotFoundError('experience', id);
    return e;
  }

  async listScenes(experienceId: string, signal?: AbortSignal): Promise<SceneDefinition[]> {
    const e = await this.getExperience(experienceId, signal);
    return Promise.all(e.sceneIds.map((sid) => this.getScene(sid, signal)));
  }

  getScene(id: string, signal?: AbortSignal): Promise<SceneDefinition> {
    const url = this.sceneUrl(id);
    return this.load(
      url,
      (data, source) => {
        const scene = parseScene(data, source);
        if (scene.id !== id) throw new ContentNotFoundError('scene', id);
        return { ...scene, sourceUrl: url };
      },
      signal,
      () => new ContentNotFoundError('scene', id),
    );
  }

  listLicenses(signal?: AbortSignal): Promise<LicenseRecord[]> {
    return this.load(this.licensesUrl, parseLicenseIndex, signal);
  }
}

/** Lets a caller abandon a shared (cached) promise without cancelling it for other callers. */
function withAbort<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

export function abortError(): Error {
  return typeof DOMException !== 'undefined' ? new DOMException('Aborted', 'AbortError') : Object.assign(new Error('Aborted'), { name: 'AbortError' });
}

/**
 * FUTURE (F-01): REST adapter with the same domain types. Not deployed in the MVP — kept so the shell can
 * switch repositories by configuration only. Endpoints: GET /api/experiences, /api/experiences/:id/scenes,
 * /api/scenes/:id, /api/licenses. Responses are validated with the same Zod schemas as the static JSON.
 */
export class HttpContentRepository implements ContentRepository {
  private readonly fetchImpl: FetchLike;
  constructor(
    private readonly apiBaseUrl: string,
    fetchImpl?: FetchLike,
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async get(path: string, signal?: AbortSignal): Promise<unknown> {
    const url = new URL(path, this.apiBaseUrl.endsWith('/') ? this.apiBaseUrl : `${this.apiBaseUrl}/`).href;
    const res = await this.fetchImpl(url, { signal });
    if (!res.ok) throw new ContentFetchError(url, res.status);
    return res.json();
  }

  async listExperiences(signal?: AbortSignal) {
    return parseExperienceIndex(await this.get('api/experiences', signal));
  }
  async listScenes(id: string, signal?: AbortSignal) {
    const data = await this.get(`api/experiences/${encodeURIComponent(id)}/scenes`, signal);
    if (!Array.isArray(data)) throw new ContentFetchError(`api/experiences/${id}/scenes`, 500);
    return data.map((d, i) => parseScene(d, `api/experiences/${id}/scenes[${i}]`));
  }
  async getScene(id: string, signal?: AbortSignal) {
    const url = `api/scenes/${encodeURIComponent(id)}`;
    return { ...parseScene(await this.get(url, signal), url), sourceUrl: new URL(url, this.apiBaseUrl).href };
  }
  async listLicenses(signal?: AbortSignal) {
    return parseLicenseIndex(await this.get('api/licenses', signal));
  }
}
