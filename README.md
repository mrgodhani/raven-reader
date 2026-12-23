<div align="center">

<img src="docs/raven-mark.svg" alt="Raven Reader" width="84" height="86">

# Raven Reader

**A calm, local-first desktop reader for RSS, podcasts and YouTube.**<br>
Your feeds live on your computer. Sync is bring-your-own. AI is optional, off by default, and runs on your own key.

[![CI](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/mrgodhani/raven-reader?color=2f6feb)](https://github.com/mrgodhani/raven-reader/releases/latest)
![Platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Linux-supported-1b1b1f)
![Languages](https://img.shields.io/badge/interface-15%20languages-2f6feb)

[**Download**](https://github.com/mrgodhani/raven-reader/releases/latest) · [Features](#features) · [Run from source](#run-it-from-source) · [Product notes](PRODUCT.md)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/reader-dark.png">
  <img src="docs/screenshots/reader-light.png" alt="Raven Reader's three panes: sources, article list and reading pane" width="900">
</picture>

</div>

## Why Raven

Most readers want an account, a subscription or a server. Raven wants a window.
Add a site, and Raven finds its feeds. Read, listen and watch in one reading pane. Clear a few hundred unread items quickly, then settle into a single article with nothing else competing for your attention.

- **Local-first.** Subscriptions, reading state and favourites are stored in SQLite on your machine. No Raven account, no Raven server.
- **Built for volume.** Articles load a page at a time, so the list, counts and search are designed for around 50,000 articles.
- **Private by default.** Passwords and API keys go in the system keychain and are never written as plain text. AI is off until you turn it on.

## Features

### Read

- **One calm three-pane window.** Sources, article list and reading pane, all resizable. Light and a true midnight-black dark theme.
- **Articles, podcasts and video in the same pane.** Podcasts play in the episode view, YouTube videos play inline, and direct video files use a native player.
- **Full article on demand.** Fetch the article's own page, extract the text and keep it for offline reading.
- **Code blocks done right.** Coloured by language, from the publisher's label or a careful guess, each with a Copy button.
- **Reading aids.** Bionic reading per article and adjustable font size, one click from the toolbar.
- **Search** across everything, with thumbnails, excerpts and relative times in the list.

### Subscribe

- **Smart discovery.** Paste `vox.com`, a `feed:` link, a YouTube channel or an Apple Podcasts link and Raven finds every feed, checks each one and lets you subscribe to several at once.
- **Every format.** RSS 0.9x/1.0/2.0, RDF, Atom and JSON Feed, including sloppy XML.
- **Folders and bulk edits.** Organise, move, edit and delete in Settings.
- **OPML import and export**, with a preview before anything is added.
- **Background refresh.** On a schedule (an interval or a cron expression), at launch, or on demand. It keeps going from the menu bar or tray with the window closed, and honours `ETag` and `Last-Modified` so unchanged feeds aren't downloaded again.

### Sync with what you already use

Bring your own **Feedbin**, **Miniflux** or **FreshRSS** account, or several. Read state and favourites sync both ways, changes made offline are kept until the service accepts them, and each account has its own library with a Slack-style switcher. Self-hosted servers are https only.

### AI, only when you ask

Off until you switch it on in Settings › AI, then on your own key for **Claude, Gemini, OpenAI or OpenRouter**. Models are listed live from the provider, and Raven hardcodes none. Nothing is sent until you press a button, and Settings says what is sent where.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/catch-up.png" alt="Catch up: a topic-grouped briefing of unread articles, each point linked to its sources"></td>
<td width="50%"><img src="docs/screenshots/summary.png" alt="Summarise: a short summary above the article, naming the model that wrote it"></td>
</tr>
<tr>
<td valign="top"><b>Catch up.</b> A briefing of your newest unread articles, grouped by topic, with every point linked to its articles, a list of what it didn't cover, and a button to mark exactly the covered articles read.</td>
<td valign="top"><b>Summarise.</b> A short summary above the article. It names the model, is saved with the article and is there when you reopen it.</td>
</tr>
</table>

### Make it yours

- **15 interface languages:** English, Català, Deutsch, Español, Français, Italiano, Nederlands, Polski, Português (Brasil), Türkçe, Русский, العربية (right to left), 日本語, 简体中文 and 繁體中文. The translations are drafts awaiting native review.
- **Proxy support** for everything Raven fetches: HTTP, HTTPS or SOCKS5, or the system proxy. If a proxy is wanted and can't be used, requests fail. They never quietly go direct.
- **Auto-update** from GitHub Releases on macOS and the AppImage; `.deb` and snap installs are pointed to the release page.
- **Every setting persists**, including pane widths and the account you last had open.

## Install

Download the latest macOS or Linux build from [**Releases**](https://github.com/mrgodhani/raven-reader/releases/latest):

| Platform | Files                                                                   |
| -------- | ----------------------------------------------------------------------- |
| macOS    | `.dmg` and `.zip`, Apple silicon and Intel                              |
| Linux    | `.AppImage`, `.deb` (x64 and arm64), snap (x64, also on the Snap Store) |

**Windows** (Windows 10 version 1809 or later, and Windows 11; x64 and arm64) is distributed through the Microsoft Store only, so there is no Windows installer on Releases. The Store installs Raven Reader and keeps it up to date. The Store listing comes with the first certified release; until then there is nothing to install on Windows, and the packages haven't yet been run on real Windows hardware.

### Still on version 1?

Version 1 (1.0.80 and earlier) is no longer maintained and gets no fixes, including security fixes. Please move to the latest version by hand rather than relying on version 1’s built-in updater:

1. In version 1, export your feeds as OPML.
2. Quit version 1 and remove it. On Linux, delete the old `.AppImage` file.
3. Install the latest version from [Releases](https://github.com/mrgodhani/raven-reader/releases/latest).
4. Import the OPML file in Settings › Import & export.

## Status

Raven 2 is a rewrite and is new. Feed discovery, refresh, full article, OPML, the proxy and the AI features are built and covered by tests. Sync with Feedbin, Miniflux and FreshRSS, the proxy against real corporate and SOCKS5 proxies, the AI features with real keys, and in-place updates between real builds have not yet been checked against live services; [PRODUCT.md](PRODUCT.md) tracks exactly what has and hasn't. Expect rough edges and please [open an issue](https://github.com/mrgodhani/raven-reader/issues). Raven 2 doesn't read data from the earlier app: move your feeds with OPML export and import.

## Built with

Electron (electron-vite), Vue 3, TypeScript, Pinia, Tailwind CSS v4, shadcn-vue on reka-ui, SQLite (better-sqlite3 and Drizzle), undici, highlight.js and Mozilla Readability.

## Development

Want to contribute? Start with [CONTRIBUTING.md](CONTRIBUTING.md). Product truth lives in [PRODUCT.md](PRODUCT.md), the design system in [DESIGN.md](DESIGN.md), and architecture notes for contributors in [CLAUDE.md](CLAUDE.md).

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

## Releasing

Releases are cut by `.github/workflows/release.yml` on every push to `master`. It reads the version in `package.json`; if no `v<version>` tag exists yet, it publishes a GitHub Release, and otherwise it stops after that check.

**To ship a release, bump `version` in `package.json` in a pull request and merge it.** Commit the bump as `chore(release): <version>`. Never reuse a version: the tag decides, and an existing tag is never moved or overwritten. A version with a suffix, such as `2.1.0-beta.1`, is published as a pre-release.

What a release run does:

1. `version` reads `package.json` and the existing tags (`scripts/release-version.mjs`).
2. `verify` runs lint, typecheck, `npm test` and `npm run test:db` on the commit being released.
3. `build` runs four legs, each on a native runner so `better-sqlite3` matches its architecture: macOS arm64 and x64 (`.dmg`, `.zip`, signed and notarized) and Linux x64 and arm64 (`.AppImage`, `.deb`, and `.snap` on x64 only). Each leg builds only its own architecture. snapcraft is pinned to 8.x, because electron-builder's snap template uses `core20`, and the template exists only for x64, so an arm64 snap would need a build VM the runner lacks. A failed leg stops the release.
4. `release` merges the two macOS update files into one `latest-mac.yml` (`scripts/merge-mac-update-info.mjs`), checks that every installer and every update file is present and matches (version, file names and SHA-512, in `scripts/release-files.mjs`), then creates the tag on the commit that was built and publishes the Release with the files attached. This is the only job with write access.
5. `snap-store` uploads the x64 snap to the Snap Store once the Release exists: to `stable`, or to `beta` for a pre-release. It never runs on a dry run. If it fails, the GitHub Release stays as it is; re-run the failed job from the Actions page.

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

**Snap Store.** The snap is published as `raven-reader` ([snapcraft.io/raven-reader](https://snapcraft.io/raven-reader)). One more repository secret, used only by the `snap-store` job:

| Secret                        | What                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `SNAPCRAFT_STORE_CREDENTIALS` | the contents of the file written by `snapcraft export-login` (command below) |

Run this once as the snap's owner, paste the file's contents into the secret, then delete the file:

```bash
snapcraft export-login --snaps raven-reader \
  --acls package_access,package_push,package_release credentials.txt
```

Credentials expire (the command's `--expires` option sets how long), so renew the secret when an upload fails with an authorization error.

**Dry run.** Actions → Release → Run workflow with `dry_run` ticked builds, signs and notarizes every target and checks the installers, but publishes nothing. Use it after changing the build or the secrets.

**Windows (Microsoft Store).** `build-windows` runs in parallel with the macOS and Linux legs on native runners (`windows-latest`, `windows-11-arm`) and builds one Store package (`.appx`) per architecture, with the version as `x.y.z.0`. The packages are workflow artifacts (`store-win-x64`, `store-win-arm64`) of the Release run, never attached to the GitHub Release, because an unsigned Store package can't be installed from GitHub and the Store signs what it publishes. A failed Windows leg doesn't hold back the macOS and Linux Release, and pre-releases skip it. `bundle-windows` then joins the two packages into one `.msixbundle` (artifact `store-bundle`) and checks its version and architectures (`scripts/store-bundle.mjs`); a dry run stops there. No secret is needed to build: the package identity in `electron-builder.yml` is public.

`microsoft-store` submits that bundle to the Store once the GitHub Release exists, with a pinned Microsoft Store CLI (`msstore`, its telemetry turned off). The submission goes into certification; whether a certified build goes live on its own is set in Partner Center. A submission still pending from an earlier release is replaced. It never runs on a dry run, and if it fails the GitHub Release and the snap stay as they are; re-run the failed job. The Store requires the **first submission to be made by hand** in Partner Center (listing, screenshots, age rating, privacy policy, pricing): upload the `store-bundle` artifact from a Release run, so every later submission is a bundle too. Until then the job fails, naming what is missing. It needs four repository secrets from an Entra app with the Manager role in Partner Center (Account settings › User management › Microsoft Entra applications), plus one repository variable:

| Name                    | Kind     | What                                                                      |
| ----------------------- | -------- | ------------------------------------------------------------------------- |
| `MSSTORE_TENANT_ID`     | secret   | the Entra tenant ID                                                       |
| `MSSTORE_CLIENT_ID`     | secret   | the Entra app's client ID                                                 |
| `MSSTORE_CLIENT_SECRET` | secret   | a client secret of that app; renew it before it expires                   |
| `MSSTORE_SELLER_ID`     | secret   | Partner Center › Account settings › Legal info › Developer, the Seller ID |
| `MSSTORE_PRODUCT_ID`    | variable | the Store ID (Product management › Product identity); public              |

Not yet in place: an arm64 snap.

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

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Privacy

What Raven Reader connects to, and what stays on your computer: [PRIVACY.md](PRIVACY.md).

## License

Raven Reader is released under the [MIT License](LICENSE).
