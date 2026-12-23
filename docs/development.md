# Development

How to run, check and find your way around Raven Reader’s code. To get a change merged, start with [CONTRIBUTING.md](../CONTRIBUTING.md); to ship a version, see [Releasing](releasing.md).

Product truth lives in [PRODUCT.md](../PRODUCT.md), the design system in [DESIGN.md](../DESIGN.md), and architecture notes for contributors in [CLAUDE.md](../CLAUDE.md) and [docs/architecture/](architecture/).

## Run it from source

```bash
npm install          # install dependencies (also downloads Electron)
npm run dev          # run the desktop app with hot reload
npm run dev:sample   # desktop app on the dev-only sample library
npm run dev:web      # serve the interface in a browser at http://localhost:5174
npm test             # unit and component tests (Vitest)
npm run test:db      # database tests (Electron's Node)
npm run typecheck    # TypeScript, main and renderer
npm run lint         # ESLint + Prettier
npm run build:mac    # package for macOS (signed if your keychain has a certificate; not notarized)
npm run build:linux  # package for Linux (AppImage, snap, deb)
```

`dev:web` runs outside Electron, so data is kept in `localStorage` and secrets (sync keys, proxy password) can't be saved. In development builds, URL parameters open the app in a given state, for example `/?theme=dark&select=margins-quiet-return&bionic=1` or `/?view=settings&section=appearance`.

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) runs on every pull request into `master` and every push to `master`. Each job runs the matching npm script on Linux with the Node version in `.nvmrc`:

| Job                  | Runs                                                               |
| -------------------- | ------------------------------------------------------------------ |
| `lint-and-typecheck` | `npm run lint`, `npm run typecheck`                                |
| `unit-tests`         | `npm test`                                                         |
| `db-tests`           | `npm run test:db`, without the performance tests                   |
| `db-perf`            | the 50,000-article performance gates in `src/main/db/perf.test.ts` |
| `build`              | `npx electron-vite build`                                          |
| `actionlint`         | lints every workflow file in `.github/workflows/`                  |

Run the same checks locally before pushing. To block merging on a red check, mark `lint-and-typecheck`, `unit-tests`, `db-tests` and `build` as required in the repository's branch protection (Settings → Branches). `db-perf` is deliberately not required: its timings come close to their limits on shared runners. If it fails, re-run it once and compare with `npm run test:db` locally; don't loosen the thresholds to get green.

## Commit messages

Commits and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): subject`, for example `fix(db): keep etag on 304`. Types are `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert` and `style`; the subject is lowercase, imperative, with no full stop, and the header is at most 100 characters. Mark a breaking change with `!` after the type or scope.

`npm install` sets up a Husky `commit-msg` hook that runs commitlint (`commitlint.config.mjs`) and rejects a message that doesn't fit; fix the message and commit again. CI doesn't lint commits. It checks the PR title (`.github/workflows/pr-title.yml`), because the squash merge makes the title the commit on `master`. Rename the title to fix a failing check.

## Where things live

| Path                           | What                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `src/main/`                    | Electron main process: window, IPC, SQLite library (`db/`), JSON settings store, keychain-encrypted secrets |
| `src/preload/`                 | The narrow `window.api` bridge                                                                              |
| `src/shared/`                  | Types and URL validation shared by both sides                                                               |
| `src/renderer/src/lib/`        | Pure logic: library operations, search, bionic reading, sanitising, cron, persistence                       |
| `src/renderer/src/stores/`     | Pinia stores: settings and library (persisted), UI state (session)                                          |
| `src/renderer/src/components/` | `shell/`, `reader/`, `settings/`, `dialogs/`, and the shadcn-vue primitives in `ui/`                        |
| `src/shared/sample.ts`         | The sample library (dev profile and `dev:web`)                                                              |

Settings are written to `<userData>/raven/settings.json` as they change, and the library (folders, feeds, articles, read and favourite state) to the SQLite database `<userData>/raven/raven.db`; both are restored on launch. Passwords and API keys are encrypted with the OS keychain (Electron `safeStorage`) and are never written as plain text.

## Sample content credits

Sample publications are fictional and use reserved `.example` domains. Thumbnails are Unsplash photos used under the Unsplash License, with each photographer credited in the app and listed in `src/renderer/src/assets/sample/photos/credits.json`. The two videos are Blender Foundation open movies (CC BY) from Blender's official YouTube channel. The podcast audio is a generated 30-second tone.
