import type { QualityLevel, QualityMode, QualityProfile } from '@she/shared-types';

export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'balanced', 'high'];

export const QUALITY_PROFILES: Record<QualityLevel, QualityProfile> = {
  low: {
    level: 'low',
    pixelRatioScale: 0.6,
    maxPixelRatio: 1,
    shadows: false,
    ambientOcclusion: false,
    antialias: false,
    tilesScreenSpaceError: 32,
    tilesCacheMB: 128,
    splatBudget: 400_000,
    textureTier: 'preview',
  },
  balanced: {
    level: 'balanced',
    pixelRatioScale: 1,
    maxPixelRatio: 1.5,
    shadows: true,
    ambientOcclusion: false,
    antialias: true,
    tilesScreenSpaceError: 16,
    tilesCacheMB: 256,
    splatBudget: 1_000_000,
    textureTier: 'full',
  },
  high: {
    level: 'high',
    pixelRatioScale: 1,
    maxPixelRatio: 2,
    shadows: true,
    ambientOcclusion: true,
    antialias: true,
    tilesScreenSpaceError: 8,
    tilesCacheMB: 512,
    splatBudget: 3_000_000,
    textureTier: 'full',
  },
};

export function profileFor(level: QualityLevel): QualityProfile {
  return QUALITY_PROFILES[level];
}

/** Effective device pixel ratio for a profile. */
export function pixelRatioFor(profile: QualityProfile, devicePixelRatio: number): number {
  return Math.max(0.5, Math.min(profile.maxPixelRatio, devicePixelRatio * profile.pixelRatioScale));
}

export interface AutoQualityOptions {
  /** Target frame time; 16.7 ms ≈ 60 FPS. */
  targetFrameMs: number;
  /** Degrade when p95 exceeds target × downgradeRatio. */
  downgradeRatio: number;
  /** Upgrade when p95 is below target × upgradeRatio (lower threshold → hysteresis band). */
  upgradeRatio: number;
  /** Minimum time between changes (ms) — prevents oscillation. */
  cooldownMs: number;
  /** Minimum samples in the window before deciding. */
  minSamples: number;
  initial: QualityLevel;
}

export const DEFAULT_AUTO_OPTIONS: AutoQualityOptions = {
  targetFrameMs: 1000 / 60,
  downgradeRatio: 1.5, // p95 > 25 ms → step down
  upgradeRatio: 0.8, //  p95 < 13.3 ms → step up
  cooldownMs: 4000,
  minSamples: 60,
  initial: 'balanced',
};

export type QualityDecision = { changed: false; level: QualityLevel } | { changed: true; level: QualityLevel; reason: string };

/**
 * Adaptive quality: evaluates a sliding window of frame times with an upper/lower threshold (hysteresis) and
 * a cooldown. Manual modes (low/balanced/high) override the automatic policy entirely.
 */
export class QualityController {
  private mode: QualityMode = 'auto';
  private level: QualityLevel;
  private lastChange = -Infinity;
  private readonly opts: AutoQualityOptions;

  constructor(options: Partial<AutoQualityOptions> = {}) {
    this.opts = { ...DEFAULT_AUTO_OPTIONS, ...options };
    this.level = this.opts.initial;
  }

  getMode(): QualityMode {
    return this.mode;
  }

  getLevel(): QualityLevel {
    return this.level;
  }

  getProfile(): QualityProfile {
    return QUALITY_PROFILES[this.level];
  }

  /** Set the user mode. Returns the effective level. */
  setMode(mode: QualityMode, now = 0): QualityLevel {
    this.mode = mode;
    if (mode !== 'auto') this.level = mode;
    this.lastChange = now;
    return this.level;
  }

  /** Feed a frame-time window summary (p95 in ms). Only acts in auto mode. */
  evaluate(p95: number | null, samples: number, now: number): QualityDecision {
    if (this.mode !== 'auto' || p95 === null || samples < this.opts.minSamples) return { changed: false, level: this.level };
    if (now - this.lastChange < this.opts.cooldownMs) return { changed: false, level: this.level };
    const idx = QUALITY_LEVELS.indexOf(this.level);
    const { targetFrameMs: t, downgradeRatio: down, upgradeRatio: up } = this.opts;
    if (p95 > t * down && idx > 0) {
      this.level = QUALITY_LEVELS[idx - 1]!;
      this.lastChange = now;
      return { changed: true, level: this.level, reason: `p95 ${p95.toFixed(1)} ms > ${(t * down).toFixed(1)} ms` };
    }
    if (p95 < t * up && idx < QUALITY_LEVELS.length - 1) {
      this.level = QUALITY_LEVELS[idx + 1]!;
      this.lastChange = now;
      return { changed: true, level: this.level, reason: `p95 ${p95.toFixed(1)} ms < ${(t * up).toFixed(1)} ms` };
    }
    return { changed: false, level: this.level };
  }
}
