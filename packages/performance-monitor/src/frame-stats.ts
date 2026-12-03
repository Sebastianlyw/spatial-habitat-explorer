/** Fixed-size ring buffer of frame times (ms) with FPS and percentile summaries. Allocation-free on push. */
export class FrameStats {
  private readonly samples: Float64Array;
  private count = 0;
  private index = 0;
  private lastTimestamp: number | null = null;

  constructor(readonly capacity = 120) {
    this.samples = new Float64Array(capacity);
  }

  /** Record a frame given a monotonic timestamp (performance.now()). Gaps > maxGapMs (tab hidden) are ignored. */
  tick(now: number, maxGapMs = 250): void {
    if (this.lastTimestamp !== null) {
      const dt = now - this.lastTimestamp;
      if (dt > 0 && dt < maxGapMs) this.push(dt);
    }
    this.lastTimestamp = now;
  }

  push(frameTimeMs: number): void {
    this.samples[this.index] = frameTimeMs;
    this.index = (this.index + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
  }

  /** Forget the previous timestamp, e.g. after pause/resume, so the gap is not counted as a slow frame. */
  resetClock(): void {
    this.lastTimestamp = null;
  }

  clear(): void {
    this.count = 0;
    this.index = 0;
    this.lastTimestamp = null;
  }

  get size(): number {
    return this.count;
  }

  values(): number[] {
    return Array.from(this.samples.subarray(0, this.count));
  }

  mean(): number | null {
    if (!this.count) return null;
    let s = 0;
    for (let i = 0; i < this.count; i++) s += this.samples[i]!;
    return s / this.count;
  }

  percentile(p: number): number | null {
    if (!this.count) return null;
    const sorted = this.values().sort((a, b) => a - b);
    const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[rank]!;
  }

  fps(): number | null {
    const m = this.mean();
    return m ? 1000 / m : null;
  }

  summary() {
    return { fps: this.fps(), frameTimeMs: this.mean(), p50: this.percentile(50), p95: this.percentile(95), samples: this.count };
  }
}
