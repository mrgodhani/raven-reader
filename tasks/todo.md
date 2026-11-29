# Tasks: SQLite storage for the library

Plan: `tasks/plan.md` · Spec: `SPEC.md`

Standing bar for every task (from CLAUDE.md): write the failing test first; `npm test`, `npm run typecheck` and `npm run lint` pass before the task counts as done. After Task 1, repository tests also run with `npm run test:db`. Sizes: S = 1–2 files, M = 3–5 files.

## Phase 0: De-risk

- [x] **Task 1: Spike: native module, FTS5 trigram, `test:db`** (M)
  - Acceptance:
    - `better-sqlite3` and `drizzle-orm` load and run a query under Electron's Node via `npm run test:db`, headless in this container.
    - FTS5 is available; a trigram table with `remove_diacritics 1` matches `cafe` against `Café` and a mid-word fragment; the SQLite version is recorded.
    - `npm test` (plain Node) still passes and does not try to load the native module.
    - Findings written into `tasks/plan.md` (Risks) with the SQLite version.
  - Verify: `npm run test:db`, `npm test`, `npm run typecheck`, `npm run lint`.
  - Dependencies: none. Adds dependencies named in the approved spec.
  - Files: `package.json`, `vitest.db.config.ts`, `src/main/db/spike.test.ts` (kept only if it becomes the first real DB test), `tasks/plan.md`.
  - Stop and report if either check fails.

## Phase 1: Contract

- [x] **Task 2: Shared contract: types, article mapping, `LibraryBackend`** (M)
  - Acceptance:
    - `src/shared/types.ts` gains `LibraryMeta`, `Counts`, `ArticleSummary`, `ArticleQuery`, `ArticlePage`, `Cursor`, `MetaChange` and the `LibraryBackend` interface (page, get, setRead, toggleFavourite, markAllRead, import, applyFeedCheck, loadMeta, applyMetaChange, removeAccountData).
    - `src/shared/articles.ts` holds the id hash, the 25-per-feed cap, item-to-article mapping and reading-minutes, moved out of `lib/library.ts` with its existing tests.
    - `lib/library.ts` imports them; behaviour and all current tests unchanged.
  - Verify: `npx vitest run src/shared src/renderer/src/lib/library.test.ts`, then full `npm test`, typecheck, lint.
  - Dependencies: 1.
  - Files: `src/shared/types.ts`, `src/shared/articles.ts`, `src/shared/articles.test.ts`, `src/renderer/src/lib/library.ts`.

## Phase 2: Renderer onto the contract

- [x] **Task 3: In-memory `LibraryBackend` plus the contract test suite** (M)
  - Acceptance:
    - `lib/libraryBackend.ts` implements every `LibraryBackend` method over a `LibraryState`, persisted through the existing `createPersistence` (JSON in Electron, localStorage in `dev:web`). Seeds the sample library as today.
    - `lib/backendContract.ts` exports one suite covering: keyset paging order and no-gap/no-duplicate across pages, rows inserted between pages, each source, unread-only with `keepId`, today range, account scoping, substring search (case, diacritics, multi-word), counts, state writes, mark-all-read returns changed ids, import dedupe and cap, cascade on feed delete.
    - The suite passes against the in-memory backend.
  - Verify: `npx vitest run src/renderer/src/lib/libraryBackend.test.ts`, then full checks.
  - Dependencies: 2.
  - Files: `lib/libraryBackend.ts`, `lib/backendContract.ts`, `lib/libraryBackend.test.ts`, `lib/backend.ts`.

- [x] **Task 4a: Library store: metadata and counts through the backend** (M)
  - Acceptance:
    - `stores/library.ts` loads folders, feeds and counts via the backend; `view`, `folders`, `feedsIn`, `unfiledFeeds` and `unreadCount` read from metadata and counts.
    - `Sidebar.vue` and `FeedsSettings.vue` take counts from the store; no loop over articles remains in either.
    - Visible behaviour is unchanged.
  - Verify: `npx vitest run src/renderer/src/stores/library.test.ts`, component tests for Sidebar and FeedsSettings, full checks.
  - Dependencies: 3.
  - Files: `stores/library.ts`, `components/shell/Sidebar.vue`, `components/settings/FeedsSettings.vue`, their tests.

- [x] **Task 4b: Paged article list and reader fetch by id** (M)
  - Acceptance:
    - New `stores/articleList.ts` holds pages, cursor and loading state, and resets when source, unread-only or query changes.
    - `ArticleList.vue` loads the next page when scrolled near the end, with no duplicates; `ReaderPane.vue` fetches the full article by id.
    - `AppearanceSettings.vue` preview and `dev/preview.ts` use the new access instead of `lib.articles`.
    - The open article stays in the unread-only list (`keepId`).
  - Verify: `npx vitest run src/renderer/src/stores/articleList.test.ts src/renderer/src/components/reader`, full checks, `npm run dev:web` manual scroll.
  - Dependencies: 4a.
  - Files: `stores/articleList.ts`, `components/reader/ArticleList.vue`, `components/reader/ReaderPane.vue`, `components/settings/AppearanceSettings.vue`, `dev/preview.ts`.

- [x] **Task 5: Article state writes** (S)
  - Acceptance:
    - `setRead`, `toggleFavourite` and `markAllRead` go through the backend and update the visible list and counts.
    - `markAllRead` returns an undo that restores exactly the changed ids.
  - Verify: store tests for each write plus Undo; full checks.
  - Dependencies: 4b.
  - Files: `stores/library.ts`, `stores/articleList.ts`, `stores/library.test.ts`.

- [x] **Task 6: Folder, feed, subscribe, OPML and feed-check writes** (M)
  - Acceptance:
    - Folder and feed ops produce a `MetaChange` by diffing old and new `{ folders, feeds }`, sent to the backend.
    - `subscribe`, `importPlan`, `recordCheck` and `removeAccount` use `articles.import`, `articles.applyFeedCheck` and `removeAccountData`.
    - `lib/accounts.ts` `scopeLibrary` works on metadata only.
    - OPML import still runs in the store and reports as before.
  - Verify: `npx vitest run src/renderer/src/stores src/renderer/src/lib/accounts.test.ts`, full checks.
  - Dependencies: 5.
  - Files: `stores/library.ts`, `stores/opmlImport.ts`, `lib/accounts.ts`, `lib/library.ts`, their tests.

### Checkpoint A: renderer fully on the contract
- [x] `npm test` (297), typecheck, lint, `npm run test:db`, `npx electron-vite build` pass
- [x] No renderer code reads `lib.articles` or `lib.states` outside the in-memory backend, ops and tests
- [x] `npm run dev:web` driven in a real browser (list, reader, search, mark all read and Undo) and `npm run dev` launched under Xvfb: no errors
- [ ] Review with human before proceeding

Done as one pass, not four (see "Deviation" in `tasks/plan.md`). Tasks 4a, 4b, 5 and 6 share a commit.

## Phase 3: SQLite repository

- [x] **Task 7: Schema, migrations, DB open** (M)
  - Acceptance:
    - Drizzle schema for `folders`, `feeds`, `articles`, `meta` with the spec's columns and indexes; hand-written migration for `articles_fts` (trigram, `remove_diacritics 1`, external content) plus sync triggers.
    - `openDb(path)` creates the file, turns on WAL and foreign keys, applies migrations; applying twice is a no-op.
  - Verify: `npx vitest run src/main/db/schema.test.ts` via `test:db`; migration generated by `npx drizzle-kit generate` is committed.
  - Dependencies: 1.
  - Files: `src/main/db/schema.ts`, `src/main/db/index.ts`, `drizzle.config.ts`, `drizzle/`, `src/main/db/schema.test.ts`.

- [x] **Task 8: Repository: metadata and `MetaChange`** (S)
  - Acceptance: `loadMeta` and `applyMetaChange` (in one transaction); feed delete cascades articles; folder delete sets feeds' `folder_id` to null; duplicate feed URL inside an account is rejected, across accounts allowed.
  - Verify: `test:db` on `src/main/db/library.test.ts`.
  - Dependencies: 7.
  - Files: `src/main/db/library.ts`, `src/main/db/library.test.ts`.

- [x] **Task 9: Repository: article import and feed check** (S)
  - Acceptance: `import` and `applyFeedCheck` use `src/shared/articles.ts`; dedupe by id, cap 25 per feed, newest first, `published_at` normalised to UTC ISO; a failed check records status and error without touching articles; one transaction per call.
  - Verify: `test:db` on `src/main/db/import.test.ts`.
  - Dependencies: 8.
  - Files: `src/main/db/articles.ts`, `src/main/db/import.test.ts`.

- [x] **Task 10: Repository: pages, get, state writes, counts** (M)
  - Acceptance:
    - `page(query)` implements keyset paging with all sources, unread-only plus `keepId`, today range, account scoping; list queries never select `content_html` or `full_content_html`.
    - `get(id)`, `setRead`, `toggleFavourite`, `markAllRead` (returns changed ids) and `counts` (per feed, all, today, favourites).
  - Verify: `test:db` on `src/main/db/articles.test.ts`; query plans for the main views use the intended indexes (asserted with `EXPLAIN QUERY PLAN`).
  - Dependencies: 9.
  - Files: `src/main/db/articles.ts`, `src/main/db/articles.test.ts`.

- [x] **Task 11: Repository: search** (S)
  - Acceptance: query words of 3+ characters use the trigram index; every word must match; words under 3 characters use a `LIKE` fallback inside the current view; feed-name matches work; search composes with paging, source and unread-only.
  - Verify: `test:db` on `src/main/db/search.test.ts`.
  - Dependencies: 10.
  - Files: `src/main/db/articles.ts`, `src/main/db/search.test.ts`.

- [x] **Task 12: Contract suite and performance fixture** (M)
  - Acceptance:
    - The shared contract suite from Task 3 passes against the repository.
    - A generated 50,000-article fixture meets the spec targets (metadata plus counts < 200 ms, first page < 50 ms for every view, search first page < 100 ms); any index changes are made by new migration, recorded in the plan; file size recorded.
  - Verify: `test:db` on `src/main/db/contract.test.ts` and `src/main/db/perf.test.ts`.
  - Dependencies: 11.
  - Files: `src/main/db/contract.test.ts`, `src/main/db/perf.test.ts`, `src/main/db/fixture.ts`, `drizzle/` (only if an index is added).

### Checkpoint B: repository passes the contract and the targets
- [x] `npm run test:db` (92) and `npm test` (295) pass; typecheck, lint and `npx electron-vite build` clean
- [x] Performance numbers recorded in `tasks/plan.md`
- [ ] Review with human before proceeding

## Phase 4: Switchover

- [x] **Task 13: Bridge and `SqliteBackend`** (M)
  - Acceptance:
    - `RavenApi.library` exposes the `LibraryBackend` methods; `preload/index.ts` and `ipc.ts` handle each, validating every argument (types, id formats, limit clamped to 1–200, cursor shape).
    - `lib/backend.ts` returns an IPC-backed `LibraryBackend` in Electron and the in-memory one in `dev:web`.
    - The renderer imports no Drizzle and no SQL.
  - Verify: `npx vitest run src/main/libraryIpc.test.ts` (the handlers live in `libraryIpc.ts`, free of Electron imports, so they can be tested in plain Node; `ipc.ts` only registers them), typecheck, lint, and a launch under Xvfb.
  - Dependencies: Checkpoints A and B.
  - Files: `src/shared/types.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/ipc.test.ts`, `src/renderer/src/lib/backend.ts`.

- [x] **Task 14: Profiles: empty real profile, sample profile** (M)
  - Acceptance:
    - `src/main/db/profile.ts` opens `<userData>/raven/raven.db` normally and `raven-sample.db` only in a development build with `RAVEN_PROFILE=sample`; the sample file is seeded once from `data/sample.ts`.
    - A fresh real profile opens empty with the existing empty states.
    - `npm run dev:sample` script added; the real file is never opened by the sample profile or the reverse.
    - Electron no longer reads or writes `library.json`.
  - Verify: `test:db` on `src/main/db/profile.test.ts`; `npm run dev` and `npm run dev:sample` under Xvfb show the empty and sample libraries.
  - Dependencies: 13.
  - Files: `src/main/db/profile.ts`, `src/main/db/profile.test.ts`, `src/main/index.ts`, `package.json`, `src/renderer/src/data/sample.ts` (shape only, if needed).

- [x] **Task 15: Corrupt or locked database handling** (S)
  - Acceptance: a corrupt file is renamed aside (kept), a fresh database is created, and a notice appears via `stores/saveNotice.ts`; a locked or unwritable file shows the notice and the app stays usable read-only or empty rather than crashing.
  - Verify: `test:db` on `src/main/db/recovery.test.ts`; manual: corrupt the file and launch.
  - Dependencies: 14.
  - Files: `src/main/db/index.ts`, `src/main/db/recovery.test.ts`, `src/renderer/src/stores/saveNotice.ts`, `src/main/ipc.ts`.
  - Done as `src/main/db/recovery.ts` (`openProfileSafely`), plus `libraryProblem` on the bridge and `announceLibraryProblem` in `saveNotice.ts`.

- [x] **Task 16: Packaging** (S)
  - Acceptance: `electron-builder.yml` unpacks `better-sqlite3` and bundles `drizzle/`; the migrations folder is resolved correctly in dev and packaged builds; `npm run build:linux -- --dir` produces an app that starts under Xvfb, creates the database and applies migrations.
  - Verify: `npx electron-vite build`, `npx electron-builder --linux --dir`, run the unpacked binary under `xvfb-run -a` with `--no-sandbox`, confirm `raven.db` is created.
  - Dependencies: 15.
  - Files: `electron-builder.yml`, `src/main/db/index.ts`, `package.json`.

## Phase 5: Finish

- [x] **Task 17: Remove dead code, update docs** (M)
  - Acceptance:
    - `articles` and `states` are removed from the renderer's `LibraryState` (now metadata only), and the unused `selectArticles`, `countUnread`, `markAllRead` and `stateOf` article paths are deleted.
    - `PRODUCT.md` Build status, `CLAUDE.md` (Persistence, Library model, commands including `test:db` and `dev:sample`) and `SPEC.md` (status set to implemented) are updated.
  - Verify: full `npm test`, `npm run test:db`, typecheck, lint, `npx electron-vite build`; grep shows no references to removed functions.
  - Dependencies: 16.
  - Files: `src/renderer/src/lib/library.ts`, `src/shared/types.ts`, `PRODUCT.md`, `CLAUDE.md`, `SPEC.md`.

- [x] **Task 18: End-to-end run in the real app** (S)
  - Acceptance: on `npm run dev` (empty) and `npm run dev:sample`, under Xvfb: add a feed, read and favourite articles, search, mark all read and Undo, quit and relaunch with state intact; screenshots captured.
  - Verify: manual run and screenshots; every Success Criterion in `SPEC.md` ticked or its gap written down.
  - Dependencies: 17.
  - Files: none expected (fixes go to the files they belong to).

### Checkpoint: Complete
- [x] All `SPEC.md` success criteria met, or the gap listed (see "Task 18: end-to-end results" in `tasks/plan.md`)
- [x] `npm test` (310), `npm run test:db` (109), typecheck, lint, `npx electron-vite build` pass
- [ ] Ready for review
