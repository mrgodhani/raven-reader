# Data: persistence, the database and the library

Moved out of `CLAUDE.md`, which keeps the rules most tasks need. Sections named in bold (**Persistence**, **Connections**, …) are in the files listed there.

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

**Feeds in, feeds out.**

- `lib/discovery.ts` finds a site's feeds (https then http fallback, `feed:` addresses, YouTube channel and Apple Podcasts rules, results de-duplicated by `canonicalFeedKey` from `src/shared/url.ts`); `lib/feedparse.ts` parses RSS 0.9x/1.0/2.0, RDF, Atom 0.3/1.0 and JSON Feed, repairs sloppy XML, and takes audio or video from enclosures, `media:content`, Atom enclosure links and JSON attachments (`ArticleMedia`: audio, YouTube video, or a direct video file).
- The library ops `importArticles` and `applyFeedCheck` record the results.
- OPML: `lib/opml.ts` (parse, then plan, then apply, plus serialize), `lib/importRunner.ts` (concurrent feed checks, reporting each result as it arrives) and `stores/opmlImport.ts`. The import runs in the store, not the component, so it keeps going when the user leaves Settings.
