import type { PointOfInterest } from '@she/shared-types';

export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}

/**
 * DOM overlay of focusable hotspot buttons positioned over the 3D canvas. Positions are written straight to
 * element styles from the engine's render loop (no React state per frame). Hidden / off-screen hotspots are
 * removed from the tab order. The shell additionally renders a hotspot list, so the canvas is never the only
 * way to reach a POI.
 */
export class HotspotLayer {
  readonly element: HTMLDivElement;
  private buttons = new Map<string, { el: HTMLButtonElement; poi: PointOfInterest; shown: boolean }>();
  private selectedId: string | null = null;

  constructor(
    host: HTMLElement,
    private readonly onActivate: (poi: PointOfInterest) => void,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'she-hotspot-layer';
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Scene hotspots');
    Object.assign(this.element.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden' });
    host.appendChild(this.element);
  }

  setHotspots(pois: PointOfInterest[]): void {
    this.clear();
    for (const poi of pois) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'she-hotspot';
      el.dataset.poiId = poi.id;
      el.dataset.action = poi.action.type;
      el.setAttribute('aria-label', `${poi.label}${poi.action.type === 'navigate' ? ' (go to scene)' : ''}`);
      el.title = poi.description ?? poi.label;
      const dot = document.createElement('span');
      dot.className = 'she-hotspot-dot';
      dot.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'she-hotspot-label';
      label.textContent = poi.label;
      el.append(dot, label);
      Object.assign(el.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'auto', visibility: 'hidden' });
      el.tabIndex = -1;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onActivate(poi);
      });
      // Pointer events on the hotspot should not start a camera drag underneath.
      el.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      this.element.appendChild(el);
      this.buttons.set(poi.id, { el, poi, shown: false });
    }
    this.setSelected(this.selectedId);
  }

  /** Call from the render loop. `project` returns CSS-pixel coordinates relative to the host. */
  update(project: (poi: PointOfInterest) => ScreenPoint | null): void {
    for (const entry of this.buttons.values()) {
      const p = project(entry.poi);
      const visible = !!p && p.visible;
      if (visible) {
        entry.el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
      }
      if (visible !== entry.shown) {
        entry.shown = visible;
        entry.el.style.visibility = visible ? 'visible' : 'hidden';
        entry.el.tabIndex = visible ? 0 : -1;
        entry.el.setAttribute('aria-hidden', visible ? 'false' : 'true');
      }
    }
  }

  setSelected(id: string | null): void {
    this.selectedId = id;
    for (const [pid, { el }] of this.buttons) el.classList.toggle('is-selected', pid === id);
  }

  get count(): number {
    return this.buttons.size;
  }

  clear(): void {
    for (const { el } of this.buttons.values()) el.remove();
    this.buttons.clear();
  }

  dispose(): void {
    this.clear();
    this.element.remove();
  }
}
