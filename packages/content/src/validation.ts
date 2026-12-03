import type { z } from 'zod';
import type { Experience, LicenseRecord, SceneDefinition } from '@she/shared-types';
import { experienceIndexSchema, licenseIndexSchema, sceneSchema } from './schema';

export class ContentValidationError extends Error {
  constructor(
    readonly source: string,
    readonly issues: string[],
  ) {
    super(`Invalid content in ${source}:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ContentValidationError';
  }
}

const formatIssues = (error: z.ZodError) =>
  error.issues.map((i) => `${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`);

export function parseScene(data: unknown, source = 'scene'): SceneDefinition {
  const r = sceneSchema.safeParse(data);
  if (!r.success) throw new ContentValidationError(source, formatIssues(r.error));
  return r.data as SceneDefinition;
}

export function parseExperienceIndex(data: unknown, source = 'experiences.json'): Experience[] {
  const r = experienceIndexSchema.safeParse(data);
  if (!r.success) throw new ContentValidationError(source, formatIssues(r.error));
  const ids = new Set<string>();
  for (const e of r.data.experiences) {
    if (ids.has(e.id)) throw new ContentValidationError(source, [`duplicate experience id "${e.id}"`]);
    ids.add(e.id);
  }
  return r.data.experiences as Experience[];
}

export function parseLicenseIndex(data: unknown, source = 'licenses.json'): LicenseRecord[] {
  const r = licenseIndexSchema.safeParse(data);
  if (!r.success) throw new ContentValidationError(source, formatIssues(r.error));
  return r.data.assets as LicenseRecord[];
}

/**
 * Cross-document checks: scene ids match the experience, hotspot targets exist, every asset licence is
 * recorded, and every scene is reachable from the start scene through hotspots (no dead content).
 */
export function validateExperienceGraph(
  experience: Experience,
  scenes: SceneDefinition[],
  licenses?: LicenseRecord[],
): string[] {
  const issues: string[] = [];
  const byId = new Map(scenes.map((s) => [s.id, s]));
  for (const sid of experience.sceneIds) if (!byId.has(sid)) issues.push(`scene "${sid}" listed in experience but not loaded`);
  const licenseIds = licenses ? new Set(licenses.map((l) => l.id)) : null;
  for (const s of scenes) {
    for (const h of s.hotspots) {
      if (h.action.type === 'navigate' && !byId.has(h.action.targetSceneId)) {
        issues.push(`${s.id}.${h.id}: target scene "${h.action.targetSceneId}" does not exist`);
      }
    }
    if (licenseIds) {
      for (const a of s.assets) if (!licenseIds.has(a.licenseId)) issues.push(`${s.id}.${a.id}: unknown licenseId "${a.licenseId}"`);
    }
  }
  const seen = new Set<string>();
  const queue = [experience.startSceneId];
  while (queue.length) {
    const cur = queue.shift()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const h of byId.get(cur)?.hotspots ?? []) if (h.action.type === 'navigate') queue.push(h.action.targetSceneId);
  }
  for (const s of scenes) if (!seen.has(s.id)) issues.push(`scene "${s.id}" is not reachable from "${experience.startSceneId}"`);
  return issues;
}
