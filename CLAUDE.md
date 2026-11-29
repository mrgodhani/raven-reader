# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Raven Reader is a local-first desktop feed reader (RSS/Atom, podcasts, YouTube) for macOS and Linux only, built with Electron (electron-vite), Vue 3, TypeScript, Pinia, Tailwind v4 and shadcn-vue on reka-ui v2.

## Sources of truth

- `PRODUCT.md`: what the product does and has decided, with dated decisions. Its **Build status** paragraph says what is real and what isn't wired yet; it is more current than `README.md`. Read it before changing behaviour, and record new product decisions there.
- `DESIGN.md` and `.impeccable/design.json`: the design system, with tokens, components and named rules (One Blue, Midnight Ladder, Status Is Not Brand, One-Pixel Step, Counting Numerals, Weight Means Unread, Floating-Only Shadow). UI changes follow it. When a change alters the system, update DESIGN.md too.

## Commands

```bash
npm run dev          # Electron app with hot reload
npm run dev:web      # renderer only, in a browser at http://localhost:5174 (no Electron)
npm test             # Vitest, all tests
npx vitest run src/renderer/src/lib/opml.test.ts         # one file
npx vitest run src/renderer/src/lib/opml.test.ts -t "round-trips"   # one test by name
npm run typecheck    # tsc (main/preload/shared) + vue-tsc (renderer)
npm run lint         # eslint (includes prettier); `npm run format` rewrites files
npx electron-vite build   # production bundle without packaging
```

Work is test-first: write the failing Vitest / Vue Test Utils test, then the code. Tests, typecheck and lint must all pass before a change is done.

## Architecture

**Process split.** All network, file and keychain access happens in the main process. The renderer is sandboxed (CSP, `sandbox: true`) and reaches the main process only through the typed `RavenApi` bridge:

- the type is in `src/shared/types.ts`
- it is exposed by `src/preload/index.ts`
- it is handled in `src/main/ipc.ts`

Adding a capability means touching all three, plus `src/renderer/src/lib/backend.ts`, which is the only renderer module that touches `window.api`. `backend.ts` also supplies the `dev:web` fallbacks: `localStorage` instead of the JSON store, and the `/__raven/fetch` dev route from `vite.web.config.ts` instead of IPC fetch. Secrets can't be saved under `dev:web`.

**Fetching** (`src/main/fetch.ts`):

- undici, with redirects followed hop by hop, re-validating each hop.
- A connect-time DNS guard (`guardedLookup`) refuses private and loopback addresses, except for the exact host the user typed (`allowPrivate` is scoped to that one host).
- Size caps and timeouts.
- URL safety helpers live in `src/shared/url.ts`.

**Persistence.**

- `createPersistence` (`lib/persist.ts`) gives the settings and library stores debounced saves.
- On load, `mergeWithDefaults` fills in anything missing, so a new setting only needs its type in `Settings` and a default in `stores/defaults.ts`.
- The settings store's `sanitize` repairs bad saved values.
- In Electron, data goes to `<userData>/raven/*.json` through an atomic JSON store (`src/main/store.ts`). Secrets go through `safeStorage` and are never written as plain text.
- Save failures surface through `stores/saveNotice.ts`.

**Library model.**

- `LibraryState` holds folders, feeds, articles, and per-article `states` (read/favourite).
- `lib/library.ts` holds pure functions that return new state; `stores/library.ts` wraps them.
- Article ids are stable (`${feedId}:${hash}`), so re-importing never duplicates. One check imports at most 25 articles per feed.

**Accounts.**

- Feeds and folders carry an optional `accountId`; no `accountId` means the Local account.
- `settings.state.account` is the account open in the reader.
- The library store's `view` (and its `folders`, `feedsIn`, `unfiledFeeds`, `unreadCount`, `markAllRead`) is scoped to that account. Display code reads through these, not `library.lib`.
- Switch accounts with `ui.switchAccount`.
- Sync isn't wired yet, so new feeds, imports and exports always go to Local, and a sync account's library stays empty and says so. Helpers are in `lib/accounts.ts`; account state for components comes from `composables/useAccounts.ts`.

**Feeds in, feeds out.**

- `lib/discovery.ts` finds a site's feeds; `lib/feedparse.ts` parses RSS 2.0, RDF, Atom and JSON Feed.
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
- Component tests:
  - Anything that portals (dialogs, menus, selects) needs `mount(..., { attachTo: document.body })`, and assertions on its content query `document`.
  - jsdom has no `Element.prototype.scrollTo`; stub it.
  - Main-process tests start with `// @vitest-environment node`.
- UI copy is plain, specific sentences with typographic apostrophes (`’`). Copy never claims something works that isn't wired (see PRODUCT.md build status).
- No keyboard-shortcut system: it was deliberately left out. Only platform conventions such as Cmd/Ctrl+, for Settings exist.
