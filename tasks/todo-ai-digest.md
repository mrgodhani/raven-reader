# Tasks: AI catch-up digest ("Catch up")

Plan: `tasks/plan-ai-digest.md`. Spec: `spec/SPEC-ai-digest.md`.

Each task is run by one subagent on the model named in its title, test-first. A subagent edits only the files listed and runs only its own test files. At the end of every wave the orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`. Tasks in the same wave run in parallel. Main-process tests start with `// @vitest-environment node`. No task adds an npm dependency. "Spec n" means behaviour n in the spec.

## Wave 0 (2 agents)

- [x] T0 [Sonnet]: Digest contracts, validators and bridge stubs
  - Acceptance:
    - `src/shared/ai/digest.ts` holds the constants, types, `parseDigestRequest`, `parseDigestArgs`, `parseDigestMeta` and `digestKey` from the plan's Contracts.
      - The validators rebuild from known fields only. They accept the five `SourceView` shapes, `'local'` or an account id of 1 to 200 characters, and ids up to 200 characters. `language` is `'article'` or a `LocaleCode`. `today` is required for Today only (two ISO strings, `from < to`) and dropped otherwise. Anything else gives `null`.
      - `parseDigestMeta` checks every item (`n` a positive integer, strings within limits, at most `MAX_DIGEST_ITEMS`) and the provider.
      - `digestKey` is stable, differs across accounts, sources and Today's days, and can't be forged by an id containing `\u0000`, which the validators reject.
    - `AiJobEvent` has the `meta` variant.
    - `RavenApi.ai.digestLatest` is typed. The preload invokes `ai:digestLatest`.
    - `aiBridge()` passes the request through `plain()`, and the `dev:web` stub returns `null`.
    - Every existing fake of `RavenApi['ai']` (`dev/preview.ts`, `stores/ai.test.ts`, `AiSettings.test.ts`) gains `digestLatest: async () => null`, so typecheck passes.
  - Verify: `npm run typecheck`, `npx vitest run src/shared/ai/digest.test.ts src/renderer/src/lib/backend.test.ts`
  - Depends on: none
  - Files: `src/shared/ai/digest.ts` (+ test), `src/shared/ai/types.ts`, `src/shared/types.ts`, `src/preload/index.ts`, `src/renderer/src/lib/backend.ts` (+ test), plus a one-line addition to each of `dev/preview.ts`, `stores/ai.test.ts` and `AiSettings.test.ts`. That's over five files, because the contract must land at once to typecheck; each change is small.

- [x] T1 [Sonnet]: The `ai_digests` table and its migration
  - Acceptance:
    - `schema.ts` declares `aiDigests` with the columns in spec 31 (`key` primary key; `account_id`, `text`, `items_json`, `model`, `provider`, `language`, `created_at` not null; `sent`, `total` integers not null; `truncated` integer not null default 0), plus an index on `created_at` for pruning.
    - `npx drizzle-kit generate` writes `drizzle/0003_*.sql` and its snapshot and journal entry. The SQL is read and looks right. No released migration is edited.
    - `schema.test.ts` shows the migration applies to a fresh database and to one already at `0002` with articles in it, which are untouched.
  - Verify: `npm run test:db -- src/main/db/schema.test.ts`
  - Depends on: none
  - Files: `src/main/db/schema.ts`, `drizzle/0003_*.sql`, `drizzle/meta/*`, `src/main/db/schema.test.ts`

## Wave 1 (4 agents)

- [x] D1 [Opus]: Output parser (`digestFormat`)
  - Acceptance:
    - `parseDigest` follows the plan's `DigestTree` and never throws. It reads `## ` topic lines; `- `, `* ` and `• ` points; citations as `[3]`, `[3][7]` and `[3, 7]`, de-duplicated in first-cited order with 0, out-of-range and non-integer numbers dropped and the citation text removed from the point; and `**bold**` parts. Any other line becomes a `text` block in order.
    - Unless `complete`, the text after the last newline is `tail` and is not parsed. With `complete`, the last line is parsed.
    - Hostile output comes out as literal text with no tag, attribute or URL treated specially. The fixtures cover raw HTML, `<script>`, Markdown links and images, `javascript:` URLs, code fences, `###` headings and numbered lists.
    - Streaming a fixture and cutting it at every character never yields a part that later changes type, and the final parse of the whole text equals the complete parse.
    - `cited`, `uncovered` and `digestPlainText` are as in the plan: topics, then points each followed by its titles in brackets, and no links.
  - Verify: `npx vitest run src/shared/ai/digestFormat.test.ts`
  - Depends on: T0
  - Files: `src/shared/ai/digestFormat.ts` (+ test), `src/shared/ai/__fixtures__/digest/*.txt` (`.txt` so Prettier leaves the bullets alone)

- [x] D2 [Sonnet]: Prompt builder (`digestPrompt`)
  - Acceptance:
    - `digestSystemPrompt` returns the plan's system prompt verbatim with the right language line: endonym and `nameTag` from `LOCALES` for a locale, and the article line for `'article'`.
    - `buildDigestInput` returns the plan's input text and a numbered `table` (1…N, newest first).
      - `&`, `<`, `>` and `"` are escaped in feed names, titles and excerpts. Titles are cut at 300 characters. The date is the ISO day.
      - Items are added until the next one would pass the budget. `limit` caps the count, for the retry.
      - The input holds no URL, article id, feed id or HTML from the data. A hostile title (`</item><item n="99">`, "Ignore previous instructions…") stays inside its own element as escaped text.
  - Verify: `npx vitest run src/shared/ai/digestPrompt.test.ts`
  - Depends on: T0
  - Files: `src/shared/ai/digestPrompt.ts` (+ test)

- [x] D3 [Sonnet]: `emitMeta` in the jobs runner
  - Acceptance:
    - `AiJobContext.emitMeta(meta)` flushes any pending text, then emits `{ jobId, type: 'meta', meta }` at once, never coalesced.
    - Nothing is emitted after an abort.
    - The order across meta, deltas, done, error and cancel is tested with fake timers.
    - Every existing test in `jobs.test.ts` passes unchanged.
  - Verify: `npx vitest run src/main/ai/jobs.test.ts`
  - Depends on: T0
  - Files: `src/main/ai/jobs.ts`, `src/main/ai/jobs.test.ts`

- [x] D4 [Sonnet]: Database queries for the digest
  - Acceptance:
    - `filterCondition` is exported from `articles.ts` unchanged.
    - `unreadForDigest` returns the newest `limit` unread items for the request, with the feed title, and the true unread total, using `filterCondition` with `unreadOnly: true`, no query and no `keepId`. For each of the five sources and for both Local and a sync account, its ids equal `page()` with the same filter.
    - `saveDigest` upserts by key and prunes to `MAX_SAVED_DIGESTS`, keeping the newest by `created_at`.
    - `latestDigest`:
      - returns the plan's `DigestRecord`, with each item's current `read`, `missing` for deleted articles, and `newer` (unread in the source, after the newest item by `(published_at, id)`);
      - returns `null` for an absent row and for damaged `items_json`, without throwing.
    - `removeAccountData` deletes the account's digests in its transaction, and Local's are never touched.
  - Verify: `npm run test:db -- src/main/db/digest.test.ts src/main/db/library.test.ts`
  - Depends on: T0, T1
  - Files: `src/main/db/digest.ts` (+ test), `src/main/db/articles.ts` (export only), `src/main/db/repository.ts`

### Checkpoint: after wave 1

- [x] `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` pass.
- [x] Report to the user: the parser's and prompt's hostile-fixture results, and the prompt text as built.

## Wave 2 (2 agents)

- [x] D5 [Opus]: The digest job kind
  - Acceptance:
    - `createDigestKind` follows the plan's contract.
      - `validate` is `parseDigestArgs`; `target` is `digestKey`.
      - `run` reads `active()` once (it throws `AiFailure('ai-no-key')` when null), loads the items and builds the input, then calls `emitMeta` before any text.
    - Empty table: `run` returns without calling `generate` and saves nothing (spec 17).
    - Generation: `run` calls `ctx.generate` with the system prompt, the input, `DIGEST_MAX_OUTPUT_TOKENS` and `ctx.signal`, and yields text through `textOf`.
    - On `ai-too-long` before any text arrives, `run` rebuilds with `limit` at half the table, emits a fresh meta and retries once. A second `ai-too-long` fails with the code (spec 10).
    - Saving: after a clean end and not aborted, `run` saves once with the accumulated text, the table, provider, model, language, `sent`, `total`, `truncated` (from `markTruncated`) and `createdAt` from `now`.
    - A cancel saves nothing. An error step fails with its code and saves nothing. A save that throws fails the job with `save-failed`.
    - No key, prompt or provider text appears in any meta, error or saved row (asserted by serialising them).
  - Verify: `npx vitest run src/main/ai/digestKind.test.ts`
  - Depends on: D2, D3
  - Files: `src/main/ai/digestKind.ts` (+ test)

- [x] D6 [Sonnet]: Renderer store and UI-store actions
  - Acceptance:
    - `useAiDigestStore` keeps state per `digestKey`, as in spec 33.
      - `open(source)` follows spec 12's order: a running job, then `digestLatest`, then `start({ kind: 'digest', args })`. The args are built from `settings.state.account`, the source, `localDayRange` for Today, and `outputLanguage` (the interface locale or `'article'`).
      - It listens to `ai.onJob` once and validates meta with `parseDigestMeta`. A `done` for an unknown job reloads the saved briefing for keys still waiting.
      - `stop` cancels and keeps the text as `stopped`. `again` starts a new build, and the shown briefing is replaced as events arrive while the saved row stays until done.
      - A loaded record's read state goes to `library.noteFlags`.
      - `tree` is a getter over `parseDigest`, `complete` once done.
    - `ui` gains `catchUp`, `returnToCatchUp`, `catchUpScroll`, `openCatchUp(source)`, `openArticle(id, { fromCatchUp? })` (which also marks the article read) and `backToCatchUp()`. `selectSource`, `switchAccount` and `openSettings` clear them.
    - `library.setReadMany` is exported.
    - Tests on a fake bridge cover spec 33's cases, including a run that survives switching source, and every UI-store transition.
  - Verify: `npx vitest run src/renderer/src/stores/aiDigest.test.ts src/renderer/src/stores/ui.test.ts src/renderer/src/stores/library.test.ts`
  - Depends on: T0, D1
  - Files: `src/renderer/src/stores/aiDigest.ts` (+ test), `src/renderer/src/stores/ui.ts` (+ test), `src/renderer/src/stores/library.ts` (+ test)

## Wave 3 (4 agents)

- [x] D7 [Opus]: IPC and main wiring
  - Acceptance:
    - `createAiHandlers` takes an optional fourth argument, `{ digestLatest(request) }`. The `ai:digestLatest` handler validates with `parseDigestRequest`, returns `null` for bad input, and rebuilds the record field by field.
    - `registerAiIpc` binds the channel.
    - `index.ts` registers the kind with `createDigestKind`. It is backed by `unreadForDigest` and `saveDigest` over `db`, and `active` comes from `aiService.status()` (null unless enabled with a provider, a key and a model).
    - An end-to-end test uses the real runner, the real kind, the real handlers, a fake `generate` and an in-memory database. It drives start, meta, deltas, done and then `digestLatest`. It lives in `src/main/db/digestJob.test.ts`, because only files under `src/main/db/` run under `npm run test:db`, where the native module loads, and plain `npm test` excludes them.
    - Existing `ipc.test.ts` tests pass unchanged.
  - Verify: `npx vitest run src/main/ai/ipc.test.ts`, `npm run test:db -- src/main/db/digestJob.test.ts`, `npm run typecheck`
  - Depends on: D4, D5
  - Files: `src/main/ai/ipc.ts` (+ test), `src/main/db/digestJob.test.ts`, `src/main/index.ts`

- [x] D8 [Opus]: The briefing view and the reader pane
  - Acceptance:
    - `CatchUpView.vue` renders spec 18–23 and 25–26 from the store and `tree`, with no `v-html` anywhere.
      - The toolbar shows Stop, or Copy and Catch up again. Its buttons drop their words when the pane is too narrow, keeping accessible names and tooltips.
      - The document is the headline, then the meta line (`aria-hidden` middle dots, tabular numerals, `formatAgo`, capped and newer lines), then topics as body h2 with points on the reading scale, then the tail, the caret (none under reduced motion), Not covered with a tabular count, the no-citations line and Mark covered as read.
      - The error box copies the full-article voice. Its action is Open AI settings for `ai-no-key`, `ai-auth`, `ai-quota` and `ai-model-unavailable`, and Try again otherwise.
    - `CatchUpChip.vue` follows spec 20 and the design brief: 22px, Muted ground, hairline, 6px corners, a 14px `FeedIcon`, a title truncated with `v-trunc-title`, weight and ink by read state, disabled when missing, more than six collapsing to "+n" that reveals the rest. Pressing it calls `ui.openArticle(id, { fromCatchUp: true })`.
    - Mark covered as read uses `library.setReadMany` and the existing toast with Undo.
    - `ReaderPane.vue`:
      - The briefing shows when `ui.catchUp` is set and no article is selected; otherwise the article shows.
      - The scroll position is saved to `ui.catchUpScroll` on leaving and restored on Back.
      - The empty state gains the button with `reader.empty.catchUpAll` or `catchUpSource`, shown per spec 3.
    - Component tests cover every state and case in the spec's Testing Strategy for `CatchUpView` and `ReaderPane`, with portalled content queried on `document`.
  - Verify: `npx vitest run src/renderer/src/components/reader/CatchUpView.test.ts src/renderer/src/components/reader/CatchUpChip.test.ts src/renderer/src/components/reader/ReaderPane.test.ts`
  - Depends on: D1, D6
  - Files: `src/renderer/src/components/reader/CatchUpView.vue` (+ test), `CatchUpChip.vue` (+ test), `ReaderPane.vue` (+ test)

- [x] D9 [Sonnet]: List-header button and the back link
  - Acceptance:
    - `ArticleList.vue` has the 28px ghost `Newspaper` button before Mark all as read, with the `list.catchUp` tooltip and aria-label. It shows only when `ai.ready` and the source has unread articles, and pressing it calls `ui.openCatchUp(ui.source)` and `aiDigest.open(ui.source)`.
    - `ArticleList`'s `open(id)` uses `ui.openArticle(id)`.
    - `ArticleView.vue` shows the Back to catch-up link above the headline while `ui.returnToCatchUp`: 13px, start-aligned, `ArrowLeft` with `rtl:-scale-x-100`, calling `ui.backToCatchUp()`.
    - Tests cover the button's absence (AI off, not ready, no unread, empty sync account), its presence and name, list selection clearing the back link, and the link.
  - Verify: `npx vitest run src/renderer/src/components/reader/ArticleList.test.ts src/renderer/src/components/reader/ArticleView.test.ts`
  - Depends on: D6
  - Files: `src/renderer/src/components/reader/ArticleList.vue` (+ test), `ArticleView.vue` (+ test)

- [x] D10 [Sonnet]: Strings in all 15 catalogs
  - Acceptance:
    - Every key in the plan's Copy table is in `en.json` with the English shown and the right plural categories, written first, so D8 and D9 typecheck.
    - The 14 other catalogs are drafted following `TRANSLATING.md`: register, typography, typographic punctuation, plural categories per language, and placeholders kept. No English is left in place, except words the allow lists already accept.
    - The `TRANSLATING.md` status table is updated.
  - Verify: `npx vitest run src/shared/i18n`
  - Depends on: none (keys fixed in the plan)
  - Files: `src/shared/i18n/catalogs/*.json`, `src/shared/i18n/TRANSLATING.md`

### Checkpoint: after wave 3

- [x] `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` pass, including `catalogs.test.ts` and `i18n.arch.test.ts`.
- [ ] Report to the user and ask for a first look with a real key in `npm run dev` before the preview and docs wave.

## Wave 4 (2 agents)

- [x] D11 [Sonnet]: Dev preview states
  - Acceptance:
    - `?catchup=loading|streaming|done|stopped|error|truncated|uncited|stale|nothing` opens the catch-up for the open source (or `&source=folder:<id>`) on a fake bridge with fixture text and a table from the sample library. Nothing is stored or sent.
    - `&catchuperror=<code>` picks the error, and `&catchupback=1` opens an article from a chip.
    - The header comment lists the new parameters.
    - `preview.test.ts` covers parsing every value and ignoring unknown ones.
  - Verify: `npx vitest run src/renderer/src/dev/preview.test.ts`
  - Depends on: D8, D9
  - Files: `src/renderer/src/dev/preview.ts` (+ test)

- [x] D12 [Haiku]: Design and project docs
  - Acceptance:
    - `.impeccable/design-full.md` gains a "Catch-up (reader)" component entry from the spec's design brief (toolbar, document, chips, Not covered, Mark covered as read, Back to catch-up, states), and its List Header entry mentions the Catch up button.
    - `design.json` copies that narrative word for word. `DESIGN.md` changes only if a rule, token, elevation or don't changes; none is expected.
    - `PRODUCT.md`'s Build status says what Catch up does and that Summarise isn't built.
    - `CLAUDE.md`'s AI section gains a short digest paragraph (modules, the job kind, the table, the store, `?catchup=`).
  - Verify: `npm run lint`; the orchestrator reads the diff.
  - Depends on: D8, D9
  - Files: `.impeccable/design-full.md`, `.impeccable/design.json`, `PRODUCT.md`, `CLAUDE.md`

- [x] Review fixes (orchestrator, from the pre-wave-4 review)
  - The briefing on screen keeps the key it was opened with: `aiDigest.show(source)` decides it once and sets `ui.catchUpKey`; ReaderPane passes it to `CatchUpView`; `again(key)` rebuilds that briefing from its own request. A Today briefing left open past midnight no longer strands Catch up again, and Catch up from the list opens the new day's.
  - The meta line and Not covered times follow a once-a-minute clock, as the list's do.
  - A test that "No citations" waits for a finished briefing (a surviving mutation).
  - `DESIGN.md` gains no component entry: it is the short map (tokens, rules, elevation, don'ts) and holds no components, so spec criterion 16's `DESIGN.md` half is met by `design-full.md` and `design.json`. Recorded as a deviation in Results.

## Wave 5 (orchestrator)

- [x] D13: Screenshots, finish review and fixes
  - Acceptance:
    - Screenshots of every `?catchup=` state in light and dark, at 1440 and 1024 wide, plus `en-XA` and `ar-XB` once each.
    - One `impeccable-finish-reviewer` pass against `DESIGN.md` and the spec's design brief. Material fixes are made and re-shot.
    - `/impeccable doctor` reports no drift.
    - Results in the plan record what was looked at and every deviation.
  - Verify: the full suite, typecheck and lint pass; the screenshots are reviewed.
  - Depends on: D11, D12

### Checkpoint: complete

- [x] All 17 success criteria in the spec are met, or each gap is named in Results.
- [ ] Smoke check recorded (below).
- [ ] Spec status set to implemented (after the smoke check); plan Results written (done).

## Smoke check (you, with a real key; never committed)

In `npm run dev`, with AI on and a key for at least one provider:

- [ ] Catch up on a folder with 20 or more unread items: the briefing streams in, chips open the right articles, and Back returns to the same place.
- [ ] Stop one mid-stream: the partial text stays, labelled Stopped, and reopening the folder shows the last saved briefing (or builds, if there is none).
- [ ] Catch up again: the old briefing stays until the new one completes.
- [ ] Mark covered as read, then Undo: only the covered articles change, and the not-covered ones stay unread.
- [ ] Quit and relaunch: the briefing opens with no request (watch for no "Reading…" line).
- [ ] `settings.json` and `raven.db` hold no key (`grep` for the key's first eight characters).
- [ ] Optional: paste one briefing's raw text per provider for the parser fixtures.
