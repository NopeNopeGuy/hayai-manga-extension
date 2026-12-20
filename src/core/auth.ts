import {
  FIREBASE_SIGN_IN_ANON_URL,
  FIREBASE_SIGN_IN_URL,
  FIREBASE_SIGN_UP_URL,
  FIREBASE_TOKEN_URL,
  GET_TOKENS_URL,
  MODELS_URL,
} from './constants.ts';
import { FALLBACK_MODELS, modelFromJson } from './models.ts';
import type { AuthSession, TranslationModel } from './models.ts';
import {
  getExtensionStorage,
  loadAuthSession,
  loadCachedModels,
  saveAuthSession,
  saveCachedModels,
} from './storage.ts';
import type { StorageBackend } from './storage.ts';

const TOKEN_REFRESH_SKEW_MS = 2 * 60 * 1000;

export interface AuthClientDeps {
  fetchFn?: typeof fetch;
  storage?: StorageBackend;
  now?: () => number;
}

interface FirebaseAuthResponse {
  idToken?: string;
  refreshToken?: string;
  expiresIn?: string;
  localId?: string;
  email?: string;
  error?: { message?: string };
}

interface SecureTokenResponse {
  id_token?: string;
  refresh_token?: string;
  expires_in?: string;
  user_id?: string;
  error?: { message?: string };
}

export function formatFirebaseAuthError(code?: string): string {
  switch (code) {
    case 'EMAIL_NOT_FOUND':
    case 'INVALID_LOGIN_CREDENTIALS':
    case 'INVALID_PASSWORD':
      return 'Invalid email or password.';
    case 'EMAIL_EXISTS':
      return 'An account with this email already exists.';
    case 'WEAK_PASSWORD':
      return 'Password must be at least 6 characters.';
    case 'INVALID_EMAIL':
      return 'Please enter a valid email address.';
    case 'TOO_MANY_ATTEMPTS_TRY_LATER':
      return 'Too many attempts. Please wait and try again.';
    case 'USER_DISABLED':
      return 'This account has been disabled.';
    case 'ADMIN_ONLY_OPERATION':
    case 'OPERATION_NOT_ALLOWED':
      return 'Guest sign-in is disabled on this project. Please sign in with email.';
    default:
      return code ? `Authentication failed: ${code}` : 'Authentication failed.';
  }
}

export function createHayaiApiClient(deps: AuthClientDeps = {}) {
  const fetchFn = deps.fetchFn ?? ((input, init) => fetch(input, init));
  const getStorage = () => deps.storage ?? getExtensionStorage();
  const now = deps.now ?? (() => Date.now());

  async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: T }> {
    const resp = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await resp.json().catch(() => ({}))) as T;
    return { ok: resp.ok, status: resp.status, data };
  }

  function buildSession(data: FirebaseAuthResponse, isAnonymous: boolean): AuthSession {
    const expiresInSec = Number.parseInt(data.expiresIn ?? '3600', 10);
    const ttlMs = (Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600) * 1000;
    return {
      uid: data.localId ?? '',
      email: data.email ?? null,
      isAnonymous,
      idToken: data.idToken ?? '',
      refreshToken: data.refreshToken ?? '',
      expiresAt: now() + ttlMs,
    };
  }

  async function signInWithEmail(email: string, password: string): Promise<AuthSession> {
    const { ok, data } = await postJson<FirebaseAuthResponse>(FIREBASE_SIGN_IN_URL, {
      email: email.trim(),
      password,
      returnSecureToken: true,
    });
    if (!ok || !data.idToken || !data.refreshToken || !data.localId) {
      throw new Error(formatFirebaseAuthError(data.error?.message));
    }
    const session = buildSession(data, false);
    await saveAuthSession(session, getStorage());
    return session;
  }

  async function signUpWithEmail(email: string, password: string): Promise<AuthSession> {
    const { ok, data } = await postJson<FirebaseAuthResponse>(FIREBASE_SIGN_UP_URL, {
      email: email.trim(),
      password,
      returnSecureToken: true,
    });
    if (!ok || !data.idToken || !data.refreshToken || !data.localId) {
      throw new Error(formatFirebaseAuthError(data.error?.message));
    }
    const session = buildSession(data, false);
    await saveAuthSession(session, getStorage());
    return session;
  }

  async function signInAnonymously(): Promise<AuthSession> {
    const { ok, data } = await postJson<FirebaseAuthResponse>(FIREBASE_SIGN_IN_ANON_URL, {
      returnSecureToken: true,
    });
    if (!ok || !data.idToken || !data.refreshToken || !data.localId) {
      throw new Error(formatFirebaseAuthError(data.error?.message));
    }
    const session = buildSession(data, true);
    await saveAuthSession(session, getStorage());
    return session;
  }

  async function signOut(): Promise<void> {
    await saveAuthSession(null, getStorage());
  }

  async function refreshSession(current: AuthSession): Promise<AuthSession | null> {
    if (!current.refreshToken) return null;
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: current.refreshToken,
    });
    const resp = await fetchFn(FIREBASE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!resp.ok) {
      if (resp.status === 400 || resp.status === 401) {
        await saveAuthSession(null, getStorage());
      }
      return null;
    }
    const data = (await resp.json().catch(() => ({}))) as SecureTokenResponse;
    if (!data.id_token || !data.refresh_token) return null;
    const expiresInSec = Number.parseInt(data.expires_in ?? '3600', 10);
    const ttlMs = (Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600) * 1000;
    const next: AuthSession = {
      uid: data.user_id || current.uid,
      email: current.email,
      isAnonymous: current.isAnonymous,
      idToken: data.id_token,
      refreshToken: data.refresh_token,
      expiresAt: now() + ttlMs,
    };
    await saveAuthSession(next, getStorage());
    return next;
  }

  async function getValidIdToken(forceRefresh = false): Promise<string | null> {
    const session = await loadAuthSession(getStorage());
    if (!session) return null;
    if (!forceRefresh && session.idToken && session.expiresAt - TOKEN_REFRESH_SKEW_MS > now()) {
      return session.idToken;
    }
    const refreshed = await refreshSession(session);
    return refreshed?.idToken ?? null;
  }

  async function fetchCredits(): Promise<{ credits: number | null; error?: string }> {
    const token = await getValidIdToken();
    if (!token) return { credits: null, error: 'Not signed in.' };

    const resp = await fetchFn(GET_TOKENS_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (resp.status === 401) {
      const fresh = await getValidIdToken(true);
      if (!fresh) return { credits: null, error: 'Session expired. Please sign in again.' };
      const retry = await fetchFn(GET_TOKENS_URL, {
        method: 'GET',
        headers: { Authorization: `Bearer ${fresh}` },
      });
      if (!retry.ok) {
        return { credits: null, error: `Failed to fetch credits (HTTP ${retry.status}).` };
      }
      const retryData = (await retry.json().catch(() => ({}))) as { credits?: unknown };
      return {
        credits: typeof retryData.credits === 'number' ? retryData.credits : null,
      };
    }
    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as { detail?: string; error?: string };
      return {
        credits: null,
        error: errData.detail ?? errData.error ?? `Failed to fetch credits (HTTP ${resp.status}).`,
      };
    }
    const data = (await resp.json().catch(() => ({}))) as { credits?: unknown };
    return {
      credits: typeof data.credits === 'number' ? data.credits : null,
    };
  }

  async function fetchModels(force = false): Promise<TranslationModel[]> {
    if (!force) {
      const cached = await loadCachedModels(getStorage());
      if (cached.length > 0 && cached !== FALLBACK_MODELS) {
        // Trigger background refresh? Keep caller deterministic and simple.
        return cached;
      }
    }
    try {
      const resp = await fetchFn(MODELS_URL, { method: 'GET' });
      if (!resp.ok) {
        return await loadCachedModels(getStorage());
      }
      const payload = (await resp.json()) as { models?: unknown };
      if (!Array.isArray(payload.models) || payload.models.length === 0) {
        return await loadCachedModels(getStorage());
      }
      const parsed = payload.models
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(modelFromJson)
        .filter((m) => m.id.length > 0 && m.available);
      if (parsed.length === 0) {
        return await loadCachedModels(getStorage());
      }
      await saveCachedModels(parsed, getStorage());
      return parsed;
    } catch {
      return await loadCachedModels(getStorage());
    }
  }

  return {
    signInWithEmail,
    signUpWithEmail,
    signInAnonymously,
    signOut,
    getValidIdToken,
    fetchCredits,
    fetchModels,
  };
}
