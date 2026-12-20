# Hayai Manga Translator — Browser Extension

[![CI](https://github.com/NopeNopeGuy/hayai-manga-translator/actions/workflows/ci.yml/badge.svg)](https://github.com/NopeNopeGuy/hayai-manga-translator/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-indigo.svg)](LICENSE)

Cross-browser Manifest V3 extension for **Chromium** (Chrome, Edge, Brave, Opera, Vivaldi, Kiwi) and **Firefox** (Desktop & **Firefox Mobile / Android**).

Uses the [Hayai Manga Translator](https://hayai-mtl.app) backend, Firebase Auth, credit balance, model catalog, running glossaries, and windowed WebSocket streaming protocol (`/ws/translate`).

## Features

- **Universal page detection** — Works across standard `<img>` manga readers, lazy-loaded galleries (`data-src`, `data-original`, `data-lazy-src`, `srcset`, `<picture>`), `<canvas>`-rendered readers, and CSS `background-image` pages.
- **Seamless in-place translation** — Swaps translated pages directly in place (non-destructively) with one-tap **Original / Translated** toggling and progressive streaming.
- **Protected-CDN support** — Background image proxy with `declarativeNetRequest` `Referer` session rules for hotlink-protected CDNs (Pixiv `pximg.net`, MangaDex, Webtoons, Dokiraw, and generic page-origin fallback).
- **Auto-sign-in sync** — Automatically detects an existing signed-in session on `https://hayai-mtl.app` and syncs your account, credits, and running glossaries.
- **Touch-friendly mobile UI** — Shadow DOM floating pill and bottom-sheet drawer designed for Firefox Mobile and Android screens (safe-area aware, no hover-only controls).
- **Desktop context menus** — Right-click any image or page to translate or toggle Original / Translated.

---

## Installation

Grab the latest builds from [GitHub Releases](https://github.com/NopeNopeGuy/hayai-manga-translator/releases/latest) (or [hayai-mtl.app](https://hayai-mtl.app)).

### Chromium (Chrome, Edge, Brave, Opera, Vivaldi)

Chromium blocks one-click installation of `.zip` extensions outside the Chrome Web Store, so install it as an unpacked extension:

1. Download **`hayai-manga-extension-chromium.zip`** from the latest release.
2. **Extract (unzip)** the archive into a permanent folder (e.g. `hayai-manga-extension/`). Do not delete this folder after installing.
3. Open your browser's extensions page:
   - **Chrome:** `chrome://extensions`
   - **Edge:** `edge://extensions`
   - **Brave:** `brave://extensions`
   - **Opera:** `opera://extensions`
   - **Vivaldi:** `vivaldi://extensions`
4. Toggle **Developer mode** ON (usually top-right, or left sidebar on Edge).
5. Click **Load unpacked**.
6. Select the extracted folder containing `manifest.json`.
7. *(Optional)* Pin **Hayai Manga Translator** to your toolbar for quick access.

> **Updating on Chromium:** Download and extract the new `.zip` over the same folder (replacing files), then click the **Reload** (↻) icon on the extension card in `chrome://extensions`.

### Chromium on Android (Kiwi Browser / Lemur)

1. Download **`hayai-manga-extension-chromium.zip`** to your phone.
2. Open the menu → **Extensions**.
3. Enable **Developer mode**.
4. Tap **+(from .zip/.crx/.user.js)** and select `hayai-manga-extension-chromium.zip`.

### Firefox Desktop & Firefox Mobile (Android)

- **Signed `.xpi` (one-click install on standard Firefox Release):** Open the `.xpi` release link in Firefox (without saving it first) to open Firefox's add-on installation prompt.
- **Unsigned `.xpi` on Firefox Desktop:** Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `dist/firefox/manifest.json` (or the downloaded `.xpi`).
- **Unsigned `.xpi` on Firefox Mobile (Android):**
  > **Why "This extension could not be verified" happens:** Standard Firefox Release on Android **always** enforces add-on signature checks even with the Debug menu enabled.
  >
  > To install an unsigned `.xpi` on Android:
  > 1. Use **Firefox Nightly**, **Fennec (F-Droid)**, or **Iceraven** (standard Release ignores `xpinstall.signatures.required`).
  > 2. Open **Settings → About Firefox** and tap the **Firefox logo 5 times** to enable the hidden **Debug menu**.
  > 3. *(If still blocked)* Open `about:config`, search for **`xpinstall.signatures.required`**, and set it to **`false`**.
  > 4. Download **`hayai-manga-extension-firefox.xpi`** to your phone.
  > 5. Open **Settings → Install add-on from file** and select the downloaded `.xpi`.
  >
  > *(Alternatively, use [`web-ext`](https://extensionworkshop.com/documentation/develop/getting-started-with-web-ext/) via `web-ext run -t firefox-android --source-dir dist/firefox`, or sign the `.xpi` on [addons.mozilla.org](https://addons.mozilla.org/) so it installs in one tap on standard Firefox Release.)*

---

## First-time setup

1. Open [https://hayai-mtl.app/app/](https://hayai-mtl.app/app/) and sign in — the extension automatically detects your session and syncs your account and credits.
2. You can also sign in directly inside the extension popup (Email/Password or Guest) or click **Sync from hayai-mtl.app** after signing out.
3. Open any manga/comic page, tap the **Hayai** floating pill (or open the toolbar popup), and press **Translate**.

## Building from source

Requires **Node.js 22+** and `zip` (for `--pack`).

```sh
npm install
npm test          # unit tests (node --test)
npm run typecheck # tsc --noEmit
npm run build     # builds dist/chromium and dist/firefox
npm run pack      # builds and packages dist/*.zip and dist/*.xpi
```

## Project structure

```text
src/
  background/   # service worker / background script, image proxy, DNR rules
  content/      # universal page detector, Shadow DOM overlay, auth bridge
  core/         # constants, models, auth client, WS client, storage, referer
  options/      # settings & running glossary editor
  popup/        # compact popup / mobile sheet UI
manifests/      # Chromium MV3 and Firefox Desktop/Android MV3 manifests
scripts/        # dual-target esbuild bundler (scripts/build.mjs)
tests/          # deterministic unit tests (node --test)
```

## Contributing & Security

- See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines.
- See [SECURITY.md](SECURITY.md) for vulnerability reporting and privacy notes.
- Licensed under the [MIT License](LICENSE).
