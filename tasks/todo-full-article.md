# Tasks: Full-article view and code highlighting

Plan: `tasks/plan-full-article.md`. Spec: `SPEC-full-article.md`.

Each task is run by one subagent on the model named in its title, test-first. A subagent edits only the files listed and runs only its own test files; the orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` at the end of every wave. Tasks in the same wave run in parallel.

## Wave 0 (1 agent)

- [x] T0 [Haiku]: Dependencies and the fetch option type
  - Acceptance: `@mozilla/readability` ^0.6.0 and `highlight.js` ^11.12.0 are runtime dependencies; `FetchOptions` in `src/shared/types.ts` gains optional `expect?: 'feed' | 'page'` with a doc comment; nothing else changes.
  - Verify: `npm run typecheck`, `npm test`
  - Depends on: none
  - Files: `package.json`, `package-lock.json`, `src/shared/types.ts`

## Wave 1 (5 agents in parallel)

- [x] C1 [Sonnet]: New copy and error codes, all catalogs
  - Acceptance: `ERROR_CODES` gains `no-article`, `not-a-page` and `too-large`, each with a message; new strings exist for Copy code, Copied, the scrollable-code label and Try again; all 15 catalogs carry every new key, following the translation guide (typographic apostrophes, plain sentences). No existing key is removed.
  - Verify: `npx vitest run src/shared/errors.test.ts src/shared/i18n src/renderer/src/i18n.arch.test.ts src/renderer/src/lib/errorText.test.ts`
  - Depends on: T0
  - Files: `src/shared/errors.ts` (+ test), `src/shared/i18n/catalogs/*.json`, `src/renderer/src/lib/errorText.ts` (+ test) only if a code needs mapping there

- [x] H1 [Sonnet]: Language hints and the sanitiser
  - Acceptance: `readCodeHints` finds hints on the `pre`, its `code` child and its nearest wrapper (`language-x`, `lang-x`, `highlight-source-x`, `brush: x`, `data-lang`, `data-language`) and writes one normalised `data-lang` on the `pre`; `normaliseLanguage` resolves aliases (`js`, `ts`, `sh`, `c++`, `yml`) and returns null for unknown names. `sanitizeArticleHtml` keeps `data-lang` on `pre` only when it matches the contract's shape and drops it anywhere else; every existing sanitiser test still passes.
  - Verify: `npx vitest run src/renderer/src/lib/codeHints.test.ts src/renderer/src/lib/sanitize.test.ts`
  - Depends on: T0
  - Files: `src/renderer/src/lib/codeHints.ts` (+ test), `src/renderer/src/lib/sanitize.ts` (+ test)

- [x] H2 [Opus]: The highlighter
  - Acceptance: `decorateCodeBlocks` wraps every `pre` in the contract's block markup, with the language display name when `data-lang` is known and blank otherwise, and never touches inline `code`. `colourCodeBlocks` loads each needed grammar on demand, colours labelled blocks, guesses unlabelled ones against the common set and accepts a guess only above a threshold fixed by the fixtures (prose in a `pre` stays plain and unlabelled), fills in the label for an accepted guess, leaves blocks over 2,000 lines or 100,000 characters plain, caches by code text, can be aborted, and never runs one task longer than 50 ms on the 50-block fixture. Output is built from text content only: a hostile `pre` comes out inert and the only classes are Raven's and `hljs-*`.
  - Verify: `npx vitest run src/renderer/src/lib/highlight.test.ts`; `npx electron-vite build` succeeds with the lazy grammar chunks
  - Depends on: T0 (uses the `data-lang` contract, not H1's code)
  - Files: `src/renderer/src/lib/highlight.ts` (+ test), `src/renderer/src/lib/__fixtures__/code/*`

- [x] H3 [Sonnet]: Syntax tokens and the code strip styles
  - Acceptance: the five `--syntax-*` tokens exist with light and midnight values; `hljs-*` classes map onto them (comments and punctuation as ink steps; diff additions and deletions on the status green and red); the block box, strip, language name and Copy button are styled per the spec's design brief (strip inside the existing box, 12px Muted Ink label, 28px ghost button shown on hover and focus, no wrap, code always left-to-right, visible focus on the scrollable `pre`). A test reads the token values and asserts 4.5:1 on the code ground in both themes and that no token equals the accent or a status colour. DESIGN.md and `.impeccable/design.json` document the tokens and the strip.
  - Verify: `npx vitest run src/renderer/src/assets/syntaxTokens.test.ts`
  - Depends on: T0 (uses the markup contract, not H2's code)
  - Files: `src/renderer/src/assets/main.css`, `src/renderer/src/assets/syntaxTokens.test.ts`, `DESIGN.md`, `.impeccable/design.json`

- [x] F1 [Sonnet]: `setFullContent` through both backends
  - Acceptance: `LibraryBackend.setFullContent(id, html)` exists; the shared contract suite covers set-then-get, reading minutes recomputed, list queries still omitting the body, an unknown id as a no-op and a second save replacing the first, and passes for the SQLite repository and the in-memory backend; `libraryIpc.ts` validates the id and rejects a non-string or anything over 2 MB; `content_html` is never written by it.
  - Verify: `npm run test:db`; `npx vitest run src/main/libraryIpc.test.ts src/renderer/src/lib/libraryBackend.test.ts src/renderer/src/lib/backend.test.ts`
  - Depends on: T0
  - Files: `src/shared/types.ts`, `src/shared/backendContract.ts`, `src/main/libraryIpc.ts` (+ test), `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/db/articles.ts` and `repository.ts`, `src/renderer/src/lib/libraryBackend.ts`

Gate 1: the four gates green; orchestrator reads the H2 output against the H3 styles in `dev:web` once.

## Wave 2 (3 agents in parallel)

- [x] H5 [Sonnet]: Code blocks in the reading pane
  - Acceptance: the body pipeline is read hints → sanitise → decorate → bionic, in one tested function; `ArticleView.vue` colours blocks after each render and aborts on change; Copy puts the block's exact text on the clipboard, shows the check for about 1.5 s, announces "Copied" politely and uses the existing copy-failed toast on failure; the button works by keyboard; bionic reading leaves code unchanged; a click on Copy never triggers the link handler.
  - Verify: `npx vitest run src/renderer/src/lib/articleBody.test.ts src/renderer/src/components/reader/ArticleView.test.ts`
  - Depends on: C1, H1, H2, H3
  - Files: `src/renderer/src/lib/articleBody.ts` (+ test), `src/renderer/src/components/reader/ArticleView.vue` (+ test)

- [x] F2 [Sonnet]: Fetching a page instead of a feed
  - Acceptance: with `expect: 'page'` the fetcher sends an HTML-first `Accept` header; a body is decoded by the HTTP charset, else `<meta charset>` or `http-equiv` found in the first bytes, else UTF-8 (fixtures for `windows-1252` and `shift_jis`); the IPC handler passes `expect` through after validating it; the `dev:web` fetch route accepts it; feed fetching is unchanged.
  - Verify: `npx vitest run src/main/fetch.test.ts src/renderer/src/lib/backend.test.ts`
  - Depends on: F1 (shares `ipc.ts`)
  - Files: `src/main/fetch.ts` (+ test), `src/main/ipc.ts`, `src/renderer/src/lib/backend.ts` (+ test), `vite.web.config.ts`

- [x] F3 [Opus]: Extraction
  - Acceptance: `fetchFullArticle` fetches with `expect: 'page'` and no `allowPrivate`, parses with `DOMParser`, reads code hints, runs Readability, makes links, images and `srcset` absolute against the final address, sanitises, and returns the body. It returns `not-a-page` for non-HTML, `no-article` when Readability finds nothing or the text is under 200 characters or shorter than the feed's text, `too-large` over 2 MB or for a truncated fetch with no article, and passes fetch errors through unchanged. Page fixtures (blog, news page with heavy chrome, docs page with code, lazy images, relative links) extract to the expected text with navigation, adverts and comments gone; the hostile fixture yields no script, form, iframe, handler or inline style, and nothing in it runs. The first test records whether Readability keeps `data-lang`; if not, hints are re-attached by block order.
  - Verify: `npx vitest run src/renderer/src/lib/fullArticle.test.ts`
  - Depends on: C1 (error codes), H1 (hints); uses `FetchOptions.expect` from T0, with the fetcher injected so it doesn't wait for F2
  - Files: `src/renderer/src/lib/fullArticle.ts` (+ test), `src/renderer/src/lib/__fixtures__/pages/*`

Checkpoint A: the four gates; light and dark screenshots of a code-heavy article; one finish review against DESIGN.md with its fixes applied in one batch; human review of the `code-highlight` module.

## Wave 3 (1 agent, alongside Checkpoint A)

- [x] F4 [Opus]: The full-article store
  - Acceptance: `stores/fullArticle.ts` implements the contract. `request` moves an article to loading, saves a success through `library.setFullContent` and updates the open article, records the coded error on failure and saves nothing; a second request while loading is ignored; with interleaved requests for two articles each result reaches only its own article, including when the reader has moved on; when saving fails the text is still shown this session and the save notice fires. An article with saved full text reports `showingFull` true on open, and `toggle` flips it for the session with no fetch.
  - Verify: `npx vitest run src/renderer/src/stores/fullArticle.test.ts`
  - Depends on: F1, F3
  - Files: `src/renderer/src/stores/fullArticle.ts` (+ test), `src/renderer/src/stores/library.ts` only if it must expose the save

## Wave 4 (2 agents in parallel)

- [x] F5 [Sonnet]: Toolbar and article view
  - Acceptance: the Full article button is offered whenever the article has a web address and isn't a podcast or video item, shows idle, loading and on (`aria-pressed`) from the store, and no longer depends on the feed's status or text length; the old toasts and the fake delay are gone; `ArticleView.vue` shows full text when the store says so, keeps feed text and skeleton lines while loading, and on failure shows the inline notice with the article's own reason, Try again and Open in browser; the pane returns to the start of the body when the text swaps after the reader has scrolled; `ui.fullContent` is removed; the toolbar still fits itself at narrow widths.
  - Verify: `npx vitest run src/renderer/src/components/reader`
  - Depends on: F4, H5
  - Files: `src/renderer/src/components/reader/ReaderToolbar.vue` (+ tests), `ArticleView.vue` (+ test), `src/renderer/src/stores/ui.ts` (+ test)

- [x] F6 [Haiku]: Preview states
  - Acceptance: `dev/preview.ts` opens the reader with a full-article fetch loading, shown, or failed with a named error code, and its header comment lists the new parameters; development builds only.
  - Verify: `npm run dev:web` with each parameter; `npx vitest run` on the preview test if one exists
  - Depends on: F4
  - Files: `src/renderer/src/dev/preview.ts`

## Wave 5 (2 agents in parallel)

- [x] F7 [Haiku]: Remove dead copy (done inside F5, which had to remove the keys for the unused-key test to pass)
  - Acceptance: `reader.toast.alreadyFull`, `fullNotConnected`, `fullNotConnectedHint` and any other key F5 left unused are gone from all 15 catalogs; no remaining key is unreferenced.
  - Verify: `npx vitest run src/shared/i18n src/renderer/src/i18n.arch.test.ts`
  - Depends on: F5
  - Files: `src/shared/i18n/catalogs/*.json`

- [x] F8 [Haiku]: Product and architecture notes
  - Acceptance: PRODUCT.md's build status no longer lists full-article extraction as unwired and records the 2026-11-29 decisions; CLAUDE.md names `lib/fullArticle.ts`, `lib/highlight.ts`, `lib/codeHints.ts`, `stores/fullArticle.ts` and the body pipeline order; the spec's status line and the plan's Results section are left for the orchestrator.
  - Verify: `npm run lint` (prettier covers Markdown)
  - Depends on: F5
  - Files: `PRODUCT.md`, `CLAUDE.md`

Checkpoint B: the four gates and `npx electron-vite build`; screenshots of every full-article state in both themes; real-network smoke check in `npm run dev`; all twelve success criteria in the spec ticked; plan Results written and the spec marked implemented; human review of the `full-article` module.
