# Spec Delta: Feed refresh for Local — V1

Status: implemented (2026-12-01); the manual smoke check of the tray and close behaviour is still open, see the plan's Results. Plan: `tasks/plan-feed-refresh.md`; tasks: `tasks/todo-feed-refresh.md`

Module id: `feed-refresh` (see `spec/capability-map.md`). Decided with the user: Local account only; refresh also runs while the window is closed. `service-sync` is a later initiative and is out of scope here.

Original specs: `SPEC.md` (SQLite library; deferred "real feed refresh" to its own spec), `SPEC-feed-discovery.md` (feed parsing and one-time import). This covers only what changes and inherits commands, code style and boundaries from `CLAUDE.md`.

## Objective

A reader who follows feeds in Raven sees new articles arrive without doing anything, on the schedule they chose in Settings › Refresh, and can refresh on demand. Done means every success criterion below passes under `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`.

User: a heavy feed reader on macOS or Linux, who expects a feed reader to be up to date when they open it.

## Current Behavior

| Area           | Today                                                                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Schedule       | `settings.state.refresh` (`interval` 15 min–24 h, `cron`, `manual`) is saved and validated (`lib/cron.ts`), but nothing reads it.                                                                                        |
| Refresh button | Sidebar button is `disabled`, tooltip says fetching isn't connected. Status line says "refresh not connected".                                                                                                           |
| Fetch and save | `checkFeeds` (renderer, concurrent, per-feed result) → `recordCheck` → `applyFeedCheck` → `insertNew` already fetch, parse, dedupe by stable id and cap at 25 new articles per feed per check. Used only by OPML import. |
| Parsing        | `lib/feedparse.ts` lives in the renderer and uses `DOMParser`; the main process has no XML parser.                                                                                                                       |
| Window         | `window-all-closed` handling in `src/main/index.ts`; no tray or menu-bar item, no timers in main.                                                                                                                        |
| Feed state     | `Feed` has `status` and `lastError` but no last-checked time. Every check downloads the full feed (no `ETag` / `Last-Modified`).                                                                                         |

## New Behavior

### Schedule

1. **Refresh mode `interval`:** every N minutes (the saved value) from the last run. **`cron`:** at each time the five-field expression matches, in the reader's local time zone. **`manual`:** no scheduled runs.
2. **A run also happens at launch** (after the window is up) in `interval` and `cron` modes, if the last run is older than the interval, or for `cron` if a scheduled time was missed while Raven was closed. `manual` never runs at launch.
3. Changing the schedule in Settings takes effect immediately, with no restart. An invalid saved cron falls back to the default interval and is reported once.
4. Runs never overlap: if one is still going when the next is due, the due one is skipped, not queued.

### Running while the window is closed

5. **Closing the window does not quit Raven while a schedule is active** (`interval` or `cron`). Raven keeps running with a menu-bar item (macOS) or tray icon (Linux) offering **Open Raven**, **Refresh now** and **Quit**. In `manual` mode, closing the last window behaves as it does today. Quit always quits.
6. The first time Raven keeps running after the window is closed, it says so once (a notice on the window as it closes, or the menu's own label), and Settings › Refresh has a single setting, **Keep refreshing when the window is closed** (default on), so the reader can turn it off.
7. Refreshing in the background never opens a window, steals focus or plays sound. No system notification is sent for new articles (deferred).

### What a run does

8. A run checks every Local feed that is not `paused`, a few at a time (default 6), each with a 10 s timeout, through the existing guarded fetcher. `allowPrivate` is set only for a feed whose own host is private, as import does today.
9. For each result, `applyFeedCheck` records it: new articles are added (same stable ids, same 25-per-check cap), the feed becomes `ok`, or `error` with a coded `lastError`. A failing feed never stops the run, and one feed's failure never hides another's new articles.
10. **Conditional requests:** the feed's `ETag` and `Last-Modified` are stored and sent as `If-None-Match` / `If-Modified-Since`. A `304` counts as a successful check with no new articles and no download. Servers that ignore them behave as today.
11. **Reading state is never touched:** refresh never marks anything read, never changes favourites, and never re-adds an article the reader already has (deletion of articles does not exist yet).
12. The renderer learns of the results without a restart: the unread counts and open lists update, a list the reader is scrolling does not jump (keyset paging already keeps pages stable), and an open article stays open.

### Refresh now and status

13. **The sidebar Refresh button works** for the Local account: pressing it runs a refresh immediately (also while a scheduled run is going: it joins that run instead of starting a second). It is disabled with a clear reason only for a sync account (nothing to refresh there yet).
14. While a run is going, the button shows the existing spinner and the footer status says how far it is ("Refreshing 12 of 40 feeds"), announced politely to screen readers, as import does. When it ends the footer shows **Updated <time>**, plus a count of failing feeds when there are any, which opens Settings › Feeds & folders filtered to them.
15. The footer never claims a schedule that isn't active: `manual` says so, and "refresh not connected" is gone.
16. The last-run time, and each feed's last-checked time and `ETag` / `Last-Modified`, are stored in the database (new migration, never editing a released one) and survive restart.

### Where the work lives (decision needed, see Open Questions)

17. The timer, the run and the saving live in the **main process**, so they continue with no window. Parsing needs a DOM, which main lacks; the recommended approach is a **hidden, sandboxed worker window** that loads the existing renderer parser (`feedparse.ts`) and returns parsed items over a narrow IPC channel, so the one tested parser stays the only parser. The alternative is a main-process XML/HTML parser library, which would mean two parsers to keep identical.

## Commands

```
Dev:        npm run dev
Test:       npm test
DB tests:   npm run test:db
One file:   npx vitest run src/renderer/src/lib/cron.test.ts
Typecheck:  npm run typecheck
Lint:       npm run lint
Migration:  npx drizzle-kit generate
```

## Project Structure

```
src/shared/                 → refresh types, next-run calculation (pure, shared by both processes)
src/main/refresh/           → scheduler, run coordinator, tray/menu-bar item, worker-window bridge
src/main/db/                → schema.ts + drizzle/ migration (feed check metadata, last run)
src/renderer/src/stores/    → refresh store (status, progress); sidebar reads it
src/renderer/src/lib/cron.ts → add nextRun(cron, from) beside validateCron
src/shared/i18n/catalogs/   → new strings, all 15 catalogs
```

## Code Style

Follows `CLAUDE.md`. Errors are codes from `src/shared/errors.ts`, not sentences. Every new user-facing string goes in `en.json` and the other 14 catalogs in the same change, with no English in templates. Logical utilities only. Main-process tests start with `// @vitest-environment node`.

```ts
// The scheduler takes a clock and a run function, so tests need no real timers.
export function createScheduler(deps: {
  now: () => number
  run: () => Promise<void>
  getPrefs: () => RefreshPrefs
}): { start(): void; stop(): void; reschedule(): void }
```

## Testing Strategy

Test-first with Vitest, as the project mandates.

- **Pure units:** `nextRun` for interval and cron (month ends, DST changes, missed-while-closed), the scheduler with a fake clock (no overlap, reschedule on settings change, invalid cron fallback).
- **Run coordinator (node):** a fake fetcher across feeds: one failure doesn't stop others; `304` path; paused feeds skipped; progress events; joining a running run.
- **DB tests (`npm run test:db`):** migration applies on an existing database; check metadata and last-run persist; refresh adds only new articles and leaves read/favourite state alone.
- **Contract suite:** any new `LibraryBackend` method runs in both the SQLite repository and the in-memory backend.
- **Component tests:** sidebar button states, footer text for running / updated / failures / manual / sync account.
- **Smoke check:** one manual pass in the real app against a local feed server: scheduled run with window open, run after window closed, Quit really quits. Recorded in the plan.

## Boundaries

- Always: test first; use the guarded fetcher; surface fetch and save errors as codes; keep all 15 catalogs in step.
- Ask first: adding a dependency (a main-process parser, a cron library), changing the schema beyond the migration described, changing CI.
- Never: edit a released migration; make a network request from the renderer; mark articles read during refresh; send notifications or open windows from a background run; leave the app running after an explicit Quit.

## Success Criteria

1. With `interval` set to 15 minutes and a feed that gains an item, the item appears in the list and the unread count within the interval, with no user action (fake-clock test, plus the manual smoke check).
2. With a `cron` schedule, a run fires at each matching local time and not otherwise; a time missed while Raven was closed triggers one run at launch.
3. With `manual`, nothing runs on a timer or at launch; the Refresh button still works.
4. The Refresh button refreshes Local, shows progress, then **Updated <time>**; pressing it during a scheduled run starts no second run.
5. One feed timing out or returning an error marks only that feed `error` with a coded reason; all other feeds still get their new articles.
6. A feed answering `304` adds nothing, downloads nothing and stays `ok`.
7. Existing read and favourite state is identical before and after a run; no article is duplicated across repeated runs.
8. With a schedule active and **Keep refreshing** on, closing the window leaves Raven running with the menu-bar/tray item, a run still happens, and reopening shows the new articles; **Quit** exits the process. With the setting off, or in `manual`, closing behaves as today.
9. Changing the schedule applies without a restart.
10. A sync account shows no refresh and the existing "nothing downloaded from this service yet" message, unchanged.
11. All new strings exist in all 15 catalogs and pass `catalogs.test.ts` and `i18n.arch.test.ts`.
12. `npm test`, `npm run test:db`, `npm run typecheck`, `npm run lint` pass. PRODUCT.md (Build status: automatic refresh is now real for Local) and CLAUDE.md (a short Refresh section) are updated in the same change.

## Out of Scope (Deferred)

- `service-sync` (Miniflux, FreshRSS, Feedbin): its own spec, built after this.
- Proxy support for refresh fetches: the proxy setting is still not wired anywhere.
- Notifications for new articles, per-feed refresh intervals, and refreshing a single feed from its context menu.
- Launch-at-login so background refresh survives a reboot.
- Fetching each new article's full page during refresh.

## Open Questions

1. **Parser location (item 17).** Hidden worker window reusing `feedparse.ts` (recommended: one parser, no new dependency) or a main-process parser library (simpler lifecycle, a second parser, a new dependency)?
2. **Tray on Linux.** Some desktops hide tray icons. If there is none, should closing the window quit as today, or keep running invisibly? I'd quit, to never leave an invisible process.
3. **Setting copy and default.** Is **Keep refreshing when the window is closed** on by default right for you, given it changes what the close button does?
