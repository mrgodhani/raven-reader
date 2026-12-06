# Capability Map: Feed refresh and sync

Status: approved 2026-12-01 for `feed-refresh` only. `service-sync` is deferred to its own initiative.

Update 2026-12-05: `service-sync` is split so that providers plug into one engine (spec: `spec/SPEC-service-sync.md`, proposed).

Update 2026-12-06: `sync-miniflux` then `sync-greader` (FreshRSS) are specified together as one delta, because both need the same small port change (spec: `spec/SPEC-sync-miniflux-greader.md`, proposed).

| Module id       | Responsibility                                                                                                                           | Depends on     |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `sync-engine`   | Provider port, service registry, engine (push → structure → entries → state), outbox, transport, contract suite, sync status and screens | `feed-refresh` |
| `sync-feedbin`  | Feedbin API v2 adapter and descriptor                                                                                                    | `sync-engine`  |
| `sync-miniflux` | Miniflux REST adapter (delta state mode)                                                                                                 | `sync-engine`  |
| `sync-greader`  | Google Reader API adapter and `client-login` auth; descriptors for FreshRSS, The Old Reader, Inoreader and others                        | `sync-engine`  |

Build order: `sync-engine` + `sync-feedbin` (shipped together) → `sync-miniflux`, `sync-greader` (either order).

## What I found

This is not a regression. Nothing was ever built to fetch new articles after a feed is added:

- The refresh settings (interval, cron, manual) are saved but nothing reads them (`RefreshSettings.vue`, `settings.state.refresh`; no scheduler exists in main or renderer).
- The sidebar refresh button is permanently `disabled` with the tooltip "fetching not connected" (`Sidebar.vue`), and the status line says "refresh not connected".
- The pieces a refresh needs already exist: `checkFeeds` (`lib/importRunner.ts`), `recordCheck` → `applyFeedCheck` → `insertNew` (id-stable, deduplicating, 25 new articles per feed per check), and the guarded fetcher.
- Sync accounts (Miniflux, FreshRSS, Feedbin) store credentials only. No client code exists; their libraries stay empty by design (PRODUCT.md build status).

## Modules

| Module id      | Responsibility                                                                                                                                              | Depends on     |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `feed-refresh` | Fetch new articles for Local feeds: the schedule from Settings (interval / cron / manual), a working Refresh button, per-feed status, honest sidebar status | —              |
| `service-sync` | Miniflux, FreshRSS and Feedbin clients: pull feeds, folders, articles and read/favourite state into a sync account, and push read/favourite changes back    | `feed-refresh` |

Build order: `feed-refresh` → `service-sync`.

Why this split: `feed-refresh` is small, fully local and fixes the reported symptom for Local. `service-sync` is a large body of work (three different APIs, auth, two-way state, conflict rules) and reuses the scheduler and the "refresh now" entry point from the first module, so it must come second. Each can ship alone.

## Interface at the boundary

`feed-refresh` provides one entry point, `refreshAccount(accountId)`, called by the scheduler and the Refresh button. For Local it checks each feed; `service-sync` later plugs in its own implementation for a sync account. The scheduler and button never know which.

## Assumptions I'm making

1. The scheduler runs in the renderer while the app is open (as `importRunner` does), not as a background process after the window closes.
2. A check also runs once shortly after launch, then follows the schedule. "Manual" mode means launch-only checks are also off.
3. `cron` mode is evaluated in the reader's local time zone.
4. A paused feed is skipped; a feed in error is retried on the next run.
5. The proxy setting stays out of scope (separate, already listed as not wired).
6. Refresh never marks anything read, and the 25-articles-per-check cap stays.

## Open questions

1. Is the split into two modules right, or do you want only `feed-refresh` now (fixes Local) and `service-sync` as a later initiative?
2. Which service should `service-sync` start with, or all three together? I'd suggest Miniflux first (simplest token API), one service per spec.
3. Should the scheduler also run while the window is closed (macOS dock / Linux tray), or only while Raven is open?
