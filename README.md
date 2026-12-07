# Raven Reader

[![CI](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml)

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

## Releasing

Releases are cut by `.github/workflows/release.yml` on every push to `master`. It reads the version in `package.json`; if no `v<version>` tag exists yet, it publishes a GitHub Release, and otherwise it stops after that check.

**To ship a release, bump `version` in `package.json` in a pull request and merge it.** Commit the bump as `chore(release): <version>`. Never reuse a version: the tag decides, and an existing tag is never moved or overwritten. A version with a suffix, such as `2.1.0-beta.1`, is published as a pre-release.

What a release run does:

1. `version` reads `package.json` and the existing tags (`scripts/release-version.mjs`).
2. `verify` runs lint, typecheck, `npm test` and `npm run test:db` on the commit being released.
3. `build` runs four legs, each on a native runner so `better-sqlite3` matches its architecture: macOS arm64 and x64 (`.dmg`, `.zip`, signed and notarized) and Linux x64 and arm64 (`.AppImage`, `.deb`, and `.snap` on x64 only). Each leg builds only its own architecture. snapcraft is pinned to 8.x, because electron-builder's snap template uses `core20`, and the template exists only for x64, so an arm64 snap would need a build VM the runner lacks. A failed leg stops the release.
4. `release` merges the two macOS update files into one `latest-mac.yml` (`scripts/merge-mac-update-info.mjs`), checks that every installer and every update file is present and matches (version, file names and SHA-512, in `scripts/release-files.mjs`), then creates the tag on the commit that was built and publishes the Release with the files attached. This is the only job with write access.

**Update metadata.** The app updates itself from these files (`spec/SPEC-auto-update.md`): `latest-mac.yml` lists both macOS zips (each mac leg names its own `latest-mac-<arch>.yml` and the release job merges them), and `latest-linux.yml` and `latest-linux-arm64.yml` cover the AppImages. A .deb or snap install only reads the version from `latest-linux.yml` and points the reader to the release page. Never delete or rename these files on a published release: installed copies read them to find the next version.

Release notes are generated from the pull requests merged since the previous `v2.*` release, grouped by label (`enhancement`, `bug`, `security`, `dependencies`; the rest under Other changes). Add the `skip-changelog` label to leave a pull request out. The first release, 2.0.0, uses the fixed text in `.github/first-release-notes.md`.

**Repository secrets** (Settings → Secrets and variables → Actions) for the macOS legs. A missing one fails the build with its name rather than producing an unsigned app:

| Secret                        | What                                                          |
| ----------------------------- | ------------------------------------------------------------- |
| `CSC_LINK`                    | Developer ID Application certificate (`.p12`), base64-encoded |
| `CSC_KEY_PASSWORD`            | the `.p12` password                                           |
| `APPLE_ID`                    | Apple ID used to notarize                                     |
| `APPLE_APP_SPECIFIC_PASSWORD` | app-specific password for that Apple ID                       |
| `APPLE_TEAM_ID`               | the developer team ID                                         |

**Dry run.** Actions → Release → Run workflow with `dry_run` ticked builds, signs and notarizes every target and checks the installers, but publishes nothing. Use it after changing the build or the secrets.

Not yet in place: Windows builds, an arm64 snap, and the Snap Store.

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
