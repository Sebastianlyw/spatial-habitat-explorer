import { useEffect, useState } from 'react';
import type { AppServices } from './services';
import { createAppStore, type AppStore } from './store';
import { ServicesContext, StoreContext, useAppStore } from './context';
import { useActiveScene, useContentLoader, useHashRoute, useMediaQuery } from './hooks';
import { TopBar } from './components/TopBar';
import { SceneList } from './components/SceneList';
import { Viewport } from './components/Viewport';
import { PoiPanel } from './components/PoiPanel';
import { ModeTabs } from './components/ModeTabs';
import { ViewerControls } from './components/ViewerControls';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { CreditsDialog, SettingsDialog } from './components/SettingsDialog';
import { Notices } from './components/Notices';
import { BenchmarkPanel } from './components/BenchmarkPanel';

export function App({ services, store }: { services: AppServices; store?: AppStore }) {
  const [appStore] = useState(() => store ?? createAppStore());
  return (
    <ServicesContext.Provider value={services}>
      <StoreContext.Provider value={appStore}>
        <Shell />
      </StoreContext.Provider>
    </ServicesContext.Provider>
  );
}

function Shell() {
  const { retry } = useContentLoader();
  useHashRoute();
  const contentStatus = useAppStore((s) => s.contentStatus);
  const contentError = useAppStore((s) => s.contentError);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const scene = useActiveScene();
  const isMobile = useMediaQuery('(max-width: 767px)');

  useEffect(() => {
    document.title = scene ? `${scene.title} · Spatial Habitat Explorer` : 'Spatial Habitat Explorer';
  }, [scene]);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reducedMotion);
  }, [reducedMotion]);

  if (contentStatus === 'error') {
    return (
      <div className="flex h-full items-center justify-center p-6" role="alert">
        <div className="max-w-md rounded-xl bg-slate-800 p-6">
          <h1 className="mb-2 text-lg font-semibold">Content failed to load</h1>
          <p className="mb-4 break-words text-sm text-slate-300">{contentError}</p>
          <button type="button" className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold hover:bg-sky-500" onClick={retry}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col" data-layout={isMobile ? 'mobile' : 'desktop'}>
      <a href="#scene-list" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-sky-600 focus:px-3 focus:py-2">
        Skip to scene list
      </a>
      <TopBar />
      {contentStatus === 'loading' && (
        <p className="sr-only" role="status">
          Loading content…
        </p>
      )}
      {isMobile ? <MobileLayout /> : <DesktopLayout />}
      <SettingsDialog />
      <CreditsDialog />
    </div>
  );
}

function DesktopLayout() {
  const diagnosticsOpen = useAppStore((s) => s.diagnosticsOpen);
  return (
    <>
      <div className="flex min-h-0 flex-1">
        <aside className="w-64 shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-950 p-3 lg:w-72" aria-label="Scene navigation">
          <SceneList />
        </aside>
        <main className="relative min-w-0 flex-1" aria-label="3D viewport">
          <Viewport />
          <Notices />
          <BenchmarkPanel />
          {diagnosticsOpen && (
            <div className="absolute bottom-3 left-3 z-20 w-72">
              <DiagnosticsPanel />
            </div>
          )}
        </main>
        <aside className="w-80 shrink-0 space-y-5 overflow-y-auto border-l border-slate-800 bg-slate-950 p-4" aria-label="Point of interest details">
          <PoiPanel />
          <ViewerControls />
        </aside>
      </div>
      <footer className="shrink-0 border-t border-slate-800 bg-slate-950">
        <ModeTabs />
      </footer>
    </>
  );
}

type SheetTab = 'scenes' | 'hotspots' | 'controls' | 'diagnostics';

/** Mobile: full-screen viewport + collapsible bottom sheet. */
function MobileLayout() {
  const open = useAppStore((s) => s.sheetOpen);
  const set = useAppStore((s) => s.set);
  const [tab, setTab] = useState<SheetTab>('hotspots');
  const close = () => set({ sheetOpen: false });
  const tabs: { id: SheetTab; label: string }[] = [
    { id: 'hotspots', label: 'Details' },
    { id: 'scenes', label: 'Scenes' },
    { id: 'controls', label: 'Controls' },
    { id: 'diagnostics', label: 'Stats' },
  ];
  return (
    <div className="relative min-h-0 flex-1">
      <main className="absolute inset-0" aria-label="3D viewport">
        <Viewport />
        <Notices />
        <BenchmarkPanel />
      </main>
      <section
        className={`absolute inset-x-0 bottom-0 z-30 flex flex-col rounded-t-2xl border-t border-slate-700 bg-slate-950/97 shadow-2xl transition-[max-height] duration-300 ${
          open ? 'max-h-[70%]' : 'max-h-[104px]'
        }`}
        aria-label="Bottom sheet"
        data-testid="bottom-sheet"
      >
        <button
          type="button"
          className="flex w-full flex-col items-center gap-1 pt-2 pb-1"
          aria-expanded={open}
          aria-controls="sheet-body"
          onClick={() => set({ sheetOpen: !open })}
        >
          <span className="h-1 w-10 rounded-full bg-slate-600" aria-hidden="true" />
          <span className="text-xs text-slate-400">{open ? 'Hide panel' : 'Show details, scenes & controls'}</span>
        </button>
        <ModeTabs onNavigate={close} />
        <div id="sheet-body" hidden={!open} className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          <div role="tablist" aria-label="Panel sections" className="sticky top-0 z-10 mb-3 flex gap-1 bg-slate-950 py-2">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                className={`flex-1 rounded-md px-2 py-1.5 text-xs font-semibold ${tab === t.id ? 'bg-slate-700' : 'text-slate-400'}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {tab === 'scenes' && <SceneList onNavigate={close} />}
            {tab === 'hotspots' && <PoiPanel />}
            {tab === 'controls' && <ViewerControls />}
            {tab === 'diagnostics' && <DiagnosticsPanel />}
          </div>
        </div>
      </section>
    </div>
  );
}
