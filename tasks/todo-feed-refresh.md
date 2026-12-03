# Tasks: Feed refresh for Local

Plan: `tasks/plan-feed-refresh.md`. Spec: `spec/SPEC-feed-refresh.md`.

Each task is run by one subagent on the model named in its title, test-first. A subagent edits only the files listed and runs only its own test files; the orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` at the end of every wave. Tasks in the same wave run in parallel.

## Wave 0 (1 agent)

- [x] T0 [Sonnet]: Contracts, schema and migration
  - Acceptance: `RefreshPrefs.keepRunning`, `RefreshStatus`, `Feed.lastCheckedAt`, the `notModified` check result, the `FetchOptions` and `FetchResult` conditional fields and `RavenApi.refresh` exist as in the plan's Contracts; the default for `keepRunning` is `true` and `sanitize` repairs a non-boolean; `feeds` gains `etag`, `last_modified`, `last_checked_at` through a generated migration `0002`; an existing database migrates with its data intact; the sample and in-memory states still typecheck.
  - Verify: `npm run typecheck`, `npm run test:db`, `npx vitest run src/renderer/src/stores/settings.test.ts`
  - Depends on: none
  - Files: `src/shared/types.ts`, `src/main/db/schema.ts`, `drizzle/*` (generated), `src/renderer/src/stores/defaults.ts`, `src/renderer/src/stores/settings.ts` (+ tests)

## Wave 1 (4 agents in parallel)

- [x] R1 [Opus]: Next-run maths
  - Acceptance: `nextRunAt` returns, for `interval`, last run + N minutes (or now if never run); for `cron`, the next local-time match strictly after `from`, correct across month ends, leap days and DST changes (a nonexistent hour is skipped, a repeated hour fires once); `null` for `manual`; an invalid cron falls back to the default interval and reports it. `isDueAtLaunch` is true when the interval has elapsed or a cron time was missed since `lastRunAt`, never for `manual`. `cron.ts` reuses its existing validation.
  - Verify: `npx vitest run src/shared/refresh.test.ts src/renderer/src/lib/cron.test.ts`
  - Depends on: T0
  - Files: `src/shared/refresh.ts` (+ test), `src/renderer/src/lib/cron.ts` (+ test) only to export the field parser

- [x] R2 [Sonnet]: Conditional requests in the fetcher
  - Acceptance: `ifNoneMatch` / `ifModifiedSince` become `If-None-Match` / `If-Modified-Since` request headers (sanitised, no newlines); a `304` returns `{ ok: true, notModified: true, status: 304 }` with no body; `etag` and `lastModified` response headers are returned on every success; redirects re-validate as before and carry the headers only to the same origin.
  - Verify: `npx vitest run src/main/fetch.test.ts`
  - Depends on: T0
  - Files: `src/main/fetch.ts` (+ test)

- [x] R3 [Sonnet]: Library support for refresh
  - Acceptance: `applyFeedCheck` stores `etag`, `last_modified` and `last_checked_at` on every check, treats `notModified` as success with zero new articles, and a failed check keeps the old `etag`; new `LibraryBackend` methods `refreshableFeeds()` (Local feeds that are not `paused`) and `lastRefreshAt()` / `setLastRefreshAt(iso)` (in `meta`) exist in the interface, `libraryIpc.ts` (validated), preload, `ipc.ts`, the SQLite repository and the in-memory backend, with cases in the shared contract suite; read and favourite state is unchanged by a check.
  - Verify: `npm run test:db`, `npx vitest run src/shared/backendContract src/main/libraryIpc.test.ts src/renderer/src/lib/libraryBackend.test.ts`
  - Depends on: T0
  - Files: `src/shared/backendContract.ts`, `src/main/libraryIpc.ts`, `src/preload/index.ts`, `src/main/ipc.ts` (library handlers only), `src/main/db/repository.ts`, `src/main/db/articles.ts`, `src/renderer/src/lib/libraryBackend.ts` (+ tests). Over five files, but it is the one mechanical change CLAUDE.md prescribes for a library method.

- [x] R4 [Sonnet]: New strings
  - Acceptance: strings for Refresh now, Refreshing N of M feeds, Updated <time>, N feeds couldn't be checked, manual-mode status, sync-account disabled reason, the Keep-refreshing setting and its description, the tray/menu-bar items (Open Raven, Refresh now, Quit) and the one-time "Raven keeps refreshing in the background" notice exist in all 15 catalogs, following `TRANSLATING.md`; the TRANSLATING status table is updated. Old "not connected" keys stay until R9 stops using them.
  - Verify: `npx vitest run src/shared/i18n src/renderer/src/i18n.arch.test.ts`
  - Depends on: T0
  - Files: `src/shared/i18n/catalogs/*.json`, `src/shared/i18n/TRANSLATING.md`

## Wave 2 (2 agents in parallel)

- [x] R5 [Opus]: Worker-window parser
  - Acceptance: a second renderer entry (hidden page plus its own preload exposing only `parse(text, url)`) runs `parseFeed`; main creates the window sandboxed, no network, no navigation, CSP set, parses over IPC with a size limit and a timeout, and destroys it after the run (success, failure and timeout all destroy it); the parser result equals `parseFeed` for the discovery fixtures; the build config emits the entry in dev and production.
  - Verify: `npx vitest run src/main/refresh/parser.test.ts`, `npx electron-vite build`
  - Depends on: T0
  - Files: `src/main/refresh/parser.ts` (+ test), `src/renderer/refresh-worker.html`, `src/renderer/src/refreshWorker.ts` (+ test), `src/preload/refreshWorker.ts`, `electron.vite.config.ts`

- [x] R6 [Opus]: Run coordinator
  - Acceptance: `runRefresh` checks the given feeds six at a time through the injected fetcher (10 s timeout, `allowPrivate` only for a feed's own private host), sends stored validators, parses with the injected parser, records each result, and reports progress; a failure, a throw or a `304` never stops the others; a joined second call returns the same promise (no overlap); the summary has counts of feeds, failed and new articles; nothing is marked read.
  - Verify: `npx vitest run src/main/refresh/run.test.ts`
  - Depends on: R2, R3
  - Files: `src/main/refresh/run.ts` (+ test)

## Wave 3 (2 agents in parallel)

- [x] R7 [Opus]: Main-process wiring, tray and close behaviour
  - Acceptance: a refresh service owns the timer (scheduling from `nextRunAt`, re-evaluated on prefs change and on system resume), runs at launch when `isDueAtLaunch`, skips a due run while one is going, persists the last-run time, and pushes `RefreshStatus` to every window; `refresh:now`, `refresh:status` and `refresh:setPrefs` are handled and validated; `shouldKeepRunning` decides the close behaviour (schedule active and `keepRunning` and a tray exists, else today's behaviour); macOS menu-bar item and Linux tray offer Open Raven, Refresh now and Quit; Quit always exits; with no tray support closing quits; the first background close shows the one-time notice; background runs open no window and send no notification.
  - Verify: `npx vitest run src/main/refresh src/main/ipc.test.ts`, `npx electron-vite build`
  - Depends on: R1, R4, R5, R6
  - Files: `src/main/refresh/service.ts`, `src/main/refresh/closePolicy.ts`, `src/main/refresh/tray.ts` (+ tests), `src/main/index.ts`, `src/main/ipc.ts` (refresh handlers), `src/preload/index.ts`

- [x] R8 [Sonnet]: Renderer refresh store and `dev:web` driver
  - Acceptance: `stores/refresh.ts` holds `RefreshStatus`, pushes prefs to the bridge on load and on every change, exposes `refreshNow()`, and on a status change that ended a run bumps `articlesVersion` and refreshes counts; `backend.ts` supplies the `dev:web` driver (a renderer timer using `nextRunAt`, `checkFeeds` and `recordCheck`, one run at a time); a sync account's refresh is a no-op that reports "nothing to refresh".
  - Verify: `npx vitest run src/renderer/src/stores/refresh.test.ts src/renderer/src/lib/backend.test.ts`
  - Depends on: R3
  - Files: `src/renderer/src/stores/refresh.ts`, `src/renderer/src/lib/backend.ts` (+ tests), `src/renderer/src/main.ts` or the app bootstrap

## Wave 4 (2 agents in parallel)

- [x] R9 [Sonnet]: Sidebar button, footer and the setting
  - Acceptance: the Refresh button is enabled for Local and disabled with its reason for a sync account; it spins while running; the footer shows "Refreshing N of M feeds" (polite live region), then "Updated <time>", with a failing-feeds count that opens Settings › Feeds & folders filtered to errors; `manual` says so; the "refresh not connected" strings are gone from the code and all 15 catalogs; Settings › Refresh has the Keep-refreshing switch bound to `keepRunning`; no hardcoded English, logical utilities only, touch targets and `aria` as DESIGN.md requires.
  - Verify: `npx vitest run src/renderer/src/components/shell src/renderer/src/components/settings src/renderer/src/i18n.arch.test.ts src/shared/i18n`
  - Depends on: R4, R8
  - Files: `src/renderer/src/components/shell/Sidebar.vue`, `src/renderer/src/components/settings/RefreshSettings.vue`, `src/renderer/src/components/settings/SettingsPage.vue` only if the filter needs it, `src/shared/i18n/catalogs/*.json` (remove the old keys only) (+ tests)

- [x] R10 [Haiku]: Dev preview states
  - Acceptance: `?refresh=running`, `?refresh=updated`, `?refresh=failed` open the sidebar in each footer state; the header comment lists them.
  - Verify: `npx vitest run src/renderer/src/dev`
  - Depends on: R8
  - Files: `src/renderer/src/dev/preview.ts` (+ test)

## Wave 5

- [x] R11 [Haiku]: Docs
  - Acceptance: PRODUCT.md Build status says automatic refresh is real for Local (and still not wired for sync accounts or the proxy) with the dated decisions; CLAUDE.md gains a short Refresh section (where the timer, run, worker window and close policy live); DESIGN.md changes only if the footer or button states altered the system.
  - Verify: read-through; `npm run lint`
  - Depends on: R9
  - Files: `PRODUCT.md`, `CLAUDE.md`, `DESIGN.md`

- [~] R12 [manual] (part done: see Results in the plan; tray and close behaviour still to check by hand): Electron smoke check, recorded under Results in the plan
  - Acceptance: against a local feed server in the packaged-like dev app: a scheduled run with the window open adds a new item; closing the window keeps the tray/menu-bar item and a later run still happens; reopening shows the item; Quit ends the process; `manual` mode never runs on a timer; a failing feed is flagged while others update.
  - Verify: `npm run dev`, then the steps above
  - Depends on: R11
  - Files: `tasks/plan-feed-refresh.md` (Results)
