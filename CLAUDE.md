# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Raven Reader is a local-first desktop feed reader (RSS/Atom, podcasts, YouTube) for macOS and Linux only, built with Electron (electron-vite), Vue 3, TypeScript, Pinia, Tailwind v4 and shadcn-vue on reka-ui v2.

## Sources of truth

- `PRODUCT.md`: what the product does and has decided, with dated decisions. Its **Build status** paragraph says what is real and what isn't wired yet; it is more current than `README.md`. Read it before changing behaviour, and record new product decisions there.
- The design system, in three files. UI changes follow it.
  - `.impeccable/design-full.md` is the full text: tokens, every component and the named rules (One Blue, Midnight Ladder, Status Is Not Brand, One-Pixel Step, Counting Numerals, Weight Means Unread, Floating-Only Shadow, Native Script, Mirror, Labels Breathe). Read it for detail.
  - `DESIGN.md` is its short map, the part agents load: the same token frontmatter, then the rules, elevation and don'ts in brief.
  - `.impeccable/design.json` adds tonal ramps, shadows, motion and component snippets, with the narrative copied word for word from the full text.
  - When a change alters the system, edit `.impeccable/design-full.md`. A token change goes in the frontmatter of both it and `DESIGN.md`; a new or changed rule, elevation or don't goes in the map too. Keep `design.json`'s narrative and snippets in step (`/impeccable doctor` flags it when it falls behind).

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
RAVEN_STARTUP_TRACE=1 <app>   # prints the time of each startup stage (main process, then first render)
```

Work is test-first: write the failing Vitest / Vue Test Utils test, then the code. Tests (`npm test` and `npm run test:db`), typecheck and lint must all pass before a change is done. CI (`.github/workflows/ci.yml`) runs the same checks on every PR into `main` and every push to `main`; `db-perf` (the 50,000-article timing gates) is a separate, non-required job.

## Architecture

**Startup.** `src/renderer/src/lib/startup.ts` (`runStartup`) orders the renderer's start: settings, then the language and the library together, then mount; the refresh, proxy, AI, sync and update stores start after the mount (before it in a dev preview). Settings and the Add feed dialog are async components in `App.vue` (`bundle.arch.test.ts` keeps them out of the launch bundle). Keep first-paint work to what the reader needs to draw.

**Process split.** All network, file and keychain access happens in the main process. The renderer is sandboxed (CSP, `sandbox: true`) and reaches the main process only through the typed `RavenApi` bridge:

- the type is in `src/shared/types.ts`
- it is exposed by `src/preload/index.ts`
- it is handled in `src/main/ipc.ts`

The library is the one capability with its own file: `RavenApi.library` is a `LibraryBackend` (`src/shared/types.ts`), and its handlers, which validate every argument and rebuild it from known fields, are in `src/main/libraryIpc.ts` (no Electron imports, so they're tested in plain Node). Adding a library method means the interface, `libraryIpc.ts`, the preload and `ipc.ts`, the SQLite repository and the in-memory backend, and a case in the shared contract suite.

Adding a capability means touching all three, plus `src/renderer/src/lib/backend.ts`, which is the only renderer module that touches `window.api`. `backend.ts` also supplies the `dev:web` fallbacks: `localStorage` instead of the JSON store, and the `/__raven/fetch` dev route from `vite.web.config.ts` instead of IPC fetch. Secrets can't be saved under `dev:web`. `backend.ts` also wraps the library bridge in `plainLibrary`, because Pinia state is a Proxy and Electron's IPC can't clone it.

**Fetching** (`src/main/fetch.ts`):

- undici, with redirects followed hop by hop, re-validating each hop.
- A connect-time DNS guard (`guardedLookup`) refuses private and loopback addresses, except for the exact host the user typed (`allowPrivate` is scoped to that one host). It guards direct connections only: through a proxy the proxy resolves the name, so only the host-name check (`isPrivateHost`) applies (see **Proxy**).
- Size caps and timeouts.
- URL safety helpers live in `src/shared/url.ts`.
- With `expect: 'page'` (full article) the `Accept` header asks for HTML first, and the body is decoded by the HTTP charset, else a `<meta charset>` or `http-equiv` label in the first bytes, else UTF-8. Feeds keep the header-or-UTF-8 rule.

**Persistence.**

- Settings use `createPersistence` (`lib/persist.ts`): debounced saves, and on load `mergeWithDefaults` fills in anything missing, so a new setting only needs its type in `Settings` and a default in `stores/defaults.ts`. The settings store's `sanitize` repairs bad saved values.
- Mirrored settings (`spec/SPEC-settings-mirror.md`) are the slices main also needs: `refresh`, `proxy`, `updates` and `ai`. `src/shared/settingsMirror.ts` declares each one once, with a default, a repair and main's parse rule, and both processes use it. `stores/defaults.ts` takes their defaults from it, and `sanitize` applies the same repairs on load (never while the reader types), so Settings shows the value main actually uses. `accounts` is mirrored too, but its slice is in `src/shared/sync/accountRefs.ts`, and only the main process may import that file (`sync.arch.test.ts`): the renderer never drops or rewrites an account.
- In the main process, `src/main/settings/snapshot.ts` (`readSavedSettings`) reads `settings.json` once, at startup and before any window, for every mirrored slice and the language. `src/main/settings/mirror.ts` (`createSettingsMirror`) holds main's only copy of each slice: features read `mirror.get(key)` when they need it and react through `mirror.subscribe(key, …)`, and each feature's `setPrefs` / `setAccounts` handler passes the renderer's value to `mirror.set(key, value)`, which refuses or repairs it with the slice's rule.
- In the renderer, each store pushes its slice through `lib/mirrorSetting.ts` (`mirrorSetting`: a label, a source, a `send` and an optional `after`). It sends a plain JSON copy at start and on every change to the serialised value, and logs a failed send with `console.error` instead of throwing; its `push()` sends now even when nothing changed and rejects on failure, which `sync.pushAccounts` passes on to Settings. A saved or removed proxy password needs no explicit push: Settings flips `hasPassword`, and the watcher sends that change. Adding a mirrored setting means a shared slice, a subscription in `index.ts` and one `mirrorSetting` call in a store.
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
- Feedbin, Miniflux and FreshRSS accounts sync (see **Sync**). New feeds, imports and exports always go to Local. Helpers are in `lib/accounts.ts`; account state for components comes from `composables/useAccounts.ts`.

**Feeds in, feeds out.**

- `lib/discovery.ts` finds a site's feeds (https then http fallback, `feed:` addresses, YouTube channel and Apple Podcasts rules, results de-duplicated by `canonicalFeedKey` from `src/shared/url.ts`); `lib/feedparse.ts` parses RSS 0.9x/1.0/2.0, RDF, Atom 0.3/1.0 and JSON Feed, repairs sloppy XML, and takes audio or video from enclosures, `media:content`, Atom enclosure links and JSON attachments (`ArticleMedia`: audio, YouTube video, or a direct video file).
- The library ops `importArticles` and `applyFeedCheck` record the results.
- OPML: `lib/opml.ts` (parse, then plan, then apply, plus serialize), `lib/importRunner.ts` (concurrent feed checks, reporting each result as it arrives) and `stores/opmlImport.ts`. The import runs in the store, not the component, so it keeps going when the user leaves Settings.

**Refresh** (`SPEC-feed-refresh` in `spec/`).

- The schedule, the run and the saving live in the **main process** so they continue with no window. Pure pieces are shared and tested in plain Node: `src/shared/refresh.ts` (`nextRunAt`, `isDueAtLaunch`, `parseCron`, with the invalid-cron fallback), `refreshRun.ts` (`createRunner`: checks feeds six at a time, injected fetcher, parser and recorder, never overlaps), `refreshService.ts` (`createRefreshService`: timer, launch run, progress, last-run time) and `refreshPolicy.ts` (what closing the window does).
- `src/main/refresh/`: `parser.ts` (a session over a hidden window; opened on first use, destroyed after the run, replaced if stuck), `workerWindow.ts` (the Electron half: sandboxed, no network, its own preload `src/preload/refreshWorker.ts`, page `src/renderer/refresh-worker.html` running `refreshWorker.ts`, which reuses `lib/feedparse.ts`, so there is one parser), `tray.ts` (menu-bar item or tray icon, shown only while Raven runs with no window), `ipc.ts` (its `setPrefs` hands the schedule to the settings mirror). The saved schedule comes from the startup snapshot (see **Persistence**). Wiring is in `src/main/index.ts`.
- The renderer tells main the schedule through `RavenApi.refresh.setPrefs` (`stores/refresh.ts` pushes it on load and on every change), and reloads the library when a run ends (`library.reloadAfterRefresh`, which takes only what a check owns and keeps the reader's own edits). Under `dev:web` there is no main process: `lib/refreshDriver.ts` runs the same service over the in-memory library, with no schedule and no launch run, so only Refresh now works there.
- Conditional requests: `fetchText` sends `If-None-Match` and `If-Modified-Since` and returns a `304` as `notModified`; each feed's `etag`, `last_modified` and `last_checked_at` are columns written only by `applyFeedCheck`, never by editing a feed (`feedToRow` leaves them out on purpose).
- Closing the window: macOS keeps the app alive as it always did; elsewhere Raven quits unless a schedule is set, "Keep refreshing" is on and a tray can be shown. On GNOME without a tray extension (`linuxTraySupported`) closing quits. Only the Local account's feeds are fetched; sync accounts sync with their service after each run (`syncAll`, see **Sync**).

**Sync** (`spec/SPEC-service-sync.md`, plan in `tasks/plan-service-sync.md`; Miniflux and the Google Reader API in the delta `spec/SPEC-sync-miniflux-greader.md`, plan in `tasks/plan-sync-miniflux-greader.md`). Three adapters: Feedbin (snapshot state), Miniflux (REST, delta state) and `greader` (the Google Reader API, snapshot state, behind the FreshRSS row). Everything that touches a service, a secret or the sync database is in the **main process**, `src/main/sync/`.

- The port: `src/main/sync/protocols/types.ts` has `SyncProvider` (`verify`, `structure`, `entries`, `entriesByIds`, `state`, `push`), `SyncContext` (`http`, `signal`, `validators`) and `SyncHttp` (the restricted transport an adapter sees). The neutral types are in `src/shared/sync/types.ts` (`ProtocolId`, `ProviderCapabilities`, `RemoteFeed`, `RemoteEntry`, `RemoteState`, `StateChange`, the sync constants). An adapter maps wire data into them; no provider field name appears outside its folder. The engine branches on `ProviderCapabilities` flags and the renderer on descriptor data (`isSyncable`; capabilities live in main), never on a provider id.
- Descriptors: `src/shared/sync/services.ts` (`SERVICES`, one data row per product with its protocol, auth (`basic`, `token-header` with its header name, or `client-login`), server rule (a fixed origin, or the reader's own with a `basePath` and the `strip` suffixes `serverUrl.ts` `normaliseServerUrl` takes off a typed address), form fields and an optional `authHint` shown when a sign-in is refused; `isSyncable`, `serviceOf`). The add-account form and account subtitles read it. A user's own server is https only; `sync-not-found` means nothing at that address is the service. Registry: `src/main/sync/protocols/index.ts` (`PROTOCOLS`, one adapter factory per `ProtocolId`). These two are the only lists of providers.
- Transport: `transport.ts` (`createSyncTransport`) is the one client for every adapter, bound per account to one origin: https, redirects refused, no credentials in the address, size and time limits, the sync's abort signal, and big-integer-lossless JSON parsing. Failures are `SyncHttpError` (a code, plus `retryAfterMs` for 429 and 503), never a message from below. Auth strategies are in `auth/` (`basic`, `tokenHeader`, `clientLogin`) and apply the secret to each request, so an adapter never reads it. A strategy may be a factory that the transport hands its own unauthenticated `send` (same origin and limits), which `clientLogin` uses to sign in lazily and fetch the write token. A request marked `writeToken` gets the strategy's `writeFields()` (the token `T`) merged into its form, so an adapter never sees a session or token either; a 401 renews both once.
- Engine: `engine.ts` (`createSyncEngine`) is the template method for one sync, in the fixed order push, structure, entries, state, save. Each write is one synchronous SQLite transaction; the cursor is saved after each page of entries; a flag from the service is never written over a field with a queued local change. Remote ids it cannot place come back as `unplaceable` and are passed in again as `skipIds`. Delta and snapshot state are both reconciled (`src/shared/sync/reconcile.ts`); a delta change may carry its `entry`, which the engine inserts when it lacks it and the change leaves it unread or starred (how Miniflux's first sync gets old starred entries). Structure is pull-only (`structure.ts`).
- Service: `service.ts` (`createSyncService`) decides when to sync. One queue per account (a second request joins the running sync), Needs sign-in after `sync-auth` or with no saved secret, `retry_after` respected by automatic syncs, a debounced push (`onQueued`), and `syncAll` runs after each refresh run through the refresh service's `afterRun` (wired in `src/main/index.ts`).
- Database: `src/main/db/sync.ts` holds `sync_state` (cursor, token, validators, last run, error, `retry_after`) and the `sync_outbox`. The outbox row is queued in the same transaction as the article write in `src/main/db/articles.ts`, and only for a real change on a synced account's article. It is pushed as a target value (set semantics), never a toggle.
- Accounts main syncs: `src/shared/sync/accountRefs.ts` (`cleanAccountRefs`, `isAccountId`, `userServerUrlFor`, `MAX_ACCOUNTS`, `accountsSlice`) rebuilds each account from known fields and drops the ones main can't use. `src/main/sync/accounts.ts` re-exports these. Main's current list is the mirror's `accounts` slice (see **Persistence**).
- Ids: `src/shared/sync/ids.ts` (`localFeedId`, `localArticleId`, `localFolderId`, `remoteIdOf`) build and parse local ids from an account id and a remote id; remote ids are strings and may exceed 2^53 or contain `:`.
- Bridge: `RavenApi.sync` is handled in `src/main/sync/ipc.ts`; its handlers read the account list from the settings mirror (`mirror.get('accounts')`) and `sync:setAccounts` passes the renderer's list to `mirror.set('accounts', …)`. The secret `account.<id>` is written only by `sync:verifyAndSave`, after `verify` succeeds, and never comes back. `libraryIpc.ts` drops changes to a synced account's feeds and folders (structure comes from the service).
- Renderer: `stores/sync.ts` (status per account, sign-in, Sync now), `library.reloadAccount` (reloads one account's metadata after its sync), and Settings › Feeds & folders is read-only for a synced account.
- Testing: `src/main/sync/testing/` has `MockAccount` (a neutral account of feeds, folders, entries, unread and starred) and `fakeProvider.ts` (snapshot and delta, no wire format). `src/main/sync/providerContract.ts` is the shared contract suite every adapter passes with no provider-specific assertion. Each adapter has its own mock server on undici's `MockAgent` (`protocols/<id>/mock<Name>.ts`, with a harness for the contract) and fixtures in `protocols/<id>/__fixtures__/`; the Miniflux and FreshRSS fixtures are written from the published API reference and source, not recorded from a live server. A harness declares what its protocol can't carry (`carries`: no summary, no enclosure duration) and a default folder, if the service has one. Renderer tests that need a service with no adapter say so with `@/test/withoutAdapter`, and `?sync=unsupported` stands Miniflux in as one. `engine.test.ts` and `service.test.ts` write to a real database, so they run under `npm run test:db`, not `npm test`. `sync.arch.test.ts` guards the boundary: provider ids, endpoints and wire field names stay in an adapter folder (Google Reader terms also in the `clientLogin` strategy) and `services.ts`. Tests never call a real service.

**Adding a sync provider.**

1. Same protocol as an existing adapter: add a `SERVICES` row (set its `protocol`) and its strings in all 15 catalogs. Nothing else changes.
2. New protocol: add `ProtocolId` to `src/shared/sync/types.ts`, an adapter in `src/main/sync/protocols/<id>/` (mapping wire data into the `Remote*` types, its quirks kept inside), a mock server for it with recorded fixtures (secrets stripped), and one line in `PROTOCOLS`. If the auth is new, add a strategy in `auth/`, its kind to the descriptor's `auth` union and a case in `defaultTransportFor`. Then run it through `runProviderContract` against a `MockAccount`.
3. Nothing in `engine.ts`, `service.ts`, `src/main/db/`, the bridge, the stores or the components changes. Anything beyond the port is a port change and gets its own spec delta. Check `sync.arch.test.ts` and `npm run test:db` pass.

**Full article and code blocks.**

- `lib/fullArticle.ts`: `fetchFullArticle` fetches the article's page through `fetchText` with `expect: 'page'` and never `allowPrivate`, parses it with `DOMParser` (an inert document: no script runs and nothing loads), runs `@mozilla/readability`, makes links, images and `srcset` absolute against the final address, and sanitises the result. It returns `{ ok, html }` or a coded error: `not-a-page`, `no-article` (under 200 characters, or shorter than the feed's own text), `too-large` (over 2 MB, or a truncated fetch with no article), with fetch errors passed through unchanged.
- `stores/fullArticle.ts`: per-article fetch state keyed by article id, so a fetch survives the reader moving on and each result reaches only its own article. A success is saved through `library.setFullContent` and never overwrites `contentHtml`; a second request while loading is ignored. Which articles show feed text instead of full text is session-only.
- `lib/codeHints.ts`: `readCodeHints` writes one normalised `data-lang` on each `pre`, from `language-x`, `lang-x`, `highlight-source-x`, `brush: x`, `data-lang` or `data-language` on the `pre`, its `code` child or its wrapper, resolved through highlight.js aliases. It runs before Readability and the sanitiser, which drop classes. The sanitiser keeps `data-lang` only on a `pre`, and only in the allowed shape.
- `lib/highlight.ts`: `decorateCodeBlocks` (string stage) wraps each `pre` in Raven's block markup, built from the block's text only, so the only classes in the output are Raven's and `hljs-*`. `colourCodeBlocks` (DOM stage) runs on the rendered body: it loads each grammar on first need, guesses unlabelled blocks among `GUESS_LANGUAGES` and accepts a guess only above the relevance threshold, leaves blocks over 2,000 lines or 100,000 characters plain, works in slices, caches by hint and code text, and stops when its signal aborts. Change the threshold only together with `__fixtures__/code`.
- Body pipeline, in `renderArticleBody` (`lib/articleBody.ts`): read hints, sanitise, decorate, then bionic reading. Bionic leaves code blocks byte for byte. Colouring is not part of that string pipeline: `ArticleView.vue` runs `colourCodeBlocks` after each render and aborts the run when the body changes. Copy is handled in `ArticleView.vue` too.

**AI** (`spec/SPEC-ai-providers.md`, plan in `tasks/plan-ai-providers.md`). Off until the reader turns it on in Settings › AI; Claude, Gemini, OpenAI and OpenRouter, on the reader's own key.

- Everything that touches a key or the network is in the **main process**, `src/main/ai/`. The renderer reaches it only through `RavenApi.ai` (`status`, `setPrefs`, `saveKey`, `removeKey`, `listModels`, `test`, `start`, `cancel`, `digestLatest`, `summaryFor`, `onJob`), which `backend.ts` wraps as `aiBridge()` (plain data; under `dev:web` it answers `needs-desktop`). A key goes out through `saveKey` once and never comes back: not in a status, a result, an error or a log.
- Contracts are in `src/shared/ai/` (`types.ts`, `providers.ts` with the product names, hosts and key-page URLs, `prefs.ts` repair, `models.ts` `suggestModel`, `key.ts` `normalizeKey`). Preferences are `settings.ai` (`enabled`, `provider`, `models` per provider, `outputLanguage`); the main process keeps the validated copy in the settings mirror (the AI service reads `mirror.get('ai')`, and `aiPrefsListener` cancels jobs when AI is turned off), pushed by `stores/ai.ts` on load and on change.
- `transport.ts` sends every provider request: https only, one of the four known hosts, no port or credentials in the address, redirects refused, size and time limits, and the caller's abort signal. `sse.ts` parses server-sent events. `adapters/` has one file per provider behind one `ProviderAdapter` (build the request, parse one event into steps, list models, map errors to codes). Each adapter's tests run on recorded fixtures in `adapters/__fixtures__/<provider>/`; to change one, check the provider's current API reference first.
- `service.ts` (`createAiService`) is keys, model lists, status, the connection test and `generate`. `jobs.ts` (`createAiJobs`) runs features: two at a time, jobs with the same target join, deltas coalesced to one event every 50 ms, cancellable, and cancelled on quit. A feature is an `AiJobKind` registered with `jobs.ts`; Catch up (`digest`) and Summarise (`summary`) are both registered.
- Keys: secret names are `ai.<provider>`, kept by `safeStorage` through `secretsIpc.ts`, which refuses `ai.*` from the renderer's generic secrets calls. `keychain.ts` (`keychainUsable`) refuses the Linux `basic_text` backend, so a key is never stored as plain text; the error is `keychain-unavailable`.
- Errors are codes (`ai-off`, `ai-no-key`, `ai-auth`, `ai-quota`, `ai-rate-limit`, `ai-overloaded`, `ai-too-long`, `ai-refused`, `ai-model-unavailable`, `ai-empty`, `keychain-unavailable`). A provider's own error text is never shown. No model id is hardcoded: lists come live from the provider, and `suggestModel` picks by family and recency.
- No provider call happens before the reader acts: not at launch and not on opening Settings. A model list is fetched when a key is saved, when the model picker is opened or when Refresh list is pressed.
- Renderer: `stores/ai.ts` (`useAiStore`: status, per-provider model lists, key and test actions, `ready`, and `start`, `cancel`, `onJob` for features), `components/settings/AiSettings.vue` and `AiModelPicker.vue`, built on the `components/ui/combobox/` primitive. Features should check `ai.ready` before showing a control.
- Catch up (`digest`, `spec/SPEC-ai-digest.md`): `src/shared/ai/digest.ts` holds the contracts, validators and `digestKey`, `digestPrompt.ts` the fixed system prompt and the escaped, numbered input, and `digestFormat.ts` `parseDigest`, the only path from model text to the screen. `src/main/ai/digestKind.ts` is the job kind: it reads the unread articles in main, sends the numbered table with `ctx.emitMeta` before the first delta, retries once with half the items on `ai-too-long`, and saves only after a clean end. `src/main/db/digest.ts` (`unreadForDigest`, `saveDigest`, `latestDigest`) owns the `ai_digests` table: one briefing per account and source (Today per local day), the newest 50 in all; `ai:digestLatest` is registered in `src/main/ai/ipc.ts`. `stores/aiDigest.ts` (`useAiDigestStore`) keeps one state per briefing key, so a run survives the reader moving on. `show(source)` decides a briefing's key once and puts it in the reading pane (`ui.catchUp`, `ui.catchUpKey`), so the clock never changes which briefing is on screen; `again(key)` rebuilds that briefing from its own request. `CatchUpView.vue` and `CatchUpChip.vue` render it, and model output is only ever text nodes from `parseDigest`, never `v-html`.
- Summarise (`summary`, `spec/SPEC-ai-summary.md`): `src/shared/ai/articleText.ts` holds `articleText` (a string tokeniser with no DOM, shared by main and the renderer) and `summaryOffer` with `MIN_SUMMARY_TEXT`; `summary.ts` the contracts and validators; `summaryPrompt.ts` the fixed system prompt, the escaped input with no cap on the text, and `firstHalf` for the one `ai-too-long` retry; `summaryFormat.ts` `parseSummary`, the only path from model text to the screen. `inline.ts` and `language.ts` are shared with Catch up. `src/main/ai/summaryKind.ts` is the job kind: it reads the article in main (title, feed name and plain text only), falls back from full to feed text, refuses media and short text with `check-failed`, emits meta before the first delta and saves after a clean end. `src/main/db/summary.ts` (`articleForSummary`, `saveSummary`, `summaryFor`) owns the `ai_summaries` table, one row per article that cascades with it; `ai:summaryFor` reads it. `stores/aiSummary.ts` keeps state per article, fetches the full article first through `stores/fullArticle.ts` for an excerpt-only one, and `load` reads a saved summary once per session. `SummaryBlock.vue` shows only text nodes, never `v-html`; the toolbar button is in `ReaderToolbar.vue`; `lib/modelLabel.ts` is shared with `CatchUpView.vue`.

**Proxy** (`spec/SPEC-proxy.md`, plan in `tasks/plan-proxy.md`). Settings › Proxy (`Settings.proxy`: `mode` none | system | manual, `protocol`, `host`, `port`, `username`, `hasPassword`, `bypass`) is applied by the **main process** to every request, and to Chromium's session for renderer content.

- Pure rules: `src/shared/proxy.ts` (`repairProxyPrefs`, the bypass grammar `parseBypass` / `matchesBypass`, `parseSystemAnswer`, `routeFor(url, prefs, system?)` returning `direct`, `proxy` or `blocked`). Localhost and loopback are always direct; the bypass field only matters in Manual.
- `src/main/proxy/router.ts` (`createProxyRouter`, `proxyRouter()`, `useProxyRouter`): `choose(url, direct)` returns the caller's own direct dispatcher, or a cached undici `ProxyAgent` / `Socks5ProxyAgent` (credentials read from the secret `proxy.password` when an agent is built; the cache is dropped on every `setPrefs`), or throws `ProxyConfigError`. It is a singleton; the default is direct until `index.ts` installs the real one, so a request path that doesn't ask it ignores the proxy. `fetchText`, the sync transport and the AI transport each ask per request (per redirect hop for `fetchText`), unless a test passes its own dispatcher or `fetchImpl`. The address the reader typed with `allowPrivate`, and a sync account's own private host, never go through the proxy.
- Failures: `errors.ts` (`proxyErrorCode`) maps undici's tunnel and SOCKS5 failures to `proxy-unreachable`, `proxy-auth` (407, SOCKS5 auth refused) or `proxy-config`, applied only when the route was a proxy. Never fall back to direct.
- Chromium: `session.ts` (`sessionProxyConfig`, `applyProxyToSession`, `proxyCredentialsFor`) sets `direct`, `system` or fixed servers from the same parsed bypass list; SOCKS5 with a login, or an unusable manual proxy, points at an unresolvable proxy so content is blocked, not loaded directly. The app's `login` handler answers only the configured HTTP(S) proxy.
- Prefs: the saved choice comes from the startup snapshot (before any window, so a scheduled refresh uses it), and `RavenApi.proxy.setPrefs` (`ipc.ts`) hands what the renderer sends to the settings mirror, which validates it; a mirror subscription applies it to the router and both sessions. The renderer's `stores/proxy.ts` pushes on load and every change. The password never crosses the bridge.
- Testing: `src/main/proxy/testing/servers.ts` has a fake origin, an HTTP proxy (forwards and CONNECT, optional 407) and a SOCKS5 proxy, all on 127.0.0.1 and forwarding every name to the one origin; tests use made-up host names (not loopback) so the router doesn't send them direct. No test calls a real proxy.

**Auto-update** (`spec/SPEC-auto-update.md`, plan in `tasks/plan-auto-update.md`). macOS and Linux only; stable releases only, from GitHub Releases. Everything that checks, downloads or installs is in the **main process**, `src/main/update/`.

- Pure rules: `src/shared/update.ts` (`InstallKind`, `UpdateMode`, the `UpdatePhase` / `UpdateStatus` union, `updateModeFor`, `isDue`, `isNewerVersion`, `releasePageUrl`, `repairUpdatePrefs`, and the timings: first check 10 s after launch, then every 6 h).
- `installKind.ts` (`detectInstallKind`): darwin is `mac`; on Linux `SNAP` is `snap`, `APPIMAGE` is `appimage`, anything else `deb`; an unpackaged build is `unpackaged` unless `RAVEN_UPDATE_DEV=1` (which reads `dev-app-update.yml`). Modes: `mac` and `appimage` are `auto` (electron-updater downloads, installs on quit or Restart to update); `deb` and `snap` are `notify` (`latestVersion.ts` reads only the version from `latest-linux.yml` through `fetchText`, and the reader is sent to the release page; no electron-updater, no pkexec); `unpackaged` is `none`.
- `updater.ts` is the only file that imports electron-updater (`update.arch.test.ts`): it adapts `autoUpdater` to the `UpdaterPort` (`check`, `quitAndInstall`, `on`), never downgrades, keeps a stable install off pre-releases and silences info logs. Its requests go through the `electron-updater` Chromium partition (`UPDATER_SESSION`), which `index.ts` gives the proxy along with the default session (`applyProxyToSessions`); a proxy login from it is answered by the same `answerProxyLogin` as the app's.
- `service.ts` (`createUpdateService`): the schedule, joined checks, no checks once an update is downloading or ready, throttled progress, and the status broadcast as `update:status`. `errors.ts` (`updateError`) maps every failure to a code (`update-signature`, `update-disk`, `update-failed`, proxy and network codes); no electron-updater text reaches the renderer. The last check time is kept in the notice store (`update-state`).
- Bridge: `RavenApi.update` (`status`, `check`, `install`, `setPrefs`, `openReleasePage`, `onStatus`), handled in `src/main/update/ipc.ts`; prefs (`Settings.updates.autoCheck`) come from the startup snapshot and the settings mirror, and are pushed by the renderer. `backend.ts` `updateBridge()` is a stub under `dev:web`.
- Renderer: `stores/update.ts` (`useUpdateStore`: `status`, `offer`, `installBlocked` while an OPML import runs), `components/settings/AboutSettings.vue`, and the update line in `Sidebar.vue`'s foot (only for `ready` and `available`; failures show only in About).
- Move to Applications (`spec/SPEC-move-to-applications.md`): `src/main/moveToApplications.ts` (`offerMoveToApplications`, a pure flow over a `MovePort`) runs first in `app.whenReady()` in `index.ts`, before the library opens. On a packaged macOS build outside an Applications folder it asks once (`moveToApplicationsOptions` in `dialogOptions.ts`) and calls `app.moveToApplicationsFolder`; Don’t Move is saved as the notice-store key `move-to-applications`. Without this a dmg-run app can't install updates.
- Release: the mac legs rename `latest-mac.yml` to `latest-mac-<arch>.yml`; the release job merges them (`scripts/merge-mac-update-info.mjs`) and `scripts/release-files.mjs` checks every `latest*.yml` against the files before publishing.

**UI state.**

- `stores/ui.ts` is session-only: the current view (`reader` | `settings`), the settings section, the selected source and article, the open catch-up (`catchUp`, `catchUpKey`, `returnToCatchUp`), and dialog flags.
- Settings is a full page (`components/settings/SettingsPage.vue`), not a modal.
- Shell components (sidebar, account switcher, feed icons) are in `components/shell/`, reading components in `components/reader/`, dialogs in `components/dialogs/`.

**Dev preview state.** `src/renderer/src/dev/preview.ts` (development builds only) opens the app in a given state from URL parameters, for screenshots and review. Examples:

- `?theme=dark&select=<articleId>&bionic=1`
- `?view=settings&section=import&opml=demo&opmlstart=1&fetchdelay=8000`
- `?accounts=demo&account=miniflux-demo&menu=accounts`
- `?refresh=running`, `?refresh=updated`, `?refresh=failed` (the sidebar foot while feeds refresh, after a run, and with failing feeds)
- `?catchup=loading|streaming|done|stopped|error|truncated|uncited|stale|nothing` (Catch up on a fake bridge: nothing is stored or sent; `&source=folder:<id>` picks the source, `&catchuperror=<code>` the error, `&catchupback=1` opens an article from a chip)
- `?summary=fetching|loading|streaming|done|stopped|short|error|truncated|trimmed|hidden` (Summarise on a fake bridge, for the `select=` article: nothing is stored or sent; `&summaryerror=<code>` picks the error for `error`)
- `?view=settings&section=ai&ai=off|nokey|saved|testerror|keychain` (Settings › AI on a fake in-memory bridge: nothing is stored or sent)
- `?update=uptodate|never|checking|downloading|ready|available|error|disabled` (Settings › About and the sidebar's update line on a fake update bridge: nothing is checked, downloaded or opened; `&updatekind=deb|snap` for a .deb or snap install, the default for `available` is `deb`; `&updateerror=<code>` picks the error, default `network`; add `&view=settings&section=about`)
- `?sync=syncing|synced|failed|signin|unsupported` (a demo Feedbin account, or for `unsupported` a demo Miniflux account treated as having no adapter for the session, open on a fake sync bridge: nothing is stored or sent; `&syncerror=<code>` picks the error for `failed`, default `sync-server`)

The file's header comment lists them all. Add a parameter there when a new state is hard to reach by hand.

## Releasing

A release is a version bump merged to `master`; `.github/workflows/release.yml` tags and publishes it (README › Releasing has the detail). To cut one:

1. Branch off `master`, then run `npm run release:patch`, `release:minor` or `release:major` (`release:pre` gives `x.y.z-beta.n`, published as a pre-release). These only edit `package.json` and `package-lock.json`: no commit and no tag, because the workflow creates the tag on the built commit. Never run `git tag` or `npm version` without `--no-git-tag-version`.
2. Commit the two files (message: `chore(release): <version>`), open a PR into `master` and merge it once CI passes. Never reuse a version.
3. Watch the Release run in Actions. After changing the build or signing secrets, try a dry run first (Actions › Release › Run workflow, `dry_run`).

## Internationalisation

Raven ships 15 interface languages (`SPEC-i18n.md`; `src/shared/i18n/TRANSLATING.md` holds the glossary, register, typography and review status). The translator in `src/shared/i18n/` is shared by both processes; the renderer reaches it through `useI18n()` (`t`, formatters, `locale`, `dir`), the main process through `src/main/i18n.ts`.

- **Adding or changing a string:** write the English in `catalogs/en.json` first, then all 14 other catalogs in the same change (drafts are fine, English left in place is not), then the tests. Keys are typed, so a misspelt key fails `npm run typecheck`. `catalogs.test.ts` checks parity, plural categories, placeholders and punctuation, and flags unused keys. If you change a language's strings, update its row in the status table in `TRANSLATING.md`.
- **No English in code:** no user-visible literal in a template, `title`, `aria-label` or `placeholder`, and no `t(...)` at module level (it would not follow a language switch). `i18n.arch.test.ts` enforces both. Modules that produce copy return a message key and params, or take `t`.
- **Errors are codes** from `src/shared/errors.ts` (`timeout`, `http` with a status, …), never sentences, so they cross the bridge and sit in `feeds.last_error` untranslated and are translated where shown.
- **Logical utilities only:** `ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`, `border-s`, `rounded-s`; never `pl-`, `left-`, `text-left` and the like. A horizontal transform gets an `rtl:` counterpart and a direction-bearing icon mirrors; the architecture test fails otherwise. URLs, hosts, file names and cron expressions are `dir="ltr"`; feed-supplied text is `dir="auto"`.
- **Typography:** no `uppercase`, `lowercase`, `capitalize` or `italic` on translated text, no letter-spacing for `ja`, `zh-*` and `ar`, and values in catalogs use typographic punctuation. Name matching uses a locale-independent case fold, never `toLocaleLowerCase()`.
- **Dev preview:** `?lang=<code>` opens a language for the session without saving it, including the pseudo-locales `en-XA` (long) and `ar-XB` (right to left), which exist only in development builds, e.g. `?lang=ar&theme=dark&select=<articleId>`.

## Conventions

- Commit messages and PR titles follow Conventional Commits (`spec/SPEC-conventional-commits.md`). Agents and humans alike:
  - Header: `type(scope): subject`, with `type` one of `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert`, `style`; an optional lowercase kebab-case `scope` (`sync`, `ai`, `proxy`, `refresh`, `db`, `i18n`, `ui`, `reader`, `settings`, `release`, `deps`); an imperative lowercase subject with no trailing period; at most 100 characters.
  - Mark a breaking change with `!` after the type or scope, or a `BREAKING CHANGE:` footer. Put a blank line before a body or footer; keep body lines to 100 characters.
  - The PR title is the squash commit on `master`, so it follows the same format. Never use titles like `Fixes` or `Package update`.
  - Keep the attribution trailer (`Co-Authored-By: …`) as the last footer.
  - Enforcement: a Husky `commit-msg` hook runs commitlint (`commitlint.config.mjs`) on every commit; CI checks only the PR title (`.github/workflows/pr-title.yml`). Keep the type list in both in step; a test in `scripts/commitlint.config.test.ts` checks it.
  - Never skip the check with `--no-verify`, and never rewrite history to change old messages.
- Imports: `@/` is the renderer `src`, `@shared/` is `src/shared`. Icons come from `@lucide/vue` (not `lucide-vue-next`), and `cn` from `@/lib/utils` (the shadcn CLI once imported a stray npm package called `cn`).
- shadcn-vue primitives live in `components/ui/` and use reka-ui v2's `modelValue` / `update:modelValue` APIs.
- The shadcn CLI writes physical `left`/`right` utilities (`pl-8`, `left-2`, `ml-auto`, `text-left`, `translate-x-*`). After regenerating or adding a primitive, convert them to logical ones (`ps-`, `start-`, `ms-auto`, `text-start`) and give a horizontal transform an `rtl:` counterpart. `i18n.arch.test.ts` fails on any that remain. Popup entry animations keyed to a physical side (`data-[side=left]:…`) are correct as they are.
- Component tests:
  - Anything that portals (dialogs, menus, selects) needs `mount(..., { attachTo: document.body })`, and assertions on its content query `document`.
  - jsdom has no `Element.prototype.scrollTo`; stub it.
  - Main-process tests start with `// @vitest-environment node`.
- UI copy is plain, specific sentences with typographic apostrophes (`’`). Copy never claims something works that isn't wired (see PRODUCT.md build status).
- No keyboard-shortcut system: it was deliberately left out. Only platform conventions such as Cmd/Ctrl+, for Settings exist.
