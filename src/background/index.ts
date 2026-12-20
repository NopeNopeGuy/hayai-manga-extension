import { createHayaiApiClient } from '../core/auth.ts';
import {
  base64ToBytes,
  bytesToBase64,
  getExtApi,
  sendTabMessage,
  sniffImageMimeType,
} from '../core/browser.ts';
import { LANGUAGE_OPTIONS } from '../core/constants.ts';
import type { AuthSession, ExtensionMessage, TranslationProgress } from '../core/models.ts';
import {
  deleteGlossary,
  loadAllGlossaries,
  loadAuthSession,
  loadGlossary,
  loadSettings,
  loadSitePrefs,
  loadWebSyncSuppressed,
  mergeGlossary,
  saveAuthSession,
  saveGlossary,
  saveSettings,
  saveSitePrefs,
  saveWebSyncSuppressed,
} from '../core/storage.ts';
import { shouldAdoptWebSession } from '../core/web-auth.ts';
import { MangaTranslationClient } from '../core/ws-client.ts';
import { fetchImageBytesInBackground, installBaselineRefererRules } from './image-fetcher.ts';

interface ActiveJob {
  jobId: string;
  tabId: number;
  client: MangaTranslationClient;
  progress: TranslationProgress;
}

const apiClient = createHayaiApiClient();
const activeJobsByTab = new Map<number, ActiveJob>();

const MENU_TRANSLATE_IMAGE = 'hayai-translate-image';
const MENU_TRANSLATE_PAGE = 'hayai-translate-page';
const MENU_TOGGLE_ORIGINAL = 'hayai-toggle-original';

function setupContextMenus(): void {
  const api = getExtApi();
  if (!api?.contextMenus?.create) return;
  try {
    api.contextMenus.removeAll(() => {
      api.contextMenus.create({
        id: MENU_TRANSLATE_IMAGE,
        title: 'Translate image with Hayai',
        contexts: ['image'],
      });
      api.contextMenus.create({
        id: MENU_TRANSLATE_PAGE,
        title: 'Translate manga pages on this page',
        contexts: ['page'],
      });
      api.contextMenus.create({
        id: MENU_TOGGLE_ORIGINAL,
        title: 'Hayai: Toggle Original / Translated',
        contexts: ['page', 'image'],
      });
    });
  } catch {
    // Firefox Mobile does not expose contextMenus.
  }
}

function emitProgress(tabId: number, progress: TranslationProgress): void {
  const job = activeJobsByTab.get(tabId);
  if (job && job.jobId === progress.jobId) {
    job.progress = progress;
  }
  sendTabMessage(tabId, {
    type: 'HAYAI_CONTENT_JOB_PROGRESS',
    progress,
  } satisfies ExtensionMessage).catch(() => {
    // Tab may have closed or navigated away.
  });
}

async function resolveImagePayload(
  tabId: number,
  jobId: string,
  item: { id: string; src: string; kind: 'img' | 'canvas' | 'bg'; dataBase64?: string; mimeType?: string },
  pageUrl: string,
): Promise<Uint8Array> {
  if (item.dataBase64) {
    return base64ToBytes(item.dataBase64);
  }

  if (item.kind === 'canvas' || item.src.startsWith('blob:')) {
    const resp = await sendTabMessage<{ ok?: boolean; dataBase64?: string; error?: string }>(tabId, {
      type: 'HAYAI_CONTENT_REQUEST_IMAGE_DATA',
      jobId,
      id: item.id,
      src: item.src,
      kind: item.kind,
    } satisfies ExtensionMessage);
    if (!resp?.ok || !resp.dataBase64) {
      throw new Error(resp?.error ?? 'Could not capture image data from page.');
    }
    return base64ToBytes(resp.dataBase64);
  }

  try {
    const fetched = await fetchImageBytesInBackground(item.src, pageUrl);
    return fetched.bytes;
  } catch (bgError) {
    // Fallback to content script canvas export (works when image is already decoded
    // in the DOM with CORS or inside a same-origin frame).
    try {
      const resp = await sendTabMessage<{ ok?: boolean; dataBase64?: string; error?: string }>(tabId, {
        type: 'HAYAI_CONTENT_REQUEST_IMAGE_DATA',
        jobId,
        id: item.id,
        src: item.src,
        kind: item.kind,
      } satisfies ExtensionMessage);
      if (resp?.ok && resp.dataBase64) {
        return base64ToBytes(resp.dataBase64);
      }
    } catch {
      // Fall through to original error.
    }
    throw bgError;
  }
}

async function startTranslationJob(params: {
  tabId: number;
  seriesId: string;
  pageUrl: string;
  images: Array<{
    id: string;
    src: string;
    kind: 'img' | 'canvas' | 'bg';
    dataBase64?: string;
    mimeType?: string;
  }>;
}): Promise<{ ok: boolean; jobId?: string; error?: string }> {
  const { tabId, seriesId, pageUrl, images } = params;
  if (images.length === 0) {
    return { ok: false, error: 'No images detected to translate.' };
  }

  const token = await apiClient.getValidIdToken();
  if (!token) {
    return { ok: false, error: 'Please sign in to Hayai first.' };
  }

  // Cancel any existing job on this tab before starting a new one.
  const existing = activeJobsByTab.get(tabId);
  if (existing) {
    existing.client.cancel();
    activeJobsByTab.delete(tabId);
  }

  const settings = await loadSettings();
  const glossary = await loadGlossary(seriesId);
  const sourceLang = LANGUAGE_OPTIONS[settings.sourceLangCode] ?? 'Japanese';
  const targetLang = LANGUAGE_OPTIONS[settings.targetLangCode] ?? 'English';
  const modelTier = settings.selectedModelId || 'deepseek-flash';
  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const client = new MangaTranslationClient();
  const initialProgress: TranslationProgress = {
    jobId,
    tabId,
    status: 'connecting',
    message: `Connecting (${images.length} page${images.length === 1 ? '' : 's'})…`,
    total: images.length,
    completed: 0,
    failed: 0,
    progress: 0,
  };

  activeJobsByTab.set(tabId, { jobId, tabId, client, progress: initialProgress });
  emitProgress(tabId, initialProgress);

  void client
    .startChapter(
      {
        chapterId: jobId,
        seriesId,
        targetLang,
        sourceLang,
        modelTier,
        totalPages: images.length,
        token,
        tokenProvider: () => apiClient.getValidIdToken(),
        glossary,
        pageLoader: async (index: number) => {
          const item = images[index];
          if (!item) throw new Error(`Missing image item at index ${index}`);
          try {
            return await resolveImagePayload(tabId, jobId, item, pageUrl);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            sendTabMessage(tabId, {
              type: 'HAYAI_CONTENT_PAGE_ERROR',
              jobId,
              id: item.id,
              index,
              error: msg,
            } satisfies ExtensionMessage).catch(() => {});
            throw err;
          }
        },
      },
      {
        onPageDone(pageIndex, bytes) {
          const item = images[pageIndex];
          if (!item) return;
          const mimeType = sniffImageMimeType(bytes, 'image/webp');
          const dataBase64 = bytesToBase64(bytes);
          sendTabMessage(tabId, {
            type: 'HAYAI_CONTENT_PAGE_DONE',
            jobId,
            id: item.id,
            index: pageIndex,
            mimeType,
            dataBase64,
          } satisfies ExtensionMessage).catch(() => {});
        },
        onProgress(message, progressFraction, completed, total) {
          emitProgress(tabId, {
            jobId,
            tabId,
            status: 'translating',
            message,
            total,
            completed,
            failed: 0,
            progress: progressFraction,
          });
        },
        onGlossaryUpdate(entries) {
          void mergeGlossary(seriesId, entries);
        },
      },
    )
    .then(() => {
      const current = activeJobsByTab.get(tabId);
      if (current?.jobId === jobId) {
        emitProgress(tabId, {
          jobId,
          tabId,
          status: 'done',
          message: `Done (${images.length}/${images.length})`,
          total: images.length,
          completed: images.length,
          failed: 0,
          progress: 1,
        });
        activeJobsByTab.delete(tabId);
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      const isCancelled = /cancelled/i.test(msg);
      const current = activeJobsByTab.get(tabId);
      if (current?.jobId === jobId) {
        emitProgress(tabId, {
          jobId,
          tabId,
          status: isCancelled ? 'cancelled' : 'error',
          message: isCancelled ? 'Translation cancelled' : msg,
          total: images.length,
          completed: current.progress.completed,
          failed: isCancelled ? 0 : Math.max(1, images.length - current.progress.completed),
          progress: current.progress.progress,
          error: isCancelled ? undefined : msg,
        });
        activeJobsByTab.delete(tabId);
      }
    });

  return { ok: true, jobId };
}

async function adoptWebSession(incoming: AuthSession, force = false): Promise<AuthSession | null> {
  if (!incoming || !incoming.uid || !incoming.refreshToken) return null;
  if (!force) {
    const suppressed = await loadWebSyncSuppressed();
    if (suppressed) return null;
  }
  const current = await loadAuthSession();
  if (!force && !shouldAdoptWebSession(current, incoming)) {
    return current;
  }
  await saveAuthSession(incoming);
  if (force) {
    await saveWebSyncSuppressed(false);
  }
  return incoming;
}

async function tryWebAutoSignIn(force = false): Promise<AuthSession | null> {
  if (!force) {
    const suppressed = await loadWebSyncSuppressed();
    if (suppressed) return null;
  }
  const api = getExtApi();
  if (!api?.tabs?.query) return null;

  let tabs: Array<{ id?: number; url?: string }> = [];
  try {
    tabs = await api.tabs.query({
      url: ['https://hayai-mtl.app/*', 'https://www.hayai-mtl.app/*'],
    });
  } catch {
    return null;
  }

  for (const tab of tabs) {
    if (typeof tab.id !== 'number') continue;
    try {
      const resp = await sendTabMessage<{ ok?: boolean; session?: AuthSession | null }>(tab.id, {
        type: 'HAYAI_CONTENT_READ_WEB_AUTH',
      } satisfies ExtensionMessage);
      if (resp?.ok && resp.session) {
        const adopted = await adoptWebSession(resp.session, force);
        if (adopted) return adopted;
      }
    } catch {
      // Tab may not have loaded the bridge yet.
    }
  }
  return null;
}

async function handleMessage(
  msg: ExtensionMessage,
  sender: { tab?: { id?: number; url?: string } },
): Promise<unknown> {
  switch (msg.type) {
    case 'HAYAI_GET_STATE': {
      let [settings, auth, models] = await Promise.all([
        loadSettings(),
        loadAuthSession(),
        apiClient.fetchModels(false),
      ]);
      if (!auth) {
        auth = await tryWebAutoSignIn(false);
      }
      const tabId = msg.tabId ?? sender.tab?.id;
      const activeJob = typeof tabId === 'number' ? activeJobsByTab.get(tabId)?.progress ?? null : null;
      return {
        ok: true,
        settings,
        auth: auth
          ? { uid: auth.uid, email: auth.email, isAnonymous: auth.isAnonymous, expiresAt: auth.expiresAt }
          : null,
        models,
        activeJob,
      };
    }

    case 'HAYAI_SYNC_WEB_AUTH': {
      const adopted = await adoptWebSession(msg.session, Boolean(msg.force));
      return {
        ok: Boolean(adopted),
        auth: adopted
          ? { uid: adopted.uid, email: adopted.email, isAnonymous: adopted.isAnonymous, expiresAt: adopted.expiresAt }
          : null,
      };
    }

    case 'HAYAI_TRY_WEB_AUTO_SIGN_IN': {
      const adopted = await tryWebAutoSignIn(Boolean(msg.force));
      if (!adopted) {
        return {
          ok: false,
          error: 'No active sign-in found. Open hayai-mtl.app/app/ and sign in first.',
        };
      }
      const credits = await apiClient.fetchCredits();
      return {
        ok: true,
        auth: { uid: adopted.uid, email: adopted.email, isAnonymous: adopted.isAnonymous, expiresAt: adopted.expiresAt },
        credits: credits.credits,
      };
    }

    case 'HAYAI_GET_MODELS': {
      const models = await apiClient.fetchModels(Boolean(msg.force));
      return { ok: true, models };
    }

    case 'HAYAI_FETCH_CREDITS': {
      const res = await apiClient.fetchCredits();
      return { ok: res.credits !== null, ...res };
    }

    case 'HAYAI_AUTH_SIGN_IN': {
      const session = await apiClient.signInWithEmail(msg.email, msg.password);
      await saveWebSyncSuppressed(false);
      const credits = await apiClient.fetchCredits();
      return {
        ok: true,
        auth: { uid: session.uid, email: session.email, isAnonymous: session.isAnonymous, expiresAt: session.expiresAt },
        credits: credits.credits,
      };
    }

    case 'HAYAI_AUTH_SIGN_UP': {
      const session = await apiClient.signUpWithEmail(msg.email, msg.password);
      await saveWebSyncSuppressed(false);
      const credits = await apiClient.fetchCredits();
      return {
        ok: true,
        auth: { uid: session.uid, email: session.email, isAnonymous: session.isAnonymous, expiresAt: session.expiresAt },
        credits: credits.credits,
      };
    }

    case 'HAYAI_AUTH_SIGN_IN_ANON': {
      const session = await apiClient.signInAnonymously();
      await saveWebSyncSuppressed(false);
      const credits = await apiClient.fetchCredits();
      return {
        ok: true,
        auth: { uid: session.uid, email: session.email, isAnonymous: session.isAnonymous, expiresAt: session.expiresAt },
        credits: credits.credits,
      };
    }

    case 'HAYAI_AUTH_SIGN_OUT': {
      await apiClient.signOut();
      await saveWebSyncSuppressed(true);
      return { ok: true };
    }

    case 'HAYAI_SAVE_SETTINGS': {
      const settings = await saveSettings(msg.patch);
      return { ok: true, settings };
    }

    case 'HAYAI_GET_GLOSSARY': {
      const entries = await loadGlossary(msg.seriesId);
      return { ok: true, seriesId: msg.seriesId, entries };
    }

    case 'HAYAI_SET_GLOSSARY': {
      const entries = await saveGlossary(msg.seriesId, msg.entries);
      return { ok: true, seriesId: msg.seriesId, entries };
    }

    case 'HAYAI_LIST_GLOSSARIES': {
      const glossaries = await loadAllGlossaries();
      return { ok: true, glossaries };
    }

    case 'HAYAI_DELETE_GLOSSARY': {
      await deleteGlossary(msg.seriesId);
      return { ok: true };
    }

    case 'HAYAI_GET_SITE_PREFS': {
      const prefs = await loadSitePrefs(msg.hostname);
      return { ok: true, prefs };
    }

    case 'HAYAI_SET_SITE_PREFS': {
      const prefs = await saveSitePrefs(msg.hostname, msg.patch);
      return { ok: true, prefs };
    }

    case 'HAYAI_FETCH_IMAGE_BYTES': {
      const fetched = await fetchImageBytesInBackground(msg.url, sender.tab?.url, msg.referer);
      return {
        ok: true,
        mimeType: fetched.mimeType,
        dataBase64: bytesToBase64(fetched.bytes),
      };
    }

    case 'HAYAI_START_JOB': {
      const tabId = msg.tabId ?? sender.tab?.id;
      if (typeof tabId !== 'number') {
        return { ok: false, error: 'Missing target tab ID.' };
      }
      return startTranslationJob({
        tabId,
        seriesId: msg.seriesId,
        pageUrl: msg.pageUrl,
        images: msg.images,
      });
    }

    case 'HAYAI_CANCEL_JOB': {
      const tabId = msg.tabId ?? sender.tab?.id;
      if (typeof tabId === 'number') {
        const job = activeJobsByTab.get(tabId);
        if (job) {
          job.client.cancel();
          activeJobsByTab.delete(tabId);
          return { ok: true };
        }
      }
      if (msg.jobId) {
        for (const [tid, job] of activeJobsByTab.entries()) {
          if (job.jobId === msg.jobId) {
            job.client.cancel();
            activeJobsByTab.delete(tid);
            return { ok: true };
          }
        }
      }
      return { ok: true };
    }

    case 'HAYAI_TRANSLATE_SINGLE_URL': {
      const tabId = msg.tabId ?? sender.tab?.id;
      if (typeof tabId !== 'number') {
        return { ok: false, error: 'Missing target tab ID.' };
      }
      await sendTabMessage(tabId, {
        type: 'HAYAI_CONTENT_TRANSLATE_SINGLE',
        src: msg.src,
      } satisfies ExtensionMessage);
      return { ok: true };
    }

    default:
      return { ok: false, error: `Unknown message type: ${(msg as { type?: string }).type ?? ''}` };
  }
}

function bootstrap(): void {
  const api = getExtApi();
  if (!api) return;

  void installBaselineRefererRules();
  setupContextMenus();

  api.runtime.onInstalled?.addListener(() => {
    void installBaselineRefererRules();
    setupContextMenus();
  });

  api.runtime.onStartup?.addListener(() => {
    void installBaselineRefererRules();
  });

  api.contextMenus?.onClicked?.addListener(
    (info: { menuItemId: string; srcUrl?: string }, tab?: { id?: number }) => {
      if (!tab?.id) return;
      if (info.menuItemId === MENU_TRANSLATE_IMAGE && info.srcUrl) {
        sendTabMessage(tab.id, {
          type: 'HAYAI_CONTENT_TRANSLATE_SINGLE',
          src: info.srcUrl,
        } satisfies ExtensionMessage).catch(() => {});
      } else if (info.menuItemId === MENU_TRANSLATE_PAGE) {
        sendTabMessage(tab.id, {
          type: 'HAYAI_CONTENT_TRANSLATE_ALL',
        } satisfies ExtensionMessage).catch(() => {});
      } else if (info.menuItemId === MENU_TOGGLE_ORIGINAL) {
        sendTabMessage(tab.id, {
          type: 'HAYAI_CONTENT_TOGGLE_ORIGINAL',
        } satisfies ExtensionMessage).catch(() => {});
      }
    },
  );

  api.tabs?.onRemoved?.addListener((tabId: number) => {
    const job = activeJobsByTab.get(tabId);
    if (job) {
      job.client.cancel();
      activeJobsByTab.delete(tabId);
    }
  });

  api.runtime.onMessage.addListener(
    (
      message: ExtensionMessage,
      sender: { tab?: { id?: number; url?: string } },
      sendResponse: (response: unknown) => void,
    ) => {
      if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
        return false;
      }
      if (!message.type.startsWith('HAYAI_') || message.type.startsWith('HAYAI_CONTENT_')) {
        return false;
      }
      handleMessage(message, sender)
        .then((res) => sendResponse(res))
        .catch((err: unknown) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      return true;
    },
  );
}

bootstrap();
