// Validates the content that is actually deployed (apps/web/public): manifests, the graph between scenes,
// licence coverage, and that every referenced file exists with the size / checksum recorded in licenses.json.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseExperienceIndex, parseLicenseIndex, parseScene, validateExperienceGraph, resolveAssetUrl } from '..';

const publicDir = join(__dirname, '../../../../apps/web/public');
const read = (p: string) => JSON.parse(readFileSync(join(publicDir, p), 'utf8'));

describe('shipped content', () => {
  const experiences = parseExperienceIndex(read('content/experiences.json'));
  const licenses = parseLicenseIndex(read('assets/licenses.json'));
  const experience = experiences[0]!;
  const scenes = experience.sceneIds.map((id) => {
    const file = `content/scenes/${id}.json`;
    return { ...parseScene(read(file), file), sourceUrl: pathToFileURL(join(publicDir, file)).href };
  });

  it('has a consistent, fully reachable scene graph with licensed assets', () => {
    expect(validateExperienceGraph(experience, scenes, licenses)).toEqual([]);
  });

  it('meets the minimum asset set (map, GLB, Gaussian, two panoramas, video) and one hotspot per viewer', () => {
    const types = scenes.map((s) => s.type);
    expect(types).toEqual(expect.arrayContaining(['geospatial', 'mesh', 'splat', 'panorama', 'video']));
    expect(types.filter((t) => t === 'panorama').length).toBeGreaterThanOrEqual(2);
    for (const s of scenes) expect(s.hotspots.length).toBeGreaterThan(0);
  });

  it('labels unregistered material as independent examples', () => {
    for (const s of scenes.filter((x) => x.type !== 'geospatial')) expect(s.registration).toBe('independent-example');
    expect(experience.disclaimer).toMatch(/not a registered digital twin/);
  });

  it('references files that exist, with sizes matching the licence index', () => {
    for (const s of scenes) {
      for (const a of s.assets) {
        const url = resolveAssetUrl(a.url, s);
        expect(url.startsWith('file:')).toBe(true);
        const rel = decodeURIComponent(new URL(url).pathname).split('/public/')[1]!;
        const full = join(publicDir, rel);
        expect(existsSync(full)).toBe(true);
        if (a.sizeBytes !== undefined) expect(statSync(full).size).toBe(a.sizeBytes);
        const lic = licenses.find((l) => l.id === a.licenseId)!;
        if (lic.files.length) expect(lic.files.map((f) => f.path)).toContain(rel);
      }
    }
  });

  it('records checksums that match the deployed files', () => {
    for (const lic of licenses) {
      for (const f of lic.files) {
        const buf = readFileSync(join(publicDir, f.path));
        expect(buf.length).toBe(f.bytes);
        expect(createHash('sha256').update(buf).digest('hex')).toBe(f.sha256);
      }
    }
  });

  it('documents attribution for every licence and requires credit for CC-BY material', () => {
    for (const l of licenses) {
      expect(l.attribution.length).toBeGreaterThan(5);
      expect(l.licenseUrl).toMatch(/^https:\/\//);
    }
    const ccby = licenses.filter((l) => l.license.startsWith('CC-BY'));
    expect(ccby.length).toBeGreaterThan(0);
    for (const l of ccby) expect(l.author).toBeTruthy();
  });

  it('records the splat optimisation (raw PLY vs SOG) with real numbers', () => {
    const splat = licenses.find((l) => l.kind === 'gaussian-splat')!;
    const stats = splat.stats as Record<string, number>;
    expect(stats.gaussianCount).toBeGreaterThan(100_000);
    expect(stats.uncompressedPlyBytes).toBeGreaterThan(splat.files[0]!.bytes);
    expect(stats.gaussianCountLow).toBeLessThan(stats.gaussianCount!);
  });
});
