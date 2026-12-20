import { getExtApi, sendRuntimeMessage } from '../core/browser.ts';
import { WEB_APP_URL } from '../core/constants.ts';
import type { ExtensionMessage, ExtensionSettings, SitePreferences } from '../core/models.ts';
import { deriveSeriesIdFromUrl } from '../core/referer.ts';
import {
  detectMangaElements,
  exportElementToBase64,
  findElementById,
  getOrAssignElementId,
} from './detector.ts';
import type { DetectedElement } from './detector.ts';
import { PageOverlayManager } from './overlay.ts';

let settings: ExtensionSettings | null = null;
let sitePrefs: SitePreferences = { fabHidden: false, autoTranslate: false };
let detected: DetectedElement[] = [];
let scanTimer: ReturnType<typeof setTimeout> | null = null;

const overlay = new PageOverlayManager({
  onTranslateAll: () => void translateAllDetected(),
  onScanAgain: () => {
    runScan();
  },
  onToggleOriginal: () => {
    overlay.toggleAllOriginal();
  },
  onCancelJob: () => {
    void sendRuntimeMessage({ type: 'HAYAI_CANCEL_JOB' } satisfies ExtensionMessage);
  },
  onResetPage: () => {
    overlay.resetAll();
  },
  onHideFabForSite: () => {
    sitePrefs.fabHidden = true;
    overlay.unmountFab();
    void sendRuntimeMessage({
      type: 'HAYAI_SET_SITE_PREFS',
      hostname: location.hostname,
      patch: { fabHidden: true },
    } satisfies ExtensionMessage);
  },
  onOpenWebApp: () => {
    window.open(WEB_APP_URL, '_blank', 'noopener');
  },
});

function getEffectiveSeriesId(): string {
  const override = settings?.activeSeriesOverride?.trim();
  if (override) return override;
  if (sitePrefs.seriesId?.trim()) return sitePrefs.seriesId.trim();
  return deriveSeriesIdFromUrl(location.href);
}

function runScan(): DetectedElement[] {
  detected = detectMangaElements({ minDimension: settings?.minImageDimension ?? 260 });
  overlay.setDetectedCount(detected.length);
  const shouldShowFab =
    Boolean(settings?.autoDetectFab ?? true) && !sitePrefs.fabHidden && detected.length > 0;
  if (shouldShowFab) {
    overlay.mountFab(true);
  }
  return detected;
}

function scheduleScan(delayMs = 500): void {
  if (scanTimer !== null) clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    scanTimer = null;
    runScan();
  }, delayMs);
}

async function translateElements(targets: DetectedElement[]): Promise<{ ok: boolean; error?: string; count?: number }> {
  if (targets.length === 0) {
    return { ok: false, error: 'No manga images detected on this page.' };
  }

  overlay.mountFab(true);
  const payload = targets.map((t) => ({
    id: t.id,
    src: t.src,
    kind: t.kind,
  }));

  const resp = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'HAYAI_START_JOB',
    seriesId: getEffectiveSeriesId(),
    pageUrl: location.href,
    images: payload,
  } satisfies ExtensionMessage);

  if (!resp?.ok) {
    overlay.setProgress({
      jobId: 'err',
      tabId: -1,
      status: 'error',
      message: resp?.error ?? 'Failed to start translation.',
      total: targets.length,
      completed: 0,
      failed: targets.length,
      progress: 0,
      error: resp?.error,
    });
    return { ok: false, error: resp?.error };
  }
  return { ok: true, count: targets.length };
}

async function translateAllDetected(): Promise<{ ok: boolean; error?: string; count?: number }> {
  const list = runScan();
  const untranslated = list.filter((item) => !overlay.hasTranslation(item.id));
  const targets = untranslated.length > 0 ? untranslated : list;
  return translateElements(targets);
}

async function translateSingleByUrl(srcUrl: string): Promise<{ ok: boolean; error?: string }> {
  const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('img'));
  const match = imgs.find((img) => {
    const cur = img.currentSrc || img.src;
    const orig = img.getAttribute('data-hayai-orig-src');
    return cur === srcUrl || orig === srcUrl || img.getAttribute('src') === srcUrl;
  });

  if (match) {
    const id = getOrAssignElementId(match);
    const target: DetectedElement = {
      id,
      kind: 'img',
      element: match,
      src: match.getAttribute('data-hayai-orig-src') || match.currentSrc || match.src || srcUrl,
      width: match.naturalWidth || match.width,
      height: match.naturalHeight || match.height,
      top: 0,
      left: 0,
      index: 0,
    };
    return translateElements([target]);
  }

  return { ok: false, error: 'Could not find that image element in the page.' };
}

async function init(): Promise<void> {
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

  try {
    const [stateRes, prefsRes] = await Promise.all([
      sendRuntimeMessage<{ ok?: boolean; settings?: ExtensionSettings }>({
        type: 'HAYAI_GET_STATE',
        url: location.href,
      } satisfies ExtensionMessage),
      sendRuntimeMessage<{ ok?: boolean; prefs?: SitePreferences }>({
        type: 'HAYAI_GET_SITE_PREFS',
        hostname: location.hostname,
      } satisfies ExtensionMessage),
    ]);
    if (stateRes?.settings) settings = stateRes.settings;
    if (prefsRes?.prefs) sitePrefs = prefsRes.prefs;
  } catch {
    // Background may still be waking up; continue with defaults.
  }

  runScan();

  // Watch for lazy-loaded / infinite-scroll / SPA navigation readers
  const observer = new MutationObserver(() => {
    scheduleScan(700);
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  window.addEventListener('load', () => scheduleScan(200), { once: true });

  const api = getExtApi();
  api?.runtime?.onMessage?.addListener(
    (
      msg: ExtensionMessage,
      _sender: unknown,
      sendResponse: (resp: unknown) => void,
    ) => {
      if (!msg || typeof msg !== 'object') return false;

      switch (msg.type) {
        case 'HAYAI_CONTENT_SCAN': {
          const items = runScan();
          sendResponse({
            ok: true,
            count: items.length,
            translatedCount: overlay.getTranslatedCount(),
            seriesId: getEffectiveSeriesId(),
          });
          return false;
        }
        case 'HAYAI_CONTENT_TRANSLATE_ALL': {
          translateAllDetected()
            .then((r) => sendResponse(r))
            .catch((e: unknown) =>
              sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }),
            );
          return true;
        }
        case 'HAYAI_CONTENT_TRANSLATE_SINGLE': {
          translateSingleByUrl(msg.src)
            .then((r) => sendResponse(r))
            .catch((e: unknown) =>
              sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }),
            );
          return true;
        }
        case 'HAYAI_CONTENT_TOGGLE_ORIGINAL': {
          const showingTranslated = overlay.toggleAllOriginal();
          sendResponse({ ok: true, showingTranslated });
          return false;
        }
        case 'HAYAI_CONTENT_RESET_PAGE': {
          overlay.resetAll();
          sendResponse({ ok: true });
          return false;
        }
        case 'HAYAI_CONTENT_TOGGLE_DRAWER': {
          overlay.toggleDrawer();
          sendResponse({ ok: true });
          return false;
        }
        case 'HAYAI_CONTENT_JOB_PROGRESS': {
          overlay.setProgress(msg.progress);
          return false;
        }
        case 'HAYAI_CONTENT_PAGE_DONE': {
          const el = findElementById(msg.id);
          if (el) {
            const kind: 'img' | 'canvas' | 'bg' =
              el instanceof HTMLImageElement
                ? 'img'
                : el instanceof HTMLCanvasElement
                  ? 'canvas'
                  : 'bg';
            overlay.applyTranslation(msg.id, el, kind, msg.mimeType, msg.dataBase64);
          }
          return false;
        }
        case 'HAYAI_CONTENT_REQUEST_IMAGE_DATA': {
          const el = findElementById(msg.id);
          if (!el) {
            sendResponse({ ok: false, error: 'Image element no longer exists.' });
            return false;
          }
          exportElementToBase64(
            el,
            msg.kind,
            settings?.maxImageDimension ?? 2048,
            settings?.jpegQuality ?? 0.9,
          )
            .then((res) => sendResponse({ ok: true, ...res }))
            .catch((err: unknown) =>
              sendResponse({
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              }),
            );
          return true;
        }
        default:
          return false;
      }
    },
  );
}

void init();
