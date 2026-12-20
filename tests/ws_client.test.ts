import assert from 'node:assert/strict';
import test from 'node:test';

import { MangaTranslationClient } from '../src/core/ws-client.ts';
import type { WebSocketLike } from '../src/core/ws-client.ts';

class FakeWebSocket implements WebSocketLike {
  binaryType = 'arraybuffer';
  readyState = 0; // CONNECTING
  bufferedAmount = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  sent: Array<string | Uint8Array | ArrayBuffer> = [];

  send(data: string | Uint8Array | ArrayBuffer): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  receiveText(obj: unknown): void {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }

  receiveBinary(bytes: Uint8Array): void {
    this.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  }
}

test('MangaTranslationClient runs full windowed hello -> credit -> page -> page_done -> done sequence', async () => {
  const sockets: FakeWebSocket[] = [];
  const client = new MangaTranslationClient({
    wsUrl: 'wss://test.local/ws/translate',
    wsFactory: () => {
      const ws = new FakeWebSocket();
      sockets.push(ws);
      return ws;
    },
    heartbeatIntervalMs: 60_000,
    trailingCompletionMs: 10,
  });

  const delivered: Array<{ index: number; bytes: Uint8Array }> = [];
  const glossaryUpdates: Record<string, string>[] = [];

  const pages = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6, 7])];

  const donePromise = client.startChapter(
    {
      chapterId: 'ch_1',
      seriesId: 'series_a',
      targetLang: 'English',
      sourceLang: 'Japanese',
      modelTier: 'deepseek-flash',
      totalPages: pages.length,
      token: 'tok_abc',
      glossary: { 先生: 'Sensei' },
      pageLoader: async (i) => pages[i],
    },
    {
      onPageDone: (index, bytes) => delivered.push({ index, bytes }),
      onGlossaryUpdate: (entries) => glossaryUpdates.push(entries),
    },
  );

  // Wait a microtask for connect() to instantiate socket
  await Promise.resolve();
  assert.equal(sockets.length, 1);
  const ws = sockets[0];
  ws.open();

  const hello = JSON.parse(ws.sent[0] as string) as Record<string, unknown>;
  assert.equal(hello.type, 'hello');
  assert.equal(hello.token, 'tok_abc');
  assert.equal(hello.target_lang, 'English');
  assert.equal(hello.source_lang, 'Japanese');
  assert.equal(hello.model_tier, 'deepseek-flash');
  assert.equal(hello.series_hint, 'series_a');
  assert.equal(hello.total_pages, 2);
  assert.deepEqual(hello.glossary, { 先生: 'Sensei' });

  // Grant credits for both pages
  ws.receiveText({ type: 'credit', credits: 2 });
  // Allow async pageLoader loop to flush
  await new Promise((r) => setImmediate(r));

  const page0Meta = JSON.parse(ws.sent[1] as string) as Record<string, unknown>;
  assert.equal(page0Meta.type, 'page');
  assert.equal(page0Meta.index, 0);
  assert.equal(page0Meta.bytes_len, 3);
  assert.equal(page0Meta.is_last, false);
  assert.deepEqual(ws.sent[2], pages[0]);

  const page1Meta = JSON.parse(ws.sent[3] as string) as Record<string, unknown>;
  assert.equal(page1Meta.type, 'page');
  assert.equal(page1Meta.index, 1);
  assert.equal(page1Meta.bytes_len, 4);
  assert.equal(page1Meta.is_last, true);
  assert.deepEqual(ws.sent[4], pages[1]);

  const doneFrame = JSON.parse(ws.sent[5] as string) as Record<string, unknown>;
  assert.equal(doneFrame.type, 'done');

  // Server pushes glossary update + translated pages
  ws.receiveText({ type: 'glossary_update', entries: { 太郎: 'Taro' } });
  ws.receiveText({ type: 'page_done', index: 0 });
  ws.receiveBinary(new Uint8Array([9, 8]));
  ws.receiveText({ type: 'page_done', index: 1 });
  ws.receiveBinary(new Uint8Array([7, 6]));
  ws.receiveText({ type: 'chapter_done' });

  await donePromise;

  assert.equal(delivered.length, 2);
  assert.equal(delivered[0].index, 0);
  assert.deepEqual(delivered[0].bytes, new Uint8Array([9, 8]));
  assert.equal(delivered[1].index, 1);
  assert.deepEqual(delivered[1].bytes, new Uint8Array([7, 6]));
  assert.deepEqual(glossaryUpdates, [{ 太郎: 'Taro' }]);
});

test('MangaTranslationClient rejects on server error frame', async () => {
  const sockets: FakeWebSocket[] = [];
  const client = new MangaTranslationClient({
    wsUrl: 'wss://test.local/ws/translate',
    wsFactory: () => {
      const ws = new FakeWebSocket();
      sockets.push(ws);
      return ws;
    },
    heartbeatIntervalMs: 60_000,
  });

  const promise = client.startChapter(
    {
      chapterId: 'ch_err',
      seriesId: 'series_err',
      targetLang: 'English',
      sourceLang: 'Japanese',
      modelTier: 'deepseek-flash',
      totalPages: 1,
      token: 'tok',
      pageLoader: async () => new Uint8Array([1]),
    },
    { onPageDone: () => {} },
  );

  await Promise.resolve();
  sockets[0].open();
  sockets[0].receiveText({ type: 'error', error: 'Insufficient credits' });

  await assert.rejects(promise, /Insufficient credits/);
});
