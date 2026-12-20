# AGENTS.md

Guidance for agents and contributors working in this repository.

## Project overview

Hayai Manga Translator Browser Extension — a cross-browser Manifest V3
extension for **Chromium** (Chrome, Edge, Brave, Opera, Kiwi) and **Firefox**
(Desktop and **Firefox Mobile / Android**) that integrates seamlessly with the
Hayai Manga Translator backend (`https://hayai-mtl.app`).

The extension shares the exact backend API, Firebase project, model catalog,
running glossary, and windowed `/ws/translate` WebSocket protocol with the
companion Flutter app (`../hayai_manga_translator`):

- **Shared core (`src/core/`)** — constants, models, language map, Firebase
  REST auth client, storage helpers, `MangaTranslationClient` WebSocket client,
  and per-site referer resolution.
- **Background (`src/background/`)** — cross-origin image fetching (bypassing
  CORS/hotlink protection), `declarativeNetRequest` session rules for Referer
  headers (Pixiv, Dokiraw, NHentai, generic origins), active translation job
  orchestration, context menus, and popup/content messaging.
- **Content script (`src/content/`)** — universal manga page detector (`<img>`,
  lazy-load `data-*` attributes, `<picture>`, `<canvas>`, CSS
  `background-image`), `MutationObserver` for infinite scroll / SPA readers,
  in-place non-destructive overlay replacement with Original ↔ Translated
  toggle, and a touch-friendly floating quick-action bar / mobile drawer.
- **Popup (`src/popup/`) & Options (`src/options/`)** — auth (email/password
  and guest), credit balance (`/gettokens`), model picker with NSFW upstream
  warnings, source/target language pickers, per-site auto-detect toggle, and
  running glossary management.

## Common commands

```sh
npm test          # node --test tests/*.test.ts
npm run typecheck # tsc --noEmit
npm run build     # node scripts/build.mjs (outputs dist/chromium and dist/firefox)
npm run pack      # builds and packages zip/xpi archives in dist/
```

## Repository conventions

- Keep **zero runtime npm dependencies**. Use standard Web APIs and the shared
  `src/core/browser.ts` compatibility shim (`globalThis.browser ?? globalThis.chrome`)
  so the same code runs on Chromium MV3 service workers and Firefox Mobile
  background scripts.
- All site-specific logic must be minimal and additive; default behavior must
  work generically on any manga, comic, gallery, or NSFW site without domain
  blocklists.
- Never assume hover-only UI. Every control injected into web pages must work
  with touch on Firefox Mobile and respect safe-area insets.
- Never commit secrets, service-account JSON, private keys, or real user
  tokens. Client-side Firebase web API keys are intentionally tracked (same as
  `../hayai_manga_translator/lib/firebase_options.dart`).
- Generated outputs (`dist/`, `node_modules/`) are ignored.

## Tests

- Prefer deterministic synchronization over fixed `setTimeout` sleeps. Use
  mocked WebSockets, mocked `fetch`, and in-memory storage fakes.
- Keep assertions on protocol behavior/contracts rather than exact marketing
  copy.
- Run `npm test`, `npm run typecheck`, and `npm run build` before finishing
  changes.
