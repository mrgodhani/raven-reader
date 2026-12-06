# Plan: Service sync — provider engine and Feedbin

Spec: `spec/SPEC-service-sync.md` (approved 2026-12-05). Task list: `tasks/todo-service-sync.md`. Capability map: `spec/capability-map.md`. Modules: `sync-engine` and `sync-feedbin`, shipped together.

## Decisions taken with the spec (2026-12-05)

1. **Structure is pull-only in V1.** Feeds and folders of a sync account are read-only in Raven. The port's `structureWrite` is empty.
2. **The first sync downloads** all unread entries, all starred entries, and the last 30 days.
3. **Sync follows Local's refresh exactly:**
   - the same schedule (interval, cron or manual) and the same launch run when one is due;
   - the same background run with the window closed, and the same tray Refresh now;
   - `manual` means no scheduled sync, as for Local.
4. **One folder per feed, as Raven does.** A feed in several Feedbin tags goes in the first, alphabetically.
5. **Next providers:** Miniflux, then the Google Reader API family, each as its own module on this engine. Neither is in this plan.
6. **The user runs the Feedbin smoke check** (spec criterion 12) with their own account.

## How this plan is run

The same rules as `tasks/plan-ai-digest.md`:

- The main session orchestrates, with one subagent per task.
- Tasks in a wave touch disjoint files.
- Every task is test-first and runs only its own test files.
- At the end of each wave the orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`.
- Subagents do not commit. The orchestrator commits once per green wave.
- Branch: `claude/service-sync-179648373918507` (PR #59). The spec, plan and task list are on `main` (#58). Squash-merged.

Approving this plan approves running it this way.

| Tier   | Used for                                                              | Tasks                                 |
| ------ | --------------------------------------------------------------------- | ------------------------------------- |
| Opus   | Secrets, process boundaries, concurrency, two-way state, the contract | P2, P4, P6, C1, F1, E1, E2, I1        |
| Sonnet | Work that follows a pattern already in the codebase                   | T0, T1, T2, P1, P3, P5, R1–R5, A1, X1 |
| Haiku  | Mechanical                                                            | D1                                    |

## What the code showed (affects the order)

- **The renderer owns the account list.** `settings.state.accounts` is in `settings.json`, written by the renderer. Main needs it to know which accounts to sync, so the refresh-prefs pattern is copied:
  - `src/main/sync/accounts.ts` reads the saved list at startup, as `refresh/prefs.ts` does;
  - `stores/sync.ts` pushes it with `sync.setAccounts` on load and on every change;
  - main validates it and rebuilds it from known fields.
- **Secrets are written by the renderer today.** `AccountsSettings.save()` calls `secrets.set('account.<id>')` with no check. I1 moves the write into main's `sync.verifyAndSave`, which verifies first when the service has an adapter, and makes `secretsIpc.ts` refuse `account.*` writes, as it already refuses `ai.*`. `delete` stays allowed, because removing an account deletes its key from the renderer. Main reads the secret with `SecretStore.get('account.<id>')`, which already exists.
- **Read and favourite writes live in `src/main/db/articles.ts`:**
  - `setRead` is one transaction over chunks.
  - `toggleFavourite` is an `UPDATE … RETURNING`.
  - `markAllRead` returns the ids it changed.

  P6 queues the outbox inside the same statements' transactions. It queues only rows whose value really changed (`WHERE is_read <> ?`, `RETURNING`), and only for feeds with an `account_id`. That gives "read then unread sends nothing" without storing a base value: a queued row exists only while the value differs from what the service last confirmed, so a second change to the same field deletes it.

- **The refresh service runs one runner** (`src/shared/refreshService.ts`, `runNow`). E2 adds one optional dependency, `afterRun?: () => Promise<void>`, awaited inside `runNow` after the Local run and before `lastRunAt` is saved. Then sync inherits the schedule, the launch run, no-overlap, the tray and window-closed behaviour with no second scheduler. `index.ts` passes `() => syncService.syncAll()`. Existing refresh tests are unchanged, because the hook is optional.
- **The renderer holds every account's feeds and folders in `library.lib`, and a `flags` map** keyed by article id (`stores/library.ts`). `reloadAfterRefresh` merges only fields a check owns, which is wrong for sync, where feeds come and go. R1 adds `reloadAccount(accountId)`:
  - it replaces that account's folders and feeds from `loadMeta()`;
  - it drops `flags` entries for article ids with the prefix `<accountId>:`, except while `pendingWrites > 0`;
  - it bumps `articlesVersion` and refreshes counts.

  It assigns `lib.value` directly, like `reloadAfterRefresh`, so no `MetaChange` is sent back. R1 tests that it isn't.

- **`refresh.canRefresh` is `account === 'local'`** (`stores/refresh.ts`). R1 makes it true for a sync account whose service has an adapter, and routes the button to `sync.syncNow(account)` for such accounts.
- **The AI transport is tested with undici's `MockAgent`** passed as `dispatcher` (`src/main/ai/transport.test.ts`). P4 copies that. Each protocol's "mock server" is a set of `MockAgent` interceptors serving a neutral `MockAccount`, so nothing listens on a port and https rules stay real in tests.
- **Migrations:** `drizzle/0000` to `0003`. T1 adds `0004_*` via `npx drizzle-kit generate`.
- **Error codes are a closed list** in `src/shared/errors.ts`, each with a translated message, and `catalogs.test.ts` fails on unused keys. So T2 adds the four `sync-*` codes and their messages in all 15 catalogs together.
- **Account ids are `<service>-<base36 time>`,** with no `:`. Local ids `<accountId>:f:…` can still be split safely, and P1 escapes remote ids anyway.
- **Patterns to copy:**
  - `src/shared/ai/providers.ts` (a data-only registry) for `services.ts`;
  - `src/main/ai/adapters/types.ts` (pure strategies tested on fixtures) for adapters;
  - `src/shared/backendContract.ts` (one suite run by every implementation) for `providerContract.ts`;
  - `refresh/prefs.ts` for reading saved accounts;
  - `i18n.arch.test.ts` for `sync.arch.test.ts`.

## Small departures from the spec (approved with this plan)

1. **No base value in `sync_outbox`.** The spec's columns stand. Coalescing works because only real changes are queued (see above).
2. **`afterRun` hook instead of a separate scheduler.** This is how decision 3 is met. The spec's "the refresh service's run calls Local refresh, then `syncService.syncAll()`" is the same thing.
3. **`sync.setAccounts` joins the bridge** (main must know the account list). It is internal, not reader-facing.

## Contracts (fixed before wave 1)

```ts
// src/shared/sync/types.ts (T0): as in the spec's "The port", plus:
export const FIRST_SYNC_DAYS = 30
export const SYNC_TIMEOUT_MS = 15_000
export const SYNC_MAX_BODY_BYTES = 20 * 1024 * 1024
export const PUSH_DEBOUNCE_MS = 5_000
export const DEFAULT_RETRY_AFTER_MS = 5 * 60_000
export type StructureOp = 'subscribe' | 'unsubscribe' | 'rename' | 'move' | 'folders' // reserved; V1 uses none
export interface SyncAccountRef { id: string; service: SyncService; serverUrl: string; username: string }
export interface AccountSyncStatus { accountId: string; phase: SyncPhase; lastSyncAt: string | null; error: CodedError | null; pending: number }
export type SyncPhase = 'idle' | 'syncing' | 'synced' | 'failed' | 'needs-sign-in' | 'unsupported'
export function parseAccountRefs(value: unknown): SyncAccountRef[] // rebuilds from known fields, drops bad rows
export function parseVerifyInput(value: unknown): VerifyInput | null

// src/shared/sync/services.ts (T0)
export const SERVICES: Record<SyncService, ServiceDescriptor> // feedbin → protocol 'feedbin'; miniflux, freshrss → protocol null
export function serviceOf(id: SyncService): ServiceDescriptor
export function isSyncable(service: SyncService): boolean // protocol !== null

// src/shared/sync/ids.ts (P1)
export function localFeedId(accountId: string, remoteFeedId: string): string    // `${accountId}:f:${esc(remoteFeedId)}`
export function localArticleId(accountId: string, remoteEntryId: string): string // `${accountId}:a:${esc(…)}`
export function localFolderId(accountId: string, name: string): string          // `${accountId}:d:${esc(name)}`
export function remoteIdOf(localId: string): { accountId: string; kind: 'f' | 'a' | 'd'; remoteId: string } | null

// src/main/sync/protocols/types.ts (T0): SyncProvider, SyncContext as in the spec
// src/main/sync/protocols/index.ts (F1): export const PROTOCOLS: Record<ProtocolId, () => SyncProvider>

// src/main/db/sync.ts (P5)
export function readSyncState(db, accountId): SyncStateRow | null
export function writeSyncState(db, accountId, patch: Partial<SyncStateRow>): void
export function pendingChanges(db, accountId, limit): OutboxRow[]
export function dropChanges(db, accountId, keys: Array<{ articleId: string; field: 'read' | 'favourite' }>): void
export function pendingCount(db, accountId): number
export function pendingKeys(db, accountId): Set<string> // `${articleId}|${field}`

// RavenApi.sync (T0 types and stubs; I1 handlers)
verifyAndSave(input: VerifyInput): Promise<{ ok: true } | { ok: false; error: CodedError }>
syncNow(accountId: string): Promise<void>
status(): Promise<AccountSyncStatus[]>
setAccounts(accounts: SyncAccountRef[]): Promise<void>
onStatus(listener: (s: AccountSyncStatus) => void): () => void
```

**String keys (fixed so R4 can write them in parallel with R1 to R3).** The English is in `en.json` from the start of wave 5:

- `shell.sidebar.syncing`, `synced`, `syncNever`, `syncFailed`, `syncSignIn`, `syncUnsupported` (these replace `syncNotConnected`), `syncAccount` (the Refresh tooltip), `syncSettings` (the link to Settings › Accounts), `addFeedOnService`.
- `shell.accounts.needsSignIn` (the account switcher's badge).
- `settings.accounts.verifying`, `credentialsRejected`, `lastSynced`, `neverSynced`, `syncingNow`, `syncFailed`, `pendingChanges` (plural), `syncNow`, `signInAgain`, `signInTitle`, `signInDescription`, `needsSignIn`, `syncUnavailable`, `syncingDescription`, `removePending` (plural).
- `settings.feeds.managedOnService`, `settings.feeds.openService`.
- `list.empty.syncFirstTitle`, `list.empty.syncFirstBody` (a sync account's list before its first sync).
- `sync.preview.*`: none, because preview text reuses the keys above.

## Waves

| Wave | Tasks              | Why together                                                                      |
| ---- | ------------------ | --------------------------------------------------------------------------------- |
| 0    | T0, T1, T2         | Contracts, schema and error codes, so every later task typechecks against them    |
| 1    | P1, P2, P3, P4, P5 | Pure modules, the transport and the sync tables: disjoint files                   |
| 2    | P6, C1             | Outbox in the article writes; the contract suite, `MockAccount` and fake provider |
| 3    | F1, E1             | Feedbin adapter on the contract suite; the engine on the fake provider            |
| 4    | E2, I1             | Service, refresh hook, IPC, secret routing, `index.ts` wiring                     |
| 5    | R1, R2, R3, R4, R5 | Renderer: stores, sidebar, Settings, read-only Feeds & folders, strings, preview  |
| 6    | A1, X1, D1         | Architecture test, performance gate, docs                                         |
| —    | Smoke check (user) | Real Feedbin account                                                              |

**Checkpoints:**

- **After wave 3:** the engine syncs the fake provider in both modes and the Feedbin adapter passes the contract. This is the riskiest point; stop and review with the human if the port needed changing.
- **After wave 4:** a dev build syncs against a recorded Feedbin `MockAccount` wired in place of the real dispatcher (test-only).
- **After wave 6:** every spec criterion except the smoke check.

## Risks and mitigations

| Risk                                                                               | Impact | Mitigation                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixtures written from docs differ from real Feedbin responses                      | High   | The adapter validates shapes strictly and fails with `sync-bad-response` rather than guessing. The smoke check (user) records real responses, and the fixtures are corrected from them.             |
| The port is Feedbin-shaped after all                                               | High   | The fake provider runs in delta mode (Miniflux's shape) and with session expiry (Google Reader's shape) from wave 2, and E1 to E5 gate the boundary. A port change after wave 3 needs a spec delta. |
| A large first sync (thousands of unread) blocks the UI or the database             | Med    | Batched transactions in main; renderer reloads once per sync, not per page; X1 checks the 50,000-article gates.                                                                                     |
| The secret leaks through an error or log                                           | High   | Auth is applied only inside the transport. Errors are codes only. P4 and I1 assert, across all error paths, that no secret or `Authorization` value appears.                                        |
| A renderer `MetaChange` overwrites synced structure                                | Med    | The Feeds & folders UI is read-only for sync accounts (R3). `libraryIpc` refuses upserts and deletes of feeds and folders whose account is syncable (I1). Reloads assign rather than diff (R1).     |
| A refresh run gets longer because sync now runs inside it                          | Low    | Sync is one request at a time per account, and no-change syncs cost six requests. The footer status for Local is published before sync starts.                                                      |
| Feedbin's `since` behaviour (created_at, microseconds) duplicates or skips entries | Med    | The cursor is the exact server string, saved after each stored page. The engine test resumes after every page (spec criterion 5).                                                                   |

## Known limitations (found while building; not in V1 unless noted)

- **Unplaceable ids** (fixed in E2): unread or starred ids whose feed isn't in the account are remembered in memory per account, so they are fetched once per launch, not on every sync.
- **Delta-mode first sync** (for `sync-miniflux`): the port's delta state can't name missing ids, so a delta provider's first sync brings only the 30-day window, not "all unread and starred". The Miniflux spec must close this, for example with an adapter-side first-sync fetch of unread and starred entries. That is a port change, so it needs a spec delta.
- **Entries of a feed subscribed between the structure and entries steps** are skipped, and the cursor moves past them. In snapshot mode, unread or starred ones come back through `entriesByIds` on the next sync; read ones are lost. This is rare and acceptable for V1.
- **YouTube entries from a sync service** aren't recognised as YouTube video, because Local only does that from a feed's own YouTube tags. Deferred.
- Queueing only real changes (P6) makes Local's mark all read + Undo of 11,372 articles about 20% slower: 640 ms to 775 ms locally. It has no target. Its perf test now has an explicit 30 s timeout, because on CI runners it takes 3 to 5 s, even on `main`, and was failing on Vitest's default 5 s.
- The renderer can't read an adapter's `structureWrite` (capabilities live in main), so Feeds & folders is read-only for any service with an adapter (R3). True for every V1 adapter; an adapter that gains structure writes needs a capabilities field on its descriptor.
- Unread counts at launch are slower in the app than `perf.test.ts` shows, and that predates sync. The app never runs `ANALYZE`; the perf test does. With no statistics, Local counts on 50,000 articles take about 121 ms locally (38 ms with them), and about 151 ms once a 5,000-entry sync account is added. With statistics and the sync account, the planner scans `articles_feed_recent` and takes about 108 ms. An index on `articles (is_read, feed_id)` brings Local and sync-account counts to about 20 ms either way. That needs a migration, so it's proposed as its own change, not part of this one. X1's gates (Local open, sync account open) pass locally at about 110 ms and 25 ms against 200 ms.

## Open questions

None blocking. The fixture correction after the smoke check may change adapter mapping details, but not the port.
