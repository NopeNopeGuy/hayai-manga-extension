import { getExtApi } from './browser.ts';
import { STORAGE_KEYS } from './constants.ts';
import { DEFAULT_SETTINGS, FALLBACK_MODELS } from './models.ts';
import type {
  AuthSession,
  ExtensionSettings,
  SitePreferences,
  TranslationModel,
} from './models.ts';

export interface StorageBackend {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export function getExtensionStorage(): StorageBackend {
  const api = getExtApi();
  if (!api?.storage?.local) {
    throw new Error('Extension storage.local API is unavailable.');
  }
  const local = api.storage.local;
  return {
    async get(keys: string[]): Promise<Record<string, unknown>> {
      const result = await local.get(keys);
      return (result ?? {}) as Record<string, unknown>;
    },
    async set(items: Record<string, unknown>): Promise<void> {
      await local.set(items);
    },
    async remove(keys: string[]): Promise<void> {
      await local.remove(keys);
    },
  };
}

export async function loadSettings(
  storage: StorageBackend = getExtensionStorage(),
): Promise<ExtensionSettings> {
  const raw = await storage.get([STORAGE_KEYS.settings]);
  const saved = raw[STORAGE_KEYS.settings];
  if (!saved || typeof saved !== 'object') {
    return { ...DEFAULT_SETTINGS };
  }
  return { ...DEFAULT_SETTINGS, ...(saved as Partial<ExtensionSettings>) };
}

export async function saveSettings(
  patch: Partial<ExtensionSettings>,
  storage: StorageBackend = getExtensionStorage(),
): Promise<ExtensionSettings> {
  const current = await loadSettings(storage);
  const next: ExtensionSettings = { ...current, ...patch };
  await storage.set({ [STORAGE_KEYS.settings]: next });
  return next;
}

export async function loadAuthSession(
  storage: StorageBackend = getExtensionStorage(),
): Promise<AuthSession | null> {
  const raw = await storage.get([STORAGE_KEYS.auth]);
  const saved = raw[STORAGE_KEYS.auth];
  if (!saved || typeof saved !== 'object') return null;
  const s = saved as Partial<AuthSession>;
  if (typeof s.uid !== 'string' || typeof s.refreshToken !== 'string' || typeof s.idToken !== 'string') {
    return null;
  }
  return {
    uid: s.uid,
    email: typeof s.email === 'string' ? s.email : null,
    isAnonymous: s.isAnonymous === true,
    idToken: s.idToken,
    refreshToken: s.refreshToken,
    expiresAt: typeof s.expiresAt === 'number' ? s.expiresAt : 0,
  };
}

export async function saveAuthSession(
  session: AuthSession | null,
  storage: StorageBackend = getExtensionStorage(),
): Promise<void> {
  if (!session) {
    await storage.remove([STORAGE_KEYS.auth]);
    return;
  }
  await storage.set({ [STORAGE_KEYS.auth]: session });
}

export async function loadCachedModels(
  storage: StorageBackend = getExtensionStorage(),
): Promise<TranslationModel[]> {
  const raw = await storage.get([STORAGE_KEYS.models]);
  const saved = raw[STORAGE_KEYS.models];
  if (Array.isArray(saved) && saved.length > 0) {
    return saved as TranslationModel[];
  }
  return FALLBACK_MODELS.map((m) => ({ ...m }));
}

export async function saveCachedModels(
  models: TranslationModel[],
  storage: StorageBackend = getExtensionStorage(),
): Promise<void> {
  await storage.set({ [STORAGE_KEYS.models]: models });
}

export async function loadAllGlossaries(
  storage: StorageBackend = getExtensionStorage(),
): Promise<Record<string, Record<string, string>>> {
  const raw = await storage.get([STORAGE_KEYS.glossaries]);
  const saved = raw[STORAGE_KEYS.glossaries];
  if (!saved || typeof saved !== 'object') return {};
  return saved as Record<string, Record<string, string>>;
}

export async function loadGlossary(
  seriesId: string,
  storage: StorageBackend = getExtensionStorage(),
): Promise<Record<string, string>> {
  const key = normalizeSeriesKey(seriesId);
  const all = await loadAllGlossaries(storage);
  return { ...(all[key] ?? {}) };
}

export async function saveGlossary(
  seriesId: string,
  entries: Record<string, string>,
  storage: StorageBackend = getExtensionStorage(),
): Promise<Record<string, string>> {
  const key = normalizeSeriesKey(seriesId);
  const all = await loadAllGlossaries(storage);
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    const tk = k.trim();
    const tv = v.trim();
    if (tk && tv) cleaned[tk] = tv;
  }
  all[key] = cleaned;
  await storage.set({ [STORAGE_KEYS.glossaries]: all });
  return cleaned;
}

export async function mergeGlossary(
  seriesId: string,
  updates: Record<string, string>,
  storage: StorageBackend = getExtensionStorage(),
): Promise<Record<string, string>> {
  const existing = await loadGlossary(seriesId, storage);
  return saveGlossary(seriesId, { ...existing, ...updates }, storage);
}

export async function deleteGlossary(
  seriesId: string,
  storage: StorageBackend = getExtensionStorage(),
): Promise<void> {
  const key = normalizeSeriesKey(seriesId);
  const all = await loadAllGlossaries(storage);
  delete all[key];
  await storage.set({ [STORAGE_KEYS.glossaries]: all });
}

export async function loadSitePrefs(
  hostname: string,
  storage: StorageBackend = getExtensionStorage(),
): Promise<SitePreferences> {
  const raw = await storage.get([STORAGE_KEYS.sitePrefs]);
  const map = (raw[STORAGE_KEYS.sitePrefs] as Record<string, Partial<SitePreferences>> | undefined) ?? {};
  const host = hostname.toLowerCase().replace(/^www\./, '');
  const existing = map[host];
  return {
    fabHidden: existing?.fabHidden ?? false,
    autoTranslate: existing?.autoTranslate ?? false,
    ...(existing?.seriesId ? { seriesId: existing.seriesId } : {}),
  };
}

export async function saveSitePrefs(
  hostname: string,
  patch: Partial<SitePreferences>,
  storage: StorageBackend = getExtensionStorage(),
): Promise<SitePreferences> {
  const raw = await storage.get([STORAGE_KEYS.sitePrefs]);
  const map = {
    ...((raw[STORAGE_KEYS.sitePrefs] as Record<string, Partial<SitePreferences>> | undefined) ?? {}),
  };
  const host = hostname.toLowerCase().replace(/^www\./, '');
  const existing = map[host];
  const next: SitePreferences = {
    fabHidden: patch.fabHidden ?? existing?.fabHidden ?? false,
    autoTranslate: patch.autoTranslate ?? existing?.autoTranslate ?? false,
    ...(patch.seriesId !== undefined
      ? { seriesId: patch.seriesId }
      : existing?.seriesId
        ? { seriesId: existing.seriesId }
        : {}),
  };
  map[host] = next;
  await storage.set({ [STORAGE_KEYS.sitePrefs]: map });
  return next;
}

export async function saveWebSyncSuppressed(
  suppressed: boolean,
  storage: StorageBackend = getExtensionStorage(),
): Promise<void> {
  if (suppressed) {
    await storage.set({ [STORAGE_KEYS.webSyncSuppressed]: true });
  } else {
    await storage.remove([STORAGE_KEYS.webSyncSuppressed]);
  }
}

export async function loadWebSyncSuppressed(
  storage: StorageBackend = getExtensionStorage(),
): Promise<boolean> {
  const raw = await storage.get([STORAGE_KEYS.webSyncSuppressed]);
  return raw[STORAGE_KEYS.webSyncSuppressed] === true;
}

function normalizeSeriesKey(seriesId: string): string {
  const trimmed = seriesId.trim();
  return trimmed.length > 0 ? trimmed : 'default';
}
