import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { emptyMetrics } from '@she/shared-types';
import { runDeviceBenchmark, type BenchmarkStatus } from '../device-benchmark';
import { renderApp } from './test-utils';

function fakeDeps(script: Record<string, 'ok' | 'error' | 'never'>) {
  let t = 0;
  let current: BenchmarkStatus = { status: 'idle', sceneId: null, error: null };
  let readyAt = 0;
  const visits: string[] = [];
  return {
    visits,
    deps: {
      sceneIds: Object.keys(script),
      navigate: (id: string) => {
        visits.push(id);
        readyAt = t + 300;
        current = { status: 'loading', sceneId: id, error: null };
      },
      getStatus: () => {
        const id = current.sceneId!;
        if (t >= readyAt && script[id] === 'ok') current = { status: 'ready', sceneId: id, error: null };
        if (t >= readyAt && script[id] === 'error') current = { status: 'error', sceneId: id, error: 'HTTP 503' };
        return current;
      },
      getMetrics: () => ({ ...emptyMetrics('mesh'), fps: 59.94, frameTimeP50: 16.71, frameTimeP95: 18.04, drawCalls: 12, pixelRatio: 2 }),
      environment: () => ({ userAgent: 'test' }),
      now: () => t,
      sleep: async (ms: number) => {
        t += ms;
      },
      sampleMs: 1000,
      timeoutMs: 5000,
    },
  };
}

describe('runDeviceBenchmark', () => {
  it('measures every scene, records failures and timeouts, then a cached switch', async () => {
    const { deps, visits } = fakeDeps({ a: 'ok', b: 'error', c: 'never', d: 'ok' });
    const r = await runDeviceBenchmark(deps);
    expect(r.tool).toBe('spatial-habitat-explorer/device-benchmark@1');
    expect(r.scenes.map((s) => [s.scene, s.status])).toEqual([
      ['a', 'ok'],
      ['b', 'error'],
      ['c', 'timeout'],
      ['d', 'ok'],
    ]);
    expect(r.scenes[0]).toMatchObject({ loadMs: 300, fps: 59.9, frameTimeP50Ms: 16.7, frameTimeP95Ms: 18, drawCalls: 12, pixelRatio: 2 });
    expect(r.scenes[1]!.error).toBe('HTTP 503');
    expect(visits).toEqual(['a', 'b', 'c', 'd', 'c']);
    expect(r.cachedSwitchMs).toBeNull(); // "c" never becomes ready
    expect(r.environment).toEqual({ userAgent: 'test' });
  });

  it('can be cancelled', async () => {
    const { deps } = fakeDeps({ a: 'ok', b: 'ok' });
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(runDeviceBenchmark({ ...deps, signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('device benchmark UI', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    localStorage.clear();
  });

  it('starts from Settings, shows progress over the viewport and can be cancelled', async () => {
    const user = userEvent.setup();
    const { manager, store } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: /Settings/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(dialog).getByRole('button', { name: 'Run device benchmark' }));
    const panel = await screen.findByTestId('device-benchmark');
    expect(store.getState().settingsOpen).toBe(false);
    await waitFor(() => expect(panel).toHaveTextContent(/Scene \d\/3/));
    await user.click(within(panel).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('device-benchmark')).not.toBeInTheDocument());
    act(() => undefined);
  });
});
