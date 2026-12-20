/**
 * Minimal cross-browser WebExtension API shim compatible with Chromium MV3
 * (`chrome.*`) and Firefox Desktop / Firefox Mobile (`browser.*`).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyExtApi = any;

export function getExtApi(): AnyExtApi {
  const g = globalThis as { browser?: AnyExtApi; chrome?: AnyExtApi };
  if (g.browser && g.browser.runtime) {
    return g.browser;
  }
  if (g.chrome && g.chrome.runtime) {
    return g.chrome;
  }
  return undefined;
}

export function isFirefox(): boolean {
  const g = globalThis as { browser?: AnyExtApi };
  return Boolean(g.browser?.runtime?.getBrowserInfo) || /Firefox/i.test(globalThis.navigator?.userAgent ?? '');
}

export function isMobileViewport(): boolean {
  const ua = globalThis.navigator?.userAgent ?? '';
  if (/Android|Mobile|iPhone|iPad|iPod|Fennec/i.test(ua)) return true;
  if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth <= 768) {
    return true;
  }
  return false;
}

/**
 * Call a WebExtension API that returns a Promise in Firefox / modern Chromium
 * or accepts a callback in older Chromium versions.
 */
export function sendRuntimeMessage<T = unknown>(message: unknown): Promise<T> {
  const api = getExtApi();
  if (!api?.runtime?.sendMessage) {
    return Promise.reject(new Error('Extension runtime messaging is unavailable.'));
  }
  try {
    const maybePromise = api.runtime.sendMessage(message);
    if (maybePromise && typeof maybePromise.then === 'function') {
      return maybePromise as Promise<T>;
    }
    return new Promise<T>((resolve, reject) => {
      const err = api.runtime.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      resolve(maybePromise as T);
    });
  } catch (err) {
    return Promise.reject(err);
  }
}

export function sendTabMessage<T = unknown>(tabId: number, message: unknown): Promise<T> {
  const api = getExtApi();
  if (!api?.tabs?.sendMessage) {
    return Promise.reject(new Error('Extension tabs messaging is unavailable.'));
  }
  try {
    const maybePromise = api.tabs.sendMessage(tabId, message);
    if (maybePromise && typeof maybePromise.then === 'function') {
      return maybePromise as Promise<T>;
    }
    return new Promise<T>((resolve, reject) => {
      const err = api.runtime.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      resolve(maybePromise as T);
    });
  } catch (err) {
    return Promise.reject(err);
  }
}

export async function getActiveTab(): Promise<{ id?: number; url?: string; title?: string } | null> {
  const api = getExtApi();
  if (!api?.tabs?.query) return null;
  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  return Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function sniffImageMimeType(bytes: Uint8Array, fallback = 'image/webp'): string {
  if (bytes.length >= 12) {
    // RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'image/gif';
  }
  return fallback;
}
