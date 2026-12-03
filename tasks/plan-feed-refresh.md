# Plan: Feed refresh for Local

Spec: `spec/SPEC-feed-refresh.md` (approved 2026-12-01). Task list: `tasks/todo-feed-refresh.md`. Capability map: `spec/capability-map.md` (`service-sync` is deferred).

Open questions in the spec were answered with its recommendations: a hidden worker window reuses `feedparse.ts` (no new dependency); with no tray on Linux, closing the window quits; "Keep refreshing when the window is closed" defaults to on.

## How this plan is run

Same rules as `tasks/plan-full-article.md`: the main session orchestrates, one subagent per task, tasks in a wave touch disjoint files, every task is test-first and runs only its own test files, and the orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` at the end of each wave. Subagents do not commit. One branch, `feed-refresh`, off `main`, squash-merged.

| Tier   | Used for                                                    | Tasks                  |
| ------ | ----------------------------------------------------------- | ---------------------- |
| Opus   | Concurrency, lifecycle, process boundaries                  | R1, R5, R6, R7         |
| Sonnet | Regular work that follows a pattern already in the codebase | T0, R2, R3, R4, R8, R9 |
| Haiku  | Mechanical                                                  | R10, R11               |

## What the code showed (affects the order)

- **Parsing is renderer-only.** `lib/feedparse.ts` needs `DOMParser`. Main fetches (guarded fetcher), a hidden sandboxed worker window parses, main saves. The worker is a second renderer entry in electron-vite with its own tiny preload; it exposes only `parse(text, url)`.
- **Everything else main needs already exists in main:** `applyFeedCheck`, `insertNew` and the repository are in `src/main/db`, and `fetch.ts` is the guarded fetcher. Only the _check_ step (`checkFeeds`) lives in the renderer today, so main gets its own run coordinator, with the fetcher, parser and repository injected for tests.
- **Settings are written by the renderer** (debounced, atomic JSON in main). Main must not read the file for the schedule; the renderer pushes the prefs over a new `refresh:setPrefs` call at startup and on every change, so a change applies at once.
- **`dev:web` has no main process.** `backend.ts` supplies a fallback: a renderer-side timer using the existing `checkFeeds` and `recordCheck`. Same store, same UI; only the driver differs.
- **`meta` table already exists** (key/value), so the last-run time needs no new table. Per-feed `etag`, `last_modified` and `last_checked_at` do need columns: one new migration, never editing `0000` or `0001`.
- **Conditional GET touches `fetch.ts`.** `304` is not `ok` today; it must come back as a distinct result, not an error.
- **Window close.** `window-all-closed` in `index.ts` quits on non-macOS and keeps running on macOS (no tray today). It becomes a decision made by a small pure function (`shouldKeepRunning(platform, prefs, trayAvailable)`), tested without Electron.
- **`ArticleList`/counts** already page by keyset and refetch on `articlesVersion`, so the renderer only needs to bump that version and refresh counts when main reports new articles.
- **Sidebar strings** "refreshNotConnected", "fetchingNotConnected" become unused; `catalogs.test.ts` flags unused keys, so they are removed from all 15 catalogs in the same task that stops using them (R9).

## Contracts (fixed before wave 1)

```ts
// src/shared/types.ts
interface RefreshPrefs { mode; intervalMinutes; cron; keepRunning: boolean }   // keepRunning default true
interface RefreshStatus {
  phase: 'idle' | 'running'
  done: number; total: number; failed: number
  lastRunAt: string | null           // ISO, end of last run
}
interface Feed { /* ... */ lastCheckedAt?: string }
interface FeedCheckResult = existing | { feedId; ok: true; notModified: true; etag?; lastModified? }
interface FetchOptions { /* ... */ ifNoneMatch?: string; ifModifiedSince?: string }
interface FetchResult { /* ... */ notModified?: boolean; etag?: string; lastModified?: string }
RavenApi.refresh = {
  now(): Promise<void>                       // joins a running run
  status(): Promise<RefreshStatus>
  onStatus(cb: (s: RefreshStatus) => void): () => void
  setPrefs(p: RefreshPrefs): Promise<void>
}
// src/shared/refresh.ts (pure, both processes)
nextRunAt(prefs: RefreshPrefs, from: Date, lastRunAt: Date | null): Date | null   // null for manual
isDueAtLaunch(prefs, now: Date, lastRunAt: Date | null): boolean
// src/main/refresh/run.ts
runRefresh(deps: { feeds(): Feed[]; fetch: Fetcher; parse(text, url): Promise<ParsedFeed|null>;
  record(check: FeedCheckResult): Promise<number>; onProgress(p): void; concurrency?: number }): Promise<RunSummary>
```

Errors are existing codes (`timeout`, `http`, `network`, `not-a-feed`, `check-failed`); no new code is needed. The worker window failing to start is `check-failed`.

## Waves

- **Wave 0 (T0):** contracts in types, migration `0002`, schema, in-memory backend shape.
- **Wave 1 (R1 to R4, parallel):** scheduling maths, conditional fetch, database support, strings.
- **Wave 2 (R5, R6, parallel):** worker-window parser, run coordinator.
- **Wave 3 (R7, R8, parallel):** main wiring with tray and close behaviour, renderer store with the `dev:web` driver.
- **Wave 4 (R9, R10, parallel):** sidebar and settings UI, dev preview.
- **Wave 5 (R11, then manual):** docs, then the Electron smoke check, recorded under Results.

## Risks

| Risk                                         | Mitigation                                                                                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hidden worker window leaks memory over days  | Create per run, destroy after; test that it is destroyed on success, failure and timeout                                                           |
| Timer drift or sleep/wake skips a run        | Schedule from absolute time with `nextRunAt`; on wake (`powerMonitor` resume) re-evaluate with `isDueAtLaunch`                                     |
| A slow feed holds the run                    | Per-feed 10 s timeout; failures are data; overall run has no deadline but never overlaps                                                           |
| Tray unsupported (Linux)                     | `Tray` creation guarded; no tray means quit-on-close, never an invisible process                                                                   |
| DST / month-end cron errors                  | `nextRunAt` property-style tests across DST changes and month ends                                                                                 |
| Renderer and main both writing the same feed | Main's write is `applyFeedCheck` (one transaction); renderer merge logic in `recordCheck` already tolerates edits; renderer only reads after a run |

## Results

Implemented 2026-12-01, test-first, in one working tree (the orchestrator did the tasks itself instead of dispatching subagents, since none was asked for). `npm test` (1,573 passed), `npm run test:db` (125), `npm run typecheck`, `npm run lint` and `npx electron-vite build` are green.

**Where it differs from the plan**

- `run.ts`, `service.ts` and `closePolicy.ts` live in `src/shared/` as `refreshRun.ts`, `refreshService.ts` and `refreshPolicy.ts`, not in `src/main/refresh/`. The `dev:web` driver runs the very same service, and the renderer can't import from `src/main`.
- `dev:web` has no schedule and no launch run, only Refresh now. Its sample feeds are made up, and a launch run would mark every one as failing.
- The renderer reloads after a run through a new `library.reloadAfterRefresh`, which takes only what a check owns (status, error, kind, site, icon, last-checked) and keeps the reader's edits. `library.run` exposes the write queue to the dev:web driver.
- `RefreshPrefs.keepRunning` also decides whether the timer ticks with no window at all (`refreshTicking`): with it off, closing the window pauses the schedule on macOS too, and opening a window runs a run that is due.
- A refresh is not started when the library opened in an unsaved state (locked, unavailable, wrong profile, or corrupt and unsaved), because nothing would be kept.
- The one-time "Raven keeps refreshing in the background" notice is a system notification, shown once (marker `background-notice` in the raven data folder). It is the only notification; background runs send none.
- A bug found by the run test and fixed: `summary.added += await record(...)` lost counts between concurrent workers.

**Checked in real Electron (not just unit tests)**

- The hidden worker window, with the built preload and page: parsed a feed, answered `null` for a non-feed, handled two parses at once, and left no window behind after close.
- The whole main-process path against a local feed server and a real SQLite database: first run added 2 articles, flagged an unreachable feed `network` without stopping the others and skipped a paused feed; a second run was answered with `304` and added nothing; a new item added exactly 1; a refresh left a read article read.
- The built app, started on an empty profile: migration `0002` applied, the launch run happened and `last_refresh_at` was saved.

**Still to check by hand (R12)**

- A scheduled run with the window open, in the real app against a local feed server, with the schedule set to 15 minutes.
- Closing the window: the menu-bar item (macOS) or tray icon (Linux) appears with Open Raven, Refresh now and Quit; a later run still happens; reopening shows the new items; Quit ends the process; the one-time notice appears once.
- Linux: a desktop with no tray (GNOME without the extension) quits on close, which is decided from `XDG_CURRENT_DESKTOP` and has not been seen on a real desktop.
- The footer states in the real window (`?refresh=running|updated|failed` in `dev:web` shows them), in a dark theme and in Arabic.

**Known limits**

- A renderer-side feed edit writes the feed's whole row, including its status, so an edit made at the same moment a run records a failure can briefly show the older status until the next run. The reload after a run keeps the reader's edit and takes the check's status.
- Refresh fetches don't use the proxy setting yet.
