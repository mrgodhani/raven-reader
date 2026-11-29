# Spec: SQLite storage for the library — V1

Status: implemented (Tasks 1–18 done; the end-to-end results and the two small gaps against the success criteria are in tasks/plan.md). Planned in tasks/plan.md and tasks/todo.md

## Objective

Replace the whole-document `library.json` with a SQLite database, accessed from the Electron main process through Drizzle ORM, and load articles in pages so the renderer never holds the whole library. The visible UI stays as it is.

Why: today the renderer keeps one `LibraryState` (every article, with full HTML) in memory and rewrites the entire JSON document on every change. That doesn't scale to a real library. Real feed refresh, full-article extraction and service sync (not wired yet; see PRODUCT.md build status) all need a durable, queryable store first.

User: a Raven Reader user on macOS or Linux with up to ~100 feeds and ~50,000 articles.

Done means: the app reads and writes folders, feeds, articles and read/favourite state through SQLite; the article list, counts, search and reader work from paged queries; at no point are all articles loaded into the renderer.

## Decisions so far

- Driver is `better-sqlite3` with `drizzle-orm/better-sqlite3` (confirmed).
- Read and favourite are columns on `articles` (confirmed).
- Articles load in pages of 100, not all at once (confirmed).
- DB tests run under Electron's own Node through a `test:db` script (confirmed); a short spike at the start of the plan proves it before anything depends on it.
- There is no real user data yet, so there is no `library.json` import.
- Real profiles start empty. The sample library is kept as a separate, dev-only profile for testing UX scenarios (Assumption 8).

## Assumptions (correct me now or I'll proceed with these)

1. **Scope is the library only** (folders, feeds, articles, read/favourite state). Settings stay in `settings.json`; secrets stay in `safeStorage`.
2. **The DB lives in the main process only.** The renderer never sees SQL or Drizzle; it uses the typed `RavenApi` bridge (`types.ts`, `preload`, `ipc.ts`, `backend.ts`).
3. **Split the renderer's model in two.**
   - **Library metadata** (folders, feeds, and per-feed counts) is small and loaded whole at startup. The sidebar, switcher and Settings keep working from it.
   - **Articles** are never held whole. The list reads pages; the reader fetches one full article by id.
4. **Paging is keyset-based, not offset-based.** A page is requested with a cursor of `(published_at, id)` of the last item seen, newest first, so pages stay stable while refresh inserts new articles. Default page size 100.
5. **List rows are light.** A page returns `ArticleSummary` (title, summary, feed id, dates, author, thumbnail, media, read/favourite flags, reading minutes) and omits `content_html` and `full_content_html`. `articles:get(id)` returns the full `Article` when one is opened. Reading time is stored in a column when an article is written, so the list never needs the body.
6. **Filtering moves into SQL.** Source (all, today, favourites, folder, feed), account, unread-only and search are query parameters. "Today" is sent as a start and end instant computed in the renderer's local time, so SQL never depends on the time zone. The unread-only list keeps the open article visible via `OR id = :keepId`, as `selectArticles` does today.
7. **Counts are SQL aggregates** (unread per feed, favourites, today), returned with startup metadata and refreshed after each write. The sidebar no longer loops over articles.
8. **Real data starts empty; the sample library becomes a dev-only profile.** A production profile opens with the existing empty states and is never seeded. `data/sample.ts` stays and seeds a separate database file (`raven-sample.db`) that is used only when a development build is started with `RAVEN_PROFILE=sample` (script `npm run dev:sample`). The two profiles never share a file, so testing a UX scenario can't touch real data. `dev:web` keeps the sample library through the in-memory backend. No in-app control for switching profiles or wiping data.
9. **Search uses SQLite FTS5 with the `trigram` tokenizer**, promoted from V2 because in-memory search over 50,000 articles can't work with paging. My recommendation, because it keeps today's behaviour: any-substring, case-insensitive, diacritics folded, every word must match. Prefix-only matching would have changed that. It indexes title and summary; feed name matches through the feeds table. Queries with a word shorter than 3 characters (which trigram can't index) fall back to a `LIKE` match inside the current view, which is bounded by paging. Costs: the trigram index is a few times larger than the text it covers, and diacritic folding in trigram needs SQLite 3.45 or newer, so the spike checks the version bundled with `better-sqlite3`. Fallback if that isn't available: the `unicode61` tokenizer with word-prefix matching.
10. **A `LibraryBackend` interface with two implementations**: the IPC one (SQLite) and an in-memory one for `dev:web` (localStorage) and for renderer tests. The in-memory one implements the same paging and filtering, so the renderer code is identical everywhere.
11. **Schema changes go through `drizzle-kit generate`**; migrations are applied at startup before the window opens. FTS5 tables and triggers live in a hand-written SQL migration.
12. **No `library.json` import.** There is no real data to carry over. Any `library.json` left from earlier development runs is ignored and not deleted.
13. Article ids stay `${feedId}:${hash}` (primary key), the 25-articles-per-feed import cap stays, and discovery and OPML flows are unchanged.
14. `published_at` is stored as a normalised UTC ISO string so ordering is plain string order.

## Tech Stack

- Electron 44, electron-vite 6, Vue 3, Pinia, TypeScript 5.9
- New: `drizzle-orm`, `better-sqlite3` (dependencies); `drizzle-kit`, `@types/better-sqlite3` (dev). Exact versions chosen at plan time after confirming `better-sqlite3` has Electron 44 prebuilds or builds cleanly, and that its bundled SQLite has FTS5.
- Dev machine and CI run Node 26.

## Commands

```
Dev:        npm run dev
Dev (web):  npm run dev:web
Test:       npm test
One file:   npx vitest run src/main/db/articles.test.ts
Typecheck:  npm run typecheck
Lint:       npm run lint
Build:      npx electron-vite build
New migration (proposed): npx drizzle-kit generate
DB tests (proposed):      npm run test:db     (Vitest under Electron's Node)
Sample profile (proposed): npm run dev:sample  (RAVEN_PROFILE=sample, separate raven-sample.db)
```

## Project Structure

```
src/main/db/schema.ts          → Drizzle table definitions
src/main/db/index.ts           → open <userData>/raven/raven.db, apply migrations, WAL on
src/main/db/library.ts         → metadata load, folder/feed writes, counts
src/main/db/articles.ts        → paged list, get by id, search, state writes, bulk mark-read
src/main/db/profile.ts         → picks raven.db or raven-sample.db; seeds the sample profile when empty
src/main/db/*.test.ts          → main-process tests (// @vitest-environment node)
drizzle/                       → generated SQL migrations, committed and bundled
drizzle.config.ts              → drizzle-kit config
src/shared/types.ts            → RavenApi.library, LibraryMeta, ArticleSummary, ArticlePage, ArticleQuery
src/preload/index.ts, src/main/ipc.ts, src/renderer/src/lib/backend.ts → bridge wiring
src/renderer/src/lib/libraryBackend.ts → LibraryBackend interface + in-memory implementation
src/renderer/src/stores/library.ts     → metadata state, counts, write methods
src/renderer/src/stores/articleList.ts → paged list state: pages, cursor, loading, reset on query change
src/renderer/src/components/reader/ArticleList.vue → infinite scroll; ReaderPane.vue → fetch by id
```

Pure functions in `lib/library.ts` for folders and feeds stay. The article parts (`selectArticles`, `countUnread`, `markAllRead`, `stateOf`) move into the repository and the in-memory backend.

## Data model (proposed)

| Table | Columns |
|---|---|
| `folders` | `id` pk, `name`, `account_id` null |
| `feeds` | `id` pk, `title`, `url`, `site_url`, `folder_id` null → folders (set null on delete), `color`, `kind`, `status`, `icon_url`, `last_error`, `added_at`, `account_id` null |
| `articles` | `id` pk, `feed_id` → feeds (cascade delete), `title`, `url`, `published_at`, `summary`, `content_html`, `full_content_html`, `author`, `thumbnail`, `thumbnail_credit`, `media` (JSON text), `reading_minutes`, `is_read`, `is_favourite` |
| `articles_fts` | FTS5 over `title`, `summary`, external content on `articles`, kept in sync by triggers; `tokenize = 'trigram remove_diacritics 1'` |
| `meta` | `key` pk, `value` (schema notes) |

Indexes: `articles(published_at desc, id desc)` for the all and today views; `articles(feed_id, published_at desc, id desc)` for feed and folder views; `articles(is_read, published_at desc)` for unread-only; partial index `articles(published_at desc, id desc) where is_favourite = 1`; unique `feeds(url, account_id)` (matches the current duplicate check).

## API sketch (the typed bridge)

```
library.loadMeta(): LibraryMeta            // folders, feeds, counts
articles.page(q: ArticleQuery): ArticlePage // { items: ArticleSummary[], next: Cursor | null }
articles.get(id): Article | null
articles.setRead(ids, read), articles.toggleFavourite(id)
articles.markAllRead(q: ArticleQuery): string[]   // returns changed ids, so Undo = setRead(ids, false)
library.apply(change: FeedFolderChange)     // folder and feed writes, subscribe, OPML import, feed check
```

`ArticleQuery` = `{ account, source, unreadOnly, query?, keepId?, today?: { from, to }, cursor?, limit }`. Every handler validates its arguments, as `ipc.ts` does today.

## Code Style

Prettier: no semicolons, single quotes, no trailing commas, 100 columns.

```ts
// src/main/db/articles.ts
export function setRead(db: Db, ids: string[], read: boolean): void {
  db.update(articles).set({ isRead: read }).where(inArray(articles.id, ids)).run()
}
```

Repository functions take the `db` handle and return plain `shared/types` objects; Drizzle row types never cross the bridge.

## Testing Strategy

Test-first, per CLAUDE.md.

- **Repository and migrations** (`src/main/db/*.test.ts`, node environment, temp-dir SQLite): paging order and cursor stability when rows are inserted between pages, each filter, `keepId`, FTS matching (substring, case, diacritics, multi-word, short-word `LIKE` fallback), counts, cascade deletes, duplicate-id upserts, profile selection (real vs sample files never mix), corrupt-DB fallback.
- **Performance fixture:** a generated 50,000-article database used by a test that asserts the first-page and count timings below.
- **Bridge:** `ipc.ts` argument-validation tests, in the style of `files.test.ts`.
- **Renderer:** `articleList` and `library` store tests run against the in-memory backend, including infinite scroll, reset on query change and Undo for mark-all-read. Existing tests stay green.
- **Manual:** `npm run dev`, scroll a large list, mark read, favourite, search, quit, relaunch.
- **Known risk:** `better-sqlite3` is rebuilt for Electron's ABI by `install-app-deps`, but Vitest runs under plain Node 26, so the native module won't load there. Decision: DB tests run under Electron's Node via `npm run test:db`, and the plain `npm test` covers everything else. The first task of the plan is a spike proving this works (including headless in CI and in the cloud container).

## Boundaries

- **Always:** write the failing test first; keep tests, typecheck and lint green; validate all IPC inputs; run writes in transactions; keep SQL and Drizzle out of the renderer; never select `content_html` in list queries.
- **Ask first:** adding or upgrading dependencies; any schema change after the first migration ships; changing `settings.json` or secret storage; removing the sample library.
- **Never:** write secrets to the DB; open the sample profile's file from a production profile or the reverse; skip or weaken tests to get green; edit a released migration file.

## Success Criteria

1. On a fresh production profile, the app creates `<userData>/raven/raven.db`, applies migrations, and opens empty with the existing empty states.
2. `npm run dev:sample` opens `raven-sample.db`, seeded once from `data/sample.ts`. It leaves `raven.db` untouched, and the reverse holds too.
3. Mark read, favourite, mark-all-read with Undo, folder and feed edits, discovery subscribe, OPML import and feed check all persist across restart.
4. On a 50,000-article fixture (targets, to be measured and then fixed as gates):
   - startup metadata load, including counts, < 200 ms;
   - first page (100 rows) of any view < 50 ms in the main process;
   - search first page < 100 ms;
   - the renderer holds at most the pages scrolled so far, never the full set;
   - marking one article read writes one row.
5. Scrolling to the end of a long list loads further pages without duplicates, gaps or reordering, even if new articles arrive mid-scroll.
6. A corrupt or locked DB shows a visible notice via `stores/saveNotice.ts`, and the file is kept, not deleted.
7. `npm test`, `npm run typecheck`, `npm run lint` and `npx electron-vite build` pass; the packaged app (`npm run build:linux`) loads the native module from `asarUnpack`.
8. `dev:web` still works through the in-memory backend.
9. PRODUCT.md (Build status) and CLAUDE.md (Persistence and Library model sections) are updated in the same change.

## Out of Scope (Deferred)

- Row virtualisation in the list (render only visible rows): add if loaded pages grow large enough to hurt scrolling; `@vueuse/core`'s `useVirtualList` is already a dependency.
- Moving settings and accounts into SQLite: small, hand-editable JSON is fine.
- Article retention or pruning policy and `VACUUM`.
- Real feed refresh, service sync and full-article extraction: separate specs that build on this.
- Importing a legacy `library.json` (add as a delta spec if real data ever exists in that format).
- An in-app way to switch profiles or reset data.
- Windows support (the product is macOS and Linux only).

## Open Questions

None blocking. Two things the plan's first spike will settle, and I'll report back if either changes the spec: that `better-sqlite3` runs under Electron's Node for tests, and that its bundled SQLite supports the trigram tokenizer with `remove_diacritics`.
