# Raven Reader

[![CI](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml)

A calm, local-first desktop reader for RSS and Atom feeds, podcasts and YouTube channels, for macOS and Linux. Built with Electron, Vue 3, TypeScript, Tailwind CSS and shadcn-vue.

Product truth lives in [PRODUCT.md](PRODUCT.md).

> **Current phase:** the library is stored in a local SQLite database and a real profile starts empty (a sample library is available to developers with `npm run dev:sample`). Feed refresh works for the Local library (on the schedule from Settings, at launch, from the sidebar button, and in the background with the window closed). Feedbin sync works; Miniflux and FreshRSS can be configured in Settings but are not connected yet. The proxy (Settings › Proxy) applies to every request: feeds, sync, AI, background refresh, and article images and media.

## Commands

```bash
npm install          # install dependencies (also downloads Electron)
npm run dev          # run the desktop app with hot reload
npm run dev:sample   # desktop app on the dev-only sample library
npm run dev:web      # serve the interface in a browser at http://localhost:5174
npm test             # unit and component tests (Vitest)
npm run test:db      # database tests (Electron's Node)
npm run typecheck    # TypeScript, main and renderer
npm run lint         # ESLint + Prettier
npm run build:mac    # package for macOS
npm run build:linux  # package for Linux (AppImage, snap, deb)
```

`dev:web` runs outside Electron, so data is kept in `localStorage` and secrets (sync keys, proxy password) can't be saved. In development builds, URL parameters open the app in a given state, for example `/?theme=dark&select=margins-quiet-return&bionic=1` or `/?view=settings&section=appearance`.

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) runs on every pull request into `main` and every push to `main`. Each job runs the matching npm script on Linux with the Node version in `.nvmrc`:

| Job | Runs |
| --- | --- |
| `lint-and-typecheck` | `npm run lint`, `npm run typecheck` |
| `unit-tests` | `npm test` |
| `db-tests` | `npm run test:db`, without the performance tests |
| `db-perf` | the 50,000-article performance gates in `src/main/db/perf.test.ts` |
| `build` | `npx electron-vite build` |

Run the same checks locally before pushing. To block merging on a red check, mark `lint-and-typecheck`, `unit-tests`, `db-tests` and `build` as required in the repository's branch protection (Settings → Branches). `db-perf` is deliberately not required: its timings come close to their limits on shared runners. If it fails, re-run it once and compare with `npm run test:db` locally; don't loosen the thresholds to get green.

## Where things live

| Path | What |
| --- | --- |
| `src/main/` | Electron main process: window, IPC, SQLite library (`db/`), JSON settings store, keychain-encrypted secrets |
| `src/preload/` | The narrow `window.api` bridge |
| `src/shared/` | Types and URL validation shared by both sides |
| `src/renderer/src/lib/` | Pure logic: library operations, search, bionic reading, sanitising, cron, persistence |
| `src/renderer/src/stores/` | Pinia stores: settings and library (persisted), UI state (session) |
| `src/renderer/src/components/` | `shell/`, `reader/`, `settings/`, `dialogs/`, and the shadcn-vue primitives in `ui/` |
| `src/shared/sample.ts` | The sample library (dev profile and `dev:web`) |

Settings are written to `<userData>/raven/settings.json` as they change, and the library (folders, feeds, articles, read and favourite state) to the SQLite database `<userData>/raven/raven.db`; both are restored on launch. Passwords and API keys are encrypted with the OS keychain (Electron `safeStorage`) and are never written as plain text.

## Sample content credits

Sample publications are fictional and use reserved `.example` domains. Thumbnails are Unsplash photos used under the Unsplash License, with each photographer credited in the app and listed in `src/renderer/src/assets/sample/photos/credits.json`. The two videos are Blender Foundation open movies (CC BY) from Blender's official YouTube channel. The podcast audio is a generated 30-second tone.
