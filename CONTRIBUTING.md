# Contributing

Thank you for contributing to the Hayai Manga Translator Browser Extension!

## Local setup

Requires Node.js 22+ and `zip` (for `--pack`).

```sh
npm install
npm test          # runs unit tests via node --test
npm run typecheck # runs tsc --noEmit
npm run build     # outputs dist/chromium and dist/firefox
npm run pack      # outputs dist/*.zip and dist/*.xpi
```

## Guidelines

- **Keep zero runtime npm dependencies.** Development tools (`typescript`, `esbuild`) stay in `devDependencies`.
- **Cross-browser compatibility:** Keep shared code working on both Chromium MV3 service workers and Firefox Desktop / Firefox Mobile (`background.scripts`) using `src/core/browser.ts`.
- **Touch-friendly UI:** Every control injected into web pages must work on touchscreens (Firefox Mobile) without relying on hover states.
- **Generic site support:** Prefer improving generic detection (`src/content/detector.ts`) and Referer resolution (`src/core/referer.ts`) over site-specific hacks.
- **Deterministic tests:** Avoid fixed `setTimeout` sleeps in tests; use fakes for `fetch`, `WebSocket`, and storage.
- **Secrets:** Never commit API secrets, service-account JSON files, private keys, or real user tokens. The client-side Firebase web config in `src/core/constants.ts` is intentionally public.

## Before opening a PR

1. Run `npm test`, `npm run typecheck`, and `npm run build`.
2. If you changed content scripts, overlays, or manifests, verify both `dist/chromium/` and `dist/firefox/`.
3. Keep PR descriptions concise and explain what you tested.
