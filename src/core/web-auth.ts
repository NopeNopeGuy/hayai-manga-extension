import { FIREBASE_CONFIG } from './constants.ts';
import type { AuthSession } from './models.ts';

const FIREBASE_KEY_PREFIX = `firebase:authUser:${FIREBASE_CONFIG.apiKey}`;

/**
 * Parse a Firebase Auth JS SDK persisted user record from either:
 * - IndexedDB (`firebaseLocalStorageDb` -> `firebaseLocalStorage`), which wraps
 *   the user under `{ fbase_key, value: { uid, email, isAnonymous, stsTokenManager } }`
 * - `localStorage`, which stores the user object directly under
 *   `firebase:authUser:<apiKey>:[DEFAULT]`
 */
export function parseFirebaseAuthUser(raw: unknown): AuthSession | null {
  if (!raw || typeof raw !== 'object') return null;

  const record = raw as Record<string, unknown>;
  const userObj =
    record.value && typeof record.value === 'object'
      ? (record.value as Record<string, unknown>)
      : record;

  const uid = typeof userObj.uid === 'string' ? userObj.uid.trim() : '';
  const sts =
    userObj.stsTokenManager && typeof userObj.stsTokenManager === 'object'
      ? (userObj.stsTokenManager as Record<string, unknown>)
      : null;

  const idToken =
    typeof sts?.accessToken === 'string'
      ? sts.accessToken.trim()
      : typeof userObj.idToken === 'string'
        ? userObj.idToken.trim()
        : '';
  const refreshToken =
    typeof sts?.refreshToken === 'string'
      ? sts.refreshToken.trim()
      : typeof userObj.refreshToken === 'string'
        ? userObj.refreshToken.trim()
        : '';

  if (!uid || !refreshToken) return null;

  const rawExp =
    typeof sts?.expirationTime === 'number'
      ? sts.expirationTime
      : typeof userObj.expiresAt === 'number'
        ? userObj.expiresAt
        : 0;

  return {
    uid,
    email: typeof userObj.email === 'string' ? userObj.email : null,
    isAnonymous: userObj.isAnonymous === true,
    idToken,
    refreshToken,
    expiresAt: Number.isFinite(rawExp) ? rawExp : 0,
  };
}

export function isFirebaseAuthKey(key: string): boolean {
  return key === `${FIREBASE_KEY_PREFIX}:[DEFAULT]` || key.startsWith(`${FIREBASE_KEY_PREFIX}:`);
}

/**
 * Decide whether an incoming web session from `hayai-mtl.app` should replace
 * the extension's currently stored auth session.
 */
export function shouldAdoptWebSession(
  current: AuthSession | null,
  incoming: AuthSession,
): boolean {
  if (!incoming.uid || !incoming.refreshToken) return false;
  if (!current) return true;
  if (current.uid !== incoming.uid) return true;
  if (incoming.expiresAt > current.expiresAt) return true;
  if (!current.idToken && incoming.idToken) return true;
  if (current.refreshToken !== incoming.refreshToken) return true;
  return false;
}
