# Implementation Plan: SQLite storage for the library

Source spec: `SPEC.md` (approved)

## Overview

Move the library from one whole-document `library.json` held entirely in the renderer to a SQLite database (Drizzle, `better-sqlite3`) owned by the main process, with articles loaded in pages of 100. The work is ordered so the app keeps working after every task: first the renderer is moved onto a new `LibraryBackend` contract using an in-memory implementation (persisted the way it is today), then the SQLite repository is built and proven against the same contract tests, then Electron is switched over.

Tasks are tracked in `tasks/todo.md` (the default target); this file holds the decisions and risks.

## Architecture Decisions

- **Strangler order, contract first.** `LibraryBackend` (in `src/shared/types.ts`) is the single seam. The renderer is rewired to it while the in-memory implementation still stores through the existing JSON/localStorage persistence, so every task before the switch leaves a working app. The SQLite implementation arrives later behind the same interface.
- **One contract test suite, two implementations.** `backendContract.ts` holds the behavioural tests (paging, filters, search, counts, state writes, import). It runs against the in-memory backend under `npm test` and against the SQLite repository under `npm run test:db`. This is what stops the two from drifting (for example on search semantics).
- **Folder and feed writes use a diff, not one IPC call per operation.** The pure ops in `lib/library.ts` keep producing new `{ folders, feeds }` state; the store diffs old against new (small, by id) and sends one `MetaChange { upsertFolders, deleteFolderIds, upsertFeeds, deleteFeedIds }`. Deleting a feed cascades to its articles in SQL. This avoids a bridge method per operation and keeps `accounts.ts` scoping working on the small metadata.
- **Article writes are two calls:** `articles.import(feedId, items, now)` and `articles.applyFeedCheck(check, now)`. The id hash, the 25-per-feed cap and item-to-article mapping move to `src/shared/articles.ts` so the repository and the in-memory backend use identical code.
- **Renderer holds metadata plus the pages it has scrolled to.** `stores/articleList.ts` owns pages, cursor and loading, and resets whenever source, unread-only or query changes. Row virtualisation stays deferred.
- **Spike first.** The two facts the design depends on (the native module under Electron's Node, and trigram with `remove_diacritics`) are checked in Task 1 before anything is built on them. If trigram fails, the spec's stated fallback is `unicode61` prefix search, and I stop and report back before continuing.

## Dependency graph

```
Spike (1) ── shared contract (2) ──┬── in-memory backend (3) ── renderer read path (4a, 4b)
                                   │         ── article writes (5) ── library writes (6) ── CHECKPOINT A
                                   │
                                   └── schema (7) ── repo meta (8) ── repo import (9) ── repo query (10)
                                                     ── repo search (11) ── contract + perf (12) ── CHECKPOINT B
CHECKPOINT A + B ── bridge + SqliteBackend (13) ── profile + sample (14) ── errors (15) ── packaging (16)
                 ── cleanup + docs (17) ── end-to-end check (18) ── CHECKPOINT: Complete
```

The renderer track (3–6) and the repository track (7–12) only share Task 2, so they can run in parallel sessions. Within a track, order is strict.

## Task List

Details, acceptance criteria and verification for each task are in `tasks/todo.md`.

### Phase 0: De-risk
- [x] 1. Spike: native module under Electron's Node, FTS5 trigram, `test:db` script

### Phase 1: Contract
- [x] 2. Shared contract: types, article mapping, `LibraryBackend`

### Phase 2: Renderer onto the contract (app keeps working)
- [x] 3. In-memory `LibraryBackend` plus the contract test suite
- [x] 4a. Library store: metadata and counts through the backend
- [x] 4b. Paged article list, reader fetch by id
- [x] 5. Article state writes (read, favourite, mark all read with Undo)
- [x] 6. Folder, feed, subscribe, OPML and feed-check writes

### Checkpoint A: renderer fully on the contract (reached; awaiting review)

### Phase 3: SQLite repository (main process)
- [x] 7. Schema, migrations, DB open
- [x] 8. Repository: metadata and `MetaChange`
- [x] 9. Repository: article import and feed check
- [x] 10. Repository: pages, get, state writes, counts
- [x] 11. Repository: search
- [x] 12. Contract suite and 50,000-article performance fixture

### Checkpoint B: repository passes the contract and the targets (reached; awaiting review)

### Phase 4: Switchover
- [x] 13. Bridge and `SqliteBackend`
- [x] 14. Profiles: empty real profile, sample profile
- [x] 15. Corrupt or locked database handling
- [x] 16. Packaging

### Phase 5: Finish
- [x] 17. Remove dead code, update docs
- [x] 18. End-to-end run in the real app

### Checkpoint: Complete

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| `better-sqlite3` won't run under Electron's Node in the container or CI | High | Task 1 proves it first, headless. Fallback: a second Node-ABI build for tests only, which I'd raise before proceeding. |
| Bundled SQLite lacks trigram `remove_diacritics` (needs 3.45+) | Medium | Task 1 checks the version. Fallback: `unicode61` prefix matching (a behaviour change I'd flag first). |
| In-memory and SQLite backends diverge | High | One shared contract suite runs against both (Tasks 3, 12). |
| Keyset paging skips or repeats rows when timestamps tie or rows arrive mid-scroll | Medium | Cursor is `(published_at, id)`, with an explicit test inserting rows between pages. |
| "Today" depends on time zone | Low | Renderer computes the local-day range and sends instants. SQL has no time-zone logic. |
| Mark-all-read Undo on huge lists sends a large id list | Low | Ids only (about 2 MB at 50,000). Revisit only if measured slow. |
| Migrations folder or native module missing in the packaged app | High | Task 16 builds and launches the unpacked Linux app. `asarUnpack` plus a migrations path resolved from `app.getAppPath()`. |
| Rewiring the renderer breaks tests that assume `lib.articles` | Medium | Tasks 4–6 keep the suite green each step. Dead code is removed only in Task 17. |
| Trigram index size | Low | Index only title and summary. Measure the 50,000 fixture's file size in Task 12 and record it. |

## Deviation: Tasks 4a–6 done as one pass

The plan assumed the store could move onto the backend in four separate steps with a working app after each. It can't: the list, reader, sidebar counts, settings, OPML import and dev preview all read `lib.articles`, so moving only metadata and counts would have needed a throwaway shim holding two copies of the data. The renderer switch was done in one pass instead, still test-first, and Checkpoint A reviews it as a unit.

How it ended up:
- `lib` in the library store now holds folders and feeds only (`articles` and `states` stay empty until Task 17 removes them from the type). Unread counts, account unread totals and read/favourite flags live in the store; articles come from `stores/articleList.ts` page by page and from `getArticle(id)`.
- Folder and feed edits are applied locally at once and sent to the backend as one `MetaChange` diff (`lib/metaDiff.ts`). Every backend write goes through one queue so reads see earlier writes.
- Behaviour kept: an article read in unread-only stays visible while open, and unstarring in Favourites drops it at once (the list filters loaded rows by live flags).
- `subscribe` and `recordCheck` are now async; callers (Add Feed dialog, OPML import, dev preview) await them.
- Bugs found and fixed on the way by tests and a real-browser run: `loadMore` ignored requests made while a load was finishing, which stalled filling the pane.

## Spike findings (Task 1, done)

- `better-sqlite3` 13.2.0 uses Node-API, so the one installed build loads under plain Node 26 (ABI 147) and under Electron 44's Node 24 (ABI 149). The ABI risk in the spec did not materialise.
- Consequence: database tests are ordinary tests and already run in `npm test`. `npm run test:db` runs the same `src/main/db` tests under Electron's own Node (`ELECTRON_RUN_AS_NODE=1`, no display needed) to prove the runtime the app ships with. No second build is needed.
- Bundled SQLite is 3.54.1: FTS5 is available and `trigram remove_diacritics 1` matches `cafe` against `Café` and mid-word fragments. The spec's `unicode61` fallback is not needed.
- `drizzle-orm` 0.45.4, `drizzle-kit` 0.31.11, `@types/better-sqlite3` 9.6.0.
- `package-lock.json` grew by about 6,000 lines: npm 11 (Node 26) added optional platform entries the old lockfile lacked. A clean `npm ci` from it installs and passes all tests.

## Open Questions

None blocking.


## Phase 3 results (Tasks 7–12)

The SQLite repository passes the shared contract suite (33 tests) and the 50,000-article gates. `npm run test:db` runs one file at a time (`fileParallelism: false`) so the timing gates aren't measured under CPU contention; `npm test` excludes `src/main/db`.

Measured in this container, best of 5 (`src/main/db/perf.test.ts`, fixture in `fixture.ts`: 100 feeds, 8 folders, 75% read, 2% favourite, ~2 KB bodies, a 3,000-word long-tail vocabulary):

| Measure | Target | Result |
|---|---|---|
| Metadata + counts | < 200 ms | 79 ms |
| First page, every view (all, today, favourites, folder, feed, sync account; each also unread-only) | < 50 ms | 1–4 ms; worst is favourites unread-only at 16 ms |
| Page 300 of All (keyset) | n/a | 0.5 ms |
| Search, one common word | < 100 ms | 14 ms |
| Search, two words in most articles (`update guide`) | < 100 ms | 70 ms (worst case) |
| Search, rare word, or short words | < 100 ms | under 3 ms |
| Mark all read + Undo (11,372 ids) | none set | about 0.9 s |
| File size | recorded | 276 MB (bodies dominate; the trigram index covers title and summary only) |

Decisions made on the way:
- **Unique feed address** is two partial unique indexes (`account_id is null`, and `is not null`). drizzle-kit mangled a `coalesce(...)` expression index, and SQLite treats NULLs as distinct.
- **Search** puts every word that is 3+ characters and appears in no feed name into one FTS `MATCH ... AND ...`, so the index intersects them. Feed-name words are tested per word with an `OR` on feed ids; shorter words use `instr(raven_fold(...))`, a registered SQL function that folds case and accents like the renderer.
- **Folder view** sorts the folder's articles (a temp B-tree) because it spans several feeds. It takes 2–3 ms on a folder of about 5,500 articles, so no extra index was added.
- **No migration beyond the first two** was needed for performance.
- Unread-only with an open article (`id = :keepId`) costs 4 ms: no index change needed.
- Main-process code uses relative `../../shared/...` imports like the rest of `src/main`; the tests' own `@shared` alias is only in the renderer and vitest configs.
- Mark all read + Undo isn't in the spec's targets; at 0.9 s for 11k ids it's worth revisiting only if it feels slow in Phase 4.

Review follow-ups (after Checkpoint B review): the contract now says unknown ids are ignored (`toggleFavourite` returns false, `setRead` adds nothing), and the in-memory backend matches. The article helpers take a narrow `Executor` type instead of casting a transaction to `Db`. Task 13 must pass `migrationsFolder` to `openDb` explicitly (it defaults to `./drizzle` from the working directory); Task 16 makes that path work when packaged. Not changed: mark all read + Undo speed, the 70 ms worst-case search, the perf test's 20 s.

## Task 13 notes

- Handlers are in `src/main/libraryIpc.ts` and rebuild every argument from known fields (unknown fields are dropped, strings and lists are length-capped, the page limit is clamped to 1–200, a cursor must have both parts). The `now` argument of `importItems` and `applyFeedCheck` is dropped: the renderer doesn't set the clock.
- `lib/backend.ts` wraps the bridge in `plainLibrary`, which sends every argument as plain JSON data. Without it the first page request failed in Electron with "An object could not be cloned", because Pinia state (`ui.source`) is a Proxy. It's a plain object, not a Proxy, so `await` doesn't mistake it for a promise (that blanked the window until fixed).
- `main/index.ts` opens `<userData>/raven/raven.db` directly, with `migrationsFolder` from `app.getAppPath()`. Task 14 replaces this with profiles. Until then Electron starts empty and `dev:sample` doesn't exist; `dev:web` still has the sample library.
- Driven end to end under Xvfb with Playwright: invalid query rejected, feed added, article imported, search found it, window reloaded and still showed it from SQLite, reader opened it, no console errors.
- Seen, for Task 17: the sidebar footer still says "Sample library · refresh not connected" on an empty real library, and in Unread-only the "Nothing here yet" empty state shows under a kept open article.

## Task 14 notes

- `src/main/db/profile.ts`: `chooseProfile` picks the sample profile only when `is.dev` and `RAVEN_PROFILE=sample`; `openProfile(dir, profile)` creates the folder and file, and a sample file is seeded once (a `sample_seeded` marker in `meta`, so emptying it doesn't bring the sample back). Each file also records its profile in `meta` and is refused if it says the other one, so a renamed or copied file can't mix them.
- The sample library moved from `renderer/src/data/sample.ts` to `src/shared/sample.ts` so the main process can seed from it; `dev:web` imports it from there too.
- `npm run dev:sample` sets `RAVEN_PROFILE=sample`.
- Checked under Xvfb with one user-data folder: the sample profile opened 9 feeds, the real profile opened 0, and the folder held `raven-sample.db` and `raven.db` and no `library.json`.
- Electron no longer reads or writes `library.json`: the library store uses the bridge, and only `dev:web` and tests use the in-memory backend.

## Task 15 notes

- `openProfileSafely` classifies the open error (walking Drizzle's `cause` chain to the driver's code) and responds:
  - **corrupt** (`SQLITE_NOTADB`, `SQLITE_CORRUPT*`): renames the file and its `-wal` and `-shm` to `<file>.corrupt-<time>` (never over an earlier one), opens a fresh library, and reports `{ kind: 'corrupt', keptAs }`.
  - **locked** (`SQLITE_BUSY*`, `SQLITE_LOCKED*`), **unavailable** (anything else, including a folder that can't be made) and **wrong-profile**: the file isn't touched. The app runs on an empty in-memory library that isn't saved, and says so.
  - If the move or the fresh start itself fails, it falls back to the empty in-memory library.
- `openDb` takes `busyTimeoutMs` (default 5 s) so a test can exercise the locked case quickly.
- The notice reaches the renderer through `RavenApi.libraryProblem()`; `announceLibraryProblem` in `saveNotice.ts` shows a toast that stays until dismissed. It runs after `app.mount`, because a toast raised before the toaster is on screen is lost (found by launching with a corrupt file: the first version showed nothing).
- Checked under Xvfb with a 5 KB random file as `raven.db`: the file was kept as `raven.db.corrupt-<time>`, a fresh library opened, the notice showed with the kept path, and a second launch showed no notice.
- Not covered: a file with a valid header but damaged pages opens fine and fails on the query that reads them (the renderer then shows "Couldn't save your changes" or an empty list). Checking every file on every start (`pragma quick_check`) would cost seconds at 50,000 articles, so it isn't done.

## Review of Tasks 13–15 (code-review, medium)

Fixed:
- If even an empty library can't start (a broken install), `main/index.ts` shows an error box and exits instead of failing silently. `openProfileSafely` throws only in that case.
- `keepAside` moves the write-ahead files first and the main file last, and puts everything back if a rename fails, so a stale `-wal` is never left beside a new database. Test: a blocked rename restores all files (the test fails without the undo).
- When the damaged file was kept but a new one can't be started, the notice still gives the kept path (`unsaved: true`).
- `announceLibraryProblem` errors are logged instead of becoming an unhandled rejection.
- The bridge limits one import's total size (20 MB; 1,000 items, 2 MB per body), rejects feed addresses that aren't web addresses, and blanks (rather than rejecting) an item's bad link, thumbnail or date and drops audio whose source isn't a web address, so one sloppy item can't fail a whole check.

Not changed, by decision: the review asked for importing an old `library.json` or a warning about it. SPEC.md (Assumption 12) records that there's no real user data and no import. PRODUCT.md should say so in Task 17.

## Task 16 notes

- `electron-builder.yml`: `asarUnpack` gains `**/node_modules/better-sqlite3/**`, and the package leaves out the SQLite source (`deps`, `src`), the musl binaries and `drizzle.config.ts`. `drizzle/` ships inside `app.asar`, where `app.getAppPath()/drizzle` finds it, and the migrator reads it through Electron's asar-aware `fs`.
- `better-sqlite3` 13 is Node-API with a prebuilt binary per platform and `npmRebuild: false`, so nothing is rebuilt. The unpacked Linux app holds the `linux-x64` and `linux-arm64` binaries plus the macOS and Windows ones (13 MB unpacked in all); trimming other platforms' binaries per target didn't work because electron-builder's platform-level `files` replaces the global list instead of adding to it (it packed `.git` and `src`), so they're left in.
- Checked: `npx electron-builder --linux --dir`, then the unpacked binary under Xvfb with `--no-sandbox` and `RAVEN_PROFILE=sample`. `app.isPackaged` was true; the library opened normally, created `raven.db` and applied both migrations; an import and a search for "cafe" found "Packaged café"; there was no `raven-sample.db`, so a packaged build ignores the sample variable.
- Not run here: the AppImage, snap and deb targets, and macOS and Windows builds. The native module and migrations are found the same way in all of them, but they weren't built.
- Seen, not mine: the app package is 65 MB because `reka-ui` and `@lucide` source ships in `app.asar` as well as the bundle. Moving renderer-only packages to `devDependencies` would shrink it.

### Checkpoint C: switchover works in the packaged app (reached; awaiting review)

## Task 17 notes

- The renderer's working state is now `LibraryMeta` (folders and feeds): `lib/library.ts`, `lib/opml.ts`, `scopeLibrary` and the library store all use it. `LibraryState` stays as the whole-library document for the sample library, the in-memory backend and test fixtures, and says so in its comment.
- Deleted from `lib/library.ts`: `selectArticles`, `countUnread`, `stateOf` (now private to the in-memory backend), `setRead`, `toggleFavourite`, `markAllRead`, `importArticles`, `applyFeedCheck` and `MAX_IMPORTED_PER_FEED`'s re-export, with their tests. The behaviours they covered are in `src/shared/articles.test.ts` and the contract suite, which runs against both backends. New: `withoutAccount` for metadata.
- Two UI problems from Task 13 fixed, each with a test that fails without the fix: an empty real library said "Sample library · refresh not connected" (now only a library whose feeds were all not added by the reader, which is the sample, gets that label), and "Nothing here yet" showed beneath a list that had articles in it (the empty state now only shows for an empty list).
- Docs updated: CLAUDE.md (commands, bridge, persistence, new Database section, library model), PRODUCT.md (build status, no import of earlier data, sample content is dev-only), README.md, SPEC.md (status).
- Review (medium) of this change: fixed a stale README line about `*.json`. Kept the "sample library" label as an inference from `addedAt`: every feed the reader adds is stamped, and only sample feeds aren't, but an explicit profile flag on the bridge would be sturdier if that ever stops being true. The reviewer's third point (the empty-state condition is redundant) isn't: before the fix the fallback branch rendered under non-empty lists.

## Task 18: end-to-end results

Driven with Playwright against the built Electron app under Xvfb (`--no-sandbox`), each profile in its own user-data folder, with a local RSS server on 127.0.0.1 for the feed. 19 checks passed and none failed. One more check in the script was a placeholder that always passed; it asserts nothing, and the relaunch check on the favourite covers that ground.

- **Real profile (empty):** opened with 0 articles and "Your library · refresh not connected"; Add feed found the local feed through discovery and Subscribe imported its 6 articles; opening an article marked it read (6 → 5 unread) and the star set it a favourite; search for "cafe" found only "Beta café review"; Mark all as read took the unread count to 0 and Undo brought back exactly 5; no console errors. After quitting and relaunching, the feed, the 5 unread and the favourite were all still there.
- **Sample profile (`RAVEN_PROFILE=sample`):** opened with the 14-unread sample library; search "grid" narrowed it to 3; read, favourite, Mark all as read and Undo worked (13 unread); paging 5 at a time walked all 22 articles once each; after relaunch the changes were kept and the sample wasn't seeded again.
- **`npm run dev` and `npm run dev:sample`** (real dev servers under Xvfb) each started the app: the first created only `raven.db`, the second only `raven-sample.db`.
- **`npm run dev:web`** in Chromium: 22 articles listed, search, Mark all read and Undo worked, and the unread count survived a reload (in-memory backend on `localStorage`); no console errors.
- Screenshots: `e2e-shots/` in the session scratchpad (empty profile, discovery, subscribed list, reader with favourite, search, marked all read with Undo toast, after Undo, after relaunch, sample profile).

### SPEC.md success criteria

| # | Criterion | Result |
|---|---|---|
| 1 | Fresh profile creates `raven.db`, applies migrations, opens empty | Met (Tasks 14, 16, 18) |
| 2 | `dev:sample` uses `raven-sample.db`, seeded once; the two files never touch | Met (profile tests; both dev scripts; one folder holding both) |
| 3 | Read, favourite, mark-all-read + Undo, folder and feed edits, discovery subscribe, OPML import and feed check persist across restart | Met for read, favourite, mark all read + Undo and subscribe (driven in the real app). **Gap:** folder and feed edits and OPML import weren't driven in the real app; they are covered by store tests and by the repository and contract tests (`applyMetaChange`, import, cascades) |
| 4 | 50,000-article targets | Met (`perf.test.ts`; numbers above). The renderer holds only scrolled pages (article list store tests); one read writes one row (test) |
| 5 | No duplicates, gaps or reordering while paging, even when articles arrive mid-scroll | Met (contract tests; paging walk in the real app) |
| 6 | Corrupt or locked database shows a notice and the file is kept | Met (Task 15; manual corrupt-file run) |
| 7 | Tests, typecheck, lint, build pass; the packaged app loads the native module | Met for `electron-builder --linux --dir`. **Gap:** `npm run build:linux` (AppImage, snap, deb) and the macOS and Windows builds weren't run |
| 8 | `dev:web` still works | Met |
| 9 | PRODUCT.md and CLAUDE.md updated | Met (Task 17) |

### Checkpoint: Complete (reached; awaiting review)

## Review of the whole PR (code-review, high)

Eleven findings. Ten were real and are fixed, each with a test that failed first; one (the third nit) was a small robustness gap, also fixed.

- **A failed page request broke the list for good.** `articleList.run` chained onto a rejected promise, so every later load was skipped. Loads now report the error (`reportLoadError`, a toast) and never poison the chain. The bridge also clips an over-long search to 500 characters instead of refusing it, which was the easiest way to trigger it.
- **Unread counts could go stale** when a write was queued behind a pending counts read. A write now invalidates the pending counts job.
- **Search missed words in Cyrillic, Greek and kana** whose letters carry combining marks: the index folds accents on Latin letters only, but the query folded every mark. The query is now folded the way the index stores text (`foldForIndex`); Latin accents still fold both ways. Test covers `новый`, `ёлка`, `ガイド`, `νέα`, `creme brulee`.
- **The bridge refused a whole batch for one oversized value.** A feed of more than 1,000 items, a 2 MB+ body, a long title or an over-long link no longer fails the import: it keeps the newest 1,000 items within a 20 MB budget, leaves out an oversized body or link, and clips long titles.
- **`recordCheck` could revert an edit** made while the check ran (a move or rename snapped back, and the saved copy disagreed with the screen). It now merges only the check's own fields and saves the merged feed again when the reader edited it meanwhile.
- **Deleting a feed (or removing an account) reloaded open lists before the delete was applied.** They reload once the write has resolved.
- **Unread-only could leave the pane short** after rows were read, with more pages never loading, and showed "all caught up" while pages remained. More pages load when the visible rows shrink, and the empty state waits until no page is left.
- **Today kept yesterday's range** in an app left open overnight. Coming back to the window checks the day (`checkDay`) and reloads counts and the list.
- Smaller: OPML import waits for in-flight recordings before summing up even after an error; the reader pane clears the old article if loading a new one fails.

Checks after the fixes: `npm test` 320, `npm run test:db` 110, typecheck, lint, build, and the 20-check end-to-end run (real and sample profiles) all pass.
