# Raven Reader

A calm, local-first desktop reader for RSS and Atom feeds, podcasts and YouTube channels, for macOS and Linux. Built with Electron, Vue 3, TypeScript, Tailwind CSS and shadcn-vue.

Product truth lives in [PRODUCT.md](PRODUCT.md).

> **Current phase:** the full interface runs on a persisted **sample library**. Feed fetching, Miniflux/FreshRSS/Feedbin sync, the refresh scheduler and the proxy can all be configured in Settings, but none of them is connected yet.

## Commands

```bash
npm install          # install dependencies (also downloads Electron)
npm run dev          # run the desktop app with hot reload
npm run dev:web      # serve the interface in a browser at http://localhost:5174
npm test             # unit and component tests (Vitest)
npm run typecheck    # TypeScript, main and renderer
npm run lint         # ESLint + Prettier
npm run build:mac    # package for macOS
npm run build:linux  # package for Linux (AppImage, snap, deb)
```

`dev:web` runs outside Electron, so data is kept in `localStorage` and secrets (sync keys, proxy password) can't be saved. In development builds, URL parameters open the app in a given state, for example `/?theme=dark&select=margins-quiet-return&bionic=1` or `/?view=settings&section=appearance`.

## Where things live

| Path | What |
| --- | --- |
| `src/main/` | Electron main process: window, IPC, JSON settings store, keychain-encrypted secrets |
| `src/preload/` | The narrow `window.api` bridge |
| `src/shared/` | Types and URL validation shared by both sides |
| `src/renderer/src/lib/` | Pure logic: library operations, search, bionic reading, sanitising, cron, persistence |
| `src/renderer/src/stores/` | Pinia stores: settings and library (persisted), UI state (session) |
| `src/renderer/src/components/` | `shell/`, `reader/`, `settings/`, `dialogs/`, and the shadcn-vue primitives in `ui/` |
| `src/renderer/src/data/sample.ts` | The sample library |

Settings and the library are written to `<userData>/raven/*.json` as they change, and restored on launch. Passwords and API keys are encrypted with the OS keychain (Electron `safeStorage`) and are never written as plain text.

## Sample content credits

Sample publications are fictional and use reserved `.example` domains. Thumbnails are Unsplash photos used under the Unsplash License, with each photographer credited in the app and listed in `src/renderer/src/assets/sample/photos/credits.json`. The two videos are Blender Foundation open movies (CC BY) from Blender's official YouTube channel. The podcast audio is a generated 30-second tone.
