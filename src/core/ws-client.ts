import { WS_TRANSLATE_URL } from './constants.ts';

export type WebSocketLike = {
  binaryType: string;
  readonly readyState: number;
  readonly bufferedAmount: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string | Uint8Array | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
};

export interface ChapterInitOptions {
  chapterId: string;
  seriesId: string;
  targetLang: string;
  sourceLang: string;
  modelTier: string;
  totalPages: number;
  pageLoader: (pageIndex: number) => Promise<Uint8Array>;
  pageIndices?: number[];
  token: string;
  tokenProvider?: () => Promise<string | null>;
  glossary?: Record<string, string>;
}

export interface TranslationClientCallbacks {
  onPageDone: (pageIndex: number, imageBytes: Uint8Array) => void;
  onProgress?: (status: string, progressFraction: number, completed: number, total: number) => void;
  onGlossaryUpdate?: (entries: Record<string, string>) => void;
}

export interface TranslationClientDeps {
  wsUrl?: string;
  wsFactory?: (url: string) => WebSocketLike;
  reconnectBaseDelayMs?: number;
  maxReconnectAttempts?: number;
  heartbeatIntervalMs?: number;
  trailingCompletionMs?: number;
  maxInFlightPages?: number;
}

const WS_OPEN = 1;
const WS_CLOSING = 2;
const WS_CLOSED = 3;

/**
 * Windowed WebSocket translation client matching `lib/manga_translation_client.dart`.
 *
 * Frame sequence per page (credit-gated):
 *   client -> server: text `{"type":"page","index":i,"bytes_len":n,"total_pages":t,"is_last":b}`
 *   client -> server: binary raw image bytes
 *   server -> client: text `{"type":"page_done","index":i}`
 *   server -> client: binary rendered WebP/image bytes
 */
export class MangaTranslationClient {
  private readonly wsUrl: string;
  private readonly wsFactory: (url: string) => WebSocketLike;
  private readonly reconnectBaseDelayMs: number;
  private readonly maxReconnectAttempts: number;
  private readonly heartbeatIntervalMs: number;
  private readonly trailingCompletionMs: number;
  private readonly maxInFlightPages: number | null;

  private socket: WebSocketLike | null = null;
  private options: ChapterInitOptions | null = null;
  private targetIndices: number[] = [];
  private callbacks: TranslationClientCallbacks | null = null;

  private credits = 0;
  private pendingBinaries: number[] = [];
  private completedPages = new Set<number>();
  private sendQueue: number[] = [];
  private inFlightPages = new Set<number>();
  private sessionTotalPages = 0;

  private closed = false;
  private cancelled = false;
  private isDispatching = false;
  private doneSent = false;
  private reconnectAttempt = 0;
  private generation = 0;
  private lastDisconnectReason: string | null = null;

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private completionTimer: ReturnType<typeof setTimeout> | null = null;

  private resolveDone: (() => void) | null = null;
  private rejectDone: ((err: Error) => void) | null = null;
  private doneSettled = false;

  constructor(deps: TranslationClientDeps = {}) {
    this.wsUrl = deps.wsUrl ?? WS_TRANSLATE_URL;
    this.wsFactory =
      deps.wsFactory ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
    this.reconnectBaseDelayMs = deps.reconnectBaseDelayMs ?? 1000;
    this.maxReconnectAttempts = deps.maxReconnectAttempts ?? 5;
    this.heartbeatIntervalMs = deps.heartbeatIntervalMs ?? 25_000;
    this.trailingCompletionMs = deps.trailingCompletionMs ?? 5000;
    this.maxInFlightPages = deps.maxInFlightPages ?? 6;
  }

  startChapter(
    options: ChapterInitOptions,
    callbacks: TranslationClientCallbacks,
  ): Promise<void> {
    this.options = options;
    this.callbacks = callbacks;
    this.targetIndices =
      options.pageIndices && options.pageIndices.length > 0
        ? [...options.pageIndices]
        : Array.from({ length: options.totalPages }, (_, i) => i);

    this.credits = 0;
    this.pendingBinaries = [];
    this.completedPages.clear();
    this.sendQueue = [];
    this.inFlightPages.clear();
    this.sessionTotalPages = 0;
    this.closed = false;
    this.cancelled = false;
    this.isDispatching = false;
    this.doneSent = false;
    this.reconnectAttempt = 0;
    this.generation = 0;
    this.lastDisconnectReason = null;
    this.doneSettled = false;
    this.clearTimers();

    if (this.targetIndices.length === 0) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      this.resolveDone = resolve;
      this.rejectDone = reject;
      void this.connect();
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.generation++;
    this.clearTimers();
    const sock = this.socket;
    this.socket = null;
    if (sock && sock.readyState === WS_OPEN) {
      try {
        sock.send(JSON.stringify({ type: 'cancel' }));
      } catch {
        // ignore
      }
    }
    this.settleError(new Error('Translation cancelled'));
    this.closed = true;
    if (sock) {
      try {
        sock.close(1000, 'cancelled');
      } catch {
        // ignore
      }
    }
  }

  close(): void {
    this.closed = true;
    this.generation++;
    this.clearTimers();
    const sock = this.socket;
    this.socket = null;
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close(1000, 'done');
      } catch {
        // ignore
      }
    }
  }

  private get canSendMoreInFlight(): boolean {
    return this.maxInFlightPages === null || this.inFlightPages.size < this.maxInFlightPages;
  }

  private get progressFraction(): number {
    return this.targetIndices.length === 0
      ? 1
      : this.completedPages.size / this.targetIndices.length;
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.completionTimer !== null) {
      clearTimeout(this.completionTimer);
      this.completionTimer = null;
    }
  }

  private settleSuccess(): void {
    if (this.doneSettled) return;
    this.doneSettled = true;
    this.resolveDone?.();
  }

  private settleError(err: Error): void {
    if (this.doneSettled) return;
    this.doneSettled = true;
    this.rejectDone?.(err);
  }

  private async connect(): Promise<void> {
    if (this.closed || this.cancelled || !this.options) return;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const generation = ++this.generation;
    const prev = this.socket;
    this.socket = null;
    if (prev) {
      prev.onopen = null;
      prev.onmessage = null;
      prev.onerror = null;
      prev.onclose = null;
      try {
        prev.close();
      } catch {
        // ignore
      }
    }

    let resolvedToken = this.options.token;
    if (this.options.tokenProvider) {
      try {
        const fresh = await this.options.tokenProvider();
        if (fresh && fresh.length > 0) {
          resolvedToken = fresh;
        }
      } catch {
        // Continue with previous token if refresh fails transiently.
      }
    }

    if (generation !== this.generation || this.closed || this.cancelled) return;

    this.credits = 0;
    this.pendingBinaries = [];
    this.inFlightPages.clear();
    this.doneSent = false;
    this.isDispatching = false;
    this.sendQueue = this.targetIndices.filter((i) => !this.completedPages.has(i));
    this.sessionTotalPages = this.sendQueue.length;

    if (this.sendQueue.length === 0) {
      this.finish();
      return;
    }

    let sock: WebSocketLike;
    try {
      sock = this.wsFactory(this.wsUrl);
      sock.binaryType = 'arraybuffer';
    } catch (err) {
      this.lastDisconnectReason = err instanceof Error ? err.message : String(err);
      this.scheduleReconnect();
      return;
    }

    this.socket = sock;

    sock.onopen = () => {
      if (generation !== this.generation || this.closed || this.cancelled || !this.options) return;
      const handshake = {
        type: 'hello',
        token: resolvedToken,
        target_lang: this.options.targetLang,
        source_lang: this.options.sourceLang,
        model_tier: this.options.modelTier,
        series_hint: this.options.seriesId,
        glossary: this.options.glossary ?? {},
        total_pages: this.sessionTotalPages,
      };
      try {
        sock.send(JSON.stringify(handshake));
      } catch (err) {
        this.handleDisconnect(generation, err instanceof Error ? err.message : String(err));
        return;
      }
      this.startHeartbeat(generation);
    };

    sock.onmessage = (ev) => {
      if (generation !== this.generation || this.closed || this.cancelled) return;
      void this.onMessage(ev.data);
    };

    sock.onerror = () => {
      if (generation !== this.generation || this.closed || this.cancelled) return;
      this.handleDisconnect(generation, 'socket error');
    };

    sock.onclose = (ev) => {
      if (generation !== this.generation || this.closed || this.cancelled) return;
      const parts: string[] = [];
      if (typeof ev.code === 'number') parts.push(`code=${ev.code}`);
      if (ev.reason) parts.push(`reason=${ev.reason}`);
      this.handleDisconnect(generation, parts.join(', '));
    };
  }

  private startHeartbeat(generation: number): void {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.closed || this.cancelled || generation !== this.generation) return;
      const sock = this.socket;
      if (!sock || sock.readyState !== WS_OPEN) return;
      if (this.isDispatching || sock.bufferedAmount > 0) return;
      try {
        sock.send(JSON.stringify({ type: 'ping' }));
      } catch {
        this.handleDisconnect(generation, 'heartbeat send failed');
      }
    }, this.heartbeatIntervalMs);
  }

  private handleDisconnect(generation: number, detail = ''): void {
    if (this.closed || this.cancelled || generation !== this.generation) return;
    this.generation++;
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.credits = 0;
    this.pendingBinaries = [];
    this.inFlightPages.clear();

    const sock = this.socket;
    this.socket = null;
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close();
      } catch {
        // ignore
      }
    }

    if (detail) this.lastDisconnectReason = detail;

    if (this.completedPages.size >= this.targetIndices.length) {
      this.awaitTrailingFrames();
      return;
    }

    this.callbacks?.onProgress?.(
      'Connection lost — reconnecting…',
      this.progressFraction,
      this.completedPages.size,
      this.targetIndices.length,
    );
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.closed || this.cancelled) return;
    if (this.reconnectAttempt >= this.maxReconnectAttempts) {
      const suffix = this.lastDisconnectReason ? ` (${this.lastDisconnectReason})` : '';
      this.settleError(new Error(`WebSocket connection lost and could not be restored${suffix}`));
      this.close();
      return;
    }
    const exponent = Math.min(this.reconnectAttempt, 5);
    this.reconnectAttempt++;
    const delayMs = Math.min(this.reconnectBaseDelayMs * (1 << exponent), 30_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
  }

  private async onMessage(data: unknown): Promise<void> {
    if (typeof data === 'string') {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return;
      }
      this.handleTextMessage(msg);
      return;
    }

    if (data instanceof ArrayBuffer) {
      this.handleBinaryMessage(new Uint8Array(data));
      return;
    }
    if (data instanceof Uint8Array) {
      this.handleBinaryMessage(data);
      return;
    }
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      const buf = await data.arrayBuffer();
      if (this.closed || this.cancelled) return;
      this.handleBinaryMessage(new Uint8Array(buf));
    }
  }

  private handleTextMessage(msg: Record<string, unknown>): void {
    const total = this.targetIndices.length;
    switch (msg.type) {
      case 'credit': {
        const granted = typeof msg.credits === 'number' ? Math.trunc(msg.credits) : 0;
        this.credits += granted;
        void this.dispatchAvailablePages();
        break;
      }
      case 'page_done': {
        if (typeof msg.index === 'number') {
          this.pendingBinaries.push(Math.trunc(msg.index));
        }
        break;
      }
      case 'glossary_update': {
        if (msg.entries && typeof msg.entries === 'object' && this.callbacks?.onGlossaryUpdate) {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(msg.entries as Record<string, unknown>)) {
            if (typeof v === 'string') out[k] = v;
          }
          this.callbacks.onGlossaryUpdate(out);
        }
        break;
      }
      case 'window_done': {
        const rawPages = msg.pages;
        if (Array.isArray(rawPages)) {
          for (const p of rawPages) {
            if (typeof p === 'number') this.inFlightPages.delete(Math.trunc(p));
          }
        }
        const win = msg.window ?? '';
        this.callbacks?.onProgress?.(
          `Window ${String(win)} finished (${this.completedPages.size}/${total} pages)`,
          this.progressFraction,
          this.completedPages.size,
          total,
        );
        if (this.completedPages.size >= total) {
          this.finish();
        } else if (this.credits > 0 && this.sendQueue.length > 0 && this.canSendMoreInFlight) {
          void this.dispatchAvailablePages();
        }
        break;
      }
      case 'chapter_done': {
        if (this.completedPages.size >= total) {
          this.finish();
        }
        break;
      }
      case 'error': {
        const errMsg = typeof msg.error === 'string' ? msg.error : 'Unknown server error';
        this.settleError(new Error(errMsg));
        this.close();
        break;
      }
      default:
        break;
    }
  }

  private handleBinaryMessage(bytes: Uint8Array): void {
    if (this.pendingBinaries.length === 0) return;
    const pageIndex = this.pendingBinaries.shift()!;
    this.inFlightPages.delete(pageIndex);
    if (this.completedPages.has(pageIndex)) return;

    this.reconnectAttempt = 0;
    this.completedPages.add(pageIndex);
    this.callbacks?.onPageDone(pageIndex, bytes);
    const total = this.targetIndices.length;
    this.callbacks?.onProgress?.(
      `Translated ${this.completedPages.size}/${total} pages`,
      this.progressFraction,
      this.completedPages.size,
      total,
    );

    if (this.completedPages.size >= total) {
      this.awaitTrailingFrames();
    } else if (this.credits > 0 && this.sendQueue.length > 0 && this.canSendMoreInFlight) {
      void this.dispatchAvailablePages();
    }
  }

  private awaitTrailingFrames(): void {
    if (this.completionTimer !== null) return;
    this.completionTimer = setTimeout(() => this.finish(), this.trailingCompletionMs);
  }

  private finish(): void {
    this.clearTimers();
    this.close();
    this.settleSuccess();
  }

  private async dispatchAvailablePages(): Promise<void> {
    if (this.isDispatching) return;
    this.isDispatching = true;
    const activeGen = this.generation;

    try {
      while (this.credits > 0 && this.sendQueue.length > 0 && this.canSendMoreInFlight) {
        const sock = this.socket;
        const options = this.options;
        if (
          !sock ||
          !options ||
          this.closed ||
          this.cancelled ||
          activeGen !== this.generation ||
          sock.readyState === WS_CLOSING ||
          sock.readyState === WS_CLOSED
        ) {
          return;
        }

        const pageIndex = this.sendQueue.shift()!;
        const isLast = this.sendQueue.length === 0;
        this.credits--;

        let pageBytes: Uint8Array;
        try {
          pageBytes = await options.pageLoader(pageIndex);
        } catch (err) {
          this.credits++;
          const msg = err instanceof Error ? err.message : String(err);
          this.settleError(new Error(`Failed to read page ${pageIndex + 1}: ${msg}`));
          this.close();
          return;
        }

        if (
          this.closed ||
          this.cancelled ||
          this.socket !== sock ||
          activeGen !== this.generation ||
          sock.readyState !== WS_OPEN
        ) {
          this.credits++;
          this.sendQueue.unshift(pageIndex);
          return;
        }

        this.inFlightPages.add(pageIndex);
        try {
          sock.send(
            JSON.stringify({
              type: 'page',
              index: pageIndex,
              bytes_len: pageBytes.length,
              total_pages: this.sessionTotalPages,
              is_last: isLast,
            }),
          );
          sock.send(pageBytes);
        } catch {
          this.credits++;
          this.inFlightPages.delete(pageIndex);
          this.sendQueue.unshift(pageIndex);
          this.handleDisconnect(activeGen, 'page send failed');
          return;
        }
      }

      if (
        this.sendQueue.length === 0 &&
        !this.doneSent &&
        this.socket &&
        this.socket.readyState === WS_OPEN &&
        !this.closed &&
        !this.cancelled &&
        activeGen === this.generation
      ) {
        this.doneSent = true;
        try {
          this.socket.send(JSON.stringify({ type: 'done' }));
        } catch {
          this.handleDisconnect(activeGen, 'done send failed');
        }
      }
    } finally {
      this.isDispatching = false;
    }
  }
}
