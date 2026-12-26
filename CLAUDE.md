# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Raven Reader is a local-first desktop feed reader (RSS/Atom, podcasts, YouTube) for macOS, Linux and Windows (Microsoft Store), built with Electron (electron-vite), Vue 3, TypeScript, Pinia, Tailwind v4 and shadcn-vue on reka-ui v2.

## Sources of truth

- `PRODUCT.md`: what the product does and has decided, with dated decisions. Its **Build status** paragraph says what is real and what isn't wired yet; it is more current than `README.md`. Read it before changing behaviour, and record new product decisions there.
- The design system, in three files. UI changes follow it.
  - `.impeccable/design-full.md` is the full text: tokens, every component and the named rules (One Blue, Midnight Ladder, Status Is Not Brand, Quiet Syntax, One-Pixel Step, Counting Numerals, Weight Means Unread, Floating-Only Shadow, Native Script, Mirror, Labels Breathe). Read it for detail.
  - `DESIGN.md` is its short map, the part agents load: the same token frontmatter, then the rules, elevation and don'ts in brief.
  - `.impeccable/design.json` adds tonal ramps, shadows, motion and component snippets, with the narrative copied word for word from the full text.
  - When a change alters the system, edit `.impeccable/design-full.md`. A token change goes in the frontmatter of both it and `DESIGN.md`; a new or changed rule, elevation or don't goes in the map too. Keep `design.json`'s narrative and snippets in step (`/impeccable doctor` flags it when it falls behind).
- `spec/` and `tasks/` are planning documents kept on the author's machine and ignored by git. A `spec/SPEC-*.md` reference, here or in a comment, may not exist in your checkout (a worktree or a fresh clone has none), and some older specs are gone. The code, its tests and `docs/architecture/` decide.

## Commands

```bash
npm run dev          # Electron app with hot reload
npm run dev:sample   # Electron app on the dev-only sample library (a separate raven-sample.db)
npm run dev:web      # renderer only, in a browser at http://localhost:5174 (no Electron)
npm test             # Vitest, all tests except those that open a real database
npm run test:db      # those: src/main/db and the sync engine and service, under Electron's Node
npx drizzle-kit generate   # new SQL migration after changing src/main/db/schema.ts
npx vitest run src/renderer/src/lib/opml.test.ts         # one file
npx vitest run src/renderer/src/lib/opml.test.ts -t "round-trips"   # one test by name
npm run test:db -- src/main/db/search.test.ts   # one database test file
npm run typecheck    # tsc (main/preload/shared) + vue-tsc (renderer)
npm run lint         # eslint (includes prettier); `npm run format` rewrites files
npx electron-vite build   # production bundle without packaging
RAVEN_STARTUP_TRACE=1 <app>   # prints the time of each startup stage (main process, then first render)
```

Work is test-first: write the failing Vitest / Vue Test Utils test, then the code. Tests (`npm test` and `npm run test:db`), typecheck and lint must all pass before a change is done. CI (`.github/workflows/ci.yml`) runs the same checks and a production build on every PR into `master` and every push to `master`. Two jobs are not meant to block a merge: `db-perf` (the 50,000-article timing gates; never loosen them to get green) and `windows-tests` (both suites on Windows x64 and arm64, so keep paths and line endings portable in code and tests).

The trunk is `master`; there is no `main` branch. Use the Node version in `.nvmrc`, and `npm ci` unless you are changing a dependency.

## Architecture

**Startup.** `src/renderer/src/lib/startup.ts` (`runStartup`) orders the renderer's start: settings, then the language and the library together, then mount; the refresh, proxy, AI, sync and update stores start after the mount (before it in a dev preview). Settings and the Add feed dialog are async components in `App.vue` (`bundle.arch.test.ts` keeps them out of the launch bundle). Keep first-paint work to what the reader needs to draw.

Main bundles its pure-JavaScript dependencies (`undici`, `drizzle-orm`, `electron-updater`; see `electron.vite.config.ts`), because reading hundreds of small files out of `app.asar` before the window opens cost about 50 ms of a ~250 ms import phase. `better-sqlite3` stays external (native). A new pure-JS dependency of main goes in that `exclude` list; `RAVEN_STARTUP_TRACE=1` shows the stages after the imports.

**Process split.** All network, file and keychain access happens in the main process. The renderer is sandboxed (CSP, `sandbox: true`) and reaches the main process only through the typed `RavenApi` bridge. A packaged build serves its pages from `app://raven/` (`src/main/appProtocol.ts`), not `file://`, and every bridge channel is answered only for that origin (`docs/architecture/security.md`):

- the type is in `src/shared/types.ts`
- it is exposed by `src/preload/index.ts`
- it is handled in `src/main/ipc.ts`

The library is the one capability with its own file: `RavenApi.library` is a `LibraryBackend` (`src/shared/types.ts`), and its handlers, which validate every argument and rebuild it from known fields, are in `src/main/libraryIpc.ts` (no Electron imports, so they're tested in plain Node). Adding a library method means the interface, `libraryIpc.ts`, the preload and `ipc.ts`, the SQLite repository and the in-memory backend, and a case in the shared contract suite.

**Declared capabilities** (`spec/SPEC-bridge-capabilities.md`; everything but the library so far: `update`, `refresh`, `proxy`, `ai`, `narration`, `sync`, `store`, `secrets`, `shell` (`openExternal`, `share`), `net` (`fetchText`), `opml` (`open`, `save`, `showSaved`), `language` (`preferred`, `set`) and `window` (`setControlsStyle`)). Each is declared once in `src/shared/bridge/capabilities.ts` (`capability`, `call`, `event` from `declare.ts`); the channel is always `<capability>:<call>` (an event `onStatus` is `<capability>:status`) and is never written by hand.

- The preload exposes them with `exposeBridge` (`src/shared/bridge/expose.ts`, bundled into the preload, which may require only `electron`: `preload.arch.test.ts` and a CI step check it).
- Main registers each capability's existing handler object with `registerCapability` (`src/main/bridge/register.ts`), on the guarded `bridgeIpc` (`guardIpc` in `bridge/trust.ts`), never on `ipcMain`, so a call from any other origin, a subframe or the refresh worker is refused. `registerCapability` refuses a missing or extra handler; handlers take `unknown` arguments and keep their own checks and reply rebuilds. A handler that needs the calling window registers a factory, `({ sender }) => handlers`. Push events go through one `broadcaster(() => mainWindows)` (`broadcast.ts`), never to the refresh worker.
- The renderer reaches them through `src/renderer/src/lib/bridge/port.ts`: `bridge()` gives each capability with every argument sent as plain data, else its dev:web fallback from `web.ts` (`null` where there is no web answer and the caller checks: `refresh`, whose store runs the web driver, `proxy` and `secrets`); `isDesktop(name)` says whether main answers it. Tests and previews swap one with `setBridge(partial)` (it returns `restore`; a global setup resets them after every test), never by writing `window.api`.
- `src/main/bridge/contract.test.ts` runs every declared capability over an in-memory ipc pair. Adding a call means one line in the declaration, one handler, one fallback (or `null`) and the call site; a missing handler or fallback fails typecheck.

Main's handlers for the app calls are Electron-free factories next to `ipc.ts`: `storeIpc.ts`, `secretsIpc.ts`, `shellIpc.ts`, `netIpc.ts`, `opmlIpc.ts` (sender-aware; the last saved path lives around the factory), `languageIpc.ts` and `windowIpc.ts`. `ipc.ts` registers them, except the `window` handlers, which `index.ts` registers along with the feature capabilities (`update`, `refresh`, `proxy`, `ai`, `narration`, `sync`). Their `dev:web` answers are in `web.ts`: `localStorage` for the store, the `/__raven/fetch` dev route from `vite.web.config.ts` for `fetchText`, a file input and a download for OPML, a new tab for links, the browser's languages; `secrets` is `null`, so callers say secure storage is missing. The library (and `libraryProblem`) is the one capability still written out in all three places, plus `src/renderer/src/lib/backend.ts`, the only other renderer module that touches `window.api`; it also wraps the library bridge in `plainLibrary`, because Pinia state is a Proxy and Electron's IPC can't clone it. `backend.ts` keeps `platform()` and `preferredLanguages()` (which logs a failure and falls back to the browser's languages).

**Persistence.** Settings go through `createPersistence` (`lib/persist.ts`): a new setting needs only its type in `Settings` and a default in `stores/defaults.ts`. Slices main also needs (`refresh`, `proxy`, `updates`, `ai`) are declared in `src/shared/settingsMirror.ts` and pushed by `lib/mirrorSetting.ts`; `accounts` is pushed the same way, but its slice is main's own (`src/shared/sync/accountRefs.ts`), which the renderer must not import. Secrets go through `safeStorage`, are never written as plain text, and are used only for the server they were saved for (`secretBinding.ts`). The library is SQLite in the main process (`raven.db`); never edit a migration in `drizzle/` that has been released, generate a new one. Details: `docs/architecture/data.md`.

**Accounts.**

- Feeds and folders carry an optional `accountId`; no `accountId` means the Local account.
- `settings.state.account` is the account open in the reader.
- The library store's `view` (and its `folders`, `feedsIn`, `unfiledFeeds`, `unreadCount`, `markAllRead`) is scoped to that account. Display code reads through these, not `library.lib`.
- Switch accounts with `ui.switchAccount`.
- Feedbin, Miniflux and FreshRSS accounts sync (see **Sync**). New feeds go to the open account if its service can be managed (`SERVICES[…].manage`); imports and exports always go to Local. Helpers are in `lib/accounts.ts`; account state for components comes from `composables/useAccounts.ts`.

**UI state.**

- `stores/ui.ts` is session-only: the current view (`reader` | `settings`), the settings section, the selected source and article, the open catch-up (`catchUp`, `catchUpKey`, `returnToCatchUp`), Focus (`focus`, which hides the sidebar and list and ends when no article is open), and dialog flags.
- Settings is a full page (`components/settings/SettingsPage.vue`), not a modal.
- Shell components (sidebar, account switcher, feed icons) are in `components/shell/`, reading components in `components/reader/`, dialogs in `components/dialogs/`.
- The window has no title bar on macOS and Windows, so the system draws its buttons over Raven's panes. Anything at the top edge of a pane takes its inset from `composables/useWindowControls.ts`, never a hardcoded one, and is checked in both directions, in Focus and with `?platform=win32`.

**Dev preview state.** `src/renderer/src/dev/preview.ts` (development builds only) opens the app in a given state from URL parameters (`?theme=`, `?select=`, `?view=settings&section=`, `?refresh=`, `?catchup=`, `?summary=`, `?ai=`, `?update=`, `?sync=`, …), for screenshots and review. Every parameter is in `docs/architecture/dev-preview.md` and the file's header comment; add one there when a new state is hard to reach by hand.

**Boundaries held by tests.** `*.arch.test.ts` files scan the source, so a failure there means a rule was broken, not that the test is stale: `electron-updater` is imported only by `src/main/update/updater.ts`; a sync protocol's wire names and ids stay in its adapter folder (`src/main/sync/protocols/`); the preload loads only `electron` and the bridge form; the launch bundle, type sizes, logical CSS and translated copy have one each.

## Feature notes

Read the matching file before changing that area. Each was moved word for word out of this file.

| Area                                                                         | Read                               |
| ---------------------------------------------------------------------------- | ---------------------------------- |
| `fetchText`, `src/main/net/` connections, the proxy                          | `docs/architecture/networking.md`  |
| the `app://` origin, permissions, navigation, the sender guard, CSP, fuses   | `docs/architecture/security.md`    |
| settings files and the mirror, SQLite, the library model, discovery and OPML | `docs/architecture/data.md`        |
| background refresh, the tray, the refresh worker                             | `docs/architecture/refresh.md`     |
| Feedbin, Miniflux, FreshRSS sync, adding a provider                          | `docs/architecture/sync.md`        |
| full article, code highlighting, the body pipeline                           | `docs/architecture/reader.md`      |
| AI providers and keys, Catch up, Summarise, Listen (`narration`)             | `docs/architecture/ai.md`          |
| auto-update, release files, Move to Applications                             | `docs/architecture/updates.md`     |
| every `?param=` preview state                                                | `docs/architecture/dev-preview.md` |

## Releasing

A release is a version bump merged to `master`; `.github/workflows/release.yml` tags and publishes it (`docs/releasing.md` has the detail). To cut one:

1. Branch off `master`, then run `npm run release:patch`, `release:minor` or `release:major` (`release:pre` gives `x.y.z-beta.n`, published as a pre-release). These only edit `package.json` and `package-lock.json`: no commit and no tag, because the workflow creates the tag on the built commit. Never run `git tag` or `npm version` without `--no-git-tag-version`.
2. Commit the two files (message: `chore(release): <version>`), open a PR into `master` and merge it once CI passes. Never reuse a version.
3. Watch the Release run in Actions. After changing the build or signing secrets, try a dry run first (Actions › Release › Run workflow, `dry_run`).

## Internationalisation

Raven ships 15 interface languages (`src/shared/i18n/TRANSLATING.md` holds the glossary, register, typography and review status). The translator in `src/shared/i18n/` is shared by both processes; the renderer reaches it through `useI18n()` (`t`, formatters, `locale`, `dir`), the main process through `src/main/i18n.ts`.

- **Adding or changing a string:** write the English in `catalogs/en.json` first, then all 14 other catalogs in the same change (drafts are fine, English left in place is not), then the tests. Keys are typed, so a misspelt key fails `npm run typecheck`. `catalogs.test.ts` checks parity, plural categories, placeholders and punctuation, and flags unused keys. If you change a language's strings, update its row in the status table in `TRANSLATING.md`.
- **No English in code:** no user-visible literal in a template, `title`, `aria-label` or `placeholder`, and no `t(...)` at module level (it would not follow a language switch). `i18n.arch.test.ts` enforces both. Modules that produce copy return a message key and params, or take `t`.
- **Errors are codes** from `src/shared/errors.ts` (`timeout`, `http` with a status, …), never sentences, so they cross the bridge and sit in `feeds.last_error` untranslated and are translated where shown.
- **Logical utilities only:** `ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`, `border-s`, `rounded-s`; never `pl-`, `left-`, `text-left` and the like. A horizontal transform gets an `rtl:` counterpart and a direction-bearing icon mirrors; the architecture test fails otherwise. URLs, hosts, file names and cron expressions are `dir="ltr"`; feed-supplied text is `dir="auto"`.
- **Typography:** no `uppercase`, `lowercase`, `capitalize` or `italic` on translated text, no letter-spacing for `ja`, `zh-*` and `ar`, and values in catalogs use typographic punctuation. Name matching uses a locale-independent case fold, never `toLocaleLowerCase()`.
- **Dev preview:** `?lang=<code>` opens a language for the session without saving it, including the pseudo-locales `en-XA` (long) and `ar-XB` (right to left), which exist only in development builds, e.g. `?lang=ar&theme=dark&select=<articleId>`.

## Conventions

- Commit messages and PR titles follow Conventional Commits (`spec/SPEC-conventional-commits.md`). Agents and humans alike:
  - Header: `type(scope): subject`, with `type` one of `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert`, `style`; an optional lowercase kebab-case `scope` (`sync`, `ai`, `proxy`, `refresh`, `db`, `i18n`, `ui`, `reader`, `settings`, `release`, `deps`); an imperative lowercase subject with no trailing period; at most 100 characters.
  - Mark a breaking change with `!` after the type or scope, or a `BREAKING CHANGE:` footer. Put a blank line before a body or footer; keep body lines to 100 characters.
  - The PR title is the squash commit on `master`, so it follows the same format. Never use titles like `Fixes` or `Package update`.
  - Keep the attribution trailer (`Co-Authored-By: …`) as the last footer.
  - Enforcement: a Husky `commit-msg` hook runs commitlint (`commitlint.config.mjs`) on every commit; CI checks only the PR title (`.github/workflows/pr-title.yml`). Keep the type list in both in step; a test in `scripts/commitlint.config.test.ts` checks it.
  - Never skip the check with `--no-verify`, and never rewrite history to change old messages.
- Imports: in the renderer, `@/` is its `src` and `@shared/` is `src/shared`. Main, preload and `src/shared` itself use relative paths; electron-vite gives them no alias. Icons come from `@lucide/vue` (not `lucide-vue-next`), and `cn` from `@/lib/utils` (the shadcn CLI once imported a stray npm package called `cn`).
- shadcn-vue primitives live in `components/ui/` and use reka-ui v2's `modelValue` / `update:modelValue` APIs.
- The shadcn CLI writes physical `left`/`right` utilities (`pl-8`, `left-2`, `ml-auto`, `text-left`, `translate-x-*`). After regenerating or adding a primitive, convert them to logical ones (`ps-`, `start-`, `ms-auto`, `text-start`) and give a horizontal transform an `rtl:` counterpart. `i18n.arch.test.ts` fails on any that remain. Popup entry animations keyed to a physical side (`data-[side=left]:…`) are correct as they are.
- Component tests:
  - Anything that portals (dialogs, menus, selects) needs `mount(..., { attachTo: document.body })`, and assertions on its content query `document`.
  - jsdom has no `Element.prototype.scrollTo`; stub it.
  - Main-process tests start with `// @vitest-environment node`.
- Dependencies: prefer what the stack already has. Commit `package-lock.json` with the `package.json` change that caused it, and never edit it by hand. `vendor/node-gyp` is a patched copy (`vendor/README.md` says why and when to drop it).
- UI copy is plain, specific sentences with typographic apostrophes (`’`). Copy never claims something works that isn't wired (see PRODUCT.md build status).
- No keyboard-shortcut system: it was deliberately left out. Only platform conventions exist: Cmd/Ctrl+, opens Settings, and Esc closes it or leaves Focus.
