# Capability Map: AI features (bring your own key)

Status: approved 2026-12-02. First module spec: `spec/SPEC-ai-providers.md` (proposed).

Decided with the user on 2026-12-02:

- V1 features: **Article summary** and **Catch-up digest**.
- The digest is built **on demand** only, never on a schedule.
- Providers: **Google Gemini, Anthropic Claude, OpenRouter and OpenAI**. Each one's model list is fetched live with the reader's key, so every model the key can use appears without Raven hardcoding model names.

## What I found

- No AI code exists. PRODUCT.md already commits to "AI features are optional, run only on the reader's own API key, and are off by default", and lists "which AI features ship" as undecided.
- Keys have a ready home. `src/main/secrets.ts` encrypts with the OS keychain through `safeStorage` and refuses to save when encryption is unavailable. The renderer's bridge can only `set`, `has` and `delete` a secret, never read one back, so a key can't leak into renderer memory or logs. Sync accounts already use this.
- The fetcher (`src/main/fetch.ts`) does GET requests only, with a DNS guard and size caps. Provider calls need POST and a streamed response (server-sent events), so they need a small client of their own in main, limited to the four providers' fixed hosts.
- Full article is the pattern to copy. It is an on-demand action in the reader toolbar, has per-article state that survives the reader moving on (`stores/fullArticle.ts`), saves its result to the library without touching `contentHtml`, and reports failures in place with their real reason. A summary is the same shape.
- The reader toolbar already fits its width by measuring, in three tiers (`ReaderToolbar.vue`), so one more labelled action fits without breakpoints.
- Every string ships in 15 catalogs, errors cross the bridge as codes (`src/shared/errors.ts`), and UI copy is British English ("Summarise").

## Feature recommendations

Ranked by fit with Raven's job (clear a large backlog fast, then read one article calmly), cost to the reader's key, and risk.

| Feature                                        | Verdict      | Why                                                                                                                                                         |
| ---------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Article summary (on demand)                    | **V1**       | Lets the reader decide in seconds whether a long piece deserves the time. One request per press, cached, so reopening costs nothing.                        |
| Catch-up digest (on demand, per source)        | **V1**       | Tackles the backlog head on: 80 unread in a folder become one page grouped by topic, each point linking to its articles, then "mark these as read".         |
| Translate article                              | Deferred     | Useful for foreign-language feeds. Needs a product rule change ("articles are never translated" becomes "unless you ask").                                  |
| Scheduled daily digest                         | Deferred     | Calls the API on days the reader never opens Raven. Reuses the digest module and the refresh scheduler once the on-demand version has proved itself.        |
| Local models (Ollama, LM Studio)               | Deferred     | Very local-first: no key, nothing leaves the machine. Needs a scoped exception to the private-address guard. One extra adapter on the OpenAI-shaped client. |
| Podcast and YouTube summaries                  | Deferred     | Needs transcripts: speech-to-text for audio, and YouTube has no keyless transcript API. Only some providers accept audio or video input.                    |
| Ask about this article                         | Deferred     | A question box adds chrome to the reading pane, against "nothing competes with the article".                                                                |
| Summarise automatically on open                | Deferred     | Every long article opened becomes a paid call. On demand keeps the cost predictable for someone opening 200 articles a day.                                 |
| AI ranking, triage, filters, summaries in rows | Not proposed | Costs one call per incoming article (hundreds a day), and AI ranking fights the decided "one continuous newest-first list".                                 |
| Semantic search                                | Not proposed | Needs embeddings (Anthropic offers none) and a vector index. A large build for a reader whose FTS5 search already works.                                    |

## Modules

| Module id      | Responsibility                                                                                                                                                                                                                                                                                    | Depends on     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `ai-providers` | Settings › AI: the master switch (off by default), a key for each of the four providers saved in the keychain, a live model list, the active provider and model, Test connection. In main: one streamed text-generation call over four adapters, which can be cancelled and returns coded errors. | —              |
| `ai-summary`   | A Summarise action in the reader toolbar. The summary streams in above the article body, can be stopped, regenerated and copied, is saved with the article, and reports errors in place.                                                                                                          | `ai-providers` |
| `ai-digest`    | A Catch-up action for the open source (All, Today, Favourites, a folder or a feed). It builds a topic-grouped briefing of the newest unread items in the reading pane, cites articles by Raven's own ids, and can mark the covered articles as read.                                              | `ai-providers` |

Build order: `ai-providers` → `ai-summary` → `ai-digest`.

Why this split: the provider layer carries all of the risk that is specific to this work (keys, four APIs, streaming, errors, privacy) and ships nothing a reader can use on its own. That makes it a clean gate: once it is green, both features are thin. Summary comes before digest because it is smaller, exercises the whole pipe end to end on one article, and settles the output rendering the digest reuses. Summary and digest don't depend on each other, so they could swap order.

## Interface at the boundary

`ai-providers` hands the features one capability. Features never see a key, a provider's name or a provider's wire format.

```ts
// Main process. The features build their prompt from pure functions in src/shared/ai/.
interface AiService {
  /** Streams text from the active provider and model. Throws CodedError: 'ai-off', 'ai-no-key', 'ai-auth', 'ai-rate-limit', 'ai-too-long', 'ai-refused', 'timeout', … */
  generate(req: {
    system: string
    input: string
    maxOutputTokens: number
    signal: AbortSignal
  }): AsyncIterable<string>
}

// Renderer bridge (RavenApi.ai): jobs run in main, so the key and the article text stay there.
interface AiBridge {
  status(): Promise<{
    enabled: boolean
    provider: AiProvider | null
    model: string | null
    hasKey: Record<AiProvider, boolean>
  }>
  listModels(
    provider: AiProvider
  ): Promise<{ ok: true; models: AiModel[] } | { ok: false; error: CodedError }>
  test(provider: AiProvider): Promise<{ ok: true } | { ok: false; error: CodedError }>
  start(
    job: { kind: 'summary'; articleId: string } | { kind: 'digest'; source: SourceView }
  ): Promise<string> // job id
  cancel(jobId: string): Promise<void>
  onJob(
    listener: (event: {
      jobId: string
      type: 'delta' | 'done' | 'error'
      text?: string
      error?: CodedError
    }) => void
  ): () => void
}
```

The final shape is settled in the `ai-providers` spec. The map fixes only the direction of dependency: the features ask for a job by article id or source, main loads the text from the database and builds the prompt, and the renderer receives only output text.

## Assumptions I'm making

1. **Off means invisible.** While AI is off, or on with no working key, no AI control appears anywhere except Settings › AI. Following DESIGN.md, an action that makes no sense in the current state is hidden rather than disabled.
2. **One active provider and model** serve both features. The reader can save keys for several providers but uses one at a time. A separate model for each feature is deferred.
3. **All provider traffic goes from main**, to a fixed allowlist of the four providers' API hosts. Keys are saved as secrets named like `ai.anthropic`; the renderer never receives one.
4. **No provider SDKs** (decided 2026-12-02). Four thin adapters, one per provider, over one shared transport on the `undici` Raven already depends on: Anthropic Messages, Gemini `streamGenerateContent`, the OpenAI Responses API (OpenAI recommends it for new work), and OpenRouter's Chat Completions. This adds no dependencies; SDKs would have added three.
5. **Model lists are fetched live** and filtered to text-generation models. Gemini and OpenRouter say which models generate text; OpenAI's list doesn't, so its filter drops known non-chat families (embeddings, audio, image, moderation) and Test connection confirms the chosen model.
6. **The output language is the interface language** by default, with "the article's own language" as the alternative in Settings › AI.
7. **Article text is untrusted input.** It goes to the model as quoted data under a fixed system prompt, and the model gets no tools. The output is rendered as sanitised text with a minimal Markdown subset (paragraphs, lists, bold), never as raw HTML. The digest cites items by number, and Raven maps each number to its own article, so the model never supplies a URL.
8. **Sending text is disclosed once and plainly** in Settings › AI before the switch is turned on: the article text goes to the chosen provider under the reader's own key and terms, and nothing passes through Raven.
9. **The proxy setting isn't used yet**, as with every other fetch today, and the Settings notice says so.
10. **Saving needs schema changes**: a migration for saved summaries (text, model, language, time), and one for the latest digest of each source. Each goes in its module spec.
11. **Cost display is deferred.** V1 shows which model wrote each output and how many articles a digest covers, not tokens or prices.

## Design brief (impeccable shape)

Established world: **The Quiet Standard** (DESIGN.md). Settings › AI is in Operate mode; summary and digest are in Read mode inside the reading pane. Nothing here introduces a new visual language.

**Job and audience.** A heavy reader with hundreds of unread items, at a desktop, in short sessions. They want two things: "is this long article worth my time?" (summary) and "what happened in this folder since I last looked?" (digest).

**Outcome and proof.** The reader can tell where every summary or digest point came from. A summary names its model and whether it read the feed text or the full article. Each digest point carries chips for its source articles, and any item the digest left out is still listed. Nothing is hidden, and nothing claims more than it did.

**Surfaces.**

- **Settings › AI** (a new seventh navigation item). A plain-language disclosure of what is sent where, then the master switch. Under it, four provider option cards in the Accounts card pattern. The chosen provider's key goes in a password field and is saved to the keychain; afterwards it is shown only as "Saved in your keychain", with Replace and Remove. A model picker comes next. It is a searchable select, because OpenRouter lists hundreds of models, and it shows each model's context size where the provider gives one. Then Test connection and the output language. The section header carries the existing connection notice (proxy not used).
- **Reader: Summarise.** A labelled ghost action, placed right after Full article because both change what the body shows. It joins the toolbar's measured tiers: it loses its word in tier 2 and moves into More in tier 3. It is offered only when the item has enough text, so not for a bare podcast or video. Pressing it opens a summary block between the byline and the body. The block's label line reads "Summary · {model} · from full article" in 12px Muted Ink; under it the TL;DR, then three to five key points on the reading scale. While text streams in the block offers Stop; when done, Copy and Regenerate. Once saved, the summary is there with no request. Pressing the action again hides it for the session, as a pressed toggle like Full article.
- **List header and reading pane: Catch up.** An icon button with a tooltip and an accessible name ("Catch up on 48 unread"), beside Mark all as read, because both act on this source's unread items. The reader's empty state ("Pick an article to start reading") adds an outline "Catch up on 48 unread" while AI is on. The digest opens in the reading pane on the same 68ch column as an article. Its headline is "Catch-up: {source}", followed by a meta line ("48 articles · {model} · {time}"). Topics are set as body h2, and each point is followed by quiet chips of feed icon and short title that open the article; a "Back to catch-up" link returns. The digest ends with "Not covered" (titles of items it didn't mention) and an outline "Mark these 48 as read" that touches exactly the articles listed, with undo through the existing toast.

**States.**

- Loading: streaming text plus a short "Reading 48 articles…" line, never a spinner on its own.
- Stopped: the partial result is kept and labelled as stopped.
- Errors, each reported in the full-article error voice in a hairline box: no key, key rejected, rate-limited, input too long (trimmed automatically first, then reported), provider refused, network or timeout. Each gives its real reason and one recovery action, "Try again" or "Open AI settings".
- Empty: no unread in the source, so no Catch up action.
- Over the cap: a digest covers the newest 100 unread items, and the meta line says so ("Covers the newest 100 of 312 unread").

**Ranges.** A summary's input runs from about 200 characters to a 2 MB full article, which is trimmed to the model's budget. A digest covers 1 to 100 items, each sent as title, feed, date and the opening of its text.

**Anti-goals.** No sparkle animation, gradient or purple "AI glow". No AI-branded colour: output uses the existing neutral tokens, and the One Blue Rule holds, so chips aren't blue. No chat bubbles or avatar. No AI control is visible while AI is off. No copy that claims accuracy ("Here's what you need to know").

**Constraints.** All 15 catalogs and logical utilities. Model output carries `dir="auto"` and the output language's `lang`. Tabular numerals in counts. Reduced motion removes the streaming caret. Toolbar and list-header actions keep their accessible names in every tier.

**Names (decided 2026-12-02):** "AI" in Settings, "Summarise" in the toolbar, "Catch up" in the list header. The Settings icon is the builder's choice within these anti-goals.

## Decisions at approval (2026-12-02)

1. **Split and order:** `ai-providers` → `ai-summary` → `ai-digest`, as above.
2. **Reopening a summarised article:** the saved summary shows automatically above the body; pressing Summarise hides it for the session.
3. **Saving digests:** the latest digest for each source is kept until it is rebuilt, so reopening costs nothing (one small table, specified in `ai-digest`).
4. **No SDKs:** four hand-written adapters on one transport (ports and adapters, one strategy per provider).
5. **Names:** kept as proposed.
