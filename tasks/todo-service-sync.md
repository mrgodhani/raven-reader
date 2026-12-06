# Tasks: Service sync — provider engine and Feedbin

Plan: `tasks/plan-service-sync.md`. Spec: `spec/SPEC-service-sync.md`.

Each task is run by one subagent on the model named in its title, test-first. A subagent edits only the files listed and runs only its own test files. At the end of every wave the orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`, and commits. Tasks in the same wave run in parallel. Main-process tests start with `// @vitest-environment node`. No task adds an npm dependency. "Spec n" means behaviour n in the spec; "E n" means extensibility criterion n.

## Wave 0 (3 agents)

- [x] T0 [Sonnet]: Sync contracts, service registry and bridge stubs
  - Acceptance:
    - `src/shared/sync/types.ts` holds the port's neutral types, capabilities, constants, `AccountSyncStatus` and `SyncPhase`, with `parseAccountRefs` and `parseVerifyInput`. The validators rebuild from known fields only and reject unknown services, account ids over 200 characters, and secrets over 4,096 characters.
    - `src/shared/sync/services.ts` holds `SERVICES` (Feedbin → protocol `feedbin`, fixed `https://api.feedbin.com`; Miniflux and FreshRSS → protocol `null`), `serviceOf` and `isSyncable`. `lib/accounts.ts` takes `SERVICE_NAMES` and `accountHost` from it, with behaviour unchanged.
    - `src/main/sync/protocols/types.ts` declares `SyncProvider` and `SyncContext`.
    - `RavenApi.sync` is typed. The preload invokes `sync:*` and subscribes to `sync:status`. `backend.ts` gives `syncBridge()` (plain data); under `dev:web` `verifyAndSave` answers `needs-desktop`, and `status` returns `[]`.
    - Every existing fake of `RavenApi` gains a `sync` stub, so typecheck passes.
  - Verify: `npm run typecheck`, `npx vitest run src/shared/sync src/renderer/src/lib/accounts.test.ts src/renderer/src/lib/backend.test.ts`
  - Depends on: none
  - Files: `src/shared/sync/types.ts` (+ test), `src/shared/sync/services.ts` (+ test), `src/main/sync/protocols/types.ts`, `src/shared/types.ts`, `src/preload/index.ts`, `src/renderer/src/lib/backend.ts` (+ test), `src/renderer/src/lib/accounts.ts`, plus one-line stubs in existing `RavenApi` fakes. That's over five files, because the contract must land at once to typecheck.

- [x] T1 [Sonnet]: `sync_state` and `sync_outbox` tables and their migration
  - Acceptance:
    - `schema.ts` declares the tables with the spec's columns: `sync_state` keyed by `account_id`; `sync_outbox` keyed by `(account_id, article_id, field)`, with `field` in `read`/`favourite`, `value` boolean, `queued_at` not null, and an index on `account_id`.
    - `npx drizzle-kit generate` writes `drizzle/0004_*.sql`, its snapshot and the journal entry. The SQL is read and looks right. No released migration is edited.
    - `schema.test.ts` shows the migration applies to a fresh database and to one at `0003` with articles, which are untouched.
  - Verify: `npm run test:db -- src/main/db/schema.test.ts`
  - Depends on: none
  - Files: `src/main/db/schema.ts`, `drizzle/0004_*.sql`, `drizzle/meta/*`, `src/main/db/schema.test.ts`

- [x] T2 [Sonnet]: `sync-*` error codes and their messages
  - Acceptance:
    - `ERROR_CODES` gains `sync-auth`, `sync-rate-limit`, `sync-server` and `sync-bad-response`, each with a message key.
    - The messages are written in `en.json` first, then in all 14 other catalogs as drafts, in plain, specific sentences that never quote a service's own text. `TRANSLATING.md` status rows are updated.
    - `errors.test.ts` and `catalogs.test.ts` pass.
  - Verify: `npx vitest run src/shared/errors.test.ts src/shared/i18n`
  - Depends on: none
  - Files: `src/shared/errors.ts` (+ test), `src/shared/i18n/catalogs/*.json`, `src/shared/i18n/TRANSLATING.md`

## Wave 1 (5 agents)

- [x] P1 [Sonnet]: Local ⇄ remote ids
  - Acceptance:
    - `src/shared/sync/ids.ts` implements the plan's contract. Remote ids are escaped so `:` and `%` can't collide. `remoteIdOf` returns `null` for Local ids and malformed input.
    - Round-trip tests cover integers, 64-bit decimal strings above 2^53, hex and ObjectId strings, ids containing `:`, and folder names containing `:` and non-Latin text (E5).
  - Verify: `npx vitest run src/shared/sync/ids.test.ts`
  - Depends on: T0
  - Files: `src/shared/sync/ids.ts` (+ test)

- [x] P2 [Opus]: Reconciliation (snapshot and delta)
  - Acceptance:
    - `src/shared/sync/reconcile.ts` exports `reconcileSnapshot(local, snapshot, pending)` and `reconcileDelta(local, delta, pending)`. Both return `{ read, unread, favourite, unfavourite }` lists of local article ids and never touch an id in `pending` (keyed `id|field`).
    - Snapshot: read = not in `unread`; favourite = in `starred`. Ids present remotely but not locally are returned separately as `missing`, for `entriesByIds`.
    - Delta: applies only the fields present in each change; ids not held locally are ignored.
    - Property-style tests: reconciling the same input twice yields no changes the second time, and pending ids are never changed.
  - Verify: `npx vitest run src/shared/sync/reconcile.test.ts`
  - Depends on: T0
  - Files: `src/shared/sync/reconcile.ts` (+ test)

- [x] P3 [Sonnet]: Structure → `MetaChange`
  - Acceptance:
    - `src/shared/sync/structure.ts` exports `structureChange(accountId, current: LibraryMeta, remote: RemoteFeed[]): MetaChange`, touching only that account's feeds and folders.
    - A feed in several folders goes in the first, alphabetically, by a locale-independent case fold. A feed in none is unfiled. Folders no feed uses are deleted. Renames and moves are upserts. Feeds missing remotely are deleted. Icons are kept when the service sends none.
    - A new feed gets a colour by the same rule Local uses. A feed's `status` stays `ok`, because the service, not Raven, checks feeds.
    - Tests cover add, rename, move, remove, a renamed folder, a feed with two tags, and that no other account's items appear in the change.
  - Verify: `npx vitest run src/shared/sync/structure.test.ts`
  - Depends on: T0, P1 (ids; P3 may stub with the contract until P1 lands in the same wave)
  - Files: `src/shared/sync/structure.ts` (+ test)

- [x] P4 [Opus]: Restricted transport and auth strategies
  - Acceptance:
    - `createSyncTransport({ origin, auth, dispatcher?, allowPrivateHost? })` sends only to `origin`, which must be https when the descriptor's server is fixed. It refuses redirects (an error, never followed), URLs with credentials, other hosts and ports, bodies over `SYNC_MAX_BODY_BYTES`, and requests past `SYNC_TIMEOUT_MS`, and it honours the abort signal.
    - Status mapping: `401`/`403` → `sync-auth`; `429` → `sync-rate-limit` with `retryAfterMs` from `Retry-After` (seconds or HTTP date, else the default); `5xx` → `sync-server`; network failures → `network` or `timeout`; `304` is returned as `notModified`, not as an error.
    - `auth/basic.ts` and `auth/tokenHeader.ts` apply credentials per request. The strategy interface has `onUnauthorized(): Promise<boolean>` (renew once), which `client-login` will implement later.
    - No error, thrown value or log line contains the secret or the `Authorization` value, asserted across every error path. Tests use undici's `MockAgent`.
  - Verify: `npx vitest run src/main/sync/transport.test.ts src/main/sync/auth`
  - Depends on: T0
  - Files: `src/main/sync/transport.ts` (+ test), `src/main/sync/auth/basic.ts`, `src/main/sync/auth/tokenHeader.ts`, `src/main/sync/auth/types.ts`, `src/main/sync/auth/auth.test.ts`

- [x] P5 [Sonnet]: Sync state and outbox queries
  - Acceptance:
    - `src/main/db/sync.ts` implements the plan's contract over T1's tables.
    - `removeAccountData` in `repository.ts` also deletes the account's `sync_state` and `sync_outbox` rows, in its existing transaction.
    - Database tests cover reading and writing state (including `validators_json` round-trip), listing pending changes oldest first with a limit, dropping by key, counts, and removal.
  - Verify: `npm run test:db -- src/main/db/sync.test.ts src/main/db/repository.test.ts`
  - Depends on: T1
  - Files: `src/main/db/sync.ts` (+ test), `src/main/db/repository.ts`, `src/main/db/repository.test.ts`

## Wave 2 (2 agents)

- [x] P6 [Opus]: Queue local changes in the same transaction
  - Acceptance:
    - `setRead`, `toggleFavourite` and `markAllRead` in `src/main/db/articles.ts` change only rows whose value really changes. In the same transaction, they queue each changed article of a feed that has an `account_id` in `sync_outbox`: insert the target value, or delete the row if one exists (a second change returns the value to the one last confirmed by the service).
    - Local articles queue nothing. `repository.ts` calls an injected `onQueued(accountIds)` after commit, for the debounced push.
    - Database tests: read then unread leaves no row; star then unstar leaves none; Mark all read queues exactly the changed ids; a crash between change and queue is impossible (one transaction, asserted by forcing the outbox insert to fail and checking that the flag didn't change).
    - The shared backend contract suite stays green. The in-memory backend has no outbox.
  - Verify: `npm run test:db -- src/main/db/articles.test.ts src/main/db/repository.test.ts`
  - Depends on: P5
  - Files: `src/main/db/articles.ts`, `src/main/db/articles.test.ts`, `src/main/db/repository.ts`, `src/main/db/repository.test.ts`

- [x] C1 [Opus]: Provider contract suite, `MockAccount` and fake provider
  - Acceptance:
    - `src/main/sync/testing/mockAccount.ts` is a neutral account model (feeds with folder names, entries with `created` order, unread and starred sets, changes since a token) with helpers to mutate it.
    - `src/main/sync/providerContract.ts` exports `runProviderContract(name, makeHarness)`. The harness supplies the provider, a transport over its mock interceptors, the `MockAccount`, and a way to inject failures. Cases are the spec's list: verify; `sync-auth`; structure and `not-modified`; paging to the end; resuming from a mid-run cursor; snapshot or delta state matching the account; push set semantics (the same change twice gives the same result); `gone`; `429` with `Retry-After`; `5xx`; malformed body → `sync-bad-response`; ids above 2^53. It has no protocol-specific assertion.
    - `src/main/sync/testing/fakeProvider.ts` is configurable (`stateMode`, `multiFolder`, session expiry after N requests) and passes the contract in both state modes.
  - Verify: `npx vitest run src/main/sync/testing src/main/sync/providerContract.test.ts`
  - Depends on: T0, P4
  - Files: `src/main/sync/testing/mockAccount.ts`, `src/main/sync/testing/fakeProvider.ts`, `src/main/sync/providerContract.ts`, `src/main/sync/providerContract.test.ts`

## Wave 3 (2 agents)

- [x] F1 [Opus]: Feedbin adapter
  - Acceptance:
    - `src/main/sync/protocols/feedbin/` holds:
      - `adapter.ts`: spec 22–30, with capabilities as in spec 23;
      - `map.ts`: entry → `RemoteEntry`, subscription and taggings and icons → `RemoteFeed`;
      - `mockFeedbin.ts`: `MockAgent` interceptors for every endpoint used, over a `MockAccount`, honouring `since`, `per_page`, `page`, `ids`, `ETag` and `If-None-Match`, `404` past the end, and id echo on writes;
      - `__fixtures__/`: responses written from the published docs, including `null` title, content and summary, enclosures and microsecond timestamps.
    - The adapter passes `runProviderContract` unchanged (E3).
    - Extra tests: the `since` string is sent exactly as received; writes carry `Content-Type: application/json; charset=utf-8`; `structure` is `not-modified` only when all three answer `304`; responses are shape-validated; a nothing-new sync makes at most six requests (spec 30).
    - `src/main/sync/protocols/index.ts` registers `feedbin` in `PROTOCOLS`.
  - Verify: `npx vitest run src/main/sync/protocols`
  - Depends on: C1, P1
  - Files: `src/main/sync/protocols/feedbin/adapter.ts`, `map.ts`, `mockFeedbin.ts`, `__fixtures__/*`, `feedbin.test.ts`, `src/main/sync/protocols/index.ts`

- [x] E1 [Opus]: Sync engine (template method)
  - Acceptance:
    - `createSyncEngine(deps)` runs one sync of one account (spec 5–9): push in `maxPushBatch` batches and drop accepted and gone ids; structure → `structureChange` → `applyMetaChange`; entries page by page, saving articles and then the cursor in one transaction per page; state by snapshot (with `entriesByIds` for missing ids, in `maxFetchByIds` batches) or by delta (saving the token); finally the last-sync time.
    - The first sync's `from` is now minus `FIRST_SYNC_DAYS`. Articles are written with `localArticleId` and the Local article rules in `src/shared/articles.ts`. The feed kind is inferred from entries.
    - Database tests against `fakeProvider` in **both** state modes and with `multiFolder` on and off: first sync; incremental; interruption after every page then resuming (no gaps or duplicates); a pending change beats the server; a removed feed takes its articles; a renamed folder; session expiry renewed once, then `sync-auth`; cancellation leaves a consistent database (E2).
    - The engine imports nothing from `protocols/` but the registry type.
  - Verify: `npm run test:db -- src/main/sync/engine.test.ts`
  - Depends on: P1, P2, P3, P5, P6, C1
  - Files: `src/main/sync/engine.ts`, `src/main/sync/engine.test.ts`, `src/main/sync/articles.ts` (`RemoteEntry` → stored article, using `src/shared/articles.ts`)

## Wave 4 (2 agents)

- [x] E2 [Opus]: Sync service and the refresh hook
  - Acceptance:
    - `createSyncService(deps)` keeps one queue per account (never two syncs of one account at once; accounts independent).
      - `syncAll()` syncs every account whose service `isSyncable` and that isn't in Needs sign-in.
      - `syncNow(id)` ignores the back-off wait.
      - A debounced push runs `PUSH_DEBOUNCE_MS` after `onQueued`.
      - On `sync-rate-limit` it backs off and keeps `retry_after` in `sync_state`.
      - `sync-auth` → `needs-sign-in`; a service without an adapter → `unsupported`.
      - It broadcasts `AccountSyncStatus`, including `pending`.
    - `setAccounts(refs)` adds and removes accounts, and cancels a removed account's running sync.
    - `createRefreshService` gains optional `afterRun`, awaited after the Local run inside `runNow` (no-overlap holds; existing tests unchanged; a new test shows the order and that an `afterRun` failure doesn't stop `lastRunAt` being saved).
    - Fake timers cover debounce, back-off, and one account failing while another succeeds.
    - **Ids that can't be placed** (found in E1): in snapshot mode, unread or starred ids whose feed isn't in the account (Feedbin keeps stars from unsubscribed feeds) would be fetched again on every sync. The engine gains an optional `skipIds` input and reports `unplaceable` remote ids in its outcome. The service keeps them per account in memory, so they cost one fetch per launch, not one per sync, and the six-request no-change sync holds. A test covers both.
  - Verify: `npx vitest run src/main/sync/service.test.ts src/shared/refreshService.test.ts`
  - Depends on: E1
  - Files: `src/main/sync/service.ts` (+ test), `src/shared/refreshService.ts`, `src/shared/refreshService.test.ts`, `src/main/sync/engine.ts` and `engine.test.ts` (the `skipIds` / `unplaceable` addition only)

- [x] I1 [Opus]: IPC, secret routing, saved accounts, and wiring
  - Acceptance:
    - `src/main/sync/ipc.ts` validates every argument (`parseVerifyInput`, `parseAccountRefs`, account ids) and registers `sync:verifyAndSave`, `sync:syncNow`, `sync:status` and `sync:setAccounts`.
      - `verifyAndSave`: for a syncable service, it builds the transport and adapter and calls `verify`, and on success writes `account.<id>`. For `protocol: null` it only writes the secret. It never returns or logs the secret.
    - `secretsIpc.ts` refuses `account.*` writes (deletes stay allowed). `src/main/sync/accounts.ts` reads saved accounts from `settings.json` at startup.
    - `libraryIpc.ts` refuses `MetaChange` upserts and deletes of feeds or folders whose account is syncable.
    - `index.ts` creates the service, passes `afterRun: () => syncService.syncAll()`, connects `onQueued`, forwards status to windows, and stops the service on quit.
    - Handler tests in plain Node, without Electron.
  - Verify: `npx vitest run src/main/sync/ipc.test.ts src/main/sync/accounts.test.ts src/main/secretsIpc.test.ts src/main/libraryIpc.test.ts`, then `npm run typecheck`
  - Depends on: E2, F1
  - Files: `src/main/sync/ipc.ts` (+ test), `src/main/sync/accounts.ts` (+ test), `src/main/secretsIpc.ts` (+ test), `src/main/libraryIpc.ts` (+ test), `src/main/index.ts`

## Checkpoint (after wave 4)

- [x] All four checks pass. The engine syncs the fake provider in both modes, and Feedbin passes the contract.
- [x] Review with the human if the port changed shape during waves 2 to 4. (It didn't: E2 added `skipIds` and `unplaceable` to the engine's own input and outcome, not to `SyncProvider`.)

## Wave 5 (5 agents)

- [x] R1 [Sonnet]: Sync store, sidebar foot, Refresh button, library reload
  - Acceptance:
    - `stores/sync.ts` (`useSyncStore`) holds per-account status from `status()` and `onStatus`, pushes `setAccounts` on load and on every change to `settings.state.accounts`, and exposes `syncNow`.
    - `library.reloadAccount(id)` behaves as the plan describes and sends no `MetaChange`, asserted.
    - `refresh.canRefresh` is true for Local and syncable accounts. The button calls `sync.syncNow` for a sync account.
    - The sidebar foot shows spec 15's states with the plan's keys, and `syncNotConnected` is removed.
  - Verify: `npx vitest run src/renderer/src/stores/sync.test.ts src/renderer/src/stores/library.test.ts src/renderer/src/stores/refresh.test.ts src/renderer/src/components/shell/Sidebar.test.ts`
  - Depends on: I1
  - Files: `src/renderer/src/stores/sync.ts` (+ test), `src/renderer/src/stores/library.ts` (+ test), `src/renderer/src/stores/refresh.ts` (+ test), `src/renderer/src/components/shell/Sidebar.vue` (+ test), `src/renderer/src/main.ts` (calls the sync store's `init`)

- [x] R2 [Sonnet]: Settings › Accounts from the registry
  - Acceptance:
    - The add-account form is rendered from `SERVICES` (fields, labels, fixed server, help link), replacing the component's own `SERVICES` table. A test-only descriptor injected in a test appears with its fields (E4).
    - Save calls `sync.verifyAndSave`, shows "Checking…" while it runs, saves nothing and says why on `sync-auth` or a network error, and adds the account only on `ok`.
    - Details show the last sync time, the pending count, Sync now, Needs sign-in with Sign in again (which reuses verify), and the unavailable state for services without an adapter. The remove dialog mentions changes that will be discarded when there are any.
  - Verify: `npx vitest run src/renderer/src/components/settings/AccountsSettings.test.ts`
  - Depends on: R1 (store contract only; it can mock the store and run in the same wave)
  - Note (from T0): the descriptor's `fields` are `blurb`, `secret`, `enterSecret`, `username?` and `enterUsername?`. The component's own table names them `secretLabel`, `userLabel` and `enterUser`, and is removed here.
  - Note (from I1): `verifyAndSave` already runs from this form (interim), and the main process refuses it with `keychain-unavailable` before asking the service when the keychain would keep the secret as plain text. Main registers an account only through `sync.setAccounts`, and `setAccounts` doesn't start a sync. So after a new account is saved, the store must send the account list and then call `sync.syncNow(id)` (behaviour 1: the first sync starts on success). Sign in again needs neither: main calls `signedIn` itself.
  - Files: `src/renderer/src/components/settings/AccountsSettings.vue` (+ test)

- [x] R3 [Sonnet]: Feeds & folders read-only for sync accounts
  - Acceptance:
    - When the open account's service has an empty `structureWrite`, `FeedsSettings` shows its feeds and folders with selection, move, edit, delete and folder controls disabled. One line reads `settings.feeds.managedOnService`, with a link from the descriptor's `helpUrl` opened through the existing safe-external path.
    - Local is unchanged.
    - The article list's empty state for a syncable account before its first sync reads `list.empty.syncFirstTitle` and `syncFirstBody`, not the not-connected copy, which stays for services without an adapter.
    - The account switcher marks an account in Needs sign-in with `shell.accounts.needsSignIn` (behaviour 3).
  - Verify: `npx vitest run src/renderer/src/components/settings/FeedsSettings.test.ts src/renderer/src/components/reader/ArticleList.test.ts src/renderer/src/components/shell`
  - Depends on: T0
  - Files: `src/renderer/src/components/settings/FeedsSettings.vue`, `components/reader/ArticleList.vue`, `components/shell/AccountSwitcher.vue` (+ tests)

- [x] R4 [Sonnet]: Strings for R1 to R3
  - Acceptance:
    - The plan's keys are written in `en.json` first, then in all 14 other catalogs as drafts, with plurals where marked. `syncNotConnected` is removed from every catalog. `TRANSLATING.md` status rows are updated.
    - Parity, plural, placeholder and punctuation checks pass once R1 to R3 land (the orchestrator runs them at the end of the wave).
  - Verify: `npx vitest run src/shared/i18n` (end of wave)
  - Depends on: T2
  - Files: `src/shared/i18n/catalogs/*.json`, `src/shared/i18n/TRANSLATING.md`

- [x] R5 [Sonnet]: Dev preview states
  - Acceptance:
    - `?sync=syncing|synced|failed|signin|unsupported` (with `&syncerror=<code>`) opens a demo Feedbin account on a fake `sync` bridge where nothing is stored or sent, documented in the file's header comment and in CLAUDE.md's list.
  - Verify: `npx vitest run src/renderer/src/dev`
  - Depends on: T0
  - Files: `src/renderer/src/dev/preview.ts` (+ test if present)

## Wave 6 (3 agents)

- [x] A1 [Sonnet]: Architecture test for the provider boundary
  - Acceptance:
    - `src/main/sync/sync.arch.test.ts` implements E1:
      - Feedbin's endpoint paths (`/v2/`) and wire field names (`feed_id`, `created_at`, `unread_entries`, `starred_entries`, `taggings`) appear only under `src/main/sync/protocols/feedbin/` and in fixtures.
      - No comparison against a protocol or service id (`'feedbin'`, `'miniflux'`, `'freshrss'`) exists in `engine.ts`, `service.ts`, `src/main/db/`, stores or components; descriptors and the registry are excepted.
      - `engine.ts` imports nothing from `protocols/` but the registry type.
    - The test fails on a seeded violation (shown in the task report, then reverted).
  - Verify: `npx vitest run src/main/sync/sync.arch.test.ts`
  - Depends on: wave 5
  - Files: `src/main/sync/sync.arch.test.ts`

- [x] X1 [Sonnet]: Performance gate
  - Acceptance:
    - A database test syncs 5,000 unread entries into an account through the engine with `fakeProvider` on a library already holding 50,000 Local articles. The list and count queries stay within the existing `perf.test.ts` targets.
  - Verify: `npm run test:db -- src/main/db/perf.test.ts`
  - Depends on: E1
  - Files: `src/main/db/perf.test.ts`

- [x] D1 [Haiku]: Docs
  - Acceptance:
    - `CLAUDE.md` gains a **Sync** architecture section (port, registry, engine, outbox, transport, where things live) and an "Adding a sync provider" checklist matching the spec (E6). Its Accounts section stops saying sync isn't wired.
    - `PRODUCT.md`'s build status says Feedbin sync is built and the smoke check is open.
  - Verify: read the diff against the spec; `npm run lint`
  - Depends on: waves 0 to 5
  - Files: `CLAUDE.md`, `PRODUCT.md`

## Checkpoint (complete)

- [x] Every spec criterion passes except 12. All four checks are green.
- [ ] Smoke check (user): add a real Feedbin account. Confirm the first sync, then a read and a star in both directions, then Needs sign-in after changing the password on feedbin.com. Record real responses with the secret stripped, and correct any fixture that differs.
