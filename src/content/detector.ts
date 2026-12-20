/**
 * Universal manga/comic/doujinshi image detector.
 * Works across standard <img> readers, lazy-loaded sites (data-src, data-original, etc.),
 * <picture> elements, <canvas>-rendered readers, and CSS background-image readers.
 */

export interface DetectedElement {
  id: string;
  kind: 'img' | 'canvas' | 'bg';
  element: HTMLElement;
  src: string;
  width: number;
  height: number;
  top: number;
  left: number;
  index: number;
}

const LAZY_ATTRS = [
  'data-original',
  'data-lazy-src',
  'data-src',
  'data-actualsrc',
  'data-cfsrc',
  'data-echo',
  'data-url',
  'data-image',
  'data-hi-res-src',
  'data-full-src',
  'data-zoom-src',
];

const IGNORE_URL_RE =
  /(^|[/._-])(logo|icon|favicon|avatar|emoji|badge|button|spinner|loading|placeholder|banner-ad|doubleclick|googlesyndication|adserver|analytics|pixel|tracker|spacer|blank\.gif|1x1)([/._-]|$)/i;

const DATA_IMAGE_PLACEHOLDER_RE = /^data:image\/(gif|svg\+xml);base64,/i;

export function pickBestSrcFromSrcset(srcset: string): string | null {
  if (!srcset || !srcset.trim()) return null;
  const candidates = srcset
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((entry) => {
      const tokens = entry.split(/\s+/);
      const url = tokens[0];
      const desc = tokens[1] ?? '';
      let score = 1;
      if (desc.endsWith('w')) {
        score = Number.parseFloat(desc.slice(0, -1)) || 1;
      } else if (desc.endsWith('x')) {
        score = (Number.parseFloat(desc.slice(0, -1)) || 1) * 1000;
      }
      return { url, score };
    })
    .filter((c) => Boolean(c.url));

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

function resolveAbsoluteUrl(raw: string, baseHref: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
  try {
    return new URL(trimmed, baseHref).href;
  } catch {
    return trimmed;
  }
}

export function extractBestImageUrl(img: HTMLImageElement, baseHref = location.href): string {
  // Prefer explicit lazy high-res attributes when present
  for (const attr of LAZY_ATTRS) {
    const val = img.getAttribute(attr);
    if (val && val.trim() && !DATA_IMAGE_PLACEHOLDER_RE.test(val.trim())) {
      return resolveAbsoluteUrl(val, baseHref);
    }
  }

  // Check <picture><source srcset>
  const parent = img.parentElement;
  if (parent && parent.tagName === 'PICTURE') {
    const sources = Array.from(parent.querySelectorAll('source'));
    for (const source of sources) {
      const best = pickBestSrcFromSrcset(source.getAttribute('srcset') ?? '');
      if (best && !DATA_IMAGE_PLACEHOLDER_RE.test(best)) {
        return resolveAbsoluteUrl(best, baseHref);
      }
    }
  }

  const srcsetBest = pickBestSrcFromSrcset(img.getAttribute('srcset') ?? '');
  if (srcsetBest && !DATA_IMAGE_PLACEHOLDER_RE.test(srcsetBest)) {
    return resolveAbsoluteUrl(srcsetBest, baseHref);
  }

  const current = img.currentSrc || img.getAttribute('src') || '';
  if (current && !DATA_IMAGE_PLACEHOLDER_RE.test(current)) {
    return resolveAbsoluteUrl(current, baseHref);
  }

  return '';
}

function extractBackgroundImageUrl(el: HTMLElement, baseHref = location.href): string | null {
  const inline = el.style?.backgroundImage;
  const raw = inline && inline !== 'none' ? inline : getComputedStyle(el).backgroundImage;
  if (!raw || raw === 'none') return null;
  const match = /url\((['"]?)(.*?)\1\)/i.exec(raw);
  if (!match?.[2]) return null;
  const url = match[2].trim();
  if (!url || DATA_IMAGE_PLACEHOLDER_RE.test(url)) return null;
  return resolveAbsoluteUrl(url, baseHref);
}

function isLikelyUiOrAdImage(url: string, el: HTMLElement): boolean {
  if (!url) return true;
  if (url.startsWith('chrome-extension:') || url.startsWith('moz-extension:')) return true;
  if (url.includes('hayai-mtl.app')) return true;
  if (DATA_IMAGE_PLACEHOLDER_RE.test(url)) return true;
  if (IGNORE_URL_RE.test(url)) return true;

  const alt = (el.getAttribute('alt') ?? '').toLowerCase();
  const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
  if (/\b(avatar|emoji|favicon|icon|site-logo)\b/.test(cls) || /\b(logo|avatar)\b/.test(alt)) {
    return true;
  }
  return false;
}

function isElementVisible(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  return true;
}

function effectiveSize(el: HTMLElement): { width: number; height: number } {
  const rect = el.getBoundingClientRect();
  let width = rect.width;
  let height = rect.height;

  if (el instanceof HTMLImageElement) {
    width = Math.max(width, el.naturalWidth || 0);
    height = Math.max(height, el.naturalHeight || 0);
  } else if (el instanceof HTMLCanvasElement) {
    width = Math.max(width, el.width || 0);
    height = Math.max(height, el.height || 0);
  }
  return { width, height };
}

function hasReasonableAspectRatio(width: number, height: number): boolean {
  if (width <= 0 || height <= 0) return false;
  const ratio = width / height;
  // Filter extreme thin divider lines/banners while allowing tall webtoon strips!
  return ratio <= 4.5 && ratio >= 0.04;
}

let idCounter = 1;
const elementIdMap = new WeakMap<HTMLElement, string>();

export function getOrAssignElementId(el: HTMLElement): string {
  const existing = elementIdMap.get(el);
  if (existing) return existing;
  const attr = el.getAttribute('data-hayai-id');
  if (attr) {
    elementIdMap.set(el, attr);
    return attr;
  }
  const id = `hayai_el_${idCounter++}`;
  elementIdMap.set(el, id);
  el.setAttribute('data-hayai-id', id);
  return id;
}

export function findElementById(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-hayai-id="${CSS.escape(id)}"]`);
}

export function detectMangaElements(options: {
  minDimension?: number;
  root?: ParentNode;
} = {}): DetectedElement[] {
  const minDim = options.minDimension ?? 260;
  const root = options.root ?? document;
  const seenUrls = new Set<string>();
  const results: Omit<DetectedElement, 'index'>[] = [];
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const scrollX = window.scrollX || document.documentElement.scrollLeft || 0;

  // 1. Scan <img> elements (including lazy-loaded)
  const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img'));
  for (const img of imgs) {
    if (img.hasAttribute('data-hayai-overlay')) continue;
    if (!isElementVisible(img)) continue;

    const src = img.getAttribute('data-hayai-orig-src') || extractBestImageUrl(img);
    if (!src || isLikelyUiOrAdImage(src, img)) continue;

    const { width, height } = effectiveSize(img);
    const isLazy =
      !img.complete &&
      LAZY_ATTRS.some((attr) => Boolean(img.getAttribute(attr)?.trim()));
    if (!isLazy) {
      if (Math.max(width, height) < minDim) continue;
      if (Math.min(width, height) < Math.min(120, minDim * 0.45)) continue;
      if (!hasReasonableAspectRatio(width, height)) continue;
    }

    if (seenUrls.has(src)) continue;
    seenUrls.add(src);

    const rect = img.getBoundingClientRect();
    results.push({
      id: getOrAssignElementId(img),
      kind: 'img',
      element: img,
      src,
      width: Math.round(width),
      height: Math.round(height),
      top: Math.round(rect.top + scrollY),
      left: Math.round(rect.left + scrollX),
    });
  }

  // 2. Scan large <canvas> elements (used by DRM/scrambled comic readers)
  const canvases = Array.from(root.querySelectorAll<HTMLCanvasElement>('canvas'));
  for (const canvas of canvases) {
    if (!isElementVisible(canvas)) continue;
    const { width, height } = effectiveSize(canvas);
    if (Math.max(width, height) < minDim) continue;
    if (Math.min(width, height) < Math.min(160, minDim * 0.5)) continue;
    if (!hasReasonableAspectRatio(width, height)) continue;

    const rect = canvas.getBoundingClientRect();
    const id = getOrAssignElementId(canvas);
    results.push({
      id,
      kind: 'canvas',
      element: canvas,
      src: `canvas://${id}`,
      width: Math.round(width),
      height: Math.round(height),
      top: Math.round(rect.top + scrollY),
      left: Math.round(rect.left + scrollX),
    });
  }

  // 3. Scan large CSS background-image elements only if few <img>/<canvas> found
  if (results.length < 3) {
    const candidates = Array.from(
      root.querySelectorAll<HTMLElement>('div[style*="background"], section[style*="background"], figure[style*="background"], a[style*="background"]'),
    );
    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      const { width, height } = effectiveSize(el);
      if (Math.max(width, height) < minDim) continue;
      if (Math.min(width, height) < Math.min(160, minDim * 0.5)) continue;
      if (!hasReasonableAspectRatio(width, height)) continue;

      const bgUrl = extractBackgroundImageUrl(el);
      if (!bgUrl || isLikelyUiOrAdImage(bgUrl, el)) continue;
      if (seenUrls.has(bgUrl)) continue;
      seenUrls.add(bgUrl);

      const rect = el.getBoundingClientRect();
      results.push({
        id: getOrAssignElementId(el),
        kind: 'bg',
        element: el,
        src: bgUrl,
        width: Math.round(width),
        height: Math.round(height),
        top: Math.round(rect.top + scrollY),
        left: Math.round(rect.left + scrollX),
      });
    }
  }

  // Sort naturally in reading order (top-to-bottom, then left-to-right)
  results.sort((a, b) => {
    const rowDiff = a.top - b.top;
    if (Math.abs(rowDiff) > 40) return rowDiff;
    return a.left - b.left;
  });

  return results.map((item, index) => ({ ...item, index }));
}

export async function exportElementToBase64(
  el: HTMLElement,
  kind: 'img' | 'canvas' | 'bg',
  maxDim = 2048,
  quality = 0.9,
): Promise<{ dataBase64: string; mimeType: string }> {
  if (kind === 'canvas' && el instanceof HTMLCanvasElement) {
    const dataUrl = exportCanvasScaled(el, maxDim, quality);
    return splitDataUrl(dataUrl);
  }

  if (kind === 'img' && el instanceof HTMLImageElement) {
    if (!el.complete) {
      await new Promise<void>((resolve, reject) => {
        const onLoad = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error('Image failed to load in page context.'));
        };
        const cleanup = () => {
          el.removeEventListener('load', onLoad);
          el.removeEventListener('error', onErr);
        };
        el.addEventListener('load', onLoad, { once: true });
        el.addEventListener('error', onErr, { once: true });
      });
    }

    const src = el.currentSrc || el.src;
    if (src.startsWith('blob:')) {
      const resp = await fetch(src);
      const blob = await resp.blob();
      const dataUrl = await blobToDataUrl(blob);
      return splitDataUrl(dataUrl);
    }

    const canvas = document.createElement('canvas');
    const w = el.naturalWidth || el.width;
    const h = el.naturalHeight || el.height;
    if (w <= 0 || h <= 0) {
      throw new Error('Image has zero dimensions.');
    }
    const scale = Math.min(1, maxDim / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return splitDataUrl(dataUrl);
  }

  throw new Error('Cannot export background-image element directly from page context.');
}

function exportCanvasScaled(source: HTMLCanvasElement, maxDim: number, quality: number): string {
  const w = source.width;
  const h = source.height;
  if (w <= 0 || h <= 0) throw new Error('Canvas has zero dimensions.');
  const scale = Math.min(1, maxDim / Math.max(w, h));
  if (scale >= 1) {
    return source.toDataURL('image/jpeg', quality);
  }
  const tmp = document.createElement('canvas');
  tmp.width = Math.max(1, Math.round(w * scale));
  tmp.height = Math.max(1, Math.round(h * scale));
  const ctx = tmp.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(source, 0, 0, tmp.width, tmp.height);
  return tmp.toDataURL('image/jpeg', quality);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read blob data.'));
    reader.readAsDataURL(blob);
  });
}

function splitDataUrl(dataUrl: string): { dataBase64: string; mimeType: string } {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return { dataBase64: dataUrl, mimeType: 'image/jpeg' };
  const header = dataUrl.slice(0, commaIdx);
  const match = /^data:([^;,]+)/i.exec(header);
  return {
    mimeType: match?.[1] || 'image/jpeg',
    dataBase64: dataUrl.slice(commaIdx + 1),
  };
}
