import { base64ToBytes, getExtApi, sniffImageMimeType } from '../core/browser.ts';
import { resolveRefererForImage } from '../core/referer.ts';

const STATIC_DNR_RULES: ReadonlyArray<{
  id: number;
  urlFilter: string;
  referer: string;
}> = [
  { id: 1001, urlFilter: '||pximg.net^', referer: 'https://www.pixiv.net/' },
  { id: 1002, urlFilter: '||dokiraw.', referer: 'https://dokiraw.team/' },
  { id: 1003, urlFilter: '||nhentai.net^', referer: 'https://nhentai.net/' },
  { id: 1004, urlFilter: '||gold-usergeneratedcontent.net^', referer: 'https://hitomi.la/' },
  { id: 1005, urlFilter: '||hath.network^', referer: 'https://e-hentai.org/' },
  { id: 1006, urlFilter: '||webtoon-phinf.pstatic.net^', referer: 'https://www.webtoons.com/' },
  { id: 1007, urlFilter: '||mangadex.network^', referer: 'https://mangadex.org/' },
  { id: 1008, urlFilter: '||mkklcdnv.', referer: 'https://manganato.com/' },
  { id: 1009, urlFilter: '||imhentai.', referer: 'https://imhentai.xxx/' },
  { id: 1010, urlFilter: '||hentaifox.', referer: 'https://hentaifox.com/' },
];

let nextDynamicRuleId = 2000;

export async function installBaselineRefererRules(): Promise<void> {
  const api = getExtApi();
  if (!api?.declarativeNetRequest?.updateSessionRules) return;

  try {
    const removeRuleIds = STATIC_DNR_RULES.map((r) => r.id);
    const addRules = STATIC_DNR_RULES.map((r) => ({
      id: r.id,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          {
            header: 'Referer',
            operation: 'set',
            value: r.referer,
          },
        ],
      },
      condition: {
        urlFilter: r.urlFilter,
        resourceTypes: ['xmlhttprequest', 'image', 'other'],
      },
    }));
    await api.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
  } catch {
    // Some mobile or older browser builds restrict certain DNR options; continue gracefully.
  }
}

async function withTemporaryRefererRule<T>(
  imageUrl: string,
  referer: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const api = getExtApi();
  if (!referer || !api?.declarativeNetRequest?.updateSessionRules) {
    return fn();
  }
  let host: string;
  try {
    const parsed = new URL(imageUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fn();
    }
    host = parsed.hostname;
  } catch {
    return fn();
  }

  // Skip if covered by a baseline rule
  const alreadyCovered = STATIC_DNR_RULES.some((r) => {
    const fragment = r.urlFilter.replace(/^\|\|/, '').replace(/\^$/, '');
    return host.includes(fragment);
  });
  if (alreadyCovered) {
    return fn();
  }

  const ruleId = nextDynamicRuleId++;
  if (nextDynamicRuleId > 9999) nextDynamicRuleId = 2000;

  let installed = false;
  try {
    await api.declarativeNetRequest.updateSessionRules({
      addRules: [
        {
          id: ruleId,
          priority: 2,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Referer', operation: 'set', value: referer },
            ],
          },
          condition: {
            urlFilter: `||${host}^`,
            resourceTypes: ['xmlhttprequest', 'image', 'other'],
          },
        },
      ],
    });
    installed = true;
  } catch {
    // Ignore and attempt fetch directly.
  }

  try {
    return await fn();
  } finally {
    if (installed) {
      try {
        await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

export async function fetchImageBytesInBackground(
  url: string,
  pageUrl?: string,
  explicitReferer?: string,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (url.startsWith('data:')) {
    const match = /^data:([^;,]+)?/i.exec(url);
    const bytes = base64ToBytes(url);
    const mimeType = match?.[1] || sniffImageMimeType(bytes, 'image/jpeg');
    return { bytes, mimeType };
  }

  if (url.startsWith('blob:')) {
    throw new Error('Blob URLs must be exported from the page context.');
  }

  const referer = explicitReferer ?? resolveRefererForImage(url, pageUrl);

  return withTemporaryRefererRule(url, referer, async () => {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'force-cache',
    });
    if (!resp.ok) {
      throw new Error(`Image fetch failed (HTTP ${resp.status}) for ${url}`);
    }
    const contentType = resp.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    const buffer = await resp.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length === 0) {
      throw new Error(`Downloaded image is empty: ${url}`);
    }
    const mimeType = contentType.startsWith('image/')
      ? contentType
      : sniffImageMimeType(bytes, 'image/jpeg');
    return { bytes, mimeType };
  });
}
