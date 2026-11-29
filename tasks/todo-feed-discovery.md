# Tasks: Feed discovery and parsing

Every task is test-first and ends with `npm test`, typecheck and lint green (`npm run test:db` where the database or contract is touched). Plan: `tasks/plan-feed-discovery.md`.

## Phase A: foundations

- [x] Task 1: URL helpers
  - Acceptance: `normalizeFeedUrl` accepts `feed://host/path`, `feed:https://…`, `feed:http://…`, no scheme, http and https; `feed://` becomes `https://`. New `canonicalFeedKey(url)` equates scheme, leading `www.`, trailing slash and default-port variants. New `schemeVariants(url)` returns the https-then-http order for fallback. Existing url tests unchanged.
  - Verify: `npx vitest run src/shared/url.test.ts`
  - Files: `src/shared/url.ts`, `src/shared/url.test.ts`

- [x] Task 2: Direct-video media type carried end to end
  - Acceptance: `ArticleMedia` gains `{ kind: 'video'; provider: 'file'; src; type; durationSec }`. `libraryIpc.ts` `media()` validates it (http(s) `src` only, clipped `type`), `parseMedia` reads it, both backends round-trip it in the shared contract suite. YouTube variant untouched.
  - Verify: `npm test` and `npm run test:db`; typecheck lists remaining narrowing sites (fixed in Task 6)
  - Files: `src/shared/types.ts`, `src/main/libraryIpc.ts`, `src/shared/backendContract.ts`, `src/main/db/articles.ts` (+ tests)

- [x] Task 3: Parser formats and tolerance
  - Acceptance: fixtures parse for RSS 0.91, 1.0, 2.0, RDF, Atom 1.0, Atom 0.3 and JSON Feed 1.0 and 1.1; BOM, missing declaration, bare `&` entities, `xml:base` and relative links resolve; HTML is still `null`. Decide `DOMParser`+repair versus `fast-xml-parser` from the failing test and record which in the plan.
  - Verify: `npx vitest run src/renderer/src/lib/feedparse.test.ts`
  - Files: `src/renderer/src/lib/feedparse.ts`, its test (+ `package.json` only if the dependency is needed)

Checkpoint A: full suite, typecheck, lint, `test:db` green.

## Phase B: media

- [x] Task 4: Media extraction from every source
  - Acceptance: RSS `enclosure`, `media:content` (in or out of `media:group`), Atom `link rel=enclosure`, JSON `attachments`, YouTube ids all produce `media`; kind from MIME, then `medium`, then file extension; typeless enclosures work; durations in seconds, `MM:SS`, `HH:MM:SS`, `media:content@duration`, `duration_in_seconds`; image enclosures stay thumbnails; non-http(s) URLs dropped; feed `kind` is podcast, video or article by item majority.
  - Verify: `npx vitest run src/renderer/src/lib/feedparse.test.ts`
  - Files: `src/renderer/src/lib/feedparse.ts`, its test

- [x] Task 5: Feed kind through import
  - Acceptance: a video-enclosure feed is stored with feed `kind: 'video'`; a mixed feed follows the majority rule; the first import still caps at 25 articles.
  - Verify: `npm test` (library and importer tests)
  - Files: `src/shared/articles.ts` and/or `lib/library.ts` only if kind is derived there, plus tests

- [x] Task 6: Play direct video in the reader
  - Acceptance: new `FileVideoPlayer.vue` (native `<video controls preload="metadata">`, poster from cover, same frame and spacing as `AudioPlayer`/`VideoEmbed`); `ArticleView.vue` branches on `provider`; `ArticleRow.vue` play badge still shows for both video kinds. Follows DESIGN.md (no new colour, floating-only shadow).
  - Verify: component tests; `npm run dev:web` with a fixture feed, screenshot
  - Files: `components/reader/FileVideoPlayer.vue` (+ test), `ArticleView.vue`, `ArticleRow.vue`

Checkpoint B: fixture video-podcast imports and plays in `dev:web`.

## Phase C: discovery

- [x] Task 7: Scheme fallback
  - Acceptance: no-scheme and `https` input retry over `http` on connection failure (status 0), explicit `http` retries over `https`; HTTP error statuses do not trigger fallback; private hosts only when typed; `feed://` works.
  - Verify: `npx vitest run src/renderer/src/lib/discovery.test.ts`
  - Files: `lib/discovery.ts`, its test

- [x] Task 8: Canonical dedupe
  - Acceptance: variants of one feed are offered once, preferring the one that answered; found list order is unchanged otherwise.
  - Verify: discovery tests
  - Files: `lib/discovery.ts`, its test

- [x] Task 9: Wider candidate detection
  - Acceptance: `application/xml`, `application/atom+xml`, `application/feed+json` link types; feed-looking `<a>` links as candidates, offered only if they parse; cap of 12 candidates kept.
  - Verify: discovery tests
  - Files: `lib/discovery.ts`, its test

- [x] Task 10: YouTube channel and Apple Podcasts rules
  - Acceptance: `youtube.com/channel/UC…` goes straight to its feed URL without a page fetch; `podcasts.apple.com/…/id<digits>` resolves through the iTunes lookup, then the `feedUrl` is parsed; lookup failure or missing `feedUrl` falls back to normal discovery; `@handle` is not special-cased.
  - Verify: discovery tests with a stubbed fetcher (found, no feedUrl, error)
  - Files: `lib/discovery.ts`, its test

Checkpoint C: spec criteria 1 to 3, 5, 8a pass.

## Phase D: dialog and docs

- [x] Task 11: Cross-scheme "already following"
  - Acceptance: `AddFeedDialog` compares `canonicalFeedKey`, so a feed followed over http shows "Already following" for its https twin.
  - Verify: `npx vitest run src/renderer/src/components/dialogs/AddFeedDialog.test.ts`
  - Files: `AddFeedDialog.vue`, its test

- [x] Task 12: "New folder…" in the Add Feed dialog
  - Acceptance: last item of the Folder select; asks for a name inline using `FolderDialog`'s blank and duplicate rules; creates in Local via `library.addFolder`, selects it; cancel keeps the previous choice; subscribing files the feed there, Unfiled leaves `folderId` null.
  - Verify: dialog tests (portals: `attachTo: document.body`)
  - Files: `AddFeedDialog.vue`, its test (reusing, not duplicating, the folder-name validation)

- [x] Task 13: Docs and real-feed check
  - Acceptance: `PRODUCT.md` build status and dated decisions updated (scheme fallback, formats, direct video, Apple lookup, folder-at-add); `CLAUDE.md` line on discovery if it changed; a `dev:preview` parameter only if a state is hard to reach; a manual run against a real blog, podcast, video-podcast and Apple Podcasts link, results recorded in the plan.
  - Verify: `npm test && npm run test:db && npm run typecheck && npm run lint`
  - Files: `PRODUCT.md`, `CLAUDE.md`, `tasks/plan-feed-discovery.md`

Final checkpoint: all four commands green, spec success criteria 1 to 10 ticked in the plan, SPEC status set to implemented.
