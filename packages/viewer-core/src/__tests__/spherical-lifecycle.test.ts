import { directionToYawPitch, isVideoAnchorActive, wrapDegrees, yawPitchToDirection, yawPitchToEquirectUv } from '../spherical';
import { abortable, DisposableBag, isAbortError, throttleProgress, throwIfAborted } from '../lifecycle';

describe('spherical helpers', () => {
  it('yaw 0 / pitch 0 looks down −Z, yaw 90 looks +X, pitch 90 looks up', () => {
    const f = yawPitchToDirection(0, 0);
    expect(f[2]).toBeCloseTo(-1);
    expect(yawPitchToDirection(90, 0)[0]).toBeCloseTo(1);
    expect(yawPitchToDirection(0, 90)[1]).toBeCloseTo(1);
  });

  it('round-trips yaw / pitch', () => {
    for (const [y, p] of [
      [0, 0],
      [45, 10],
      [-120, -30],
      [179, 80],
    ] as const) {
      const r = directionToYawPitch(yawPitchToDirection(y, p));
      expect(r.yaw).toBeCloseTo(y);
      expect(r.pitch).toBeCloseTo(p);
    }
  });

  it('wraps angles into (-180, 180]', () => {
    expect(wrapDegrees(190)).toBe(-170);
    expect(wrapDegrees(-190)).toBe(170);
    expect(wrapDegrees(180)).toBe(180);
    expect(wrapDegrees(-180)).toBe(180);
    expect(wrapDegrees(720)).toBe(0);
  });

  it('maps yaw 0 to the image centre', () => {
    expect(yawPitchToEquirectUv(0, 0)).toEqual({ u: 0.5, v: 0.5 });
    expect(yawPitchToEquirectUv(90, 45).u).toBeCloseTo(0.75);
  });

  it('activates video anchors only inside their time window', () => {
    const a = { start: 2, end: 5 };
    expect(isVideoAnchorActive(a, 1.9)).toBe(false);
    expect(isVideoAnchorActive(a, 2)).toBe(true);
    expect(isVideoAnchorActive(a, 5)).toBe(true);
    expect(isVideoAnchorActive(a, 5.1)).toBe(false);
  });
});

describe('lifecycle utilities', () => {
  it('DisposableBag runs cleanups once, in reverse order, and isolates failures', () => {
    const calls: string[] = [];
    const bag = new DisposableBag();
    bag.add(() => calls.push('a'));
    bag.add(() => {
      throw new Error('boom');
    });
    bag.add(() => calls.push('c'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    bag.dispose();
    bag.dispose();
    warn.mockRestore();
    expect(calls).toEqual(['c', 'a']);
    expect(bag.isDisposed).toBe(true);
    // Adding after dispose cleans up immediately (no leaks from late callbacks).
    bag.add(() => calls.push('late'));
    expect(calls).toEqual(['c', 'a', 'late']);
  });

  it('DisposableBag.listen removes listeners on dispose', () => {
    const target = new EventTarget();
    const handler = jest.fn();
    const bag = new DisposableBag();
    bag.listen(target, 'ping', handler);
    target.dispatchEvent(new Event('ping'));
    bag.dispose();
    target.dispatchEvent(new Event('ping'));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('abortable rejects with AbortError when the signal aborts first', async () => {
    const ctrl = new AbortController();
    const never = new Promise<number>(() => undefined);
    const p = abortable(never, ctrl.signal);
    ctrl.abort();
    const err = await p.catch((e: unknown) => e);
    expect(isAbortError(err)).toBe(true);
  });

  it('abortable passes through results and errors', async () => {
    const ctrl = new AbortController();
    await expect(abortable(Promise.resolve(3), ctrl.signal)).resolves.toBe(3);
    await expect(abortable(Promise.reject(new Error('x')), ctrl.signal)).rejects.toThrow('x');
    ctrl.abort();
    await expect(abortable(Promise.resolve(1), ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(() => throwIfAborted(ctrl.signal)).toThrow();
  });

  it('throttleProgress drops tiny increments but always emits completion', () => {
    const out: number[] = [];
    const t = throttleProgress((p) => out.push(p), 0.1);
    [0, 0.01, 0.05, 0.11, 0.15, 0.3, 0.99, 1].forEach(t);
    expect(out).toEqual([0, 0.11, 0.3, 0.99, 1]);
  });
});
