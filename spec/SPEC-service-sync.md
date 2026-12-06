# Spec: Service sync — provider engine and Feedbin — V1

Status: approved (2026-12-05). Plan: `tasks/plan-service-sync.md`; tasks: `tasks/todo-service-sync.md`. Revised before approval so that the provider-neutral design is a requirement of its own: Feedbin is the first provider, not the only one.

Modules (see `spec/capability-map.md`):

- `sync-engine`: the provider-neutral sync engine, the provider port, the service registry, the shared provider contract suite, and the screens and status for every sync account.
- `sync-feedbin`: the first adapter.

The two ship together, because the engine can only be proven end to end with a real adapter. Later modules add one adapter or one service entry each and change nothing in the engine:

- `sync-miniflux`: the Miniflux REST API.
- `sync-greader`: the Google Reader API, which FreshRSS, The Old Reader, Inoreader, BazQux and Miniflux's compatibility endpoint all speak.

Inherits commands, code style, i18n rules and boundaries from `CLAUDE.md`. References: Feedbin API v2 (https://github.com/feedbin/feedbin-api); for the fit check only, the Miniflux REST API (`miniflux/v2` `internal/api/README.md`) and FreshRSS's Google Reader API (`p/api/greader.php`), read 2026-12-05.

## Objective

1. **For readers:** a reader who already uses Feedbin adds their account in Settings › Accounts, and Raven becomes a desktop client for it. Their subscriptions, folders, articles, read state and stars appear in that account. Reading or starring in Raven shows up on Feedbin and in their other Feedbin apps, and the reverse is also true. Raven keeps its own copy on this computer, so the account reads offline, and changes made offline are sent once the network is back.
2. **For the codebase:** adding the next provider means writing one adapter, or one service entry when its protocol already has an adapter. The engine, database, bridge, stores and screens don't change. Success criteria E1 to E6 make this checkable, not a hope.

User: a heavy feed reader on macOS or Linux who already runs a sync service (PRODUCT.md, "Who it's for": Miniflux, FreshRSS or Feedbin) and wants a calm local desktop client for it.

Done means every success criterion passes under `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`. A manual smoke check against a real Feedbin account is recorded separately, because CI never calls a service.

## Current behaviour

| Area                  | Today                                                                                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Services              | `SyncService = 'miniflux' \| 'freshrss' \| 'feedbin'` is a closed union. The add-account form's fields (labels, fixed server) are hardcoded per service in `AccountsSettings.vue` (`SERVICES`), and product names in `lib/accounts.ts` (`SERVICE_NAMES`, `accountHost`). |
| Adding an account     | Saves a `SyncAccount` and stores the secret with `secrets.set('account.<id>')`. The credentials are never checked.                                                                                                                                                       |
| A sync account's data | Folders, feeds and articles can carry an `accountId`, and the database has per-account unique indexes. A sync account's library stays empty, and the sidebar says sync isn't connected (`syncNotConnected`).                                                             |
| Refresh               | `createRefreshService` in main checks **Local** feeds only. The Refresh button is disabled for a sync account.                                                                                                                                                           |
| Network               | `src/main/fetch.ts` sends GET only. `src/main/ai/transport.ts` sends POST to fixed hosts. Neither does Basic auth, session logins, or a user's own server.                                                                                                               |
| Removing an account   | Deletes its secret and `removeAccountData(accountId)`. Nothing changes on the service.                                                                                                                                                                                   |

## Assumptions

Correct any of these before planning starts.

1. **One adapter ships in V1, Feedbin.** Miniflux and FreshRSS keep their place in the add-account list, and those accounts say sync isn't available for them yet, as they do today.
2. **Sync runs in the main process,** beside the refresh service, so it keeps going with the window closed, and secrets never reach the renderer. It follows the **same schedule** as Local refresh.
3. **Read state and stars sync both ways.** Raven's favourite is the service's star.
4. **Subscriptions and folders are pull-only in V1.** The port has a slot for writing them, `structureWrite`, which is empty in V1.
5. **Pending local changes win until the service has accepted them.** After that, the service is the authority on read and starred state.
6. **Articles are never pruned** while their feed is still subscribed. A feed that disappears from the service is removed, with its articles.
7. **The service fetches the feeds; Raven doesn't.** Full article still uses Raven's own page fetch.
8. **The proxy setting isn't used** at the time of writing. `spec/SPEC-proxy.md` later wired it into the sync transport.

## Design

### Patterns, and the variation each one absorbs

| Pattern                                   | Where                                                                                  | What it buys                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ports and adapters** (hexagonal)        | `SyncProvider` port in `src/shared/sync/`; adapters in `src/main/sync/protocols/<id>/` | The engine depends only on the port. Everything specific to a provider stays in its adapter: endpoints, field names, id formats, auth details, quirks. The adapter is the **anti-corruption layer**, mapping wire data into neutral `Remote*` types that the engine sees.                                         |
| **Protocol adapter + service descriptor** | `PROTOCOLS` map in main; `SERVICES` table in `src/shared/sync/services.ts`             | There is one adapter per **wire protocol** and one data row per **product**. Many products share a protocol (Google Reader API: FreshRSS, Inoreader, The Old Reader, BazQux), so most new services are a descriptor row only.                                                                                     |
| **Registry** (open/closed)                | `SERVICES` and `PROTOCOLS` are the only lists of providers                             | The engine, bridge, stores and Settings iterate the registry. Adding a provider adds rows and changes no code outside its adapter.                                                                                                                                                                                |
| **Template method**                       | `createSyncEngine`                                                                     | The engine owns the fixed order (push → structure → entries → state → save), transactions, cursor and token persistence, the outbox, retries, cancellation and status. Adapters only supply the steps.                                                                                                            |
| **Strategy**: auth                        | `src/main/sync/auth/`                                                                  | `basic` (Feedbin; Miniflux fallback), `token-header` (Miniflux `X-Auth-Token`) and `client-login` (Google Reader: a login returns a session token and a write token, both held in memory only and renewed once on `401`). The strategy applies credentials to each request, so an adapter never reads the secret. |
| **Strategy**: state                       | `capabilities.stateMode`                                                               | `snapshot`: complete unread and starred id sets (Feedbin, Google Reader). `delta`: only what changed since an opaque token (Miniflux `changed_after`). The engine reconciles both forms.                                                                                                                          |
| **Opaque cursors and tokens**             | `entries(cursor)`, `state(token)`                                                      | Each adapter encodes its own paging: Feedbin's `created_at` string, Miniflux's `after_entry_id`, Google Reader's `ot` plus continuation. The engine only stores and returns the string.                                                                                                                           |
| **Capabilities, not provider checks**     | `ProviderCapabilities`                                                                 | The engine and the UI branch on flags (`stateMode`, `multiFolder`, `icons`, `structureWrite`, batch sizes), never on a provider id.                                                                                                                                                                               |
| **Transactional outbox, set semantics**   | `sync_outbox`, `push(changes)`                                                         | A local change is queued in the same transaction as the change. It is pushed as a **target value**, never as a toggle, so a push that is retried after a lost response is harmless. This matters because Miniflux's `/bookmark` endpoint toggles: its adapter must use `PUT /v1/entries {starred: …}`.            |

### The port

```ts
// src/shared/sync/types.ts: neutral types only. No provider field name appears here.
export type ProtocolId = 'feedbin' // V1; 'miniflux' and 'greader' join with their modules

export interface ProviderCapabilities {
  stateMode: 'snapshot' | 'delta'
  multiFolder: boolean // a feed may sit in several folders on the service
  icons: boolean
  structureWrite: readonly StructureOp[] // V1: [] for every adapter
  maxPushBatch: number // ids per write request
  maxFetchByIds: number // ids per entriesByIds call (0 when not needed in delta mode)
}

/** Remote ids are always strings at the port. An adapter whose ids can exceed 2^53 parses them losslessly. */
export interface RemoteFeed {
  remoteId: string
  title: string
  feedUrl: string
  siteUrl: string
  folderNames: string[]
  iconUrl?: string
}
export interface RemoteEntry {
  remoteId: string
  remoteFeedId: string
  title: string | null
  url: string
  contentHtml: string | null
  summary: string | null
  author: string | null
  publishedAt: string // UTC ISO, normalised by the adapter
  enclosure?: { url: string; type: string; durationSec?: number }
  state?: { read: boolean; starred: boolean } // present when the protocol carries state inline
}
export type RemoteState =
  | { kind: 'snapshot'; unread: Set<string>; starred: Set<string> }
  | {
      kind: 'delta'
      changes: Array<{ remoteId: string; read?: boolean; starred?: boolean }>
      token: string
    }
export interface StateChange {
  remoteId: string
  field: 'read' | 'starred'
  value: boolean
}

// src/main/sync/protocols/types.ts
export interface SyncContext {
  http: SyncHttp // the restricted transport, already bound to the account's origin and auth strategy
  signal: AbortSignal
  validators: Record<string, string> // opaque per-adapter ETag / Last-Modified store
}
export interface SyncProvider {
  readonly protocol: ProtocolId
  readonly capabilities: ProviderCapabilities
  verify(ctx: SyncContext): Promise<void> // throws CodedError: 'sync-auth', 'timeout', …
  structure(ctx: SyncContext): Promise<{ feeds: RemoteFeed[] } | 'not-modified'>
  entries(
    ctx: SyncContext,
    cursor: string | null,
    from: Date
  ): AsyncIterable<{ entries: RemoteEntry[]; cursor: string }>
  entriesByIds(ctx: SyncContext, remoteIds: string[]): Promise<RemoteEntry[]>
  state(ctx: SyncContext, token: string | null): Promise<RemoteState>
  /** Set semantics: each change carries its target value. Returns ids accepted, and ids the service no longer has. */
  push(ctx: SyncContext, changes: StateChange[]): Promise<{ accepted: string[]; gone: string[] }>
}
```

```ts
// src/shared/sync/services.ts: one row per product. Data, no code. Product names are never translated.
export interface ServiceDescriptor {
  id: SyncService // 'feedbin' | 'miniflux' | 'freshrss' (V1 rows)
  name: string // 'Feedbin'
  protocol: ProtocolId | null // null until the protocol's adapter ships, so the account says sync isn't available yet
  auth: 'basic' | 'token-header' | 'client-login'
  server: { kind: 'fixed'; origin: string } | { kind: 'user'; basePath?: string }
  fields: { username?: MessageKey; secret: MessageKey; blurb: MessageKey }
  helpUrl?: string
}
```

The add-account form, the account subtitle (`accountHost`) and product names (`SERVICE_NAMES`) are all derived from `SERVICES`, replacing the hardcoded tables in `AccountsSettings.vue` and `lib/accounts.ts`.

### Fit check: does the port hold for the next two protocols?

This column-by-column check is why the port has the shape above. The Miniflux and Google Reader columns come from their public docs and source (2026-12-05) and are confirmed in their own specs.

| Port                    | Feedbin (V1)                                                               | Miniflux REST (later)                                                             | Google Reader API (later: FreshRSS, The Old Reader, Inoreader…)                                                 |
| ----------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| auth                    | `basic`, email and password                                                | `token-header` (`X-Auth-Token`), or `basic`                                       | `client-login`: `accounts/ClientLogin` gives the session token, `reader/api/0/token` gives the write token `T`  |
| `verify`                | `GET /v2/authentication.json`                                              | `GET /v1/me`                                                                      | ClientLogin, then the token call                                                                                |
| server                  | fixed `https://api.feedbin.com`                                            | the user's server                                                                 | the user's server plus a base path (FreshRSS `/api/greader.php`), or a fixed origin (Inoreader, The Old Reader) |
| `structure`             | subscriptions, taggings and icons, each with an `ETag`                     | `/v1/feeds` and `/v1/categories`, icons per feed                                  | `subscription/list` (and `tag/list`)                                                                            |
| `multiFolder`           | yes (tags)                                                                 | no (one category)                                                                 | no in FreshRSS and Miniflux (one category per feed)                                                             |
| `entries` cursor        | exact `created_at` string, `since=`, 100 per page                          | `after_entry_id`, up to 1,000 per page                                            | `ot` (seconds) plus the continuation `c`                                                                        |
| `stateMode`             | `snapshot`: `unread_entries`, `starred_entries` id lists                   | `delta`: `GET /v1/entries?changed_after=`, with state inline on each entry        | `snapshot`: `stream/items/ids` (reading-list with `xt=…/read`; the starred stream)                              |
| `entriesByIds`          | `entries.json?ids=`, 100 at a time                                         | not needed in delta mode                                                          | `stream/items/contents`, POST `i=`                                                                              |
| `push`                  | `DELETE`/`POST` on `unread_entries` and `starred_entries`, up to 1,000 ids | `PUT /v1/entries {entry_ids, status \| starred}` (sets a value; never the toggle) | `edit-tag` with `a=`/`r=` on `…/read` and `…/starred`, plus `T`                                                 |
| remote ids              | integers                                                                   | 64-bit integers                                                                   | decimal, 16-digit hex, or ObjectId strings                                                                      |
| quirks the adapter owns | content may be `null`; `since` must not be rounded                         | mixed UTC offsets in timestamps                                                   | unread is the absence of a read tag; Miniflux answers unknown paths with `[]` and `200`                         |

Every quirk in the last row stays inside its adapter. The engine sees only `Remote*` types.

### Transport and servers

`src/main/sync/transport.ts` is one restricted client for every adapter, bound per account to the descriptor's server rule and auth strategy. Its rules:

- Requests go only to the account's own origin: the fixed origin, or the user's server. Redirects are refused. The URL carries no credentials.
- Size and time limits, and the caller's abort signal.
- JSON or form bodies, as the adapter asks.
- `Authorization` and session tokens never appear in an error, a status, a log or an IPC reply.

Fixed origins are https only. For a user's own server, the framework supports private addresses for that exact host only, the way `fetch.ts` scopes `allowPrivate`. Whether plain http is allowed there is decided in the Miniflux and FreshRSS specs; it defaults to off.

### Adding a provider (the checklist that E1 to E6 hold us to)

1. **Same protocol as an existing adapter:** add a `SERVICES` row and its strings in all 15 catalogs. Done.
2. **New protocol:** also add an adapter in `src/main/sync/protocols/<id>/`, a mock server for that protocol, recorded fixtures, and one line in `PROTOCOLS`. Then pass the shared provider contract suite (`src/main/sync/providerContract.ts`). The mock server serves a neutral `MockAccount` (feeds, folders, entries, unread and starred).
3. Nothing in `engine.ts`, `service.ts`, `src/main/db/`, the bridge, the stores or the components changes. Anything a new protocol needs beyond the port is a port change and gets its own spec delta.

## New behaviour: the engine (every sync account)

### Adding and signing in

1. Adding an account whose service has an adapter **checks the credentials first** with `verify`. On success the account is saved and its first sync starts. On `sync-auth` nothing is saved, and the form says the credentials weren't accepted. A network failure is a coded error shown in place, and nothing is saved.
2. The renderer sends the credentials once, over `sync.verifyAndSave`, which also writes the secret. Main never returns the secret.
3. A later `sync-auth` (after a `client-login` session has been renewed once) marks that account **Needs sign-in**: in the account switcher, the sidebar foot and Settings › Accounts. Settings offers Sign in again, and syncing resumes after a successful verify.
4. An account whose service has no adapter (`protocol: null`) keeps today's behaviour and copy: its credentials are stored and nothing is downloaded.

### What a sync does (template method)

Each account syncs on its own; one failing never stops another.

5. **Push:** send queued changes in batches of `maxPushBatch`. Drop a change from the queue when the service accepts it, or when the service reports its id as gone.
6. **Structure:** `structure` creates, renames, moves and removes the account's feeds and folders to match, as one `MetaChange`. When `multiFolder` is on and a feed is in several folders, it goes in the first folder alphabetically (Decision 4). `not-modified` costs nothing.
7. **New entries:** page through `entries(cursor, from)`. `from` is the first-sync window (Feedbin: 30 days, Decision 2). The returned cursor is saved only after its page's articles are stored, so an interrupted sync resumes rather than skipping entries or duplicating them.
8. **State:**
   - `snapshot`: fetch any unread or starred id Raven doesn't have through `entriesByIds`, in batches of `maxFetchByIds`. Then set every article's read and favourite flags from the sets.
   - `delta`: apply the changes, then save the new token.
   - In both modes, an article with a queued change keeps its local value.
9. **Save and tell:** one transaction per batch. The last-sync time and any error are stored. The renderer reloads that account's counts and lists; the open article stays open, and a list being scrolled doesn't jump.

### Reading in a sync account

10. Read, unread, star, unstar, **Mark all as read**, its Undo, and Catch up's "Mark covered as read" work as in Local. The repository queues each change in `sync_outbox` in the same transaction. A later change to the same article and field replaces the queued one, so read and then unread sends nothing.
11. A change also starts a debounced push about 5 s after the last one. If the network is down, the changes stay queued for the next sync.

### Mapping (shared by every adapter)

12. Local ids are `<accountId>:f:<remoteFeedId>` for feeds, `<accountId>:a:<remoteEntryId>` for articles and `<accountId>:d:<folder name>` for folders. Remote ids are escaped so a `:` inside one can't collide. The same service account added twice gets two independent copies. No mapping table is needed.
13. `RemoteEntry` → article uses the Local rules in `src/shared/articles.ts`: the title fallback, summary, reading minutes, the `ArticleMedia` rules for an enclosure, and the feed kind inferred from its entries. The HTML is stored as received and sanitised at render, as feed HTML is today.

### Status and controls

14. The **Refresh button** syncs the open sync account when its service has an adapter. The scheduled run and the tray's **Refresh now** run Local refresh, then sync every signed-in account that has an adapter.
15. The **sidebar foot** says "Syncing…", then "Synced {time}". On a failure it names the problem in a sentence translated from its error code, with a link to Settings › Accounts.
16. **Settings › Accounts** details show the last sync time, the status, the number of changes waiting to be sent, **Sync now** and, when needed, **Sign in again**.
17. **Feeds & folders** is read-only for a sync account while its `structureWrite` is empty, with one line saying subscriptions are managed on {service} and a link when the descriptor has one. **Add feed**, OPML import and OPML export stay Local-only.
18. **Removing an account** also deletes its `sync_state` and `sync_outbox` rows. The confirm dialog says when queued changes will be discarded. Nothing changes on the service.
19. **`dev:web`:** a sync account says sync needs the desktop app. Preview parameters `?sync=syncing|synced|failed|signin|unsupported` show each state on a fake bridge.

### Being a good API citizen

20. One request at a time per account. Every request has a timeout (15 s) and a size cap. Every response is validated for shape; anything unexpected is `sync-bad-response` and is never guessed at.
21. A `429` or `503` stops that account's sync, keeps its cursor, and waits for `Retry-After`, or 5 minutes when there is none. A sync started by hand is never refused by that wait.

### Bridge and errors

```ts
// RavenApi.sync (preload, ipc.ts, backend.ts); service-neutral
interface SyncBridge {
  verifyAndSave(input: {
    accountId: string
    service: SyncService
    serverUrl?: string
    username?: string
    secret: string
  }): Promise<{ ok: true } | { ok: false; error: CodedError }>
  syncNow(accountId: string): Promise<void>
  status(): Promise<AccountSyncStatus[]>
  onStatus(listener: (status: AccountSyncStatus) => void): () => void
}
export type SyncPhase = 'idle' | 'syncing' | 'synced' | 'failed' | 'needs-sign-in' | 'unsupported'
export interface AccountSyncStatus {
  accountId: string
  phase: SyncPhase
  lastSyncAt: string | null
  error: CodedError | null
  pending: number
}
```

New error codes in `src/shared/errors.ts`: `sync-auth`, `sync-rate-limit`, `sync-server` (5xx), `sync-bad-response`. Network failures reuse `timeout`, `network` and `http`.

## New behaviour: the Feedbin adapter

22. **Descriptor:** name `Feedbin`; protocol `feedbin`; auth `basic` (email and password); server fixed at `https://api.feedbin.com`; help link `https://feedbin.com`.
23. **Capabilities:** `stateMode: 'snapshot'`, `multiFolder: true`, `icons: true`, `structureWrite: []`, `maxPushBatch: 1000`, `maxFetchByIds: 100`.
24. **`verify`:** `GET /v2/authentication.json`. `200` is success; `401` is `sync-auth`.
25. **`structure`:** `GET /v2/subscriptions.json?mode=extended`, `GET /v2/taggings.json` and `GET /v2/icons.json`, each sent with its saved `ETag` / `Last-Modified`. The result is `not-modified` only when all three answer `304`. Feeds are keyed by `feed_id`; their folders are their taggings' names; icons are matched by host.
26. **`entries`:** `GET /v2/entries.json?since=<cursor>&include_enclosure=true&per_page=100`, page by page, until a short page or a `404`. The cursor is the exact `created_at` string of the newest entry, never rounded (Feedbin warns that rounding causes duplicates). On a first sync, the cursor starts at `from`.
27. **`state`:** `GET /v2/unread_entries.json` and `GET /v2/starred_entries.json`. **`entriesByIds`:** `GET /v2/entries.json?ids=…&include_enclosure=true`.
28. **`push`:**
    - read: `DELETE /v2/unread_entries.json {"unread_entries": [...]}`
    - unread: `POST /v2/unread_entries.json`
    - star and unstar: the same pair on `starred_entries`

    An id left out of the response is reported as `gone`.

29. **Mapping:** `null` title, content or summary is handled; `content` falls back to `summary`; `published` becomes `publishedAt`; `enclosure_url`, `enclosure_type` and `itunes_duration` become the enclosure. Writes send `Content-Type: application/json; charset=utf-8`, since without it Feedbin answers `415`.
30. **The first sync** downloads all unread entries, all starred entries, and entries created in the last 30 days. A sync with nothing new costs at most six requests: three `304`s, one empty entries page, and the two id lists.

## Tech stack

No new dependencies. The transport uses `undici`, which `fetch.ts` already uses.

## Commands

```
Dev:        npm run dev
Test:       npm test
DB tests:   npm run test:db
One file:   npx vitest run src/main/sync/protocols/feedbin/feedbin.test.ts
Typecheck:  npm run typecheck
Lint:       npm run lint
Migration:  npx drizzle-kit generate
```

## Project structure

```
src/shared/sync/types.ts                → the port's neutral types, capabilities, statuses (pure)
src/shared/sync/services.ts             → SERVICES: one descriptor per product (data only)
src/shared/sync/reconcile.ts            → pure: local flags + snapshot or delta + outbox → flag changes
src/shared/sync/structure.ts            → pure: RemoteFeed[] → MetaChange for one account (folder rule)
src/shared/sync/ids.ts                  → local id ⇄ remote id, with escaping
src/main/sync/transport.ts              → restricted client bound to an account's origin
src/main/sync/auth/                     → basic, token-header (client-login joins with sync-greader)
src/main/sync/protocols/types.ts        → SyncProvider, SyncContext
src/main/sync/protocols/index.ts        → PROTOCOLS: protocol id → adapter factory
src/main/sync/protocols/feedbin/        → adapter, mapping, mock server, __fixtures__/
src/main/sync/providerContract.ts       → the suite every adapter must pass
src/main/sync/testing/fakeProvider.ts   → configurable fake (snapshot or delta, multiFolder, session expiry)
src/main/sync/engine.ts                 → createSyncEngine: one sync of one account (template method)
src/main/sync/service.ts                → per-account queue, debounced push, back-off, status broadcast
src/main/sync/ipc.ts                    → RavenApi.sync handlers, argument validation
src/main/sync/sync.arch.test.ts         → the boundary rules in E1
src/main/db/sync.ts                     → sync_state and sync_outbox queries; schema.ts + new migration
src/renderer/src/stores/sync.ts         → per-account status
src/renderer/src/components/…           → AccountsSettings (form from SERVICES), Sidebar foot, read-only Feeds & folders
src/shared/i18n/catalogs/*.json         → new strings, all 15 catalogs
```

Wiring goes in `src/main/index.ts`: the refresh service's run calls Local refresh, then `syncService.syncAll()`.

**Schema (needs approval with this spec).** Both tables are service-neutral: opaque strings, no provider columns.

- `sync_state(account_id PK, cursor, state_token, validators_json, last_sync_at, last_error, retry_after)`
- `sync_outbox(account_id, article_id, field ('read'|'favourite'), value, queued_at, PK(account_id, article_id, field))`

Both are added in a new migration, with no change to a released one. `removeAccountData` also clears both tables.

## Code style

As in `CLAUDE.md`: dependencies injected, pure pieces in `src/shared/`, errors as codes. The engine never names a provider:

```ts
// src/main/sync/engine.ts (shape)
const provider = protocols[descriptor.protocol](deps) // registry lookup, the one place a protocol is chosen
const state = await provider.state(ctx, saved.stateToken)
const flags =
  state.kind === 'snapshot'
    ? reconcileSnapshot(local, state, pending)
    : reconcileDelta(local, state, pending)
```

## Testing strategy

- **Provider contract suite** (`providerContract.ts`), run by every adapter against its own mock server over a shared `MockAccount`. It covers: verify (success, `sync-auth`); structure, including `not-modified`; paging to the end with a stable cursor and resuming from a mid-run cursor; snapshot or delta state matching the account; push with set semantics, so the same change twice leaves the same result; `gone` ids; `429` with `Retry-After`; `5xx`; malformed bodies → `sync-bad-response`; remote ids above 2^53 surviving a round trip.
- **Feedbin adapter:** passes the suite. It also has fixture tests for `null` fields, enclosures, unrounded `since` strings, the `415` guard, and the `304` combination rule. The first fixtures are written from the published docs; the smoke check confirms them against a real account and replaces any that differ.
- **Engine** (with `fakeProvider`, against real SQLite under `npm run test:db`). It is exercised in **both** state modes, with `multiFolder` on and off, and with a session that expires mid-sync. Cases: first sync; incremental sync; interruption mid-paging (no gaps, no duplicates); a queued change beating the server; read then unread sending nothing; a removed feed; a renamed folder; a `sync-auth` → Needs sign-in; one account failing while another succeeds.
- **Transport:** refuses other origins, redirects and oversized bodies, and requires https on fixed origins. It never surfaces `Authorization` or a token, checked across every error path and the request log.
- **Pure modules** (`reconcile`, `structure`, `ids`): plain Vitest.
- **Repository:** setRead, toggleFavourite and markAllRead on a sync account's article write the outbox in the same transaction, and a Local article writes none. The shared backend contract suite stays green.
- **Renderer:** the add-account form is rendered from `SERVICES` (including a test-only descriptor), plus tests for the verify flow, Needs sign-in, sidebar foot states, the Refresh button, read-only Feeds & folders, and the `unsupported` state. The i18n parity and architecture tests stay green.
- **Performance:** syncing 5,000 unread entries into an account keeps the existing 50,000-article gates for list and count queries.

## Boundaries

- **Always:** keep secrets and session tokens in main and out of every log, error, status and IPC reply. Send requests only to the account's own origin. Queue a local change in the same transaction as the change. Push target values, never toggles. Write tests first. Ship all 15 catalogs in the same change.
- **Ask first:** any schema change beyond the two tables above. Any change to the port's shape (that is a spec delta). Any new dependency. Writing structure to a service. Raising request rates or batch sizes. Allowing plain http to a user's server.
- **Never:** name a provider, its endpoints or its field names outside its adapter folder and `services.ts`. Call a real service from CI or tests. Show a service's own error text. Fetch a synced feed's URL directly. Change anything on a service when an account is removed.

## Success criteria

**Extensibility (`sync-engine`)**

- E1. `sync.arch.test.ts` passes:
  - No file outside `src/main/sync/protocols/<id>/` and `src/shared/sync/services.ts` contains a protocol's endpoint paths or wire field names.
  - `engine.ts`, `service.ts`, `src/main/db/sync.ts`, the stores and the components never compare against a provider or protocol id.
  - The engine imports nothing from `protocols/` except the registry.
- E2. The engine suite passes against `fakeProvider` in both `snapshot` and `delta` mode, so delta reconciliation is proven before any delta provider exists.
- E3. The Feedbin adapter passes the provider contract suite unchanged. The suite contains no Feedbin-specific assertion.
- E4. A test-only descriptor and fake protocol registered in a test appear in the add-account form with their own fields, sync, and show status, with no component, store or engine change.
- E5. Remote ids above 2^53 and ids containing `:` survive the round trip to local ids and back.
- E6. `CLAUDE.md` gains a short "Adding a sync provider" section matching the checklist above.

**Feedbin (`sync-feedbin`)**

1. Valid credentials save the account and start a sync. Invalid credentials save nothing and say why. Offline saves nothing and says why.
2. After the first sync against the fixture account, every subscription is in its folder, and every unread and starred entry plus the last 30 days is present. Flags and unread counts match the fixture.
3. Marking an article read sends exactly one `DELETE /v2/unread_entries.json` with its id at the next push. A star sends `POST /v2/starred_entries.json`. A change made offline is sent on the first sync after the network returns.
4. An entry read on Feedbin, with no change queued in Raven, is read in Raven after the next sync. With a change queued, Raven's value stands until the push is accepted.
5. An interrupted sync, followed by another sync, ends with the same articles as one clean sync.
6. A sync with nothing new makes no more than six requests.
7. `401` puts only that account in Needs sign-in, and Sign in again resumes it. `429` and `503` wait as point 21 says.
8. Scheduled runs, the tray, a background run with the window closed, and the Refresh button all sync the account.
9. Removing the account leaves no feeds, articles, `sync_state` or `sync_outbox` rows for it, and sends nothing to Feedbin.
10. No test or log output contains a password, a token or an `Authorization` value.
11. `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` pass. PRODUCT.md's build status and CLAUDE.md describe sync and the Feedbin adapter as built.
12. Manual smoke check (recorded in the plan, not CI): a real Feedbin account syncs, and a read and a star made in Raven appear on feedbin.com and the other way round.

## Out of scope (deferred)

- **Miniflux** (`sync-miniflux`) and the **Google Reader API family** (`sync-greader`: FreshRSS, The Old Reader, Inoreader, BazQux). Each is its own module: an adapter (or only a descriptor) on this engine. `client-login` auth ships with `sync-greader`.
- **Writing structure to a service:** subscribe (including Feedbin's `300 Multiple Choices` picker), unsubscribe, rename, move, and folder create, rename and delete. The port reserves `structureWrite` for it.
- **Feedbin extras with no Raven counterpart yet:** saved searches, recently read, updated entries and content diffs, Pages, and the full-content extractor.
- **Moving feeds between accounts,** and importing OPML into a service.
- **Pruning old read articles,** a separate schedule per account. (Syncing through the proxy was done in `spec/SPEC-proxy.md`.)
- **Plain http and LAN servers** for user-hosted services. The framework supports them; each later spec decides.

## Decisions (2026-12-05, answering the open questions)

1. **Structure is pull-only in V1.** Feeds and folders of a sync account are read-only in Raven, and `structureWrite` stays empty.
2. **The first sync** downloads all unread entries, all starred entries, and the last 30 days.
3. **Sync follows Local refresh exactly:** the same schedule, the same launch run, the same background run with the window closed, and the same tray Refresh now. In `manual` mode nothing syncs on a schedule.
4. **One folder per feed, as Raven has it.** A feed in several folders on the service goes in the first, alphabetically.
5. **Next providers:** Miniflux (`sync-miniflux`), then the Google Reader API family (`sync-greader`), each as its own module on this engine.
6. **The user runs the Feedbin smoke check** (criterion 12) with their own account.
