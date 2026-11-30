# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Raven Reader is a local-first desktop feed reader (RSS/Atom, podcasts, YouTube) for macOS and Linux only, built with Electron (electron-vite), Vue 3, TypeScript, Pinia, Tailwind v4 and shadcn-vue on reka-ui v2.

## Sources of truth

- `PRODUCT.md`: what the product does and has decided, with dated decisions. Its **Build status** paragraph says what is real and what isn't wired yet; it is more current than `README.md`. Read it before changing behaviour, and record new product decisions there.
- `DESIGN.md` and `.impeccable/design.json`: the design system, with tokens, components and named rules (One Blue, Midnight Ladder, Status Is Not Brand, One-Pixel Step, Counting Numerals, Weight Means Unread, Floating-Only Shadow). UI changes follow it. When a change alters the system, update DESIGN.md too.

## Commands

```bash
npm run dev          # Electron app with hot reload
npm run dev:sample   # Electron app on the dev-only sample library (a separate raven-sample.db)
npm run dev:web      # renderer only, in a browser at http://localhost:5174 (no Electron)
npm test             # Vitest, all tests except the database ones
npm run test:db      # database tests (src/main/db), under Electron's Node for the native module
npx drizzle-kit generate   # new SQL migration after changing src/main/db/schema.ts
npx vitest run src/renderer/src/lib/opml.test.ts         # one file
npx vitest run src/renderer/src/lib/opml.test.ts -t "round-trips"   # one test by name
npm run typecheck    # tsc (main/preload/shared) + vue-tsc (renderer)
npm run lint         # eslint (includes prettier); `npm run format` rewrites files
npx electron-vite build   # production bundle without packaging
```

Work is test-first: write the failing Vitest / Vue Test Utils test, then the code. Tests (`npm test` and `npm run test:db`), typecheck and lint must all pass before a change is done. CI (`.github/workflows/ci.yml`) runs the same checks on every PR into `main` and every push to `main`; `db-perf` (the 50,000-article timing gates) is a separate, non-required job.

## Architecture

**Process split.** All network, file and keychain access happens in the main process. The renderer is sandboxed (CSP, `sandbox: true`) and reaches the main process only through the typed `RavenApi` bridge:

- the type is in `src/shared/types.ts`
- it is exposed by `src/preload/index.ts`
- it is handled in `src/main/ipc.ts`

The library is the one capability with its own file: `RavenApi.library` is a `LibraryBackend` (`src/shared/types.ts`), and its handlers, which validate every argument and rebuild it from known fields, are in `src/main/libraryIpc.ts` (no Electron imports, so they're tested in plain Node). Adding a library method means the interface, `libraryIpc.ts`, the preload and `ipc.ts`, the SQLite repository and the in-memory backend, and a case in the shared contract suite.

Adding a capability means touching all three, plus `src/renderer/src/lib/backend.ts`, which is the only renderer module that touches `window.api`. `backend.ts` also supplies the `dev:web` fallbacks: `localStorage` instead of the JSON store, and the `/__raven/fetch` dev route from `vite.web.config.ts` instead of IPC fetch. Secrets can't be saved under `dev:web`. `backend.ts` also wraps the library bridge in `plainLibrary`, because Pinia state is a Proxy and Electron's IPC can't clone it.

**Fetching** (`src/main/fetch.ts`):

- undici, with redirects followed hop by hop, re-validating each hop.
- A connect-time DNS guard (`guardedLookup`) refuses private and loopback addresses, except for the exact host the user typed (`allowPrivate` is scoped to that one host).
- Size caps and timeouts.
- URL safety helpers live in `src/shared/url.ts`.

**Persistence.**

- Settings use `createPersistence` (`lib/persist.ts`): debounced saves, and on load `mergeWithDefaults` fills in anything missing, so a new setting only needs its type in `Settings` and a default in `stores/defaults.ts`. The settings store's `sanitize` repairs bad saved values.
- Settings go to `<userData>/raven/settings.json` through an atomic JSON store (`src/main/store.ts`). Secrets go through `safeStorage` and are never written as plain text.
- The library (folders, feeds, articles, read and favourite state) is SQLite: `<userData>/raven/raven.db`, opened by the main process through Drizzle and `better-sqlite3`. There is no `library.json` and no import of one.
- Save failures surface through `stores/saveNotice.ts`.

**Database** (`src/main/db/`).

- `schema.ts` defines the tables; `drizzle/` holds the migrations, committed and bundled. Change the schema with `npx drizzle-kit generate`, never edit a released migration, and write search changes by hand (`0001_articles_fts.sql` holds the FTS5 trigram table and its triggers).
- `openDb` turns on WAL and foreign keys and applies migrations. `repository.ts` implements `LibraryBackend`; `articles.ts` and `library.ts` hold its queries, `seed.ts` writes a whole `LibraryState` into a database.
- List queries select light columns only and page by keyset on `(published_at, id)`; the body comes from `get(id)`. Search is FTS5 trigram for words of three or more characters and a scan for shorter ones.
- Profiles (`profile.ts`): the real profile is `raven.db` and always starts empty. `raven-sample.db` is seeded once from `src/shared/sample.ts` and used only in a development build started with `RAVEN_PROFILE=sample`. Each file records its profile and is refused if it says the other.
- Recovery (`recovery.ts`): a damaged file is renamed aside to `raven.db.corrupt-<time>` (never deleted) and a fresh library starts; a locked or unusable file leaves it alone and runs on an empty, unsaved library. Either way the reader gets a notice (`libraryProblem` on the bridge, shown by `announceLibraryProblem` after the app mounts).
- Database tests run with `npm run test:db`, one file at a time; `perf.test.ts` holds the 50,000-article targets from `tasks/plan.md`.

**Library model.**

- The renderer holds `LibraryMeta` (folders and feeds), unread counts and read/favourite flags only. Articles are read a page at a time through `stores/articleList.ts`, and one article at a time by id for the reader. `LibraryState` (with articles) is the whole-library document used by the sample library, the in-memory backend and test fixtures.
- Two `LibraryBackend` implementations run the same contract suite (`src/shared/backendContract.ts`): the SQLite repository (Electron) and `lib/libraryBackend.ts` (in memory, saved to `localStorage`, for `dev:web` and renderer tests).
- `lib/library.ts` holds pure folder and feed functions that return new metadata; `stores/library.ts` wraps them and sends each change to the backend as a `MetaChange` diff (`lib/metaDiff.ts`) through one write queue.
- Article ids are stable (`${feedId}:${hash}`), so re-importing never duplicates. One check imports at most 25 articles per feed. The article rules are in `src/shared/articles.ts`, shared by both backends.

**Accounts.**

- Feeds and folders carry an optional `accountId`; no `accountId` means the Local account.
- `settings.state.account` is the account open in the reader.
- The library store's `view` (and its `folders`, `feedsIn`, `unfiledFeeds`, `unreadCount`, `markAllRead`) is scoped to that account. Display code reads through these, not `library.lib`.
- Switch accounts with `ui.switchAccount`.
- Sync isn't wired yet, so new feeds, imports and exports always go to Local, and a sync account's library stays empty and says so. Helpers are in `lib/accounts.ts`; account state for components comes from `composables/useAccounts.ts`.

**Feeds in, feeds out.**

- `lib/discovery.ts` finds a site's feeds (https then http fallback, `feed:` addresses, YouTube channel and Apple Podcasts rules, results de-duplicated by `canonicalFeedKey` from `src/shared/url.ts`); `lib/feedparse.ts` parses RSS 0.9x/1.0/2.0, RDF, Atom 0.3/1.0 and JSON Feed, repairs sloppy XML, and takes audio or video from enclosures, `media:content`, Atom enclosure links and JSON attachments (`ArticleMedia`: audio, YouTube video, or a direct video file).
- The library ops `importArticles` and `applyFeedCheck` record the results.
- OPML: `lib/opml.ts` (parse, then plan, then apply, plus serialize), `lib/importRunner.ts` (concurrent feed checks, reporting each result as it arrives) and `stores/opmlImport.ts`. The import runs in the store, not the component, so it keeps going when the user leaves Settings.

**UI state.**

- `stores/ui.ts` is session-only: the current view (`reader` | `settings`), the settings section, the selected source and article, and dialog flags.
- Settings is a full page (`components/settings/SettingsPage.vue`), not a modal.
- Shell components (sidebar, account switcher, feed icons) are in `components/shell/`, reading components in `components/reader/`, dialogs in `components/dialogs/`.

**Dev preview state.** `src/renderer/src/dev/preview.ts` (development builds only) opens the app in a given state from URL parameters, for screenshots and review. Examples:

- `?theme=dark&select=<articleId>&bionic=1`
- `?view=settings&section=import&opml=demo&opmlstart=1&fetchdelay=8000`
- `?accounts=demo&account=miniflux-demo&menu=accounts`

The file's header comment lists them all. Add a parameter there when a new state is hard to reach by hand.

## Conventions

- Imports: `@/` is the renderer `src`, `@shared/` is `src/shared`. Icons come from `@lucide/vue` (not `lucide-vue-next`), and `cn` from `@/lib/utils` (the shadcn CLI once imported a stray npm package called `cn`).
- shadcn-vue primitives live in `components/ui/` and use reka-ui v2's `modelValue` / `update:modelValue` APIs.
- The shadcn CLI writes physical `left`/`right` utilities (`pl-8`, `left-2`, `ml-auto`, `text-left`, `translate-x-*`). After regenerating or adding a primitive, convert them to logical ones (`ps-`, `start-`, `ms-auto`, `text-start`) and give a horizontal transform an `rtl:` counterpart. `i18n.arch.test.ts` fails on any that remain. Popup entry animations keyed to a physical side (`data-[side=left]:…`) are correct as they are.
- Component tests:
  - Anything that portals (dialogs, menus, selects) needs `mount(..., { attachTo: document.body })`, and assertions on its content query `document`.
  - jsdom has no `Element.prototype.scrollTo`; stub it.
  - Main-process tests start with `// @vitest-environment node`.
- UI copy is plain, specific sentences with typographic apostrophes (`’`). Copy never claims something works that isn't wired (see PRODUCT.md build status).
- No keyboard-shortcut system: it was deliberately left out. Only platform conventions such as Cmd/Ctrl+, for Settings exist.
