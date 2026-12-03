import type { Experience, SceneDefinition } from '@she/shared-types';
import {
  ContentFetchError,
  ContentNotFoundError,
  ContentValidationError,
  deployBaseUrl,
  HttpContentRepository,
  parseExperienceIndex,
  parseScene,
  resolveAssetUrl,
  StaticContentRepository,
  validateExperienceGraph,
  type FetchLike,
} from '..';

const validScene = () => ({
  schemaVersion: 1,
  id: 'scan-01',
  type: 'splat',
  title: 'Reality Capture',
  assets: [{ id: 'room', format: 'sog', url: 'assets/room.sog', licenseId: 'asset-001' }],
  camera: { type: 'local', position: [0, 1.6, 4], target: [0, 1.6, 0] },
  hotspots: [
    {
      id: 'poi-01',
      label: 'Explore panorama',
      anchor: { type: 'local', position: [2, 1.5, -1] },
      action: { type: 'navigate', targetSceneId: 'pan-01' },
    },
  ],
});

describe('scene manifest validation', () => {
  it('accepts the spec example and defaults registration to independent-example', () => {
    const s = parseScene(validScene());
    expect(s.registration).toBe('independent-example');
    expect(s.hotspots[0]!.action).toEqual({ type: 'navigate', targetSceneId: 'pan-01' });
  });

  const invalid: [string, (s: ReturnType<typeof validScene>) => unknown, RegExp][] = [
    ['unknown schemaVersion', (s) => ({ ...s, schemaVersion: 2 }), /schemaVersion/],
    ['format not usable by the viewer', (s) => ({ ...s, assets: [{ ...s.assets[0], format: 'mp4' }] }), /not supported by the splat viewer/],
    ['unknown format', (s) => ({ ...s, assets: [{ ...s.assets[0], format: 'fbx' }] }), /assets\.0\.format/],
    ['site-root absolute URL', (s) => ({ ...s, assets: [{ ...s.assets[0], url: '/assets/room.sog' }] }), /relative URL/],
    ['insecure absolute URL', (s) => ({ ...s, assets: [{ ...s.assets[0], url: 'http://cdn.example/room.sog' }] }), /https/],
    ['duplicate asset ids', (s) => ({ ...s, assets: [s.assets[0], s.assets[0]] }), /duplicate asset id/],
    ['duplicate hotspot ids', (s) => ({ ...s, hotspots: [s.hotspots[0], s.hotspots[0]] }), /duplicate hotspot id/],
    ['anchor kind invalid for viewer', (s) => ({ ...s, hotspots: [{ ...s.hotspots[0], anchor: { type: 'spherical', yaw: 0, pitch: 0 } }] }), /not valid in a splat scene/],
    ['camera kind mismatch', (s) => ({ ...s, camera: { type: 'spherical', yaw: 0, pitch: 0, fov: 70 } }), /need a local camera/],
    ['self navigation', (s) => ({ ...s, hotspots: [{ ...s.hotspots[0], action: { type: 'navigate', targetSceneId: 'scan-01' } }] }), /own scene/],
    ['bad id', (s) => ({ ...s, id: 'Scan 01' }), /lowercase slugs/],
    ['non-finite coordinate', (s) => ({ ...s, camera: { ...s.camera, position: [0, Number.NaN, 0] } }), /camera/],
  ];
  it.each(invalid)('rejects %s', (_name, mutate, message) => {
    expect(() => parseScene(mutate(validScene()), 'test.json')).toThrow(message);
  });

  it('validates coordinate ranges', () => {
    const geo = {
      schemaVersion: 1,
      id: 'g',
      type: 'geospatial',
      title: 'g',
      assets: [{ id: 't', format: '3dtiles', url: 't/tileset.json', licenseId: 'l' }],
      camera: { type: 'geographic', longitude: 200, latitude: 0, height: 100, heading: 0, pitch: -30, roll: 0 },
      hotspots: [],
    };
    expect(() => parseScene(geo)).toThrow(/longitude/);
    expect(() => parseScene({ ...geo, camera: { ...geo.camera, longitude: 10, latitude: 95 } })).toThrow(/latitude/);
  });

  it('reports every issue with its path', () => {
    try {
      parseScene({ ...validScene(), title: '', assets: [] }, 'x.json');
      throw new Error('expected failure');
    } catch (e) {
      expect(e).toBeInstanceOf(ContentValidationError);
      const issues = (e as ContentValidationError).issues.join('\n');
      expect(issues).toMatch(/title/);
      expect(issues).toMatch(/assets/);
    }
  });

  it('validates the experience index', () => {
    const exp = { schemaVersion: 1, id: 'e', title: 'E', startSceneId: 'a', sceneIds: ['a', 'b'] };
    expect(parseExperienceIndex({ schemaVersion: 1, experiences: [exp] })).toHaveLength(1);
    expect(() => parseExperienceIndex({ schemaVersion: 1, experiences: [{ ...exp, startSceneId: 'z' }] })).toThrow(/startSceneId/);
    expect(() => parseExperienceIndex({ schemaVersion: 1, experiences: [exp, exp] })).toThrow(/duplicate experience/);
  });
});

describe('experience graph validation', () => {
  const exp: Experience = { schemaVersion: 1, id: 'e', title: 'E', startSceneId: 'scan-01', sceneIds: ['scan-01', 'pan-01', 'orphan'] };
  const scan = parseScene(validScene());
  const pan: SceneDefinition = parseScene({
    schemaVersion: 1,
    id: 'pan-01',
    type: 'panorama',
    title: 'P',
    assets: [{ id: 'img', format: 'jpg', url: 'p.jpg', licenseId: 'asset-001' }],
    camera: { type: 'spherical', yaw: 0, pitch: 0, fov: 75 },
    hotspots: [{ id: 'h', label: 'Missing', anchor: { type: 'spherical', yaw: 0, pitch: 0 }, action: { type: 'navigate', targetSceneId: 'nowhere' } }],
  });
  const orphan = { ...pan, id: 'orphan', hotspots: [] };

  it('finds dangling targets, unreachable scenes, unknown licences and missing scenes', () => {
    const issues = validateExperienceGraph({ ...exp, sceneIds: [...exp.sceneIds, 'ghost'] }, [scan, pan, orphan], [
      { id: 'asset-001', title: '', kind: '', author: null, sourceUrl: '', license: '', licenseUrl: '', attribution: '', downloadedAt: null, modifications: [], files: [] },
    ]);
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/target scene "nowhere"/),
        expect.stringMatching(/"orphan" is not reachable/),
        expect.stringMatching(/"ghost" listed in experience/),
      ]),
    );
    const noLicences = validateExperienceGraph(exp, [scan, pan, orphan], []);
    expect(noLicences.some((i) => /unknown licenseId/.test(i))).toBe(true);
  });
});

describe('StaticContentRepository', () => {
  const base = 'https://example.org/spatial-habitat-explorer/content/';
  const files: Record<string, unknown> = {
    [`${base}experiences.json`]: { schemaVersion: 1, experiences: [{ schemaVersion: 1, id: 'e', title: 'E', startSceneId: 'scan-01', sceneIds: ['scan-01'] }] },
    [`${base}scenes/scan-01.json`]: validScene(),
    [`${base}scenes/wrong-id.json`]: validScene(),
    'https://example.org/spatial-habitat-explorer/assets/licenses.json': { schemaVersion: 1, generatedAt: 'now', assets: [] },
  };
  const makeFetch = (fail = new Set<string>()) => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      if (fail.has(url)) return { ok: false, status: 503, json: async () => ({}) };
      if (!(url in files)) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => structuredClone(files[url]) };
    };
    return { fetch, calls };
  };

  it('loads, validates and caches manifests and records the source URL', async () => {
    const { fetch, calls } = makeFetch();
    const repo = new StaticContentRepository({ contentBaseUrl: base, fetch });
    const s1 = await repo.getScene('scan-01');
    const s2 = await repo.getScene('scan-01');
    expect(s1).toBe(s2);
    expect(s1.sourceUrl).toBe(`${base}scenes/scan-01.json`);
    expect(calls.filter((c) => c.endsWith('scan-01.json'))).toHaveLength(1);
    expect(await repo.listScenes('e')).toHaveLength(1);
    expect(await repo.listLicenses()).toEqual([]);
  });

  it('maps 404 to ContentNotFoundError and rejects an id mismatch', async () => {
    const repo = new StaticContentRepository({ contentBaseUrl: base, fetch: makeFetch().fetch });
    await expect(repo.getScene('missing')).rejects.toBeInstanceOf(ContentNotFoundError);
    await expect(repo.getScene('wrong-id')).rejects.toBeInstanceOf(ContentNotFoundError);
    await expect(repo.getExperience('nope')).rejects.toBeInstanceOf(ContentNotFoundError);
  });

  it('does not cache failures, so Retry really retries', async () => {
    const fail = new Set([`${base}scenes/scan-01.json`]);
    const { fetch, calls } = makeFetch(fail);
    const repo = new StaticContentRepository({ contentBaseUrl: base, fetch });
    await expect(repo.getScene('scan-01')).rejects.toBeInstanceOf(ContentFetchError);
    fail.clear();
    await expect(repo.getScene('scan-01')).resolves.toMatchObject({ id: 'scan-01' });
    expect(calls.filter((c) => c.endsWith('scan-01.json'))).toHaveLength(2);
  });

  it('lets a caller abandon a request with an AbortSignal without breaking the cache', async () => {
    const repo = new StaticContentRepository({ contentBaseUrl: base, fetch: makeFetch().fetch });
    const ctrl = new AbortController();
    const p = repo.getScene('scan-01', ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await expect(repo.getScene('scan-01')).resolves.toMatchObject({ id: 'scan-01' });
  });
});

describe('HttpContentRepository (future API adapter)', () => {
  it('uses the planned REST endpoints and the same validation', async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      if (url.endsWith('/api/scenes/scan-01')) return { ok: true, status: 200, json: async () => validScene() };
      if (url.endsWith('/api/experiences/e/scenes')) return { ok: true, status: 200, json: async () => [validScene()] };
      return { ok: false, status: 500, json: async () => ({}) };
    };
    const repo = new HttpContentRepository('https://api.example.org', fetch);
    expect((await repo.getScene('scan-01')).sourceUrl).toBe('https://api.example.org/api/scenes/scan-01');
    expect(await repo.listScenes('e')).toHaveLength(1);
    await expect(repo.listExperiences()).rejects.toBeInstanceOf(ContentFetchError);
    expect(calls).toContain('https://api.example.org/api/experiences');
  });
});

describe('asset URL resolution', () => {
  it('resolves relative to the manifest URL under a sub-path deployment', () => {
    const scene = { sourceUrl: 'https://user.github.io/spatial-habitat-explorer/content/scenes/scan-01.json' };
    expect(resolveAssetUrl('../../assets/splats/a.sog', scene)).toBe('https://user.github.io/spatial-habitat-explorer/assets/splats/a.sog');
    expect(resolveAssetUrl('https://cdn.example/a.sog', scene)).toBe('https://cdn.example/a.sog');
  });

  it('falls back to the deploy base and requires one of them', () => {
    const base = deployBaseUrl('/spatial-habitat-explorer/', { href: 'https://user.github.io/spatial-habitat-explorer/#/scene/x' });
    expect(base).toBe('https://user.github.io/spatial-habitat-explorer/');
    expect(resolveAssetUrl('assets/x.glb', {}, base)).toBe('https://user.github.io/spatial-habitat-explorer/assets/x.glb');
    expect(() => resolveAssetUrl('assets/x.glb', {})).toThrow(/Cannot resolve/);
  });
});
