import { ensureOffscreenCanvasGlobal } from '../index';

describe('ensureOffscreenCanvasGlobal', () => {
  it('installs an inert placeholder when OffscreenCanvas is missing', () => {
    const g: Record<string, unknown> = {};
    expect(ensureOffscreenCanvasGlobal(g)).toBe(true);
    const Ctor = g.OffscreenCanvas as new (w: number, h: number) => unknown;
    expect({} instanceof Ctor).toBe(false);
    expect(() => new Ctor(1, 1)).toThrow(/not supported/);
  });

  it('leaves a native implementation alone', () => {
    class Native {}
    const g: Record<string, unknown> = { OffscreenCanvas: Native };
    expect(ensureOffscreenCanvasGlobal(g)).toBe(false);
    expect(g.OffscreenCanvas).toBe(Native);
  });
});
