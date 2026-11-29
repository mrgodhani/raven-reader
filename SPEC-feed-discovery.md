# Spec Delta: Feed discovery and parsing, all formats and media — V2 of the feed pipeline

Status: implemented (2026-11-29; results in tasks/plan-feed-discovery.md). Deviations: "New folder" is a button beside the folder select that reveals an inline name field (a select item can't host a text field and is awkward to test); `fast-xml-parser` was not needed, `DOMParser` plus an entity repair passes every fixture; the library's duplicate-URL check also ignores scheme, www and trailing slash

Original spec: `SPEC.md` (SQLite storage). Feed discovery (`lib/discovery.ts`) and parsing (`lib/feedparse.ts`) already exist and are marked real in `PRODUCT.md`. This delta closes the gaps against the request, so it covers only what changes. It inherits commands, code style and boundaries from `CLAUDE.md`.

## Objective

A reader pastes anything feed-shaped (a bare domain, a page, a feed address, with or without `http://`, `https://` or `feed://`) and gets the working feeds behind it. They can optionally file the new feed in a folder as they add it. Every feed format parses, and the audio and video that podcast and video feeds attach to items is captured and playable.

User: the reader adding a subscription. Done means each success criterion below passes under `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`.

## Current Behavior (what I found in the code)

| Area | Today |
|---|---|
| Formats | RSS 2.0, RSS 1.0/RDF, Atom, JSON Feed are parsed. Atom 0.3 is read only by accident of the root name `feed`. RSS 0.9x shares the `rss` root so it works. |
| Scheme | `normalizeFeedUrl` adds `https://` when no scheme is typed. If the https host fails to connect, discovery returns `unreachable` and never tries `http://`. `feed://`, `feed:https://` and `webcal:`-style prefixes are rejected as `invalid-url`. |
| Discovery | `<link rel=alternate type=…>` and `rel=feed`, else 8 common paths. `FEED_TYPE` omits `application/xml`. YouTube page URLs (`/@handle`, `/channel/…`, `/playlist`) are not turned into feed URLs. `<a href>` links to feeds are ignored. |
| Dedupe | Candidates dedupe by exact URL, so `http://x/feed`, `https://x/feed` and `https://www.x/feed/` can all be offered as separate feeds. |
| Folder | `AddFeedDialog.vue` already has a Folder select (Unfiled default, preselected from the current folder) and `library.subscribe(feeds, folderId)`. |
| Media | Audio from RSS `<enclosure type="audio/*">` and JSON Feed `attachments` only. Video only as YouTube (`yt:videoId`). RSS `<enclosure type="video/*">`, `media:content` (audio and video), Atom `<link rel="enclosure">` and JSON Feed video attachments are dropped. `kind` is `podcast` only for audio, `video` only for Atom with YouTube ids. Enclosures with no `type` are ignored. |

## New Behavior

1. **Scheme-agnostic input.** Typed input is accepted with `https://`, `http://`, `feed://`, `feed:<url>`, `feed:https://…`, or no scheme. `feed://` maps to `https://`. With no scheme or an explicit `https`, if the connection fails (network error, not an HTTP status) discovery retries the same address over `http://`. An explicit `http://` is tried as typed and, if it fails to connect, over `https://`. Redirects between schemes are followed (already true in `fetch.ts`).
2. **Canonical feed identity.** Two feed URLs that differ only by scheme, a leading `www.`, a trailing slash or default port count as one feed: discovery lists it once (preferring the one that actually answered, https first), and "already following" matches across those variants.
3. **Broader advertised-feed detection.** Add `application/xml`, `application/atom+xml`, `application/feed+json`, `text/xml` to the accepted link types. Also use `<a href>` links whose href or text clearly names a feed (ends in `.rss`, `.atom`, `.xml`, `/feed`, `/rss`, `/atom`, or text "RSS"/"Atom"/"Feed"), as candidates only. A candidate is offered only if it fetches and parses.
4. **Well-known site rules.**
   - **YouTube:** channel URLs (`youtube.com/channel/UC…`) resolve to `youtube.com/feeds/videos.xml?channel_id=UC…` with no page fetch. `@handle`, `/user/` and playlists are not handled by a rule (a page that advertises its feed still works through normal discovery).
   - **Apple Podcasts:** a `podcasts.apple.com/…/id<digits>` URL (any country code, with or without `?i=` episode parameter) is resolved through the iTunes lookup endpoint (`https://itunes.apple.com/lookup?id=<digits>&entity=podcast`), whose `feedUrl` is then fetched and parsed like any other candidate. This is the only new third-party host. It goes through the same main-process fetch, size cap and timeout as every other discovery fetch.
   - **Any other podcast page** (Pocket Casts, Overcast, Castbox, a show's own site): found through the page's advertised `<link rel=alternate>` and the `<a>` candidates in item 3. Spotify-exclusive shows have no public feed, so discovery says "no feeds" rather than guessing.
5. **All feed formats.** Parser reads RSS 0.9x/1.0/2.0, RDF, Atom 1.0, Atom 0.3, JSON Feed 1.0 and 1.1. Tolerant of: missing XML declaration, BOM, wrong `Content-Type`, HTML entities in XML that make strict parsing fail (retry after entity repair), `atom:link rel=self`, relative links resolved against the feed URL, `xml:base`.
6. **Media enclosures, all sources.** An item's media is taken, in priority order, from: RSS `<enclosure>`, `media:content` (inside or outside `media:group`), Atom `<link rel="enclosure">`, JSON Feed `attachments`, and YouTube ids. Rules:
   - Kind comes from the MIME `type`, else `media:content@medium`, else the URL's file extension (`.mp3 .m4a .aac .ogg .opus .wav .flac` audio; `.mp4 .m4v .webm .mov` video) — so enclosures with a missing or wrong type still work.
   - New `ArticleMedia` variant for direct video: `{ kind: 'video'; provider: 'file'; src: string; type: string; durationSec: number }`. The existing YouTube variant gains no change. `media` is stored as JSON text, so there is **no database migration**.
   - Duration from `itunes:duration` (seconds, `MM:SS`, `HH:MM:SS`), `media:content@duration`, or JSON Feed `duration_in_seconds`.
   - Image enclosures continue to feed `thumbnail`, never `media`.
   - Only `http`/`https` media URLs are kept (no `javascript:`, `data:`, `file:`).
   - Feed `kind` becomes `podcast` if any item has audio media, `video` if any has video media (YouTube or file), else `article`; audio wins when both are present on equal counts only if the feed has `itunes:` markup, else the majority kind.
7. **Playing direct video.** The reader plays `provider: 'file'` video in an HTML `<video controls>` element (via the existing asset path used for audio, so CSP and the main-process fetch rules still apply). The article list shows the video icon for these feeds.
8. **Folder at add time (already built; verified and pinned by tests).** The Add Feed dialog's Folder select defaults to the folder being viewed, else Unfiled, and the chosen folder is applied to every feed subscribed in that action. A "New folder" button beside the select asks for a name inline (reusing the existing `FolderDialog` rules for blank and duplicate names), creates the folder in the Local account, and selects it, all without leaving the Add Feed dialog. Cancelling leaves the previous choice. No new screens: everything reuses `AddFeedDialog.vue`, `FolderDialog.vue`, `ArticleView.vue`/`ArticleRow.vue` and the existing player components.

## Tech Stack

Electron main-process fetch (undici), Vue 3, TypeScript, Vitest + Vue Test Utils, `DOMParser` in the renderer for XML. **One dependency is approved:** `fast-xml-parser`, used only if a failing test shows `DOMParser` cannot cope (malformed entities, odd namespaces). The first parser task decides, with that test as the evidence; if `DOMParser` plus a small entity repair passes, no dependency is added.

## Commands

```
Test (all but db):   npm test
Single file:         npx vitest run src/renderer/src/lib/feedparse.test.ts
Database tests:      npm run test:db
Typecheck:           npm run typecheck
Lint:                npm run lint          (npm run format to fix)
Dev (real app):      npm run dev
Dev (browser):       npm run dev:web
```

## Project Structure

```
src/shared/url.ts                 → normalizeFeedUrl, new canonicalFeedKey, scheme-variant helper (+ url.test.ts)
src/shared/types.ts               → ArticleMedia gains the direct-video variant
src/renderer/src/lib/feedparse.ts → media extraction, Atom 0.3, entity repair, relative-URL resolution
src/renderer/src/lib/discovery.ts → scheme fallback, <a> candidates, YouTube rule, canonical dedupe
src/renderer/src/components/reader/ → ArticleView / ArticleRow / a small direct-video player
src/renderer/src/components/dialogs/AddFeedDialog.vue → already-following by canonical key
src/main/db/articles.ts           → parseMedia accepts the new variant
PRODUCT.md                        → record the decisions below
```

## Code Style

Match `feedparse.ts`: small pure helpers over `kid`/`kids`/`attr`, return `undefined` rather than throwing, untrusted text never trusted.

```ts
function mediaKindOf(type: string, medium: string, url: string): 'audio' | 'video' | undefined {
  const t = type.toLowerCase()
  if (t.startsWith('audio/') || medium === 'audio') return 'audio'
  if (t.startsWith('video/') || medium === 'video') return 'video'
  return AUDIO_EXT.test(url) ? 'audio' : VIDEO_EXT.test(url) ? 'video' : undefined
}
```

## Testing Strategy

Test-first, per `CLAUDE.md`. Vitest unit tests with realistic fixture documents (inline strings, like the current tests).

- `url.test.ts`: `feed://`, `feed:https://`, no scheme, canonical key equivalences, scheme variants.
- `feedparse.test.ts`: one fixture per format (RSS 0.91/1.0/2.0, RDF, Atom 1.0/0.3, JSON Feed 1.0/1.1) and per media source (RSS audio enclosure, RSS video enclosure, enclosure with no type, `media:content` audio/video, Atom `rel=enclosure`, JSON attachments audio/video, image enclosure stays a thumbnail, unsafe media URL dropped, durations in each notation).
- `discovery.test.ts`: https-fails-then-http, http-fails-then-https, `feed://`, scheme/www/slash duplicates collapse, `<a>` candidate, `application/xml` link type, YouTube channel URL rule, Apple Podcasts URL via a stubbed lookup response (found, no `feedUrl`, lookup fails).
- Component: `AddFeedDialog.test.ts` pins folder default, explicit folder choice, Unfiled, and cross-scheme "already following".
- `backendContract.ts` suite: an article with direct-video media round-trips in both backends. `npm run test:db` covers SQLite.
- Manual: `npm run dev:web` against a real podcast, video-podcast and blog feed, once, recorded in `tasks/plan.md`.

## Boundaries

- Always: write the failing test first; keep every discovery fetch in the main process through `backend.ts`; keep the SSRF guard (private hosts only for the exact host typed, re-checked on each redirect and on each scheme-fallback hop); keep copy plain and never claim unwired features; update `PRODUCT.md`.
- Ask first: any npm dependency other than the approved `fast-xml-parser`; any new third-party host beyond `itunes.apple.com`; any schema change or new migration; widening the CSP or `media-src`; changing the `RavenApi` bridge.
- Never: render feed HTML unsanitised; fetch private or loopback addresses on a fallback or advertised-link hop; edit a released migration; skip or loosen an existing test to get green.

## Success Criteria

1. Each of `example.com`, `http://example.com`, `https://example.com`, `feed://example.com/feed`, `feed:https://example.com/feed` yields the same feed list for a site that serves both schemes.
2. A site reachable only over `http://` is discovered when typed with no scheme or with `https://`; a site reachable only over `https://` is discovered when typed with `http://`. A private or loopback host is never reached by a fallback unless it is the host the reader typed.
3. The same feed reachable at several scheme/`www`/trailing-slash variants appears once, and the dialog shows it as followed if any variant is already subscribed.
4. Every format in the testing list parses to title, site URL, items (guid, title, url, date, content, author) and a correct `kind`.
5. For every media source listed in New Behavior 6, the item gets `media` with the right kind, `src`, `type` and `durationSec`; image enclosures never become `media`; non-http(s) media URLs are dropped.
6. A podcast feed is `podcast`; a feed of video enclosures or YouTube is `video`; plain feeds are `article`; the Add Feed dialog shows the matching icon and label.
7. Direct-video items play in the reader; audio items still play; neither breaks the 25-article-per-feed first import.
8. Adding a feed with a folder chosen files it there (and Unfiled leaves `folderId` null), verified at dialog level and through `library.subscribe`. "New folder…" in the dialog creates and selects a folder, rejects blank and duplicate names, and cancelling changes nothing.
8a. A `podcasts.apple.com/…/id…` link added in the dialog shows the show's real feed as a Podcast and subscribes to it.
9. A malformed or HTML-as-feed response still yields `no-feeds`, not a crash.
10. `npm test`, `npm run test:db`, `npm run typecheck`, `npm run lint` all pass; no existing test is weakened.

## Out of Scope (Deferred)

- YouTube `@handle`, `/user/` and playlist rules (decided out); Spotify and Substack-specific rules; podcast name search (typing a show name rather than a URL).
- Full-site crawling or sitemap-based discovery: the common paths plus advertised links cover real cases.
- Authenticated and paywalled feeds (basic auth in the URL): needs secret handling.
- Podcast chapters, transcripts, `podcast:` namespace, offline download of media.
- Feed refresh and sync: not wired yet (see `PRODUCT.md`); this spec only affects first add and the shared `parseFeed`.
- WebSub, HTTP conditional GET (`ETag`), and feed-health scoring.

## Decisions (from review)

1. YouTube: channel URLs only.
2. Apple Podcasts links must work, and any podcast whose page advertises its feed.
3. Fallback order with no scheme: https, then http.
4. Folder: pick an existing folder and create a new one inside the dialog.
5. XML dependency (`fast-xml-parser`) allowed, only if `DOMParser` proves inadequate.
6. Everything plugs into the current UI; no new screens.
7. Direct video files play in the reader (a small `<video>` player beside `AudioPlayer`).

## Open Questions

None. Direct video: play the file in the reader (decided).
