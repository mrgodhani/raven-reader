# Plan: Full-article view and code highlighting

Spec: `SPEC-full-article.md` (approved 2026-11-29). Task list: `tasks/todo-full-article.md`.

## How this plan is run

The main session is the orchestrator. It does not write feature code. It briefs one subagent per task, runs the tasks of a wave in parallel, and gates each wave itself.

**Model per task** (set with the Agent tool's `model`):

| Tier   | Used for                                                      | Tasks                                               |
| ------ | ------------------------------------------------------------- | --------------------------------------------------- |
| Opus   | Very complex: open-ended design, untrusted input, concurrency | H2 highlighter, F3 extraction, F4 fetch-state store |
| Sonnet | Regular work that follows a pattern already in the codebase   | H1, H3, H5, C1, F1, F2, F5                          |
| Haiku  | Very simple and mechanical                                    | T0, F6, F7, F8                                      |

**Rules that make parallel work safe:**

1. Tasks in the same wave touch disjoint files (see the file column in the task list). A subagent may edit only the files its task names. If it needs another file, it stops and reports.
2. Shared shapes are fixed in "Contracts" below before anyone starts, so parallel tasks agree without talking.
3. All subagents work in the one working tree. While a wave runs, a subagent runs only its own test files (`npx vitest run <file>`), because the full suite and typecheck can see another agent's half-finished work.
4. At the end of each wave the orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`, and fixes or re-briefs before the next wave starts. A wave is not done until all four are green.
5. Every brief carries: the spec items it implements, the relevant contracts, the files it may touch, "write the failing test first", and its verify command. Subagents do not commit; commits and PRs happen only when the user asks.
6. Fallback: if two agents in one tree get in each other's way, rerun that wave with `isolation: "worktree"` and merge by hand.

**Branches:** two short-lived branches off `main`, squash-merged, one per module: `code-highlight` (T0, C1, H1–H5), then `full-article` (F1–F8). F1 has no dependency on highlighting and runs in wave 1 to save time; its changes are kept out of the first PR by committing by path.

## What the code showed (affects the order)

- **Error codes are a closed list** (`src/shared/errors.ts`), each with a message in every catalog. The three new failure reasons (no article text, not a web page, too large) are new codes, so the codes and their strings land together, before extraction (C1 before F3).
- **`types.ts` and `ipc.ts` are touched by both `setFullContent` (F1) and the fetch page mode (F2).** They run in different waves. T0 adds the optional `FetchOptions.expect` field up front so F3 can be written against it in parallel with F2.
- **The article body is rendered with `v-html` from a computed string.** Vue rewrites the DOM whenever that string changes (toggling bionic, switching feed text and full text). So highlighting is two stages: a synchronous string stage that adds the block strip, and a DOM stage that colours blocks after each render, cached by code text so a re-render is instant.
- **The sanitiser forbids `class` and `button`.** The strip and Copy button are therefore added _after_ sanitising, by Raven's own code, and the click is handled by the body's existing delegated click handler.
- **Readability strips classes.** Language hints are read into `data-lang` before extraction. Whether Readability keeps that attribute is the spec's first open question; F3's first test answers it.
- **Search doesn't index `full_content_html`** and the column already exists, so there is no migration and the 50,000-article gates are untouched.
- **Adding a library method** means the interface, `libraryIpc.ts`, preload, `ipc.ts`, the SQLite repository, the in-memory backend and the contract suite (CLAUDE.md). That is seven files for F1, over the usual five, but it is one indivisible, mechanical change: splitting it would leave typecheck red between tasks.
- **`ArticleView.vue` is edited by both modules** (H5 and F5), which is why the UI tasks are in different waves.

## Contracts (fixed before wave 1)

```ts
// Language hint, carried through the sanitiser on <pre>. Value is a highlight.js language name.
// data-lang="typescript"   must match /^[a-z0-9+#._-]{1,32}$/

// lib/codeHints.ts (H1)
export function readCodeHints(root: ParentNode): void // writes data-lang on each <pre>, in place
export function normaliseLanguage(hint: string): string | null // alias → highlight.js name, or null

// lib/highlight.ts (H2)
export function decorateCodeBlocks(html: string, labels: { copy: string }): string // string stage
export function colourCodeBlocks(root: HTMLElement, signal?: AbortSignal): Promise<void> // DOM stage

// Block markup produced by decorateCodeBlocks, styled by H3:
// <div class="code-block" dir="ltr">
//   <div class="code-strip"><span class="code-lang">TypeScript</span>
//     <button type="button" class="code-copy" data-copy aria-label="…">…</button></div>
//   <pre tabindex="0"><code>…hljs-* spans…</code></pre>
// </div>

// CSS custom properties (H3), light and dark:
// --syntax-keyword --syntax-string --syntax-number --syntax-title --syntax-comment

// shared/types.ts
interface LibraryBackend {
  setFullContent(id: string, html: string): Promise<void>
} // F1
interface FetchOptions {
  expect?: 'feed' | 'page'
} // T0, used by F2

// shared/errors.ts (C1): new codes 'no-article' | 'not-a-page' | 'too-large'

// lib/fullArticle.ts (F3)
export type FullArticleResult = { ok: true; html: string } | { ok: false; error: CodedError }
export function fetchFullArticle(
  article: Pick<Article, 'url' | 'contentHtml'>,
  deps?: { fetchText: typeof fetchText }
): Promise<FullArticleResult>

// stores/fullArticle.ts (F4)
// stateFor(id): 'idle' | 'loading' | 'error'; errorFor(id): CodedError | undefined
// showingFull(article): boolean; request(article): Promise<void>; toggle(article): void
```

## Dependency graph

```
T0 deps + FetchOptions.expect
 ├── C1 copy + error codes ───────────────┐
 ├── H1 hints + sanitiser ──┬── H5 body pipeline + copy button ── PR 1 (code-highlight)
 ├── H2 highlighter ────────┤
 ├── H3 tokens + strip CSS ─┘
 └── F1 setFullContent ──┬── F2 fetch page mode ──┐
                         │   F3 extraction (needs H1, C1) ──┐
                         └──────────────────────────── F4 store ──┬── F5 toolbar + view
                                                                  └── F6 preview states
                                                     F5 ── F7 remove dead copy, F8 docs ── PR 2 (full-article)
```

## Waves and checkpoints

| Wave | Runs in parallel   | Agents                                             |
| ---- | ------------------ | -------------------------------------------------- |
| 0    | T0                 | 1 (Haiku)                                          |
| 1    | C1, H1, H2, H3, F1 | 5 (4 Sonnet, 1 Opus)                               |
| 2    | H5, F2, F3         | 3 (2 Sonnet, 1 Opus)                               |
| 3    | F4                 | 1 (Opus), while the orchestrator runs Checkpoint A |
| 4    | F5, F6             | 2 (Sonnet, Haiku)                                  |
| 5    | F7, F8             | 2 (Haiku)                                          |

**Checkpoint A, after wave 2 (code highlighting is complete):** the four gates green; a code-heavy article screenshotted in light and dark through `dev:web`; one `impeccable-finish-reviewer` pass against DESIGN.md, its material fixes applied in one batch. Human review; first PR if the user asks for it.

**Checkpoint B, after wave 5 (everything):** the four gates plus `npx electron-vite build`; each full-article state screenshotted through the preview parameters; a real-network smoke check on a handful of public articles in `npm run dev` (blog, news site, docs page with code, a JavaScript-only page that should fail cleanly), results recorded below; every success criterion in the spec ticked. Human review.

## Risks

| Risk                                                             | Impact | Mitigation                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A fetched page is hostile HTML                                   | High   | Parsed with `DOMParser` only (inert), sanitised before storing and before rendering; F3 has a fixture with scripts, handlers, forms and iframes and asserts none survive or run. Opus task. |
| Readability drops `data-lang`                                    | Med    | F3's first test. Fallback already in the spec: re-attach hints by block order.                                                                                                              |
| Language guessing colours prose, or is slow                      | Med    | H2 sets the threshold from a fixture set that includes prose in `pre`; guessing is limited to the common set; work is sliced so no task exceeds 50 ms (criterion 9).                        |
| Vite emits about 190 grammar chunks                              | Low    | Expected and local (no network cost). H2 checks `npx electron-vite build` output and the `dev:web` build.                                                                                   |
| Two agents need the same file                                    | Med    | Disjoint file lists per wave; an agent that needs another file stops and reports; worktree fallback.                                                                                        |
| The i18n architecture test rejects strings no component uses yet | Low    | If it does, C1 lands only the code-block strings and error codes, and the remaining full-article strings move into F5.                                                                      |
| A late result lands on the wrong article                         | High   | F4 keys all state by article id and is tested with interleaved requests. Opus task.                                                                                                         |
| Sites refuse Raven's user agent                                  | Low    | Reported as the HTTP error it is, with Open in browser. No impersonation (spec boundary).                                                                                                   |
| Syntax hues drift into the accent blue or status colours         | Med    | H3 asserts contrast and distinctness in a test; the finish review at Checkpoint A looks at both themes.                                                                                     |

## Out of scope

As in the spec: per-feed auto-fetch, fetching again, full text in search, multi-page articles, JavaScript-only and login pages, per-site rules, the proxy, sync accounts, line numbers, a wrap toggle, code themes, guessing among all languages.

## Results

Run 2026-11-30. Every task landed as its own branch off the latest `main`, with its own PR, squash-merged once CI was green. Order: T0 (#34); C1, H1, H2, H3, F1 (#35 to #39); F2, F3, H5 (#40, #41, #43); F4 (#44); F5, F6 (#45, #46); F8 (#47). F7 was done inside F5. After the last merge the four gates and `npx electron-vite build` were green on `main` (78 files, 1434 tests, 115 database tests).

**What changed from the plan**

- **One PR per task, not two modules.** The plan's two `code-highlight` and `full-article` PRs became one PR per task, because each task had to branch from a `main` that already held its dependencies.
- **C1 landed only the error codes.** `catalogs.test.ts` rejects keys nothing uses, so the four UI strings moved to H5 (Copy code, Copied, scrollable label) and F5 (Try again).
- **F5 did F7's work.** The same unused-key test forced F5 to remove the old toast keys.
- **F6 needed a store method.** The store had no way to seed a state, so F6 added a development-only `seedPreview`.
- **F4 added `fullHtmlFor`**, so text whose save failed still shows this session.
- **Readability keeps `data-lang`** (0.6.0), so the re-attach fallback was not built. A test fails if an upgrade drops it.
- **F3 returns two extra codes**, `not-web-address` and `check-failed`.

**Known gaps**

- **Criterion 6:** language guessing accepts a guess at 3.2 relevance per 100 characters (raw 8 or more). Elixir scores as Ruby, so an unlabelled Elixir block is coloured and labelled "Ruby". `vbnet`, `c` and `plaintext` are left out of guessing.
- **Wikipedia code blocks** carry no language hint Raven reads, so they are not coloured.
- **Criteria 1 and 2** (a real excerpt-only feed, quit and relaunch offline) were not run in the Electron app. A smoke check through `dev:web` and its fetch route gave: example.com `no-article`; Wikipedia extracted (3 blocks, none labelled); MDN extracted (13 blocks, labelled JavaScript); the Rust blog index extracted; BBC News `http` 403. No script, iframe, form or inline style in any output. A JavaScript-only page was not tried.
- **Translations** of the new strings are drafts in all 14 other languages.
- **The code-copy failure toast** reuses "Couldn't copy the link".

**Review.** One finish review against DESIGN.md and the spec, from source only (no screenshots from the reviewer; the orchestrator's own screenshots in light and dark covered the loading, shown and error states and a labelled block). Five fixes (diff colour contrast, a design-doc contradiction about status colours, tab stops on short code blocks, an overflow-menu state, focus after Try again) went into one PR.
