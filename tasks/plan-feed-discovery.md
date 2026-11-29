# Plan: Feed discovery and parsing, all formats and media

Spec: `SPEC-feed-discovery.md` (approved 2026-11-29). Task list: `tasks/todo-feed-discovery.md`.

## What the code showed (affects the order)

- `ArticleMedia` is validated again in `src/main/libraryIpc.ts` (`media()`), which calls `fail('media')` on any shape it doesn't know. A new media variant that isn't added there makes importing a video-enclosure feed throw. So the type, `libraryIpc.ts`, `parseMedia` and the contract suite change together, before the parser emits the new shape.
- `ArticleView.vue` narrows on `media.kind === 'video'` and then reads `.videoId`; `ArticleRow.vue` tests `kind === 'video'` for its play badge. The new variant is `kind: 'video', provider: 'file'`, so the view must branch on `provider`, not just `kind`.
- CSP already allows `media-src https: http:`, so `<video src>` needs no CSP change. `connect-src` is not involved: all fetches run in the main process.
- `media` is a JSON text column, so there is no migration.
- `AddFeedDialog.vue` already has the Folder select, `following()` (exact-URL match) and `library.subscribe`. The store already exposes `addFolder(name)` with `NameResult`.
- `normalizeFeedUrl` is also used by `following()` and by other callers; changes there stay backward compatible.

## Dependency graph

```
url helpers (feed://, canonical key, scheme variants)
   ├── discovery: scheme fallback ──┐
   ├── discovery: canonical dedupe ─┤
   └── dialog: already-following ───┤
media type + validators ── parser media extraction ── video player + row badge
parser formats/tolerance (decides fast-xml-parser) ──┘
discovery: advertised links / <a> / YouTube / Apple (after fallback + dedupe)
dialog: New folder… (independent)
PRODUCT.md + CLAUDE.md notes, manual check (last)
```

Parallelisable once Task 1 lands: {2,3}, {4,5,6} and {8} don't share files. I'll run them in order anyway (one session, one reviewer).

## Phases and checkpoints

**Phase A, foundations (Tasks 1 to 3):** URL helpers; media type through the validators; parser formats and tolerance. Checkpoint: `npm test`, `npm run test:db`, typecheck, lint green; nothing user-visible changed yet.

**Phase B, media (Tasks 4 to 6):** extraction from every source, then direct-video playback. Checkpoint: a fixture video-podcast feed imports and plays under `dev:web`.

**Phase C, discovery (Tasks 7 to 10):** scheme fallback, dedupe, wider candidate detection, YouTube channel and Apple rules. Checkpoint: criteria 1 to 3 and 8a pass in unit tests.

**Phase D, dialog and docs (Tasks 11 to 13):** cross-scheme already-following, New folder…, notes, real-network smoke check.

## Risks

| Risk | Mitigation |
|---|---|
| Scheme fallback widens the SSRF surface | Fallback hops reuse `allowPrivate` scoped to the typed host only; a test that a public name never falls back to a private address. |
| Apple lookup is a new third-party call | Only for `podcasts.apple.com/.../id<digits>` URLs; digits-only id; response `feedUrl` must be http(s) and goes through the normal guarded fetch; failure degrades to normal page discovery. |
| `DOMParser` rejects feeds with stray `&` entities | Task 3 writes the failing test first; entity repair first, `fast-xml-parser` only if that fails (approved). |
| New media variant breaks old narrowing | Typecheck finds every `media.kind === 'video'` site; Task 4 and 6 fix them together with tests. |
| Real feeds differ from fixtures | Task 13 fetches a few real feeds by hand (allowed network permitting) and records the result. |
| Discovery gets slower with fallback | Fallback runs only on connection failure; the 25 s deadline still bounds everything. |

## Out of scope

As in the spec: `@handle` and playlists, Spotify rules, show-name search, auth feeds, chapters and transcripts, refresh and sync.

## Results (2026-11-29)

All 13 tasks done, test-first. `npm test` (376 tests), `npm run test:db` (111), `npm run typecheck` and `npm run lint` pass.

Decisions made along the way:

- **Task 3:** `DOMParser` plus a small entity repair (bare `&`, HTML entities such as `&nbsp;`, control characters, CDATA left alone) passes every format fixture, so `fast-xml-parser` was not added. `parseFeed(raw, baseUrl?)` takes the address the document came from so relative links resolve; `xml:base` is honoured.
- **Task 5:** needed no code. `subscribe` already passes the discovered feed's kind through, and the contract suite already records `video`.
- **Task 6:** `ArticleView.vue` was narrowed to YouTube in Task 2 so typecheck stayed green; Task 6 added `FileVideoPlayer.vue` (native `<video controls preload="none">`, nothing requested until play).
- **Task 7:** a connection failure (status 0) tries the other scheme; an HTTP error status does not. `localhost:8080/rss` now reads as a host and port, not a scheme.
- **Task 12:** "New folder" is a button next to the select with an inline name field (Enter creates, Esc cancels), sharing `folderNameProblem` with `FolderDialog`. The folder list is Local's folders, since new feeds always go to Local.
- **Beyond the plan:** the library's duplicate-URL check (`urlTaken`) uses `canonicalFeedKey`, so adding the http twin of a followed https feed is refused as a duplicate.

Real-network check (public feeds, through a Node fetcher around `discoverFeeds`):

| Input | Result |
|---|---|
| `daringfireball.net` | Atom and JSON Feed, 48 items each |
| `feed://daringfireball.net/feeds/main` | the same Atom feed over https |
| Apple Podcasts link for The Daily | its own Simplecast feed, Podcast, 75 items, all with audio |
| `youtube.com/channel/UCSMOQ…` | the channel feed, Video, 15 items, no page fetch |
| `http://feeds.twit.tv/twit_video_hd.xml` | followed the redirect to https, Video, 21 items, direct `video/mp4` with duration |
| `feeds.simplecast.com/54nAGcIl` | Podcast, 3,052 items with audio |
| `bbc.co.uk/news`, `theverge.com` | `refused` (HTTP 403 to a script client); the dialog says the site blocks Raven |

Not exercised against the real network: scheme fallback (covered by unit tests only; no public http-only feed host was at hand), and the video player in a real Electron window (covered by component tests).

## Success criteria

1 to 3 (scheme input, fallback, canonical dedupe): discovery and url tests. 4 and 5 (formats, media sources): feedparse tests. 6 (kinds and icons): feedparse tests and the existing dialog icons. 7 (video plays, audio still plays): ArticleView tests. 8 and 8a (folder, Apple link): AddFeedDialog and discovery tests. 9 (non-feeds): feedparse and discovery tests. 10: the four commands above.
