# Spec Delta: Full-article view and code highlighting — V1

Status: implemented (2026-11-30); the Electron smoke check is still open, see the plan's Results. Plan: `tasks/plan-full-article.md`; tasks: `tasks/todo-full-article.md`

Original spec: `SPEC.md` (SQLite storage), which deferred "full-article extraction" to its own spec. This is that spec, plus syntax highlighting for code in article bodies. It covers only what changes and inherits commands, code style and boundaries from `CLAUDE.md`.

## Capability Map

| Module id        | Responsibility                                                        | Depends on |
| ---------------- | --------------------------------------------------------------------- | ---------- |
| `code-highlight` | Colour, label and copy code blocks in any article body                | —          |
| `full-article`   | Fetch the article's page, extract the readable text, save it, show it | —          |

Build order: `code-highlight` → `full-article`. Neither needs the other and each can ship alone. Highlighting goes first because it is smaller, and because extracted pages are where most real code blocks will come from, so the second module is tested against a finished body renderer.

Decisions taken with the user on 2026-11-29: highlight.js as the highlighter; fetched full text is saved in the library; full article is fetched only when the reader presses the button; code blocks carry a language label and a Copy button.

## Objective

A reader opens an item whose feed carries only an excerpt, presses **Full article**, and reads the whole piece in Raven's own typography, with the site's navigation, adverts and sidebars gone. Code inside any article, from the feed or from the fetched page, is coloured by language and can be copied in one press.

User: the reader in the reading pane. Done means every success criterion below passes under `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`.

## Current Behavior (what I found in the code)

| Area                | Today                                                                                                                                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Full article button | `ReaderToolbar.vue` `toggleFullArticle` never touches the network. It shows `fullContentHtml` only if the article already has one (sample library), after a fake 650 ms delay. Otherwise it shows a "not connected yet" toast, or "already includes the full article" when the feed text is over 1,500 characters. |
| Error state         | The inline error in `ArticleView.vue` reports the _feed's_ last refresh error, not anything about the article's page. A failing feed blocks the button even though the article page may be fine.                                                                                                                   |
| Storage             | `articles.full_content_html` exists in the schema and `Article.fullContentHtml` in the types. Nothing ever writes it after import. `LibraryBackend` has no method to set it. Search (FTS) does not index it.                                                                                                       |
| Fetching            | `fetchText` (main process) is guarded, capped at 5 MB and 20 s. It sends a feed-first `Accept` header and decodes by the HTTP `charset` only, so a page that declares its encoding only in `<meta>` is decoded as UTF-8.                                                                                           |
| Code                | `pre` and `code` are styled (muted ground, hairline, 8px corners, monospace) but uncoloured. `sanitizeArticleHtml` strips every `class`, so `language-…` hints from the publisher are lost. Bionic reading already skips `pre` and `code`.                                                                         |

## New Behavior

### Module `code-highlight`

1. **Every code block is highlighted**, in feed text and in fetched full text alike. A code block is a `pre` element (with or without an inner `code`). Inline `code` is never coloured.
2. **Language from the publisher's hint first.** Before sanitising, hints are read from the `pre`, its `code` child and its nearest wrapper: `language-x`, `lang-x`, `highlight-source-x`, `brush: x`, `data-lang`, `data-language`. The hint is normalised through highlight.js's alias table (so `js`, `ts`, `sh`, `c++`, `yml` resolve) and carried through the sanitiser as one validated `data-lang` attribute. Any of highlight.js's languages (about 190) is supported this way; each grammar is loaded only when a block needs it.
3. **A guess when there is no hint.** Unlabelled blocks are auto-detected against highlight.js's common set (about 36 languages, loaded as one chunk on first need). A guess is used only at or above a relevance threshold fixed by a test fixture set; below it the block stays plain and unlabelled. An unknown hint is treated as no hint.
4. **Block anatomy.** Each block gets a top strip inside its existing box: the language's display name at the left (blank when unknown) and a **Copy** button at the right. Copy puts the block's exact text on the clipboard, without the label and without any line-number gutter the publisher included as separate elements.
5. **Order and safety.** The body pipeline is: read hints → sanitise (unchanged rules) → highlight and add the strip → bionic. Highlighting works from the block's text content, so publisher markup inside `pre` never reaches the page, and the only classes in the output are Raven's own. Bionic reading never alters code.
6. **Limits.** A block over 2,000 lines or 100,000 characters is left plain (still labelled if hinted, still copyable). Highlighting never blocks the article from appearing: the block renders plain first and takes colour when its grammar is ready, with no change in size or line height.

### Module `full-article`

7. **Pressing Full article fetches the article's page** through the existing main-process fetcher (guarded DNS, redirect re-validation, size cap, timeout; `allowPrivate` is never set, since the address came from a feed, not from the reader). The request asks for HTML, and the response is decoded by the HTTP charset, else the page's `<meta charset>` / `http-equiv`, else UTF-8.
8. **Extraction runs in the sandboxed renderer** with `@mozilla/readability` over a `DOMParser` document. That document is inert: no script runs and nothing is loaded while parsing. Relative links, images and `srcset` are made absolute against the final address after redirects. Code-language hints (item 2) are read before Readability strips classes.
9. **A result counts only if it is an article.** Extraction fails as "no article text" when Readability returns nothing, when the response isn't HTML, or when the extracted text is under 200 characters or shorter than the feed's own text.
10. **The result is saved.** The extracted HTML is sanitised and written to `full_content_html` through a new `LibraryBackend.setFullContent(id, html)`, capped at 2 MB. Reading time is recomputed from it. Search is unchanged (still titles and feed text). Saving twice is harmless; an unknown id is a no-op.
11. **Saved full text is what the article opens with.** An article that has full text opens showing it, with the button in its on state. Pressing the button switches to the feed's text for this session and pressing again switches back, instantly and with no fetch. Feed text is never overwritten.
12. **The button is offered whenever the article has a web address**, including when the feed text is long (a long excerpt is still an excerpt) and when the feed's last refresh failed. The "already includes the full article" and "not connected yet" toasts are removed. Podcast and video items keep today's behaviour.
13. **Failure is reported in place, with the real reason.** The feed text stays. Under it, the existing hairline notice names what happened (can't reach the site, the site answered with an error status, the page isn't a web page, no article text could be found, the page is too large) and offers **Try again** and **Open in browser**. Nothing is saved on failure.
14. **Leaving mid-fetch is safe.** If the reader opens another article while one is loading, the result is still saved to the article it belongs to, and never shown on or attributed to another. A second press while loading does nothing. If the library can't save (an unsaved session), the full text is still shown for this session and the existing save notice appears.

### Design brief (from `/impeccable shape`; mode: Read)

The reading pane is a Read surface inside an established world, "The Quiet Standard". Nothing new is invented; the work is restraint.

- **The button is the only state indicator.** Idle, loading (the existing spinner in place of the icon) and on (`aria-pressed`, the toolbar's existing pressed tone). No banner, badge or "reader view" label is added to the article; the footer's "Read on host" line already says where the text came from.
- **Loading keeps the reader reading.** The feed text stays in place with the existing skeleton lines beneath it. When the full text arrives it replaces the body in one step, with no entrance animation (DESIGN.md: no entrance choreography). The title and byline don't move; if the reader had scrolled into the excerpt, the pane returns to the start of the body.
- **Failure speaks in the feed-problem voice**: Muted Ink, 13px, amber alert icon, hairline box with 8px corners, two text actions. It reports; it does not alarm. No toast duplicates it.
- **Code block.** The existing box (Muted ground, hairline, 8px corners) gains a strip: language name in 12px Muted Ink, and a 28px ghost icon button for Copy that is visible on hover and on keyboard focus, and always reachable by Tab. After copying, the icon becomes a check for about 1.5 s and "Copied" is announced politely; a failed copy uses the existing copy-failed toast. Long lines scroll sideways and never wrap; a block that scrolls is keyboard-focusable. Code is always left-to-right, in every interface language.
- **Syntax colour is a new, small token set**, added to DESIGN.md and `.impeccable/design.json`: `syntax-keyword`, `syntax-string`, `syntax-number`, `syntax-title`, `syntax-comment`, each with a light and a midnight value. Rules: comments and punctuation are ink steps, not hues; the four hues are low-chroma and none is the accent blue or a status amber, green or red at their token values (One Blue, Status Is Not Brand); every token meets 4.5:1 on the code ground in both themes; no bold, no italics, no background tints per token. Diff additions and deletions are the one place status green and red are allowed, because there they do report state.

## Tech Stack

Unchanged, plus two runtime dependencies (this spec is the approval for both):

- `@mozilla/readability` ^0.6.0 (Apache-2.0), renderer only.
- `highlight.js` ^11.12.0 (BSD-3-Clause), renderer only: `highlight.js/lib/core` plus per-language dynamic imports. No highlight.js stylesheet is imported; colours come from Raven's tokens.

No database migration: the column exists. No CSP change: both libraries run without `eval`, WebAssembly or inline script.

## Project Structure

```
src/renderer/src/lib/codeHints.ts        read and normalise language hints (new)
src/renderer/src/lib/highlight.ts        lazy grammars, detection, block markup (new)
src/renderer/src/lib/fullArticle.ts      fetch → parse → extract → absolutise → result or coded error (new)
src/renderer/src/lib/__fixtures__/pages/ saved article pages and code samples for tests (new)
src/renderer/src/lib/sanitize.ts         keep the validated data-lang attribute
src/renderer/src/stores/fullArticle.ts   per-article fetch state, in the store so it survives navigation (new; replaces ui.fullContent)
src/renderer/src/components/reader/      ArticleView.vue, ReaderToolbar.vue
src/renderer/src/assets/main.css         syntax tokens, code strip
src/shared/types.ts                      LibraryBackend.setFullContent; FetchOptions.expect: 'feed' | 'page'
src/shared/backendContract.ts            setFullContent cases
src/main/libraryIpc.ts, ipc.ts, preload  validate and route setFullContent; pass `expect`
src/main/fetch.ts                        HTML Accept header for pages; meta-charset decoding
src/main/db/articles.ts, repository.ts   write full_content_html and reading_minutes
src/renderer/src/lib/libraryBackend.ts   in-memory setFullContent
src/shared/i18n/catalogs/*.json          new and removed copy in all 15 catalogs
src/renderer/src/dev/preview.ts          states that are hard to reach by hand (loading, each failure)
PRODUCT.md, DESIGN.md, CLAUDE.md         build status, tokens, architecture notes
```

## Code Style

As the codebase: pure functions in `lib/`, coded errors rather than message strings, the component stays thin.

```ts
export type FullArticleResult = { ok: true; html: string } | { ok: false; error: CodedError }

/** Fetches an article's page and returns its readable body, sanitised and with absolute addresses. */
export async function fetchFullArticle(
  article: Pick<Article, 'url' | 'contentHtml'>
): Promise<FullArticleResult>
```

## Testing Strategy

Test-first, per CLAUDE.md.

- **`codeHints` / `highlight`** (jsdom): each hint form and alias; unknown hint; guess accepted and rejected against a fixture set of labelled samples; oversize block left plain; output contains only Raven's classes; copy text equals the original text; a hostile `pre` (markup, script, event attributes inside) comes out inert.
- **`sanitize`**: `data-lang` survives only when it matches the allowed shape; every existing sanitiser test stays green.
- **`fullArticle`** (jsdom, fetch stubbed): saved real-shape pages (blog, news page with heavy chrome, docs page with code, lazy-loaded images, relative links) extract to the expected text; each failure in item 9 and each fetch error maps to its code; scripts in the page never run.
- **Contract suite** (`backendContract.ts`, both backends): `setFullContent` then `get` returns it; reading minutes change; list queries still omit it; unknown id; oversize rejected.
- **`libraryIpc`**: argument validation for `setFullContent` (id shape, string, 2 MB cap).
- **`fetch.ts`** (node): `expect: 'page'` sends an HTML-first `Accept`; a meta-declared `windows-1252` or `shift_jis` page decodes correctly.
- **Components**: toolbar button states and `aria-pressed`; open-with-full-text; toggle without refetch; inline failure with Try again; leaving mid-fetch; copy button behaviour and announcement; bionic leaves code untouched.
- **Looked at, not just tested**: light and dark screenshots of a code-heavy article and each full-article state through `dev/preview.ts`, checked against DESIGN.md.

## Boundaries

Inherited from `SPEC.md`, with these deltas:

- **Always:** sanitise extracted HTML before it is stored and again before it is rendered; keep all network access in the main process; add every new string to all catalogs per the translation guide.
- **Ask first:** any dependency beyond the two named above; any change to the CSP or to the sanitiser's forbidden lists; indexing full text in search.
- **Never:** execute or load anything from a fetched page while parsing it; send cookies, credentials or a browser-impersonating user agent to get past a paywall or bot check; overwrite `content_html`.

## Success Criteria

1. On an excerpt-only article from a real feed, pressing Full article shows the whole article text in the reading pane, without the site's navigation, adverts, comments or related-links blocks, and with its images and links working.
2. Quitting and relaunching, the same article opens with the full text, offline, with no request made. The button toggles between feed text and full text with no request.
3. Each failure (unreachable, HTTP error, not HTML, no article text, too large) leaves the feed text in place and shows its own reason with Try again and Open in browser. Nothing is written to the database.
4. Opening another article during a fetch never shows the fetched text on the wrong article, and the text is saved to the right one.
5. A page with scripts, forms, iframes, inline event handlers and inline styles yields a body with none of them.
6. A `pre` with any supported language hint is coloured as that language and labelled with its name. An unlabelled block in a common language is detected and labelled; an unlabelled block of prose or an unknown language stays plain with no label.
7. Copy places the exact code text on the clipboard and confirms it visibly and to a screen reader. The button is reachable and operable by keyboard.
8. Code colours meet 4.5:1 on the code ground in light and dark, asserted by a test over the token values. Bionic reading leaves code unchanged.
9. An article with 50 code blocks renders its text immediately; highlighting doesn't freeze scrolling (no single highlighting task over 50 ms on the fixture).
10. Search results and list queries are unchanged, and the 50,000-article gates in `perf.test.ts` still pass.
11. `npm test`, `npm run test:db`, `npm run typecheck`, `npm run lint` and `npx electron-vite build` pass. `dev:web` works through the in-memory backend and the dev fetch route.
12. PRODUCT.md build status no longer lists full-article extraction as unwired; DESIGN.md documents the syntax tokens and the code strip; CLAUDE.md notes the new modules.

## Out of Scope (Deferred)

- A per-feed "always open the full article" option: decided against for V1.
- Fetching again to replace saved full text, and removing saved full text.
- Including full text in search.
- Multi-page articles (following "next page" links).
- Pages that need JavaScript, a login or cookies to show their text; these fail as "no article text".
- Per-site extraction rules.
- Using the proxy setting: the proxy isn't wired for any fetch yet.
- Full article for sync accounts: their libraries are empty until sync exists.
- Line numbers, a wrap toggle, and a choice of code themes.
- Guessing among all 190 languages for unlabelled blocks: too slow on the main thread; revisit with a worker.
- Blocking tracking pixels and remote images in article bodies.

## Open Questions

None blocking. Two things the plan's first tasks will settle with fixtures, reported back if either changes this spec:

1. That Readability keeps a `data-lang` attribute set on `pre` before extraction. If it doesn't, hints are re-attached after extraction by block order.
2. The relevance threshold for accepting a language guess, set from the sample fixtures so that prose in a `pre` is never coloured.
