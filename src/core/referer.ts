/**
 * Generic Referer resolver for hotlink-protected manga, doujinshi, and artwork CDNs.
 * Falls back to the active page's origin so most sites work automatically without
 * hardcoding a site allowlist.
 */

const KNOWN_CDN_REFERERS: ReadonlyArray<[RegExp, string]> = [
  [/(^|\.)pximg\.net$/i, 'https://www.pixiv.net/'],
  [/(^|\.)pixiv\.net$/i, 'https://www.pixiv.net/'],
  [/(^|\.)dokiraw\./i, 'https://dokiraw.team/'],
  [/(^|\.)nhentai\.net$/i, 'https://nhentai.net/'],
  [/(^|\.)gold-usergeneratedcontent\.net$/i, 'https://hitomi.la/'],
  [/(^|\.)hitomi\.la$/i, 'https://hitomi.la/'],
  [/(^|\.)e-hentai\.org$/i, 'https://e-hentai.org/'],
  [/(^|\.)exhentai\.org$/i, 'https://exhentai.org/'],
  [/(^|\.)hath\.network$/i, 'https://e-hentai.org/'],
  [/(^|\.)mangadex\.(org|network)$/i, 'https://mangadex.org/'],
  [/(^|\.)pstatp\.com$/i, 'https://www.webtoons.com/'],
  [/(^|\.)webtoon-phinf\.pstatic\.net$/i, 'https://www.webtoons.com/'],
  [/(^|\.)kakaocdn\.net$/i, 'https://page.kakao.com/'],
  [/(^|\.)dm5\./i, 'https://www.dm5.com/'],
  [/(^|\.)mh160\./i, 'https://www.mh160.xyz/'],
  [/(^|\.)rawkuma\./i, 'https://rawkuma.net/'],
  [/(^|\.)weloma\./i, 'https://weloma.art/'],
  [/(^|\.)nicomanga\./i, 'https://nicomanga.com/'],
  [/(^|\.)manganato\.|mkklcdnv\./i, 'https://manganato.com/'],
  [/(^|\.)mangakakalot\./i, 'https://mangakakalot.com/'],
  [/(^|\.)mangapill\./i, 'https://mangapill.com/'],
  [/(^|\.)asuracomic\.|asurascans\./i, 'https://asuracomic.net/'],
  [/(^|\.)bato\.to|mbimg\./i, 'https://bato.to/'],
  [/(^|\.)imhentai\./i, 'https://imhentai.xxx/'],
  [/(^|\.)hentaifox\./i, 'https://hentaifox.com/'],
  [/(^|\.)pururin\./i, 'https://pururin.to/'],
  [/(^|\.)tsumino\./i, 'https://www.tsumino.com/'],
  [/(^|\.)asmhentai\./i, 'https://asmhentai.com/'],
  [/(^|\.)komikcast\./i, 'https://komikcast.bz/'],
  [/(^|\.)manhuagui\./i, 'https://www.manhuagui.com/'],
  [/(^|\.)picacomic\./i, 'https://www.picacomic.com/'],
];

export function resolveRefererForImage(imageUrl: string, pageUrl?: string): string | undefined {
  let host = '';
  try {
    host = new URL(imageUrl).hostname.toLowerCase();
  } catch {
    return safeOriginReferer(pageUrl);
  }

  for (const [pattern, referer] of KNOWN_CDN_REFERERS) {
    if (pattern.test(host)) {
      return referer;
    }
  }

  return safeOriginReferer(pageUrl) ?? safeOriginReferer(imageUrl);
}

function safeOriginReferer(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}/`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Derive a stable, human-readable glossary series ID from a page URL so terms
 * automatically persist across chapters of the same manga/gallery.
 */
export function deriveSeriesIdFromUrl(pageUrl: string, fallback = 'default'): string {
  try {
    const parsed = new URL(pageUrl);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    const parts = parsed.pathname
      .split('/')
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length === 0) return host || fallback;

    // Common URL shapes:
    // /g/652408/1/ -> nhentai.net:g:652408
    // /manga/one-piece/chapter-1 -> site:manga:one-piece
    // /title/uuid/chapter-1 -> site:title:uuid
    // /artworks/90773960 -> pixiv.net:artworks:90773960
    const keep = parts.slice(0, 2).filter((p) => !/^(chapter|ch|ep|page|p)[-_]?\d+$/i.test(p));
    const slug = (keep.length > 0 ? keep : [parts[0]])
      .join(':')
      .replace(/[^a-zA-Z0-9:_-]+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 64);
    return slug ? `${host}:${slug}` : host || fallback;
  } catch {
    return fallback;
  }
}
