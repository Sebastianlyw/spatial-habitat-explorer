import { z } from 'zod';
import type { Experience, LicenseRecord, SceneDefinition } from '@she/shared-types';

const id = z.string().regex(/^[a-z0-9][a-z0-9-_]{0,63}$/, 'ids are lowercase slugs (a-z, 0-9, -, _)');
const finite = z.number().refine(Number.isFinite, 'must be a finite number');
const lon = finite.refine((v) => v >= -180 && v <= 180, 'longitude must be within [-180, 180]');
const lat = finite.refine((v) => v >= -90 && v <= 90, 'latitude must be within [-90, 90]');
const height = finite.refine((v) => v >= -12000 && v <= 50_000_000, 'height out of range');
const yaw = finite.refine((v) => v >= -360 && v <= 360, 'yaw must be within [-360, 360]');
const pitch = finite.refine((v) => v >= -90 && v <= 90, 'pitch must be within [-90, 90]');
const fov = finite.refine((v) => v >= 10 && v <= 120, 'fov must be within [10, 120]');
const vec3 = z.tuple([finite, finite, finite]);

/**
 * URLs must be relative to the manifest (resolved against the deploy base) or absolute https.
 * Site-root absolute paths ("/assets/x") break sub-path deployments such as GitHub Pages.
 */
const assetUrl = z
  .string()
  .min(1)
  .refine((u) => !u.startsWith('/'), 'use a relative URL (no site-root absolute paths)')
  .refine((u) => !/^[a-z]+:/i.test(u) || u.startsWith('https://'), 'absolute URLs must use https');

export const geographicSchema = z.object({ type: z.literal('geographic'), longitude: lon, latitude: lat, height });
export const localSchema = z.object({ type: z.literal('local'), position: vec3 });
export const sphericalSchema = z.object({ type: z.literal('spherical'), yaw, pitch });
export const videoAnchorSchema = z
  .object({ type: z.literal('video'), start: finite.min(0), end: finite.min(0), yaw, pitch })
  .refine((v) => v.end >= v.start, 'video anchor end must be >= start');

export const anchorSchema = z.union([geographicSchema, localSchema, sphericalSchema, videoAnchorSchema]);

export const cameraSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('geographic'),
    longitude: lon,
    latitude: lat,
    height,
    heading: finite,
    pitch: pitch,
    roll: finite,
  }),
  z.object({ type: z.literal('local'), position: vec3, target: vec3, fov: fov.optional() }),
  z.object({ type: z.literal('spherical'), yaw, pitch, fov }),
  z.object({ type: z.literal('video'), yaw, pitch, fov, time: finite.min(0).optional() }),
]);

export const assetFormatSchema = z.enum([
  'glb',
  'gltf',
  '3dtiles',
  'sog',
  'ply',
  'compressed.ply',
  'hdr',
  'jpg',
  'png',
  'webp',
  'mp4',
  'webm',
]);

export const assetSchema = z.object({
  id,
  format: assetFormatSchema,
  url: assetUrl,
  licenseId: z.string().min(1),
  role: z.enum(['primary', 'environment', 'preview', 'tileset', 'anchored-model', 'low-quality']).optional(),
  anchor: geographicSchema.optional(),
  headingDeg: finite.optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
});

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('navigate'), targetSceneId: id, keepOrientation: z.boolean().optional() }),
  z.object({ type: z.literal('info') }),
  z.object({ type: z.literal('focus') }),
]);

export const poiSchema = z.object({
  id,
  label: z.string().min(1).max(80),
  description: z.string().max(600).optional(),
  anchor: anchorSchema,
  action: actionSchema,
  camera: cameraSchema.optional(),
});

/** Which asset formats / anchor kinds each viewer can consume. */
export const VIEWER_RULES = {
  geospatial: { formats: ['3dtiles', 'glb'], anchors: ['geographic'], camera: 'geographic' },
  mesh: { formats: ['glb', 'gltf', 'hdr'], anchors: ['local'], camera: 'local' },
  splat: { formats: ['sog', 'ply', 'compressed.ply'], anchors: ['local'], camera: 'local' },
  panorama: { formats: ['jpg', 'png', 'webp'], anchors: ['spherical'], camera: 'spherical' },
  video: { formats: ['mp4', 'webm'], anchors: ['video'], camera: 'video' },
} as const;

export const sceneSchema = z
  .object({
    schemaVersion: z.literal(1),
    id,
    type: z.enum(['geospatial', 'mesh', 'splat', 'panorama', 'video']),
    title: z.string().min(1).max(120),
    description: z.string().max(1200).optional(),
    registration: z.enum(['independent-example', 'georeferenced', 'co-registered']).default('independent-example'),
    assets: z.array(assetSchema).min(1),
    camera: cameraSchema,
    hotspots: z.array(poiSchema).default([]),
    options: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((scene, ctx) => {
    const rules = VIEWER_RULES[scene.type];
    const seen = new Set<string>();
    scene.assets.forEach((a, i) => {
      if (seen.has(a.id)) ctx.addIssue({ code: 'custom', path: ['assets', i, 'id'], message: `duplicate asset id "${a.id}"` });
      seen.add(a.id);
      if (!(rules.formats as readonly string[]).includes(a.format)) {
        ctx.addIssue({
          code: 'custom',
          path: ['assets', i, 'format'],
          message: `format "${a.format}" is not supported by the ${scene.type} viewer`,
        });
      }
    });
    const poiIds = new Set<string>();
    scene.hotspots.forEach((h, i) => {
      if (poiIds.has(h.id)) ctx.addIssue({ code: 'custom', path: ['hotspots', i, 'id'], message: `duplicate hotspot id "${h.id}"` });
      poiIds.add(h.id);
      if (!(rules.anchors as readonly string[]).includes(h.anchor.type)) {
        ctx.addIssue({
          code: 'custom',
          path: ['hotspots', i, 'anchor', 'type'],
          message: `anchor "${h.anchor.type}" is not valid in a ${scene.type} scene`,
        });
      }
      if (h.action.type === 'navigate' && h.action.targetSceneId === scene.id) {
        ctx.addIssue({ code: 'custom', path: ['hotspots', i, 'action'], message: 'hotspot navigates to its own scene' });
      }
    });
    if (scene.camera.type !== rules.camera) {
      ctx.addIssue({ code: 'custom', path: ['camera', 'type'], message: `${scene.type} scenes need a ${rules.camera} camera` });
    }
  });

export const experienceSchema = z
  .object({
    schemaVersion: z.literal(1),
    id,
    title: z.string().min(1),
    description: z.string().optional(),
    disclaimer: z.string().optional(),
    startSceneId: id,
    sceneIds: z.array(id).min(1),
  })
  .superRefine((e, ctx) => {
    if (new Set(e.sceneIds).size !== e.sceneIds.length) ctx.addIssue({ code: 'custom', path: ['sceneIds'], message: 'duplicate scene ids' });
    if (!e.sceneIds.includes(e.startSceneId)) {
      ctx.addIssue({ code: 'custom', path: ['startSceneId'], message: 'startSceneId must be listed in sceneIds' });
    }
  });

export const experienceIndexSchema = z.object({
  schemaVersion: z.literal(1),
  experiences: z.array(experienceSchema).min(1),
});

export const licenseFileSchema = z.object({ path: z.string(), bytes: z.number().int().nonnegative(), sha256: z.string().regex(/^[a-f0-9]{64}$/) });
export const licenseSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  kind: z.string(),
  author: z.string().nullable(),
  sourceUrl: z.string(),
  downloadUrl: z.string().optional(),
  license: z.string(),
  licenseUrl: z.string(),
  attribution: z.string(),
  downloadedAt: z.string().nullable(),
  modifications: z.array(z.string()),
  stats: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
  files: z.array(licenseFileSchema),
});
export const licenseIndexSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string(),
  assets: z.array(licenseSchema),
});

// Compile-time guarantees that the Zod output matches the shared domain types.
type Assert<T extends true> = T;
type Extends<A, B> = A extends B ? true : false;
export type _SceneMatches = Assert<Extends<z.output<typeof sceneSchema>, SceneDefinition>>;
export type _ExperienceMatches = Assert<Extends<z.output<typeof experienceSchema>, Experience>>;
export type _LicenseMatches = Assert<Extends<z.output<typeof licenseSchema>, LicenseRecord>>;
