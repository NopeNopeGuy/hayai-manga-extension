# Security Policy

## Reporting a Vulnerability

If you discover a security or privacy vulnerability in the Hayai Manga Translator Browser Extension, please report it privately instead of opening a public issue:

- Email: `support@hayai-mtl.app`
- Or open a private GitHub Security Advisory on the repository.

Please include steps to reproduce, the browser version (Chromium / Firefox Desktop / Firefox Mobile), and any relevant screenshots or logs (redacting personal tokens or emails).

## Security & Privacy Notes

- The extension stores authentication tokens, preferences, and running glossaries locally in browser extension storage (`storage.local`).
- The Firebase web configuration in `src/core/constants.ts` is a public client identifier, not a secret.
- Translated images are streamed directly from `wss://hayai-mtl.app/ws/translate` and are never written to disk by the extension.
- The `hayai-auth-bridge.js` content script only runs on `https://hayai-mtl.app/*` and `https://www.hayai-mtl.app/*` to sync an existing signed-in web session.
