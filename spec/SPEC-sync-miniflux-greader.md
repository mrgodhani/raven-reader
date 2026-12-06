# Spec Delta: Miniflux and Google Reader API sync — V1

Status: built (2026-12-06), both modules on one branch and in one PR; the smoke checks against real servers are open (criterion 14). Where the build differs from what was proposed, the behaviour below says so, marked _As built_. Delta on `spec/SPEC-service-sync.md` (approved 2026-12-05, Feedbin shipped 2026-12-06). Everything not written here is inherited from it: the engine, outbox, transport rules, mapping, status and controls, bridge, error handling and boundaries.

Modules (see `spec/capability-map.md`), built and shipped in this order, one PR each:

1. `sync-miniflux`: the Miniflux REST adapter, the first **delta** provider.
2. `sync-greader`: the Google Reader API adapter and the `client-login` auth strategy, behind the FreshRSS row.

Both need the same small port and contract changes (section **Port delta**), which ship with `sync-miniflux`.

References, read 2026-12-06:

- Miniflux: `miniflux/v2` `internal/api/README.md` (the endpoint reference, main branch) and `internal/storage/entry.go`.
- FreshRSS: `p/api/greader.php` (edge branch) and the FreshRSS Google Reader API developer page.
- Read by plan task 0 before any fixture was written: FreshRSS's `Entry::toGReader` (the item JSON shape) and its `ot` rule. The findings are in `tasks/plan-sync-miniflux-greader.md`.

## Objective

1. **For readers.** Someone who runs Miniflux or FreshRSS adds the account in Settings › Accounts, and it works like a Feedbin account does today:
   - the credentials are checked before the account is saved
   - subscriptions and folders are pulled
   - all unread and starred articles, plus the last 30 days, are downloaded
   - read and starred sync both ways, and changes made offline are kept
   - the account follows the refresh schedule, including in the background
   - a rejected credential shows Needs sign-in
2. **For the codebase.** This is the test of the claim the engine spec made: a new protocol is one adapter, one registry line and one descriptor change. The only exception is the port delta below, which is named, small and reviewed here. Nothing provider-specific enters the engine, the database, the bridge, the stores or the components.

"Remainder" in the request is read as the remaining service in the add-account list, **FreshRSS**. FreshRSS speaks the Google Reader API, so its adapter is the `sync-greader` module from the capability map.

## Current behaviour

| Area           | Today                                                                                                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Descriptors    | `SERVICES.miniflux` (`auth: 'token-header'`, user server) and `SERVICES.freshrss` (`auth: 'client-login'`, user server, `basePath: '/api/greader.php'`) both have `protocol: null`.                   |
| Accounts       | Both can be added, renamed and removed. Their credentials are stored encrypted but never checked. Their library stays empty, and the account says "Sync isn’t available for {service} yet."           |
| Transport      | `defaultTransportFor` throws for `client-login`, and always sets `requireHttps: true` for a user's server. The Miniflux header name (`TOKEN_HEADER`) lives in `service.ts`, not in the descriptor.    |
| Engine, delta  | Delta reconciliation is proven only against `fakeProvider`. A delta provider has no way to bring in an article Raven doesn't hold (`entriesByIds` runs for snapshot state only).                      |
| Contract suite | Three rules fit Feedbin but not these protocols: a first run returns **exactly** the entries after `from`; a null delta token returns the whole state; a push of a vanished id must report it `gone`. |

## Assumptions

Correct any of these before planning starts.

1. **Miniflux uses an API key** (`X-Auth-Token`), as the form already asks. Miniflux's Basic-auth login is not offered.
2. **FreshRSS uses its API password** through ClientLogin, as the form already asks: a username and an API password. API access must be turned on by the FreshRSS admin. The `sync-auth` copy says so for this service, through a descriptor field, not an id check.
3. **No new `SyncService` rows.** The Old Reader, Inoreader and BazQux are deferred: Inoreader now needs a registered app ID, and The Old Reader's ids are not numeric. Miniflux's own Google Reader endpoint is not used, because the REST API is richer.
4. **Structure stays pull-only** (Decision 1). `structureWrite` stays `[]`.
5. **The first-sync rule** (Decision 2) holds for both: all unread, all starred, and the last 30 days.
6. **No new dependency and no schema change.** `sync_state` already stores an opaque cursor, a state token and validators.

## Port delta (ships with `sync-miniflux`)

Each change is neutral: no provider name, endpoint or field enters the port.

**P1. A delta change may carry its entry.**

```ts
// src/shared/sync/types.ts
| { kind: 'delta'
    changes: Array<{ remoteId: string; read?: boolean; starred?: boolean; entry?: RemoteEntry }>
    token: string }
```

When a change names an article Raven doesn't hold, and the change leaves that article unread or starred, the engine inserts `entry` (by the same `insertEntries` path, flags from the change), then applies the flags. Without this, an old article starred on the service after the first sync would never reach Raven.

A change without `entry` for an unknown id is ignored, as today. Snapshot handling is unchanged.

**P2. Write tokens are applied by the auth strategy.**

```ts
// src/main/sync/protocols/types.ts
interface SyncRequest { …; writeToken?: boolean }  // the strategy adds its form fields
// src/main/sync/auth/types.ts
interface AuthStrategy { …; writeFields?(): Promise<Record<string, string>> }
```

For a request with `writeToken: true` and a `form` body, the transport merges `writeFields()` into the form, after the adapter's fields and overriding them. An adapter therefore never sees a session or write token.

On a `401` or `403`, the transport's existing renew-once path calls `onUnauthorized`, which renews the session **and** the write token, then retries once.

**P3. A strategy may sign in through the transport.**

`createSyncTransport` passes a strategy factory a bound, unauthenticated `send(req)`, with the same origin, limits, proxy and signal. A strategy built with that `send` (`client-login`) can make its login and token calls without a second client. `basic` and `token-header` ignore it.

**P4. Contract suite relaxations.** These are protocol-neutral, and Feedbin still passes unchanged.

- **First run.** A first run returns **at least** every entry created after `from`. Any extra entry must be unread or starred on the account. This is Decision 2 stated at the port.
- **Delta baseline.** For a delta provider, entries carry inline state. `state(null)` returns a baseline token, plus any changes. The suite drains entries into the view first, then applies `state(null)` and checks the view against the account. After that, every later token works as today.
- **Push of a vanished id.** The id comes back in `accepted` or in `gone`, never in neither, and the call doesn't fail. Both outcomes drop the outbox row. Many services silently ignore unknown ids, including Miniflux and FreshRSS.
- **New case: a delta change for an entry outside the first window.** It carries an `entry`, and the engine inserts it when it is unread or starred.

**P5. Descriptor auth carries its parameters.**

```ts
auth: { kind: 'basic' } | { kind: 'token-header'; header: string } | { kind: 'client-login' }
```

The header name moves from `service.ts` into the descriptor, so `X-Auth-Token` lives only in `services.ts` and the adapter. A descriptor also gains the optional field `authHint?: MessageKey`, an extra line shown with a `sync-auth` error. FreshRSS uses it for "Check that API access is on in FreshRSS".

**P6. Plain http for a user's own server** follows Open question 1. The transport already supports it through `requireHttps`. Only `defaultTransportFor` and the form change.

## New behaviour: shared by both

1. **The server address** the reader types is normalised before verify and before saving. Trailing `/` is trimmed. Miniflux also trims a trailing `/v1`. FreshRSS also trims a trailing `/api/greader.php`, `/api` or `/i` (the web UI path), since the base path is added from the descriptor. A path prefix (a server under a sub-path) is kept. The normalised address is what's saved and shown.
2. **A wrong address** gives a new error code, `sync-not-found`: "Raven couldn’t find {service} at that address." It applies when verify gets a `404`, or a `2xx` whose body isn't the protocol's shape (a login page, or a proxy's page). The form shows it in place, and nothing is saved. The new string goes in all 15 catalogs.
3. **Status, controls, read-only Feeds & folders, removal, Needs sign-in, back-off and the request budget** all come from the engine unchanged. The "Sync isn’t available for {service} yet" state no longer appears for any shipped row. Its code path and strings stay for future `protocol: null` rows, covered by the existing test-only descriptor. The `?sync=unsupported` preview is kept on that test descriptor.
4. **Settings › Accounts** shows the server host as the account subtitle, as today. Feeds & folders says subscriptions are managed on {service}, with no link, because the server is the reader's own.

## New behaviour: the Miniflux adapter (`sync-miniflux`)

5. **Descriptor:**
   - protocol `miniflux`
   - auth `{ kind: 'token-header', header: 'X-Auth-Token' }`
   - server `{ kind: 'user' }`
   - no help link
6. **Capabilities:** `stateMode: 'delta'`, `multiFolder: false` (one category per feed), `icons: false` (deferred: Miniflux serves icons as base64 data per icon id, not as URLs), `structureWrite: []`, `maxPushBatch: 1000`, `maxFetchByIds: 0`.
7. **`verify`:** `GET /v1/me`. `200` with the user shape is success. `401` is `sync-auth`. `404`, or a body of the wrong shape, is `sync-not-found`.
8. **`structure`:** `GET /v1/feeds`, which includes each feed's `category`.
   - A feed's folder is its category title, or no folder.
   - Miniflux's default category, "All", is still a category. Raven shows it as a folder like any other: the folder mirrors the service, and there is no id check.
   - Miniflux sends no `ETag`, so every sync gets the full list. It is one small request.
9. **`entries`:** pages of 250. Entries come as `{ total, entries }`, with `status` and `starred` inline.
   - **Later runs:** `GET /v1/entries?after_entry_id=<cursor>&order=id&direction=asc&limit=250`. Miniflux ids only grow, so this has no gaps.
   - **First run** (cursor `null`), in three phases recorded in the cursor:
     - (a) every unread entry: `status=unread`, by id ascending
     - (b) every starred entry: `starred=true`, by id ascending
     - (c) entries created since `from`: `order=id&direction=desc&before_entry_id=…`, stopping at the first entry whose `created_at` is before `from`

     Then the finished cursor is the largest id seen. An entry seen twice is harmless, because the engine dedupes by id.

   - **Cursor form:** a decimal id once finished, or `run:` + base64url JSON in the middle of the first run. A cursor in neither form is `sync-bad-response` before any request.
10. **`state` (delta):**
    - The token is Unix seconds on the **server's** clock, taken from the newest `changed_at` the adapter has seen. Miniflux updates `changed_at` on every status and starred change (storage `SetEntriesStatus`, `SetEntriesStarredState`, `ToggleStarred`).
    - `state(token)` pages `GET /v1/entries?changed_after=<token − 60>&order=changed_at&direction=asc&limit=250` to the end. It returns each entry as a change (`read`, `starred`, `entry`) and the newest `changed_at` as the new token. The 60-second overlap covers second-granularity ties. Replays are harmless because changes carry target values.
    - Within a page boundary on one second, paging falls back to `offset`, so a run of more than 250 changes in the same second can't loop.
    - `state(null)` reads the newest `changed_at` (`order=changed_at&direction=desc&limit=1`). It returns the changes since that time minus 15 minutes, with that time as the token. This covers anything changed while the first sync's entry pages were being read.
11. **`push`:** `PUT /v1/entries` with a body of `{ entry_ids, status: 'read' | 'unread' }` or `{ entry_ids, starred: true | false }`, one request per field and value, up to 1,000 ids each.
    - Both forms set a value (README: "Body fields are entry_ids, status and starred"). The `/bookmark` and `/star` toggles are never used.
    - Miniflux ignores ids that aren't the user's, and answers `204`, so every sent id is `accepted` (P4).
12. **Mapping:**
    - Ids are 64-bit integers, parsed losslessly by the transport and kept as decimal strings.
    - `published_at` becomes UTC ISO (Miniflux mixes offsets).
    - `content` becomes `contentHtml`.
    - The first audio or video item of `enclosures` becomes `enclosure`. `media_progression` is ignored.
    - `author` maps as is. `summary` is `null`, so Local's summary rule derives it.
    - Ids written in a body go out as bare JSON numbers, as Feedbin's do.
13. **Budget:** a sync with nothing new costs at most three requests: feeds, one empty entries page, and one empty changes page.

## New behaviour: the Google Reader API adapter and FreshRSS (`sync-greader`)

14. **`client-login` strategy** (`src/main/sync/auth/clientLogin.ts`):
    - It signs in lazily on the first request: `POST /accounts/ClientLogin` with the form `Email`, `Passwd`.
    - It reads the `Auth=` line of the text answer and sends `Authorization: GoogleLogin auth=<Auth>`.
    - `writeFields()` fetches `GET /reader/api/0/token` once and returns `{ T }`.
    - `onUnauthorized()` signs in again and fetches a new token, once per request, as the transport does today.
    - A `401` from ClientLogin itself is `sync-auth`; FreshRSS also sends `Google-Bad-Token: true`.
    - The session token and `T` live only in the strategy's closure, are never persisted, and are never shown in a status, an error or a log.
15. **Descriptor (FreshRSS row):**
    - protocol `greader`
    - auth `{ kind: 'client-login' }`
    - server `{ kind: 'user', basePath: '/api/greader.php', strip: ['/api', '/i'] }`
    - fields as today
    - `authHint` as in P5
16. **Capabilities:** `stateMode: 'snapshot'`, `multiFolder: true`, `icons: true`, `structureWrite: []`, `maxPushBatch: 250`, `maxFetchByIds: 250`.
    - `multiFolder` is true because the protocol allows several labels per feed; FreshRSS always sends one, which the same code handles.
    - The batch sizes are chosen by us: FreshRSS sets no cap, and they keep each body well under the 20 MB limit.
17. **`verify`:** sign in, then fetch the token. Each failure maps as in behaviours 7 and 2.
    - _As built:_ sign in, then `GET /reader/api/0/user-info`. The token comes back in a response body, so fetching it from the adapter would break P2 (an adapter never sees a session or write token); the strategy fetches it only for a write. A sign-in or `user-info` answering `404`, or a `2xx` that isn't the protocol's shape, is `sync-not-found`.
18. **`structure`:** `GET /reader/api/0/subscription/list?output=json`.
    - A feed's remote id is its `id` as sent (`feed/52`), an opaque string; `ids.ts` already escapes it.
    - Its folders are the `label` of each `categories` item whose id is a `user/-/label/…`.
    - `url` becomes `feedUrl`, `htmlUrl` becomes `siteUrl`, and `iconUrl` becomes `iconUrl`.
    - No `ETag`, so there is no `not-modified`.
19. **`entries`:** `GET /reader/api/0/stream/contents/reading-list?r=o&n=250&ot=<seconds>&c=<continuation>`, oldest first.
    - The first run's `ot` is `from`. A later run's `ot` is the newest crawl time seen, floored to seconds.
    - Items whose crawl time is before `ot` are dropped by the adapter, because FreshRSS also matches `ot` against the modified date.
    - The cursor is `{ ot, c, newest }`, base64url JSON. It becomes `{ ot: newest }` once the stream ends: no `continuation` in the answer.
    - _As built:_ the path is the full stream id, `stream/contents/user/-/state/com.google/reading-list`. The cursor is `{ ot, c, seen, newest }`, where `seen` and `newest` each hold a crawl time in milliseconds and the ids crawled at that millisecond: `seen` from the last finished run, `newest` for the run in progress. A later run's `ot` is `seen` floored to the second, and items `seen` already covers are dropped, so a run with nothing new returns nothing, even when items share the boundary second.
    - Old unread and starred items come through `state` and `entriesByIds`, which the engine already does for snapshot providers.
20. **`state` (snapshot):** `GET /reader/api/0/stream/items/ids`, paged by `continuation` with `n=10000`:
    - `s=user/-/state/com.google/reading-list&xt=user/-/state/com.google/read` for the unread set
    - `s=user/-/state/com.google/starred` for the starred set
21. **`entriesByIds`:** `POST /reader/api/0/stream/items/contents`, with `i=` repeated, up to 250 ids. Unknown ids are left out of the answer (FreshRSS lists found entries only).
22. **`push`:** `POST /reader/api/0/edit-tag`, `writeToken: true`, with `i=` repeated and `a=` or `r=` naming `user/-/state/com.google/read` or `…/starred`. There is one request per field and value. The answer `OK` means every id is accepted. FreshRSS doesn't check that ids exist (P4).
23. **Ids:**
    - Item ids at the port are **decimal** strings, the form `items/ids` returns.
    - The long form `tag:google.com,2005:reader/item/<16 hex>` in `contents` is converted to decimal with `BigInt` as an unsigned 64-bit value.
    - Any other id shape is `sync-bad-response`.
24. **Mapping** (shape confirmed by plan task 0):
    - The `alternate` or `canonical` href becomes `url`.
    - `summary.content` or `content.content` becomes `contentHtml`.
    - `published` (seconds) becomes `publishedAt`.
    - `crawlTimeMsec` is the crawl time used for paging.
    - `origin.streamId` becomes `remoteFeedId`.
    - The first `enclosure` becomes `enclosure`. _As built:_ the first audio or video one, as for Miniflux, since FreshRSS also lists images there.
    - State is not read from `categories`: snapshot state is authoritative.
25. **Budget:** a sync with nothing new costs at most five requests (subscriptions, one empty contents page, the two id lists, and the sign-in and token on a session's first sync).
    - _As built:_ the five are the sign-in, subscriptions, one contents page and the two id lists. The token is fetched only when a sync pushes.

## Commands

As in `CLAUDE.md`. One file: `npx vitest run src/main/sync/protocols/miniflux/miniflux.test.ts`. Engine changes: `npm run test:db`.

## Project structure (new and changed)

```
src/shared/sync/types.ts                 → ProtocolId adds 'miniflux' | 'greader'; delta change gains entry? (P1)
src/shared/sync/services.ts              → miniflux and freshrss rows get their protocol; auth object (P5); authHint
src/shared/sync/serverUrl.ts             → normaliseServerUrl(service, raw): pure, per descriptor (behaviour 1)
src/shared/errors.ts                     → 'sync-not-found'
src/main/sync/transport.ts               → writeToken merge (P2); unauthenticated send for strategies (P3)
src/main/sync/auth/clientLogin.ts        → behaviour 14
src/main/sync/service.ts                 → defaultTransportFor reads auth params from the descriptor; client-login case
src/main/sync/engine.ts                  → P1: insert a delta change's entry when unread or starred
src/main/sync/providerContract.ts        → P4
src/main/sync/protocols/miniflux/        → adapter.ts, map.ts, mockMiniflux.ts, miniflux.test.ts, __fixtures__/
src/main/sync/protocols/greader/         → adapter.ts, map.ts, mockGreader.ts, greader.test.ts, __fixtures__/
src/main/sync/protocols/index.ts         → two lines
src/main/sync/sync.arch.test.ts          → wire-leak lists for both protocols (/v1/, changed_after, entry_ids; /reader/api/0/, ClientLogin, com.google, itemRefs)
src/renderer/src/components/settings/AccountsSettings.vue → normalised address, authHint, sync-not-found
src/shared/i18n/catalogs/*.json          → sync-not-found, the FreshRSS auth hint; all 15
PRODUCT.md, CLAUDE.md                    → build status; the Sync section lists three adapters
```

## Code style

As in the engine spec. Adapters follow the Feedbin adapter's layout: `adapter.ts` holds the steps and the cursor, `map.ts` holds pure wire-to-`Remote*` mapping and shape checks, and a mock server runs on undici `MockAgent` over a live `MockAccount`.

```ts
// src/main/sync/protocols/miniflux/adapter.ts (shape)
async *entries(ctx, cursor, from) {
  let run = cursor === null ? firstRun(from) : decodeCursor(cursor)   // throws sync-bad-response
  for (;;) {
    const res = await ctx.http.request({ method: 'GET', path: '/v1/entries', query: queryFor(run) })
    const page = parseEntryPage(res.body)                              // shape-checked, lossless ids
    run = advance(run, page)
    yield { entries: page.entries.map(toRemoteEntry), cursor: encode(run) }
    if (run.done) return
  }
}
```

## Testing strategy

- **Contract.** Both adapters pass `runProviderContract` with P4 applied. Feedbin and `fakeProvider` still pass it unchanged.
- **Miniflux** (fixtures from the README's documented shapes):
  - the three first-run phases, with resume from a cursor in each phase
  - the `changed_after` overlap, and the same-second page tie
  - `state(null)` baseline
  - mixed UTC offsets
  - `{ total, entries }` shape checks
  - push bodies, never touching `/bookmark` or `/star`
  - `404` and HTML-200 → `sync-not-found` on verify
  - the three-request budget
- **Google Reader** (fixtures after plan task 0):
  - ClientLogin parsing
  - the `GoogleLogin` header
  - `T` added only to write requests and absent from every adapter-visible value
  - `401` with `Google-Bad-Token` renewing once, then `sync-auth`
  - long-form hex ids ⇄ decimal, including values above 2^63
  - `ot` drop rule, and continuation paging
  - the five-request budget
- **`client-login` strategy:** the same leak checks as `auth.test.ts`, covering the strategy, every error and the request log.
- **Engine** (`npm run test:db`), with `fakeProvider` in delta mode: a change carrying an entry Raven lacks is inserted when unread or starred, and ignored when read and unstarred. A queued local change still wins.
- **Server addresses:** `normaliseServerUrl` table tests for both services, including a sub-path install.
- **Renderer:** the form saves the normalised address; it shows the auth hint for FreshRSS on `sync-auth` and `sync-not-found` in place; a Miniflux or FreshRSS account shows real sync status, no longer "not available".
- **i18n:** parity and architecture tests stay green.

## Boundaries (deltas only)

- **Always:** fixtures are written from the read source and docs; when one is confirmed against a real server it replaces the doc-derived one, secrets stripped.
- **Ask first:** plain http (Open question 1); self-signed certificates; Miniflux icons; any further port change.
- **Never:** use Miniflux's star toggles; persist a ClientLogin session or `T`; treat FreshRSS's `T=x` shortcut as valid.

## Success criteria

**Port and engine**

- P-1. P1 to P5 as specified. `sync.arch.test.ts` passes with both protocols' wire lists, and no `miniflux`, `greader` or `freshrss` comparison appears outside the allowed files.
- P-2. The engine, Feedbin and `fakeProvider` suites pass unchanged except for the P4 cases. The engine gains the P1 cases.

**Miniflux**

1. A valid API key saves the account and starts a sync. A refused key saves nothing and says why. A wrong address says `sync-not-found`. Offline saves nothing and says why.
2. After the first sync against the fixture account, every feed is in its category's folder. Every unread and starred entry, plus the last 30 days, is present, with flags matching.
3. Reading and starring in Raven send `PUT /v1/entries` with `status` and `starred`; the toggle paths are never called. Offline changes are sent on the first sync after the network returns.
4. A change on Miniflux (read, unread, star, unstar) shows in Raven after the next sync, unless a local change is queued.
5. An entry older than 30 days, starred on Miniflux after the first sync, appears in Raven, starred.
6. An interrupted first sync, resumed, ends with the same articles as one clean sync.
7. A sync with nothing new makes at most three requests.

**FreshRSS**

8. As 1, with username and API password. A refused password adds the API-access hint.
9. As 2, through the Google Reader API, including unread and starred items older than 30 days (via `entriesByIds`).
10. Reading and starring send `edit-tag` with a valid `T`. A stale `T` is renewed once, then succeeds.
11. As 4, 6 and 7, at most five requests on a session's first sync.

**Both**

12. No test or log output contains an API key, password, `GoogleLogin` value or `T`.
13. `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` pass. PRODUCT.md's build status and CLAUDE.md describe both as built and not yet smoke-checked.
14. Manual smoke check (recorded in the plan, not CI): a real Miniflux and a real FreshRSS account each sync, and a read and a star made in Raven appear on the server and the other way round.

## Out of scope (deferred)

- **The Old Reader, Inoreader, BazQux** as `greader` descriptor rows. Inoreader needs an app ID and key; The Old Reader has opaque ids.
- **Miniflux feed icons:** base64 icon data per `icon_id`, cached locally.
- **Miniflux Basic auth,** and Miniflux through its Google Reader endpoint.
- **Writing structure** to either service (inherited).
- **Self-signed or private-CA certificates** on a user's server.
- **FreshRSS extras:** labels on entries (`user/-/label/…` tags), "important" feeds, and per-feed priority.
- **Miniflux extras:** saving entries to integrations, sharing, reading progress, and `GET /v1/entries/ids` (main branch only, not in releases up to 2.3.6).

## Open questions

When planning (2026-12-06), the defaults were taken without an answer; see the plan's Decisions. 1: https only in V1, and the question stays open for later. 2: done (plan task 0), and the shape matched apart from `summary.content`. 3: the smoke checks stay open. 4: a folder.

1. **Plain http to a user's own server.** Self-hosted Miniflux and FreshRSS often run on a LAN over http.
   - Recommendation: allow `http://` only when the host is loopback, a private address or `.local`, which is the same scope as `allowPrivateHost`. Show one line in the form saying the connection isn't encrypted. Public hosts stay https only.
   - Or keep https only for V1.
2. **Plan task 0:** read FreshRSS's `Entry::toGReader` and `FreshRSS_Search` (whether `ot` is inclusive) before writing greader fixtures. If the item shape differs from behaviour 24, the mapping changes inside the adapter only, with no spec change. OK to proceed on that basis?
3. **Smoke checks.** Do you have a Miniflux and a FreshRSS server to run criterion 14, or should it stay open in the plan as Feedbin's does?
4. **Miniflux's "All" category.** Show it as a folder (proposed, mirrors the service), or put its feeds at the top level with no folder?
