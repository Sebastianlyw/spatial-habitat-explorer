import { FrameStats } from '../frame-stats';
import { pixelRatioFor, QUALITY_PROFILES, QualityController } from '../quality';
import { estimateTextureBytes, formatBytes, formatNumber } from '../memory';

describe('FrameStats', () => {
  it('computes fps, mean and percentiles over a ring buffer', () => {
    const s = new FrameStats(4);
    [10, 20, 30, 40, 50].forEach((v) => s.push(v)); // first sample evicted
    expect(s.size).toBe(4);
    expect(s.mean()).toBe(35);
    expect(s.percentile(50)).toBe(30);
    expect(s.percentile(95)).toBe(50);
    expect(s.fps()).toBeCloseTo(1000 / 35);
  });

  it('derives frame times from timestamps and ignores long gaps (hidden tab)', () => {
    const s = new FrameStats();
    s.tick(0);
    s.tick(16);
    s.tick(33);
    s.tick(2000); // gap > 250 ms is ignored
    s.tick(2016);
    expect(s.values()).toEqual([16, 17, 16]);
    s.resetClock();
    s.tick(5000);
    expect(s.size).toBe(3);
  });

  it('returns nulls when empty', () => {
    const s = new FrameStats();
    expect(s.summary()).toEqual({ fps: null, frameTimeMs: null, p50: null, p95: null, samples: 0 });
  });
});

describe('QualityController', () => {
  const slow = 40; // ms p95, above 16.7 × 1.5
  const fast = 8; //  ms p95, below 16.7 × 0.8

  it('steps down when p95 exceeds the upper threshold and respects the cooldown', () => {
    const q = new QualityController({ cooldownMs: 1000, minSamples: 10 });
    expect(q.getLevel()).toBe('balanced');
    expect(q.evaluate(slow, 60, 5000)).toMatchObject({ changed: true, level: 'low' });
    // Still slow but inside the cooldown window → no change, and cannot go below low anyway.
    expect(q.evaluate(slow, 60, 5500)).toMatchObject({ changed: false, level: 'low' });
  });

  it('steps up when p95 is below the lower threshold', () => {
    const q = new QualityController({ cooldownMs: 1000, minSamples: 10 });
    expect(q.evaluate(fast, 60, 2000)).toMatchObject({ changed: true, level: 'high' });
    expect(q.evaluate(fast, 60, 4000)).toMatchObject({ changed: false, level: 'high' });
  });

  it('holds inside the hysteresis band (no oscillation)', () => {
    const q = new QualityController({ cooldownMs: 0, minSamples: 1 });
    for (let t = 0; t < 20; t++) expect(q.evaluate(18, 60, t * 1000).changed).toBe(false);
  });

  it('waits for enough samples', () => {
    const q = new QualityController({ minSamples: 60 });
    expect(q.evaluate(slow, 10, 10_000).changed).toBe(false);
    expect(q.evaluate(null, 100, 10_000).changed).toBe(false);
  });

  it('manual modes override the automatic policy', () => {
    const q = new QualityController({ cooldownMs: 0, minSamples: 1 });
    expect(q.setMode('high')).toBe('high');
    expect(q.evaluate(slow, 100, 10_000)).toMatchObject({ changed: false, level: 'high' });
    q.setMode('auto', 0);
    expect(q.evaluate(slow, 100, 10_000)).toMatchObject({ changed: true, level: 'balanced' });
  });

  it('profiles get progressively more expensive', () => {
    const { low, balanced, high } = QUALITY_PROFILES;
    expect(low.tilesScreenSpaceError).toBeGreaterThan(balanced.tilesScreenSpaceError);
    expect(balanced.tilesScreenSpaceError).toBeGreaterThan(high.tilesScreenSpaceError);
    expect(low.splatBudget).toBeLessThan(high.splatBudget);
    expect(high.ambientOcclusion && !low.ambientOcclusion).toBe(true);
  });

  it('clamps the pixel ratio by profile', () => {
    expect(pixelRatioFor(QUALITY_PROFILES.low, 3)).toBe(1);
    expect(pixelRatioFor(QUALITY_PROFILES.high, 3)).toBe(2);
    expect(pixelRatioFor(QUALITY_PROFILES.balanced, 1)).toBe(1);
    expect(pixelRatioFor(QUALITY_PROFILES.low, 0.5)).toBe(0.5);
  });
});

describe('memory formatting', () => {
  it('estimates textures with mip chains and formats N/A for unknown values', () => {
    expect(estimateTextureBytes(1024, 1024, 4, false)).toBe(4 * 1024 * 1024);
    expect(estimateTextureBytes(1024, 1024)).toBe(Math.round(4 * 1024 * 1024 * (4 / 3)));
    expect(formatBytes(null)).toBe('N/A');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatNumber(undefined)).toBe('N/A');
    expect(formatNumber(1234.5, 1)).toBe('1,234.5');
  });
});
