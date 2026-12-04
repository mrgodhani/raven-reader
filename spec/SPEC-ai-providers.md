# Spec: AI providers (bring your own key) — V1

Status: implemented 2026-12-04; the real-key smoke check is still open for all four providers (see the plan's Results). Approved 2026-12-02. Plan: `tasks/plan-ai-providers.md`; tasks: `tasks/todo-ai-providers.md`.

Module id: `ai-providers` (see `spec/capability-map-ai.md`, approved 2026-12-02). This is the first of three modules; `ai-summary` and `ai-digest` build on it and are out of scope here. Commands, code style and conventions are inherited from `CLAUDE.md` unless stated.

## Objective

A reader can turn AI on, save a key for any of the four providers (Google Gemini, Anthropic Claude, OpenAI, OpenRouter), pick any text model that key can use from a live list, and test the connection. Raven gains one guarded main-process capability: stream text from the active model, cancellable, with coded errors. The two features will use it.

This module ships no reading feature. It is done when every success criterion below passes under `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`, and the manual smoke check has been run with a real key for each provider.

User stories:

1. As a reader, before I turn AI on I can read in plain words what will be sent, where, and under whose terms.
2. As a reader, I can paste a key once. Raven checks it, encrypts it in my system keychain and never shows it again. I can replace or remove it.
3. As a reader, I can pick any text model my key can use, searching a list that comes from the provider today, not from Raven's release.
4. As a reader, I can check that it works before I rely on it.
5. As a reader who never turns AI on, nothing in Raven changes and nothing is sent anywhere.

## Behaviour

### Settings › AI

1. **A new Settings section, "AI"**, sits between Appearance and Proxy in the Settings navigation (seven items). Escape and Back to reading work as in every section.
2. **Header.** The page title "AI" and the description "Summaries and catch-ups, written by a model you choose, using your own key." Below them sits the existing connection notice, saying AI requests go straight to the provider without the proxy settings (the proxy isn't wired yet).
3. **The switch: Use AI features**, off by default. Its description is the disclosure, and it is visible before the switch is turned on:
   - What is sent: the titles and text of the articles you summarise or catch up on.
   - Where it goes: straight to the provider you choose, using your key and under that provider's terms. Nothing passes through Raven.
   - When: only when you press Summarise or Catch up, or test the connection.
   - A caveat: some providers' free tiers may use what you send to improve their models, so check your provider's terms.
4. **While the switch is off,** the groups below it are hidden, any running AI job is cancelled, and no AI control appears anywhere in the app. Saved keys and choices are kept, so turning it back on restores them.
5. **Provider.** Four option cards in the Accounts card pattern, as a radio group, in this order: Claude (Anthropic), Gemini (Google), OpenAI, OpenRouter. Each card shows the name, a 12px muted blurb, and the neutral "Key saved" pill when a key exists for that provider. Provider names are product names: Latin script, never translated. Choosing a card makes it the active provider. Raven uses one provider at a time.
6. **API key for the chosen provider.**
   - **No key saved:** a 36px password field (`dir="ltr"`, no autocomplete, no spellcheck), a primary "Save key" and a muted link "Get a key from {provider}", which opens the provider's key page in the browser.
   - **Saving** checks the key with the provider first, by listing models. The button reads "Checking…" and the field is read-only. The key is saved only when the provider accepts it.
   - **Rejected key:** a red field error ("{provider} didn't accept this key."). Nothing is saved.
   - **Provider unreachable, timeout or rate limit:** the coded reason and Try again. Nothing is saved.
   - **Keychain unavailable:** the key is refused with the reason ("Your system keychain isn't available, so Raven can't store the key safely."). It is never saved in plain text.
   - **Saved:** the field gives way to "Saved in your system keychain", an outline "Replace key…" and a muted ghost "Remove key…". Raven never shows the key, not even partly.
   - **Remove key…** opens a destructive confirmation: "The key is deleted from your keychain on this computer. It still works at {provider} until you revoke it there." If that provider is active, AI becomes not ready, but the switch stays on.
7. **Model.** Shown once the chosen provider has a key.
   - A searchable select (shadcn-vue Combobox on reka-ui), 36px, at most 520px wide.
   - Each option shows the model's display name at 14px and its id at 12px Muted Ink (`dir="ltr"`). The context size ("200K context", tabular) is at the end when the provider gives it.
   - Options keep the provider's order, newest first where the provider says.
   - A neutral **Suggested** pill marks the suggested model (behaviour 15), which is preselected if nothing has been chosen for this provider yet.
   - **Loading:** the trigger reads "Loading models…".
   - **Failed:** a coded reason and Try again.
   - **Empty:** "This key has no text models available."
   - A ghost icon "Refresh list" fetches the list again.
   - The choice is saved per provider, so switching back to a provider restores its model.
   - If a saved model is no longer in the list, the trigger says "{model} isn't available any more" and AI is not ready until another model is chosen.
8. **Test connection.** An outline button, shown once a model is chosen. It sends one tiny request to the chosen model. It reads "Testing…" while waiting. Success is a 13px Ink line with a check icon in Ink: "{model} answered in 1.2 s". Failure is the coded reason in the full-article error voice, with an amber alert icon. The test succeeds when the stream completes without an error, even if the model wrote no text (reasoning models may spend a tiny budget on thinking).
9. **Language of AI writing.** A 36px select, at most 320px wide, with two options: "Your interface language ({endonym})" (the default) and "Each article's own language". It is saved here for the summary and digest modules to use.
10. **Ready** means: the switch is on, the active provider has a saved key, and a model is chosen that the last list included. The features (later modules) show their controls only while AI is ready. The main process reports readiness through `ai.status()`, and the renderer's AI store derives `ready` from it.
11. **`dev:web`** can't store secrets, so Settings › AI shows only a notice: "AI needs the desktop app, because keys are kept in your system keychain." No other AI control appears, and the features' component tests use a fake bridge.

### The generation capability (main process)

12. **Ports and adapters.** One port, `AiService.generate`, streams text from the active provider and model. Behind it sit four adapters, one strategy per provider, each with pure functions:
    - build the models request and parse the list;
    - build the generation request;
    - turn one server-sent event into text deltas, an end, or an error;
    - map an error response to a `CodedError`.

    They share one transport. Adapters never touch the network or the keychain, so they are tested against fixtures. The service reads the key from the secret store at call time and never caches it.

13. **Transport.** It uses `undici`, already a dependency.
    - HTTPS only, to an exact allowlist of four hosts: `api.anthropic.com`, `generativelanguage.googleapis.com`, `api.openai.com`, `openrouter.ai`. The connection uses the existing `guardedLookup`, with no private-address exception.
    - Redirects are refused, not followed.
    - Limits: 10 s to connect, 60 s to the first event, 60 s between events, 5 minutes in total, and 512 KB of response text, above which the result is cut with `too-large`.
    - An `AbortSignal` stops the request at once and closes the connection.
    - Keys travel only in request headers, never in a URL. Gemini's key goes in `x-goog-api-key`, not `?key=`.
    - No request headers or keys ever appear in a thrown error, a log line or an IPC message.

14. **Wire formats** (summarised from each provider's docs on 2026-12-02; the plan re-verifies each against the official reference before coding):

    | Provider   | Models                                                                                                                                                                                                               | Generate (streamed)                                                                                                                              | Text and end                                                                                                                                                                 |
    | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | Anthropic  | `GET /v1/models` (`x-api-key`, `anthropic-version`), cursor-paged, newest first. Deprecated models are hidden.                                                                                                       | `POST /v1/messages` with `system`, one user message, `max_tokens`, `stream: true`                                                                | `content_block_delta` / `text_delta`. `message_delta.stop_reason`: `refusal` → `ai-refused`, `max_tokens` → truncated. An in-stream `error` event is mapped.                 |
    | Gemini     | `GET /v1beta/models?pageSize=1000`, token-paged. Keeps models whose `supportedGenerationMethods` include `generateContent`, minus embedding, image, audio and live families. `inputTokenLimit` is the context size.  | `POST /v1beta/{model}:streamGenerateContent?alt=sse` with `systemInstruction`, `contents`, `generationConfig.maxOutputTokens`                    | `candidates[0].content.parts[].text`. A `finishReason` of `SAFETY`, `PROHIBITED_CONTENT` or `BLOCKLIST`, or a `promptFeedback.blockReason`, → `ai-refused`.                  |
    | OpenAI     | `GET /v1/models`, which gives no capability flags. Drops embedding, moderation, audio, speech, transcription, realtime, image and search families. Sorted by `created`, newest first.                                | `POST /v1/responses` with `instructions`, `input`, `max_output_tokens`, `stream: true`, **`store: false`** (so OpenAI doesn't keep the response) | `response.output_text.delta`, ending at `response.completed`. `response.incomplete` gives truncated or `ai-refused` by its reason. `response.failed` and `error` are mapped. |
    | OpenRouter | `GET /api/v1/models/user` with the key, which respects the reader's own OpenRouter provider and privacy settings; text output only. `context_length` is the context size. The key is checked with `GET /api/v1/key`. | `POST /api/v1/chat/completions` with system and user messages, `max_tokens`, `stream: true`                                                      | `choices[0].delta.content`. Comment lines (`: OPENROUTER PROCESSING`) are ignored, `data: [DONE]` ends the stream, and a mid-stream `error` object is mapped.                |

15. **Suggested model.** A pure function picks, from the live list, the newest model in the provider's fast, low-cost family: Haiku for Anthropic, Flash (not Lite, image or audio variants) for Gemini, `mini` (not audio, realtime or search variants) for OpenAI, and the same families under their vendor prefixes for OpenRouter. If none matches, nothing is suggested and the reader picks. Family patterns are the only model knowledge in Raven's code. Model ids never are.
16. **No reasoning or "thinking" parameters** are sent in V1: each model runs at its provider's default. Output limits are set generously by each feature. A stream that finishes with no text is `ai-empty`, whose message suggests a non-reasoning model.
17. **Cancellation and partial output.** Aborting stops the stream within the current event. Text already delivered stays with the caller. Stopping is never reported as an error.
18. **Jobs bridge.** Jobs run in main; the renderer starts and cancels them and receives events.
    - `ai.start(job)` returns a job id. Events are `delta` with text, `done`, or `error` with a `CodedError`, and arrive through `ai.onJob`. `ai.cancel(id)` stops a job.
    - At most two jobs run at once, and later ones queue. Starting a job for a target that already has one running joins it instead of starting another.
    - Job kinds are registered by feature modules (`summary`, `digest`), each with its own argument validator. This module ships the runner and its registry, tested with a fake kind.
    - Turning AI off, or removing the active key, cancels every job.
19. **IPC validates everything.**
    - The `ai:*` handlers live in `src/main/ai/ipc.ts`, with no Electron imports in the logic, so they are tested in plain Node, like `libraryIpc.ts`.
    - Each handler checks every argument and rebuilds it from known fields. A provider must be one of the four. A key is a trimmed string of 8 to 1,024 characters with no whitespace or control characters. A job's arguments go through its kind's validator.
    - The generic `secrets:set` and `secrets:delete` handlers refuse names in the `ai.` namespace, so an AI key can only be written through the checked path.

### Errors

20. New codes in `src/shared/errors.ts`, each with a message in all 15 catalogs:

    | Code                   | When                                                                                                           |
    | ---------------------- | -------------------------------------------------------------------------------------------------------------- |
    | `ai-off`               | A job was asked for while AI is off                                                                            |
    | `ai-no-key`            | The active provider has no saved key                                                                           |
    | `ai-auth`              | The provider rejected the key (401, 403, Gemini's `API_KEY_INVALID`)                                           |
    | `ai-quota`             | Out of credit or over a spending limit (OpenRouter 402, OpenAI `insufficient_quota`, Anthropic billing errors) |
    | `ai-rate-limit`        | Too many requests (429 that isn't quota)                                                                       |
    | `ai-overloaded`        | The provider is busy (Anthropic 529, 503)                                                                      |
    | `ai-too-long`          | The input is longer than the model accepts                                                                     |
    | `ai-refused`           | The provider or model declined the request or blocked the answer                                               |
    | `ai-model-unavailable` | The model doesn't exist or this key can't use it (404)                                                         |
    | `ai-empty`             | The model finished without writing any text                                                                    |
    | `keychain-unavailable` | The OS keychain can't encrypt, so the key wasn't saved                                                         |

    Existing codes cover the rest: `timeout`, `network`, `too-large`, `needs-desktop` and `http` with a status for anything unmapped. The provider's own error message is never shown or stored. Only the code is.

### Settings and persistence

21. `Settings.ai: AiPrefs`, with its default in `stores/defaults.ts`, so `mergeWithDefaults` fills it in for existing profiles:

    ```ts
    export type AiProvider = 'anthropic' | 'gemini' | 'openai' | 'openrouter'

    export interface AiPrefs {
      enabled: boolean // default false
      provider: AiProvider | null // default null
      /** The model chosen for each provider, so switching back restores it. */
      models: Partial<Record<AiProvider, string>> // default {}
      outputLanguage: 'interface' | 'article' // default 'interface'
    }
    ```

    The settings store's `sanitize` repairs bad saved values: it resets an unknown provider to `null` and drops non-string or over-long model ids. Keys are secrets named `ai.anthropic`, `ai.gemini`, `ai.openai` and `ai.openrouter`. They never go in `settings.json`, and whether one exists is asked of the keychain (`ai.status().hasKey`), not stored as a flag.

22. **The main process learns the preferences** the way it learns the refresh schedule:
    - `repairAiPrefs` reads them from `settings.json` at startup.
    - The renderer pushes them through `ai.setPrefs` on load and on every change.
    - Main validates what it receives.

23. **No schema change** in this module. Summaries and digests get their tables in their own specs.

## Commands

```
Dev:        npm run dev
Test:       npm test
DB tests:   npm run test:db
One file:   npx vitest run src/main/ai/adapters/anthropic.test.ts
Typecheck:  npm run typecheck
Lint:       npm run lint
```

## Project Structure

```
src/shared/ai/types.ts        → AiProvider, AiPrefs, AiModel, AiStatus, AiJob, AiJobEvent
src/shared/ai/models.ts       → text-model filters, sorting, suggestModel (pure)
src/main/ai/sse.ts            → server-sent-event parser (chunk boundaries, CRLF, comments, [DONE])
src/main/ai/transport.ts      → allowlisted undici GET-JSON and POST-stream, limits, abort
src/main/ai/adapters/         → anthropic.ts, gemini.ts, openai.ts, openrouter.ts, index.ts (registry)
src/main/ai/adapters/__fixtures__/ → model lists, streams and error bodies per provider, no real keys
src/main/ai/service.ts        → createAiService: prefs + key + adapter + transport → generate, listModels, test
src/main/ai/jobs.ts           → createAiJobs: registry, queue (2 at once), join, cancel, events
src/main/ai/prefs.ts          → repairAiPrefs (startup read + validation of setPrefs)
src/main/ai/ipc.ts            → ai:* handlers with argument validation (no Electron imports in the logic)
src/main/ipc.ts, src/main/index.ts → wiring; secrets:* refuse the ai. namespace
src/preload/index.ts          → RavenApi.ai
src/shared/types.ts           → Settings.ai, RavenApi.ai
src/shared/errors.ts          → new codes
src/renderer/src/lib/backend.ts → ai bridge; dev:web stub reporting needs-desktop
src/renderer/src/stores/ai.ts → status, ready, model lists per provider, saveKey/removeKey/test
src/renderer/src/stores/{defaults,settings,ui}.ts → default, sanitize, SettingsSection 'ai'
src/renderer/src/components/settings/AiSettings.vue, AiModelPicker.vue, SettingsPage.vue
src/shared/i18n/catalogs/*.json → every new string, all 15
DESIGN.md                     → Settings Navigation (seven items), new "AI (Settings)" component entry
PRODUCT.md, CLAUDE.md         → build status; a short AI section in CLAUDE.md's Architecture
```

## Code Style

Follows `CLAUDE.md`. Factories take their dependencies, as `createRunner` and `createRefreshService` do, so tests inject fakes and need no network or keychain.

```ts
// One strategy per provider. Pure: no network, no keychain, so each is tested on fixtures.
export interface ProviderAdapter {
  readonly id: AiProvider
  /** The only host this adapter may reach; the transport enforces it. */
  readonly host: string
  modelsRequest(key: string, page?: string): HttpRequest
  parseModels(json: unknown): { models: AiModel[]; nextPage?: string }
  generateRequest(key: string, model: string, req: GenerateRequest): HttpRequest
  /** One server-sent event in; text, the end, or a coded error out. */
  parseEvent(event: SseEvent): StreamStep
  mapError(status: number, body: unknown): CodedError
}

export function createAiService(deps: {
  adapters: Record<AiProvider, ProviderAdapter>
  transport: Transport
  secrets: Pick<SecretStore, 'get' | 'set' | 'has' | 'delete'>
  prefs: () => AiPrefs
}): AiService
```

## Testing Strategy

Test-first with Vitest, as the project mandates. Network tests use `undici`'s own `MockAgent` (no new dependency). Main-process tests start with `// @vitest-environment node`.

- **SSE parser:** events split across chunks at every byte position, CRLF and LF, comment lines, multi-line `data`, `[DONE]`, a stream that ends mid-event.
- **Adapters, one file each:**
  - Requests: the URL, method, headers (the key in its header and never in the URL) and body for models and generate.
  - Model lists: parsed and filtered, with each fixture holding non-text models that must be dropped and a deprecated model where the provider marks one. Paging is followed.
  - Streams: every text-delta shape, the end, a truncated end, a refusal, and an in-stream error.
  - Errors: the full mapping table for 400, 401, 402, 403, 404, 413, 429 (quota and rate limit), 500, 503, 529, and an unparseable body.
- **Transport:**
  - Refuses: any host off the allowlist, `http:`, and a 3xx response.
  - Limits: each time limit (fake timers), and the 512 KB cut.
  - Abort: stops reading and closes the connection.
  - The key appears in no error, either in its message or its serialised form.
- **Service:** `ai-off` and `ai-no-key`. It uses the active provider and that provider's model, and reads the key at call time. `test` succeeds on a completed stream with empty text and reports the elapsed time. Saving a key happens only after a successful list.
- **Jobs:** two at once and the rest queued; joining; cancel (no error event, partial text kept); one failing job leaves others running; turning AI off cancels all; events arrive in order.
- **IPC (plain Node):** every handler rejects bad providers, bad keys and unknown job kinds, and rebuilds arguments. `secrets:set` and `secrets:delete` refuse `ai.*` names.
- **Shared and renderer units:** `suggestModel` per provider, with no match giving nothing. `repairAiPrefs` and `sanitize` for each bad shape. The defaults merge into an old `settings.json`.
- **Components (`AiSettings`, `AiModelPicker`):**
  - Switch: off (no groups below, and no AI control elsewhere); on with no provider.
  - Key: checking, rejected, unreachable, keychain unavailable, saved, replace, remove confirmation.
  - Models: loading, failed, empty, loaded, search, the suggested pill, and a saved model that's gone.
  - Test: success and failure.
  - The `dev:web` notice.
  - Portalled content queried on `document`.
- **i18n:** `catalogs.test.ts` and `i18n.arch.test.ts` pass, and `en-XA` / `ar-XB` screenshots of the section are taken once.
- **Manual smoke check** (recorded in the plan's Results, never committed): for each provider, with a real key the user supplies at run time: save, list, suggested model, test, remove. Then confirm `settings.json` holds no key. Cancelling a long generation mid-stream needs a feature to start one, so it is checked in `ai-summary`'s smoke check; here it is covered by the transport and jobs tests.

## Security

- **Keys:** the keychain only, through `safeStorage`; never in `settings.json`, logs, errors, URLs, IPC replies or renderer memory. The renderer's bridge can write a key only through `ai.saveKey`, which checks it with the provider first, and can't read one.
- **Network:** main process only, HTTPS, four allowlisted hosts, guarded DNS, no redirects. The renderer's CSP is unchanged (`connect-src 'self'`).
- **Data sent:** nothing goes to any provider until the reader acts (Save key, Refresh list, Test connection, and later Summarise and Catch up). OpenAI requests set `store: false`. No telemetry and no OpenRouter attribution headers (`HTTP-Referer`, `X-Title`): they would announce Raven to a third party for no benefit to the reader.
- **Untrusted output** is the features' concern (`ai-summary`, `ai-digest`): model text is never rendered as HTML. This module only moves text.
- **Linux keychain risk:** on Linux, Electron's `safeStorage` can fall back to a `basic_text` backend that reports encryption as available while using a fixed password. The plan checks `safeStorage.getSelectedStorageBackend()` and, if it is `basic_text`, treats the keychain as unavailable for AI keys. This would also change sync accounts, so it is an ask-first item; see Open Questions.

## Boundaries

- **Always:** test first; make provider calls from main only; keep keys in the keychain; put keys in headers; report errors as codes; keep all 15 catalogs in step; hide AI UI while AI is not ready.
- **Ask first:** adding any dependency, including provider SDKs (decided against); adding a provider, host or endpoint to the allowlist; sending anything beyond what the reader's action needs; changing keychain behaviour for existing sync accounts; any schema change; running live-key tests in CI.
- **Never:**
  - Commit, log or display a key, or write one in plain text.
  - Call a provider from the renderer, or before the reader acts.
  - Turn AI on by default.
  - Hardcode a model id.
  - Show a provider's raw error text.

## Success Criteria

1. On a fresh profile, Settings › AI shows the switch off with the disclosure. No AI control exists anywhere else, and the transport records no request to any host.
2. Saving a key the mock provider accepts stores it as `ai.<provider>` in the secret store. `settings.json` contains no key. No IPC reply or renderer state contains it.
3. A key the provider rejects (401, or Gemini's `API_KEY_INVALID`) is not saved and shows the rejected-key message. An unreachable provider saves nothing and offers Try again.
4. With the keychain unavailable, saving is refused with `keychain-unavailable` and nothing is written.
5. Each adapter turns its fixture list into text-generation models only, with names and context sizes where given. `suggestModel` preselects the expected family member, or nothing when none matches.
6. Test connection on a completed stream reports success with the elapsed time. Every row of the error table yields its code and catalog message.
7. `generate` streams the fixture's text in order, for all four adapters, across arbitrary chunk splits. Abort stops it within the current event with no error. 512 KB cuts with `too-large`.
8. The transport refuses an off-list host, an `http:` URL and any redirect.
9. Turning AI off cancels running jobs and hides every AI control, and the keys remain. Turning it on restores provider and model.
10. Removing the active provider's key deletes it from the keychain and leaves AI not ready, with the switch still on.
11. `enabled`, `provider`, the per-provider models and `outputLanguage` persist across restart, and bad saved values are repaired.
12. `dev:web` shows only the desktop-app notice.
13. `catalogs.test.ts` and `i18n.arch.test.ts` pass. DESIGN.md (Settings Navigation and a new AI component entry), PRODUCT.md (Build status) and CLAUDE.md (an AI section) are updated in the same change.
14. `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` pass, and the manual smoke check is recorded for all four providers.

## Out of Scope (Deferred)

- `ai-summary` and `ai-digest`: their own specs, built next.
- Local models (Ollama, LM Studio), custom base URLs, Azure, Bedrock and Vertex endpoints.
- A different model for each feature.
- Token, cost or usage display.
- Reasoning-effort and thinking controls.
- Proxy support for AI requests, which waits on the proxy being wired at all.
- OpenAI organisation and project headers, and several keys per provider.

## Decisions at approval (2026-12-02)

1. **Linux `basic_text` keychain:** AI keys are refused (`keychain-unavailable`) when Linux's `safeStorage` uses its fixed-password backend. Sync-account secrets get the same treatment in a separate small change, not in this module.
2. **Suggested model:** the fast, low-cost family member (Haiku, Flash, `mini`) is preselected when the list has one; the reader can change it.
