import { getExtApi, sendRuntimeMessage } from '../core/browser.ts';
import type { AuthSession, ExtensionMessage } from '../core/models.ts';
import { isFirebaseAuthKey, parseFirebaseAuthUser } from '../core/web-auth.ts';

const FIREBASE_DB_NAME = 'firebaseLocalStorageDb';
const FIREBASE_STORE_NAME = 'firebaseLocalStorage';

let lastSyncedFingerprint = '';

function readFromLocalStorage(): AuthSession | null {
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !isFirebaseAuthKey(key)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as unknown;
      const session = parseFirebaseAuthUser(parsed);
      if (session) return session;
    }
  } catch {
    // Ignore storage access errors.
  }
  return null;
}

function readFromIndexedDb(): Promise<AuthSession | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (session: AuthSession | null) => {
      if (settled) return;
      settled = true;
      resolve(session);
    };

    try {
      const req = indexedDB.open(FIREBASE_DB_NAME);
      req.onerror = () => finish(null);
      req.onupgradeneeded = () => {
        // DB did not exist yet — abort so we don't create an empty DB.
        try {
          req.transaction?.abort();
        } catch {
          // ignore
        }
        finish(null);
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FIREBASE_STORE_NAME)) {
          db.close();
          finish(null);
          return;
        }
        try {
          const tx = db.transaction(FIREBASE_STORE_NAME, 'readonly');
          const store = tx.objectStore(FIREBASE_STORE_NAME);
          const getAllReq = store.getAll();
          getAllReq.onerror = () => {
            db.close();
            finish(null);
          };
          getAllReq.onsuccess = () => {
            const rows = Array.isArray(getAllReq.result) ? getAllReq.result : [];
            let found: AuthSession | null = null;
            for (const row of rows) {
              const rec = row as { fbase_key?: unknown };
              if (typeof rec?.fbase_key === 'string' && !isFirebaseAuthKey(rec.fbase_key)) {
                continue;
              }
              const parsed = parseFirebaseAuthUser(row);
              if (parsed) {
                found = parsed;
                break;
              }
            }
            db.close();
            finish(found);
          };
        } catch {
          db.close();
          finish(null);
        }
      };
    } catch {
      finish(null);
    }
  });
}

async function readWebAuthSession(): Promise<AuthSession | null> {
  const fromIdb = await readFromIndexedDb();
  if (fromIdb) return fromIdb;
  return readFromLocalStorage();
}

async function syncToBackground(force = false): Promise<void> {
  const session = await readWebAuthSession();
  if (!session) return;
  const fingerprint = `${session.uid}:${session.refreshToken}:${session.expiresAt}`;
  if (!force && fingerprint === lastSyncedFingerprint) return;
  lastSyncedFingerprint = fingerprint;

  try {
    await sendRuntimeMessage({
      type: 'HAYAI_SYNC_WEB_AUTH',
      session,
      force,
    } satisfies ExtensionMessage);
  } catch {
    // Background may still be waking up; reset so next check retries.
    lastSyncedFingerprint = '';
  }
}

function init(): void {
  const host = location.hostname.toLowerCase();
  if (host !== 'hayai-mtl.app' && host !== 'www.hayai-mtl.app') return;

  // Initial sync after app boot
  void syncToBackground(false);
  setTimeout(() => void syncToBackground(false), 2000);
  setTimeout(() => void syncToBackground(false), 6000);

  // Re-sync when user switches back or signs in in another tab
  window.addEventListener('focus', () => void syncToBackground(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void syncToBackground(false);
    }
  });
  window.addEventListener('storage', (ev) => {
    if (ev.key && isFirebaseAuthKey(ev.key)) {
      void syncToBackground(false);
    }
  });

  // Periodic light check for in-app sign-in (Firebase writes to IndexedDB without DOM events)
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      void syncToBackground(false);
    }
  }, 5000);

  const api = getExtApi();
  api?.runtime?.onMessage?.addListener(
    (msg: ExtensionMessage, _sender: unknown, sendResponse: (res: unknown) => void) => {
      if (msg?.type === 'HAYAI_CONTENT_READ_WEB_AUTH') {
        readWebAuthSession()
          .then((session) => sendResponse({ ok: Boolean(session), session }))
          .catch(() => sendResponse({ ok: false, session: null }));
        return true;
      }
      return false;
    },
  );
}

init();
