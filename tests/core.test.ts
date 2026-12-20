import assert from 'node:assert/strict';
import test from 'node:test';

import { createHayaiApiClient } from '../src/core/auth.ts';
import { base64ToBytes, bytesToBase64, sniffImageMimeType } from '../src/core/browser.ts';
import { isDeepSeekGlmOrOpen, modelFromJson, requiresUpstreamNsfwWarning } from '../src/core/models.ts';
import { deriveSeriesIdFromUrl, resolveRefererForImage } from '../src/core/referer.ts';
import {
  deleteGlossary,
  loadAuthSession,
  loadGlossary,
  loadSettings,
  loadSitePrefs,
  mergeGlossary,
  saveGlossary,
  saveSettings,
  saveSitePrefs,
} from '../src/core/storage.ts';
import type { StorageBackend } from '../src/core/storage.ts';

function createMemoryStorage(): StorageBackend {
  const data = new Map<string, unknown>();
  return {
    async get(keys) {
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        if (data.has(k)) out[k] = structuredClone(data.get(k));
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        data.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      for (const k of keys) data.delete(k);
    },
  };
}

test('model classification flags closed upstream models for NSFW warning', () => {
  const deepseek = modelFromJson({
    id: 'deepseek-flash',
    name: 'DeepSeek V4.1 Flash',
    provider: 'deepseek',
    credits: 1.0,
    default: true,
  });
  assert.equal(isDeepSeekGlmOrOpen(deepseek), true);
  assert.equal(requiresUpstreamNsfwWarning(deepseek), false);

  const gemini = modelFromJson({
    id: 'gemini-flash-lite',
    name: 'Gemini Flash Lite',
    provider: 'google',
    credits: 1.5,
    open: false,
  });
  assert.equal(isDeepSeekGlmOrOpen(gemini), false);
  assert.equal(requiresUpstreamNsfwWarning(gemini), true);
});

test('resolveRefererForImage handles known NSFW/manga CDNs and generic fallback', () => {
  assert.equal(
    resolveRefererForImage('https://i.pximg.net/img-original/img/123.jpg'),
    'https://www.pixiv.net/',
  );
  assert.equal(
    resolveRefererForImage('https://i2.nhentai.net/galleries/999/1.jpg'),
    'https://nhentai.net/',
  );
  assert.equal(
    resolveRefererForImage('https://cdn.example-manga.xyz/ch1/01.webp', 'https://reader.example.org/ch/1'),
    'https://reader.example.org/',
  );
});

test('deriveSeriesIdFromUrl creates stable series keys across chapters', () => {
  assert.equal(
    deriveSeriesIdFromUrl('https://nhentai.net/g/652408/1/'),
    'nhentai.net:g:652408',
  );
  assert.equal(
    deriveSeriesIdFromUrl('https://dokiraw.team/manga/one-piece/chapter-12'),
    'dokiraw.team:manga:one-piece',
  );
  assert.equal(
    deriveSeriesIdFromUrl('https://www.pixiv.net/artworks/90773960'),
    'pixiv.net:artworks:90773960',
  );
});

test('bytes base64 roundtrip and image MIME sniffing', () => {
  const webpHeader = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x01, 0x02,
  ]);
  const b64 = bytesToBase64(webpHeader);
  assert.deepEqual(base64ToBytes(b64), webpHeader);
  assert.equal(sniffImageMimeType(webpHeader), 'image/webp');
  assert.equal(sniffImageMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(
    sniffImageMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'image/png',
  );
});

test('storage persists settings, site prefs, and merges glossaries', async () => {
  const storage = createMemoryStorage();
  const initial = await loadSettings(storage);
  assert.equal(initial.selectedModelId, 'deepseek-flash');

  const updated = await saveSettings({ targetLangCode: 'FRA', minImageDimension: 320 }, storage);
  assert.equal(updated.targetLangCode, 'FRA');
  assert.equal(updated.minImageDimension, 320);

  await saveGlossary('one-piece', { ルフィ: 'Luffy' }, storage);
  await mergeGlossary('one-piece', { ゾロ: 'Zoro' }, storage);
  assert.deepEqual(await loadGlossary('one-piece', storage), {
    ルフィ: 'Luffy',
    ゾロ: 'Zoro',
  });
  await deleteGlossary('one-piece', storage);
  assert.deepEqual(await loadGlossary('one-piece', storage), {});

  await saveSitePrefs('www.Example.com', { fabHidden: true }, storage);
  const prefs = await loadSitePrefs('example.com', storage);
  assert.equal(prefs.fabHidden, true);
});

test('auth client signs in, refreshes expired tokens, and fetches credits', async () => {
  const storage = createMemoryStorage();
  let currentTime = 1_000_000;
  const calls: string[] = [];

  const api = createHayaiApiClient({
    storage,
    now: () => currentTime,
    fetchFn: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url.includes('accounts:signInWithPassword')) {
        return new Response(
          JSON.stringify({
            localId: 'uid_1',
            email: 'reader@example.com',
            idToken: 'tok_initial',
            refreshToken: 'ref_1',
            expiresIn: '300',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('securetoken.googleapis.com')) {
        return new Response(
          JSON.stringify({
            user_id: 'uid_1',
            id_token: 'tok_refreshed',
            refresh_token: 'ref_2',
            expires_in: '3600',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/gettokens')) {
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth === 'Bearer tok_refreshed') {
          return new Response(JSON.stringify({ credits: 42.5 }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
      }
      return new Response('{}', { status: 404 });
    },
  });

  const session = await api.signInWithEmail('reader@example.com', 'secret123');
  assert.equal(session.uid, 'uid_1');
  assert.equal((await loadAuthSession(storage))?.idToken, 'tok_initial');

  // Advance past expiry skew so token automatically refreshes
  currentTime += 250_000;
  const creditsRes = await api.fetchCredits();
  assert.equal(creditsRes.credits, 42.5);
  assert.ok(calls.some((c) => c.includes('securetoken.googleapis.com')));
});
