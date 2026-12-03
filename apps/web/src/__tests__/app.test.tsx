import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FakeRepository, renderApp } from './test-utils';

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  localStorage.clear();
});

const sceneNav = () => screen.getByRole('navigation', { name: 'Scenes' });

describe('navigation & routing', () => {
  it('loads content, redirects to the start scene and activates it', async () => {
    const { manager } = renderApp();
    await waitFor(() => expect(window.location.hash).toBe('#/scene/geo-01'));
    await waitFor(() => expect(manager().activated).toEqual(['geo-01']));
    expect(within(sceneNav()).getByRole('link', { name: /City overview/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('note')).toHaveTextContent(/not a registered digital twin/);
    expect(document.title).toMatch(/City overview/);
  });

  it('honours deep links', async () => {
    window.history.replaceState(null, '', '/#/scene/pan-01');
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toEqual(['pan-01']));
    expect(screen.getByRole('heading', { name: 'Gallery 360' })).toBeInTheDocument();
  });

  it('switches scenes from the scene list (keyboard) and supports Back', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toEqual(['geo-01']));
    const link = within(sceneNav()).getByRole('link', { name: /Museum building/ });
    link.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(manager().activated).toEqual(['geo-01', 'arch-01']));
    expect(window.location.hash).toBe('#/scene/arch-01');
    act(() => window.history.back());
    await waitFor(() => expect(window.location.hash).toBe('#/scene/geo-01'));
    await waitFor(() => expect(manager().activated).toEqual(['geo-01', 'arch-01', 'geo-01']));
  });

  it('mode tabs jump to the first scene of each viewer type', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    const tabs = screen.getByRole('navigation', { name: 'Viewer modes' });
    await user.click(within(tabs).getByRole('link', { name: 'Panorama' }));
    await waitFor(() => expect(manager().activated).toContain('pan-01'));
    expect(within(tabs).getByText('Splat')).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows a not-found state for unknown scenes', async () => {
    window.history.replaceState(null, '', '/#/scene/nope');
    renderApp();
    expect(await screen.findByText('Scene not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /start scene/ })).toBeInTheDocument();
  });
});

describe('hotspots', () => {
  it('lists hotspots; "Go" navigates (after preparing the viewer), "Show" focuses', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toEqual(['geo-01']));
    const list = screen.getByRole('list', { name: 'Hotspot list' });
    await user.click(within(list).getByRole('button', { name: 'Show Tower' }));
    expect(manager().focused).toEqual(['geo-tower']);
    expect(within(list).queryByRole('button', { name: /Go to .*Tower/ })).not.toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Go to Museum building' }));
    expect(manager().prepared).toEqual(['geo-museum']);
    await waitFor(() => expect(manager().activated).toEqual(['geo-01', 'arch-01']));
  });

  it('follows hotspot activations coming from the canvas', async () => {
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    const poi = { id: 'geo-museum', label: 'Museum', anchor: { type: 'geographic' as const, longitude: 174, latitude: -36, height: 0 }, action: { type: 'navigate' as const, targetSceneId: 'arch-01' } };
    act(() => manager().init.onEvent({ type: 'poi-activate', poi }, 'geospatial'));
    await waitFor(() => expect(manager().activated).toEqual(['geo-01', 'arch-01']));
  });

  it('shows selection details from viewer events', async () => {
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    act(() => manager().init.onEvent({ type: 'poi-select', poiId: 'geo-museum' }, 'geospatial'));
    act(() => manager().init.onEvent({ type: 'object-select', name: 'Floor_2', details: { Level: '2' } }, 'geospatial'));
    expect(await screen.findByText('Go to the museum')).toBeInTheDocument();
    expect(screen.getByText('Floor_2')).toBeInTheDocument();
    expect(screen.getByText(/-36.00000°, 174.00000°/)).toBeInTheDocument();
  });
});

describe('loading / error / retry', () => {
  it('shows progress while loading', async () => {
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    act(() => manager().emitState({ status: 'loading', progress: 0.42 }));
    const bar = screen.getByRole('progressbar', { name: 'Loading scene' });
    expect(bar).toHaveAttribute('aria-valuenow', '42');
  });

  it('shows viewer errors with a working Retry', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    act(() => manager().emitState({ status: 'error', error: 'HTTP 404 loading model.glb' }));
    const alert = screen.getByTestId('status-error');
    expect(alert).toHaveTextContent('HTTP 404 loading model.glb');
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(manager().reloads).toBe(1);
    await waitFor(() => expect(screen.queryByTestId('status-error')).not.toBeInTheDocument());
  });

  it('offers recovery after a lost graphics context', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    act(() => manager().emitState({ status: 'context-lost', error: 'The graphics context was lost.' }));
    await user.click(screen.getByRole('button', { name: 'Restore 3D view' }));
    expect(manager().recovers).toBe(1);
  });

  it('retries content loading after a failure', async () => {
    const user = userEvent.setup();
    const repository = new FakeRepository();
    repository.failExperiences = 1;
    renderApp({ repository });
    expect(await screen.findByText('Content failed to load')).toBeInTheDocument();
    expect(screen.getByText(/HTTP 503/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('navigation', { name: 'Scenes' })).toBeInTheDocument();
    expect(repository.calls).toBe(2);
  });

  it('shows warnings as dismissible notices', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    act(() => manager().init.onEvent({ type: 'warning', message: 'OSM imagery unavailable — switched to offline Natural Earth II.' }, 'geospatial'));
    expect(await screen.findByText(/switched to offline Natural Earth II/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByText(/switched to offline/)).not.toBeInTheDocument();
  });
});

describe('top bar, controls & settings', () => {
  it('changes the quality mode and resets the camera', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Quality' }), 'low');
    expect(manager().qualityModes).toContain('low');
    await user.click(screen.getByRole('button', { name: /Reset view/ }));
    expect(manager().resets).toBe(1);
  });

  it('renders viewer controls generically and forwards changes', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    await user.click(await screen.findByRole('checkbox', { name: /Measure distance/ }));
    expect(manager().controlCalls).toEqual([['measure', true]]);
  });

  it('toggles reduced motion and the diagnostics panel (N/A for unavailable metrics)', async () => {
    const user = userEvent.setup();
    const { manager, store } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: /Settings/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(dialog).getByRole('checkbox', { name: /Reduce motion/ }));
    expect(store.getState().reducedMotion).toBe(true);
    expect(manager().init.reducedMotion()).toBe(true);
    expect(document.documentElement).toHaveClass('reduce-motion');
    await user.click(within(dialog).getByRole('checkbox', { name: /Show diagnostics/ }));
    const diag = await screen.findByTestId('diagnostics');
    expect(within(diag).getByText('Draw calls').nextElementSibling).toHaveTextContent('N/A');
    expect(diag).toHaveTextContent(/not measured GPU memory/);
  });

  it('shows asset credits with licence links', async () => {
    const user = userEvent.setup();
    const { manager } = renderApp();
    await waitFor(() => expect(manager().activated).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(await screen.findByRole('button', { name: /Asset credits/, hidden: true }));
    const credits = await screen.findByRole('dialog', { name: /Asset credits/ });
    expect(within(credits).getByText('Asset A by Someone, CC BY 4.0')).toBeInTheDocument();
    expect(within(credits).getByRole('link', { name: 'CC-BY-4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
  });
});

describe('without WebGL', () => {
  it('explains the limitation and keeps list navigation usable', async () => {
    const user = userEvent.setup();
    const { managers } = renderApp({ webgl: false });
    expect(await screen.findByText('3D view unavailable')).toBeInTheDocument();
    expect(managers).toHaveLength(0);
    await user.click(within(sceneNav()).getByRole('link', { name: /Museum building/ }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Museum building' })).toBeInTheDocument());
  });
});

describe('layout', () => {
  it('uses the bottom sheet on small screens', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...original(q), matches: q.includes('max-width') })) as typeof window.matchMedia;
    const user = userEvent.setup();
    try {
      renderApp();
      const sheet = await screen.findByTestId('bottom-sheet');
      const toggle = within(sheet).getByRole('button', { name: /Show details/ });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await user.click(toggle);
      expect(within(sheet).getByRole('button', { name: /Hide panel/ })).toHaveAttribute('aria-expanded', 'true');
      await user.click(within(sheet).getByRole('tab', { name: 'Scenes' }));
      expect(within(sheet).getByRole('navigation', { name: 'Scenes' })).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });
});
