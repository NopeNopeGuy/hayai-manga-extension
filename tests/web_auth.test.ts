import assert from 'node:assert/strict';
import test from 'node:test';

import { FIREBASE_CONFIG } from '../src/core/constants.ts';
import type { AuthSession } from '../src/core/models.ts';
import {
  isFirebaseAuthKey,
  parseFirebaseAuthUser,
  shouldAdoptWebSession,
} from '../src/core/web-auth.ts';

test('isFirebaseAuthKey matches default Firebase auth key for hayai-manga', () => {
  assert.equal(isFirebaseAuthKey(`firebase:authUser:${FIREBASE_CONFIG.apiKey}:[DEFAULT]`), true);
  assert.equal(isFirebaseAuthKey(`firebase:authUser:${FIREBASE_CONFIG.apiKey}:secondary`), true);
  assert.equal(isFirebaseAuthKey('firebase:authUser:OTHER_KEY:[DEFAULT]'), false);
  assert.equal(isFirebaseAuthKey('unrelated_key'), false);
});

test('parseFirebaseAuthUser parses IndexedDB wrapper and localStorage shapes', () => {
  const fromIdb = parseFirebaseAuthUser({
    fbase_key: `firebase:authUser:${FIREBASE_CONFIG.apiKey}:[DEFAULT]`,
    value: {
      uid: 'u_123',
      email: 'alice@example.com',
      isAnonymous: false,
      stsTokenManager: {
        accessToken: 'acc_1',
        refreshToken: 'ref_1',
        expirationTime: 1800000000000,
      },
    },
  });
  assert.deepEqual(fromIdb, {
    uid: 'u_123',
    email: 'alice@example.com',
    isAnonymous: false,
    idToken: 'acc_1',
    refreshToken: 'ref_1',
    expiresAt: 1800000000000,
  });

  const fromLocalStorage = parseFirebaseAuthUser({
    uid: 'u_anon',
    email: null,
    isAnonymous: true,
    stsTokenManager: {
      accessToken: 'acc_2',
      refreshToken: 'ref_2',
      expirationTime: 1800000005000,
    },
  });
  assert.equal(fromLocalStorage?.uid, 'u_anon');
  assert.equal(fromLocalStorage?.isAnonymous, true);
  assert.equal(fromLocalStorage?.refreshToken, 'ref_2');

  assert.equal(parseFirebaseAuthUser({ uid: 'missing_refresh' }), null);
  assert.equal(parseFirebaseAuthUser(null), null);
});

test('shouldAdoptWebSession adopts new user, newer expiry, or changed refresh token', () => {
  const base: AuthSession = {
    uid: 'u1',
    email: 'a@b.com',
    isAnonymous: false,
    idToken: 'tok1',
    refreshToken: 'ref1',
    expiresAt: 1000,
  };

  assert.equal(shouldAdoptWebSession(null, base), true);
  assert.equal(shouldAdoptWebSession(base, { ...base }), false);
  assert.equal(shouldAdoptWebSession(base, { ...base, expiresAt: 2000 }), true);
  assert.equal(shouldAdoptWebSession(base, { ...base, refreshToken: 'ref2' }), true);
  assert.equal(shouldAdoptWebSession(base, { ...base, uid: 'u2' }), true);
});
