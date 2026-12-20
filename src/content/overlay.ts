/**
 * Seamless in-place overlay manager + Shadow DOM touch-friendly floating UI.
 * Designed for both Chromium desktop and Firefox Mobile (safe-area aware, no hover-only controls).
 */

import { base64ToBytes } from '../core/browser.ts';
import type { TranslationProgress } from '../core/models.ts';

interface TranslatedEntry {
  id: string;
  element: HTMLElement;
  kind: 'img' | 'canvas' | 'bg';
  origSrc?: string;
  origSrcset?: string | null;
  origBg?: string;
  translatedUrl: string;
  overlayImg?: HTMLImageElement;
  showingTranslated: boolean;
}

export interface OverlayUiCallbacks {
  onTranslateAll: () => void;
  onScanAgain: () => void;
  onToggleOriginal: () => void;
  onCancelJob: () => void;
  onResetPage: () => void;
  onHideFabForSite: () => void;
  onOpenWebApp: () => void;
}

const STYLE_CSS = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
  color: #f4f4f5;
  z-index: 2147483645;
}
* {
  box-sizing: border-box;
}
.hayai-fab-wrap {
  position: fixed;
  right: calc(14px + env(safe-area-inset-right, 0px));
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  z-index: 2147483646;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.hayai-fab {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(255,255,255,0.16);
  background: rgba(18, 18, 24, 0.92);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #f8fafc;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
  touch-action: manipulation;
  user-select: none;
  transition: transform 0.12s ease, background 0.15s ease;
}
.hayai-fab:active {
  transform: scale(0.96);
}
.hayai-fab .dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: #6366f1;
  flex-shrink: 0;
}
.hayai-fab.busy .dot {
  background: #f59e0b;
  animation: hayai-pulse 1s infinite ease-in-out;
}
.hayai-fab.done .dot {
  background: #10b981;
}
.hayai-fab.error .dot {
  background: #ef4444;
}
@keyframes hayai-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.8); }
}
.hayai-drawer {
  width: min(320px, calc(100vw - 24px));
  padding: 14px;
  border-radius: 18px;
  border: 1px solid rgba(255,255,255,0.14);
  background: rgba(16, 16, 22, 0.96);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 16px 40px rgba(0,0,0,0.55);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hayai-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.hayai-title {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.hayai-sub {
  font-size: 12px;
  color: #a1a1aa;
}
.hayai-close {
  border: none;
  background: rgba(255,255,255,0.08);
  color: #e4e4e7;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.hayai-progress-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: rgba(255,255,255,0.1);
  overflow: hidden;
}
.hayai-progress-bar {
  height: 100%;
  background: linear-gradient(90deg, #6366f1, #22d3ee);
  transition: width 0.2s ease;
}
.hayai-btn-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.hayai-btn {
  min-height: 40px;
  border-radius: 12px;
  border: 1px solid rgba(255,255,255,0.12);
  background: rgba(255,255,255,0.06);
  color: #f4f4f5;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  padding: 0 10px;
  touch-action: manipulation;
}
.hayai-btn.primary {
  grid-column: span 2;
  background: linear-gradient(135deg, #6366f1, #4f46e5);
  border-color: rgba(129, 140, 248, 0.5);
  color: #fff;
}
.hayai-btn.danger {
  grid-column: span 2;
  background: rgba(239, 68, 68, 0.16);
  border-color: rgba(239, 68, 68, 0.4);
  color: #fca5a5;
}
.hayai-foot {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: #a1a1aa;
}
.hayai-link {
  border: none;
  background: none;
  color: #a5b4fc;
  font-size: 11.5px;
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}
`;

export class PageOverlayManager {
  private readonly translated = new Map<string, TranslatedEntry>();
  private readonly resizeObservers = new Map<string, ResizeObserver>();
  private shadowHost: HTMLElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private fabButton: HTMLButtonElement | null = null;
  private fabLabel: HTMLSpanElement | null = null;
  private drawerEl: HTMLDivElement | null = null;
  private drawerOpen = false;
  private detectedCount = 0;
  private showingTranslated = true;
  private currentProgress: TranslationProgress | null = null;
  private callbacks: OverlayUiCallbacks;

  constructor(callbacks: OverlayUiCallbacks) {
    this.callbacks = callbacks;
  }

  mountFab(visible: boolean): void {
    if (!visible) {
      this.unmountFab();
      return;
    }
    if (this.shadowHost && document.documentElement.contains(this.shadowHost)) {
      this.renderUi();
      return;
    }

    const host = document.createElement('hayai-translator-ui');
    host.style.position = 'fixed';
    host.style.zIndex = '2147483645';
    host.style.pointerEvents = 'auto';
    const root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = STYLE_CSS;
    root.appendChild(style);

    const wrap = document.createElement('div');
    wrap.className = 'hayai-fab-wrap';

    const drawer = document.createElement('div');
    drawer.className = 'hayai-drawer';
    drawer.style.display = 'none';
    wrap.appendChild(drawer);

    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'hayai-fab';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.textContent = 'Hayai';
    fab.append(dot, label);
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      this.drawerOpen = !this.drawerOpen;
      this.renderUi();
    });
    wrap.appendChild(fab);

    root.appendChild(wrap);
    document.documentElement.appendChild(host);

    this.shadowHost = host;
    this.shadowRoot = root;
    this.fabButton = fab;
    this.fabLabel = label;
    this.drawerEl = drawer;
    this.renderUi();
  }

  unmountFab(): void {
    this.shadowHost?.remove();
    this.shadowHost = null;
    this.shadowRoot = null;
    this.fabButton = null;
    this.fabLabel = null;
    this.drawerEl = null;
    this.drawerOpen = false;
  }

  toggleDrawer(): void {
    if (!this.shadowHost) {
      this.mountFab(true);
      this.drawerOpen = true;
    } else {
      this.drawerOpen = !this.drawerOpen;
    }
    this.renderUi();
  }

  setDetectedCount(count: number): void {
    this.detectedCount = count;
    this.renderUi();
  }

  setProgress(progress: TranslationProgress | null): void {
    this.currentProgress = progress;
    this.renderUi();
  }

  getTranslatedCount(): number {
    return this.translated.size;
  }

  hasTranslation(id: string): boolean {
    return this.translated.has(id);
  }

  applyTranslation(
    id: string,
    element: HTMLElement,
    kind: 'img' | 'canvas' | 'bg',
    mimeType: string,
    dataBase64: string,
  ): void {
    const bytes = base64ToBytes(dataBase64);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType || 'image/webp' });
    const objectUrl = URL.createObjectURL(blob);

    // Clean up any prior translation on this element
    const prev = this.translated.get(id);
    if (prev) {
      URL.revokeObjectURL(prev.translatedUrl);
      prev.overlayImg?.remove();
      this.resizeObservers.get(id)?.disconnect();
      this.resizeObservers.delete(id);
    }

    if (kind === 'img' && element instanceof HTMLImageElement) {
      const origSrc = prev?.origSrc ?? element.getAttribute('data-hayai-orig-src') ?? (element.currentSrc || element.src);
      const origSrcset = prev?.origSrcset ?? element.getAttribute('srcset');
      element.setAttribute('data-hayai-orig-src', origSrc);
      element.setAttribute('data-hayai-translated', '1');
      if (origSrcset !== null) {
        element.removeAttribute('srcset');
      }
      element.src = objectUrl;
      this.translated.set(id, {
        id,
        element,
        kind,
        origSrc,
        origSrcset,
        translatedUrl: objectUrl,
        showingTranslated: true,
      });
    } else {
      // Canvas or CSS background-image: create a seamless positioned overlay <img>
      const parent = element.parentElement;
      if (!parent) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      const parentStyle = getComputedStyle(parent);
      if (parentStyle.position === 'static') {
        parent.style.position = 'relative';
      }
      const overlay = document.createElement('img');
      overlay.src = objectUrl;
      overlay.setAttribute('data-hayai-overlay', id);
      overlay.alt = 'Translated page';
      overlay.style.position = 'absolute';
      overlay.style.pointerEvents = 'none';
      overlay.style.objectFit = 'contain';
      overlay.style.zIndex = '5';
      const syncBounds = () => {
        overlay.style.top = `${element.offsetTop}px`;
        overlay.style.left = `${element.offsetLeft}px`;
        overlay.style.width = `${element.offsetWidth}px`;
        overlay.style.height = `${element.offsetHeight}px`;
      };
      syncBounds();
      parent.appendChild(overlay);

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(syncBounds);
        ro.observe(element);
        this.resizeObservers.set(id, ro);
      }

      this.translated.set(id, {
        id,
        element,
        kind,
        translatedUrl: objectUrl,
        overlayImg: overlay,
        showingTranslated: true,
      });
    }

    this.showingTranslated = true;
    this.renderUi();
  }

  toggleAllOriginal(): boolean {
    this.showingTranslated = !this.showingTranslated;
    for (const entry of this.translated.values()) {
      entry.showingTranslated = this.showingTranslated;
      if (entry.kind === 'img' && entry.element instanceof HTMLImageElement) {
        if (this.showingTranslated) {
          entry.element.removeAttribute('srcset');
          entry.element.src = entry.translatedUrl;
        } else if (entry.origSrc) {
          entry.element.src = entry.origSrc;
          if (entry.origSrcset) {
            entry.element.setAttribute('srcset', entry.origSrcset);
          }
        }
      } else if (entry.overlayImg) {
        entry.overlayImg.style.display = this.showingTranslated ? 'block' : 'none';
      }
    }
    this.renderUi();
    return this.showingTranslated;
  }

  resetAll(): void {
    for (const [id, entry] of this.translated.entries()) {
      if (entry.kind === 'img' && entry.element instanceof HTMLImageElement) {
        if (entry.origSrc) {
          entry.element.src = entry.origSrc;
        }
        if (entry.origSrcset) {
          entry.element.setAttribute('srcset', entry.origSrcset);
        }
        entry.element.removeAttribute('data-hayai-orig-src');
        entry.element.removeAttribute('data-hayai-translated');
      }
      entry.overlayImg?.remove();
      URL.revokeObjectURL(entry.translatedUrl);
      this.resizeObservers.get(id)?.disconnect();
      this.resizeObservers.delete(id);
    }
    this.translated.clear();
    this.showingTranslated = true;
    this.currentProgress = null;
    this.renderUi();
  }

  private renderUi(): void {
    if (!this.fabButton || !this.fabLabel || !this.drawerEl || !this.shadowRoot) return;
    const p = this.currentProgress;
    const isBusy = p?.status === 'connecting' || p?.status === 'fetching' || p?.status === 'translating';

    this.fabButton.className = 'hayai-fab';
    if (isBusy) {
      this.fabButton.classList.add('busy');
      this.fabLabel.textContent = p.total > 0 ? `${p.completed}/${p.total}` : '…';
    } else if (p?.status === 'error') {
      this.fabButton.classList.add('error');
      this.fabLabel.textContent = 'Retry';
    } else if (this.translated.size > 0) {
      this.fabButton.classList.add('done');
      this.fabLabel.textContent = this.showingTranslated
        ? `TL ${this.translated.size}`
        : `Orig ${this.translated.size}`;
    } else {
      this.fabLabel.textContent = this.detectedCount > 0 ? `Hayai (${this.detectedCount})` : 'Hayai';
    }

    if (!this.drawerOpen) {
      this.drawerEl.style.display = 'none';
      return;
    }

    this.drawerEl.style.display = 'flex';
    const pct = p ? Math.round(Math.max(0, Math.min(1, p.progress)) * 100) : 0;
    const statusText = p?.message || (this.detectedCount > 0
      ? `${this.detectedCount} page${this.detectedCount === 1 ? '' : 's'} detected`
      : 'No manga pages detected yet');

    this.drawerEl.textContent = '';

    const head = document.createElement('div');
    head.className = 'hayai-drawer-head';
    const titleWrap = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'hayai-title';
    title.textContent = 'Hayai Manga Translator';
    const sub = document.createElement('div');
    sub.className = 'hayai-sub';
    sub.textContent = statusText;
    titleWrap.append(title, sub);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'hayai-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      this.drawerOpen = false;
      this.renderUi();
    });
    head.append(titleWrap, closeBtn);
    this.drawerEl.appendChild(head);

    if (p && (isBusy || p.status === 'done')) {
      const track = document.createElement('div');
      track.className = 'hayai-progress-track';
      const bar = document.createElement('div');
      bar.className = 'hayai-progress-bar';
      bar.style.width = `${pct}%`;
      track.appendChild(bar);
      this.drawerEl.appendChild(track);
    }

    const grid = document.createElement('div');
    grid.className = 'hayai-btn-grid';

    if (isBusy) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'hayai-btn danger';
      cancelBtn.textContent = 'Cancel translation';
      cancelBtn.addEventListener('click', () => this.callbacks.onCancelJob());
      grid.appendChild(cancelBtn);
    } else {
      const tlBtn = document.createElement('button');
      tlBtn.type = 'button';
      tlBtn.className = 'hayai-btn primary';
      tlBtn.textContent = this.detectedCount > 0
        ? `Translate ${this.detectedCount} page${this.detectedCount === 1 ? '' : 's'}`
        : 'Scan & Translate';
      tlBtn.addEventListener('click', () => this.callbacks.onTranslateAll());
      grid.appendChild(tlBtn);
    }

    const scanBtn = document.createElement('button');
    scanBtn.type = 'button';
    scanBtn.className = 'hayai-btn';
    scanBtn.textContent = 'Rescan';
    scanBtn.addEventListener('click', () => this.callbacks.onScanAgain());

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'hayai-btn';
    toggleBtn.disabled = this.translated.size === 0;
    toggleBtn.textContent = this.showingTranslated ? 'Show Original' : 'Show Translated';
    toggleBtn.addEventListener('click', () => this.callbacks.onToggleOriginal());

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'hayai-btn';
    resetBtn.disabled = this.translated.size === 0;
    resetBtn.textContent = 'Reset Page';
    resetBtn.addEventListener('click', () => this.callbacks.onResetPage());

    const appBtn = document.createElement('button');
    appBtn.type = 'button';
    appBtn.className = 'hayai-btn';
    appBtn.textContent = 'Open Web App';
    appBtn.addEventListener('click', () => this.callbacks.onOpenWebApp());

    grid.append(scanBtn, toggleBtn, resetBtn, appBtn);
    this.drawerEl.appendChild(grid);

    const foot = document.createElement('div');
    foot.className = 'hayai-foot';
    const info = document.createElement('span');
    info.textContent = this.translated.size > 0
      ? `${this.translated.size} translated`
      : 'Ready';
    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'hayai-link';
    hideBtn.textContent = 'Hide on this site';
    hideBtn.addEventListener('click', () => this.callbacks.onHideFabForSite());
    foot.append(info, hideBtn);
    this.drawerEl.appendChild(foot);
  }
}
