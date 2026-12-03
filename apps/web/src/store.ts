import type { DeviceBenchmarkResult } from './device-benchmark';
import { create } from 'zustand';
import type { Experience, LicenseRecord, QualityLevel, QualityMode, SceneDefinition, ViewerType } from '@she/shared-types';
import type { ViewerStatus } from '@she/viewer-core';
import type { SceneManager } from './services';

export interface SelectedObject {
  name: string;
  details?: Record<string, string>;
}

export interface Notice {
  id: number;
  message: string;
}

/**
 * Low-frequency UI state only. Camera / per-frame data never goes through React state: the engines own their
 * render loops and the diagnostics panel polls metrics on a timer.
 */
export interface BenchmarkState {
  state: 'idle' | 'running' | 'done' | 'error';
  message: string;
  result: DeviceBenchmarkResult | null;
  error: string | null;
}

export interface AppState {
  contentStatus: 'loading' | 'ready' | 'error';
  contentError: string | null;
  experience: Experience | null;
  scenes: SceneDefinition[];
  licenses: LicenseRecord[];
  routeSceneId: string | null;

  viewerStatus: ViewerStatus;
  viewerProgress: number | null;
  viewerError: string | null;
  viewerType: ViewerType | null;
  loadedSceneId: string | null;
  qualityMode: QualityMode;
  qualityLevel: QualityLevel;

  selectedPoiId: string | null;
  selectedObject: SelectedObject | null;
  controlsVersion: number;
  notices: Notice[];

  reducedMotion: boolean;
  diagnosticsOpen: boolean;
  settingsOpen: boolean;
  creditsOpen: boolean;
  sheetOpen: boolean;
  manager: SceneManager | null;
  benchmark: BenchmarkState;

  set: (patch: Partial<AppState>) => void;
  notify: (message: string) => void;
  dismissNotice: (id: number) => void;
}

let noticeId = 0;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const storedBool = (key: string, fallback: boolean) => {
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v === 'true';
  } catch {
    return fallback;
  }
};

export const createAppStore = () =>
  create<AppState>((set) => ({
    contentStatus: 'loading',
    contentError: null,
    experience: null,
    scenes: [],
    licenses: [],
    routeSceneId: null,
    viewerStatus: 'idle',
    viewerProgress: null,
    viewerError: null,
    viewerType: null,
    loadedSceneId: null,
    qualityMode: 'auto',
    qualityLevel: 'balanced',
    selectedPoiId: null,
    selectedObject: null,
    controlsVersion: 0,
    notices: [],
    reducedMotion: storedBool('she.reducedMotion', prefersReducedMotion()),
    diagnosticsOpen: storedBool('she.diagnostics', false),
    settingsOpen: false,
    creditsOpen: false,
    sheetOpen: false,
    manager: null,
    benchmark: { state: 'idle', message: '', result: null, error: null },
    set: (patch) => set(patch),
    notify: (message) =>
      set((s) => {
        if (s.notices.some((n) => n.message === message)) return s;
        return { notices: [...s.notices.slice(-3), { id: ++noticeId, message }] };
      }),
    dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
  }));

export type AppStore = ReturnType<typeof createAppStore>;
