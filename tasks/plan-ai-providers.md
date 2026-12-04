# Plan: AI providers (bring your own key)

Spec: `spec/SPEC-ai-providers.md` (approved 2026-12-02). Task list: `tasks/todo-ai-providers.md`. Capability map: `spec/capability-map-ai.md` (`ai-summary` and `ai-digest` come after this module).

The spec's open questions were answered with its recommendations:

- On Linux, if `safeStorage` falls back to the fixed-password `basic_text` backend, AI keys are refused. Sync-account secrets are left for a separate change.
- The fast, low-cost family member (Haiku, Flash, `mini`) is preselected when the list has one.

## How this plan is run

Same rules as `tasks/plan-feed-refresh.md`:

- The main session orchestrates, with one subagent per task.
- Tasks in a wave touch disjoint files.
- Every task is test-first and runs only its own test files.
- The orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` at the end of each wave.
- Subagents do not commit.
- One branch, `ai-providers`, off `main`, squash-merged.

Approving this plan approves running it this way.

**Prerequisite:** `feed-refresh` (one commit ahead of `main`, unmerged) changes the same wiring this plan touches: `src/main/index.ts`, `src/main/ipc.ts`, `src/preload/index.ts` and `src/shared/types.ts`. There is also uncommitted code-block styling work in the working tree (`DESIGN.md`, `main.css`, `ArticleView.*`). Both need to land first (see Open Questions) so `ai-providers` branches from a `main` that has them.

| Tier   | Used for                                                    | Tasks                      |
| ------ | ----------------------------------------------------------- | -------------------------- |
| Opus   | Network, concurrency, process boundaries, key handling      | A1, A6, A7, A10            |
| Sonnet | Regular work that follows a pattern already in the codebase | T0, T1, A2–A5, A8, A11–A14 |
| Haiku  | Mechanical                                                  | A16                        |

A15 (screenshots and the one Impeccable finish review) is run by the orchestrator.

## What the code showed (affects the order)

- **Secrets already exist, but they are write-only from the renderer.** `createSecretStore` (`src/main/secrets.ts`) is created in `registerIpc`. The AI service needs the same store, so `registerIpc` creates it once and hands it to the AI wiring. The generic `secrets:set` and `secrets:delete` handlers gain an `ai.` namespace refusal (spec 19).
- **`safeStorage` has no backend check today.** `getSelectedStorageBackend()` exists only on Linux. The service takes an injected `keychainUsable(): boolean`; `index.ts` supplies `isEncryptionAvailable() && (platform !== 'linux' || backend !== 'basic_text')`.
- **The fetcher is GET-only and returns whole bodies** (`fetchText`). AI needs POST and a stream, so the AI transport is a new module. It reuses `guardedLookup` from `fetch.ts`, which is already exported, with no exception host. It takes an injectable `undici` dispatcher, so tests use `MockAgent` with no new dependency.
- **Main learns renderer preferences by push**, as `refresh/prefs.ts` and `refresh/ipc.ts` show. AI copies that: `readSavedAiPrefs` at startup, then `ai:setPrefs` validated by `repairAiPrefs`.
- **Jobs push events to every window**, the way `refresh:status` is broadcast in `index.ts`. Streaming deltas are coalesced (spec 18) so a fast model doesn't flood IPC.
- **There is no Combobox primitive** in `components/ui/`. reka-ui v2 has one, so the shadcn-vue `combobox` primitive is added as files, with no npm dependency. The CLI's physical utilities are converted to logical ones (`i18n.arch.test.ts`).
- **`catalogs.test.ts` fails on unused keys**, except `errors.*`. So the error messages can land early (T1), but the Settings › AI strings land in the same wave as the component that uses them (A13 and A14), with the keys fixed below.
- **`RavenApi.ai` must typecheck from wave 0**, so T0 also adds the preload invoke stubs and `aiBridge()` in `backend.ts` (with the `dev:web` stub). Later tasks import from `backend.ts` and never touch `window.api`.

## Contracts (fixed before wave 1)

```ts
// src/shared/ai/types.ts
export const AI_PROVIDERS = ['anthropic', 'gemini', 'openai', 'openrouter'] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]

export interface AiPrefs {
  enabled: boolean // false
  provider: AiProvider | null // null
  models: Partial<Record<AiProvider, string>> // {}
  outputLanguage: 'interface' | 'article' // 'interface'
}

export interface AiModel {
  id: string // the provider's model id, sent back verbatim
  name: string // display name; the id when the provider gives none
  contextTokens?: number
  createdAt?: string // ISO, when the provider says
}

export interface AiStatus {
  enabled: boolean
  provider: AiProvider | null
  model: string | null
  hasKey: Record<AiProvider, boolean>
  keychain: 'ok' | 'unavailable'
}

export type AiResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; error: CodedError }
export interface AiJob {
  kind: string
  args: unknown
} // kinds are registered by feature modules
export type AiJobEvent =
  | { jobId: string; type: 'delta'; text: string }
  | { jobId: string; type: 'done'; truncated?: true }
  | { jobId: string; type: 'error'; error: CodedError }

// src/shared/ai/providers.ts: display names, key-page URLs and API hosts, the one table of provider facts
export const PROVIDER_INFO: Record<AiProvider, { name: string; host: string; keyPageUrl: string }>

// src/shared/types.ts
interface Settings {
  /* ... */ ai: AiPrefs
}
interface RavenApi {
  /* ... */
  ai: {
    status(): Promise<AiStatus>
    setPrefs(prefs: AiPrefs): Promise<void>
    saveKey(provider: AiProvider, key: string): Promise<AiResult<{ models: AiModel[] }>>
    removeKey(provider: AiProvider): Promise<void>
    listModels(provider: AiProvider): Promise<AiResult<{ models: AiModel[] }>>
    test(): Promise<AiResult<{ ms: number }>> // active provider and model
    start(job: AiJob): Promise<AiResult<{ jobId: string }>>
    cancel(jobId: string): Promise<void>
    onJob(listener: (event: AiJobEvent) => void): () => void
  }
}

// src/main/ai/adapters/types.ts
export interface HttpRequest {
  method: 'GET' | 'POST'
  url: string
  headers: Record<string, string>
  body?: string
}
export interface SseEvent {
  event?: string
  data: string
}
export interface GenerateRequest {
  system: string
  input: string
  maxOutputTokens: number
}
export type StreamStep =
  | { type: 'text'; text: string }
  | { type: 'end'; truncated?: true }
  | { type: 'error'; error: CodedError }
  | { type: 'skip' }
export interface ProviderAdapter {
  readonly id: AiProvider
  readonly host: string
  modelsRequest(key: string, page?: string): HttpRequest
  parseModels(json: unknown): { models: AiModel[]; nextPage?: string }
  generateRequest(key: string, model: string, req: GenerateRequest): HttpRequest
  parseEvent(event: SseEvent): StreamStep
  mapError(status: number, body: unknown): CodedError
  /** A cheap authenticated call that proves the key works (OpenRouter: GET /api/v1/key); others list models. */
  keyCheckRequest?(key: string): HttpRequest
}

// src/main/ai/transport.ts
export interface Transport {
  getJson(req: HttpRequest, signal?: AbortSignal): Promise<{ status: number; json: unknown }>
  /** Yields events for a 2xx; throws TransportHttpError { status, body } otherwise. */
  stream(req: HttpRequest, signal: AbortSignal): AsyncIterable<SseEvent>
}

// src/main/ai/service.ts
export interface AiService {
  status(): Promise<AiStatus>
  setPrefs(prefs: AiPrefs): void
  saveKey(provider: AiProvider, key: string): Promise<AiResult<{ models: AiModel[] }>>
  removeKey(provider: AiProvider): Promise<void>
  listModels(provider: AiProvider): Promise<AiResult<{ models: AiModel[] }>>
  test(): Promise<AiResult<{ ms: number }>>
  generate(req: GenerateRequest & { signal: AbortSignal }): AsyncIterable<StreamStep>
}

// src/main/ai/jobs.ts
export interface AiJobKind<A> {
  validate(args: unknown): A | null
  target(args: A): string // jobs with the same target join
  run(args: A, ctx: { generate: AiService['generate']; signal: AbortSignal }): AsyncIterable<string>
}
```

Secret names: `ai.anthropic`, `ai.gemini`, `ai.openai`, `ai.openrouter`. Every one matches the secret store's name rule.

## Copy (English, fixed before wave 0)

Errors (T1, `errors.*`):

| Key                           | Message                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| `errors.ai-off`               | AI is turned off in Settings.                                                                         |
| `errors.ai-no-key`            | No API key is saved for this provider.                                                                |
| `errors.ai-auth`              | The provider didn’t accept your API key.                                                              |
| `errors.ai-quota`             | Your account with the provider is out of credit or over its spending limit.                           |
| `errors.ai-rate-limit`        | The provider is getting too many requests from your key. Wait a moment and try again.                 |
| `errors.ai-overloaded`        | The provider is busy right now. Try again in a moment.                                                |
| `errors.ai-too-long`          | This is longer than the model can read.                                                               |
| `errors.ai-refused`           | The provider declined to answer this.                                                                 |
| `errors.ai-model-unavailable` | This model isn’t available with your key.                                                             |
| `errors.ai-empty`             | The model finished without writing anything. A model that reasons at length may need a larger budget. |
| `errors.keychain-unavailable` | Your system keychain isn’t available, so Raven can’t store the key safely.                            |

Settings › AI (A13 uses these keys, A14 writes all 15 catalogs): `settings.nav.ai` "AI"; `settings.ai.title` "AI"; `settings.ai.description` "Summaries and catch-ups, written by a model you choose, using your own key."; `settings.ai.notice` "AI requests go straight to the provider, without your proxy settings."; `settings.ai.enable.label` "Use AI features"; `settings.ai.enable.sent` "Raven sends the titles and text of the articles you summarise or catch up on."; `settings.ai.enable.where` "They go straight to the provider you choose, using your key and under that provider’s terms. Nothing passes through Raven."; `settings.ai.enable.when` "Nothing is sent until you press Summarise or Catch up, or test the connection."; `settings.ai.enable.caveat` "Some providers’ free tiers may use what you send to improve their models. Check your provider’s terms."; `settings.ai.provider.title` "Provider"; `settings.ai.provider.blurb.{anthropic,gemini,openai,openrouter}` "Claude models from Anthropic" / "Gemini models from Google" / "GPT models from OpenAI" / "Models from many labs through one key"; `settings.ai.provider.keySaved` "Key saved"; `settings.ai.key.title` "API key"; `settings.ai.key.label` "{provider} API key"; `settings.ai.key.save` "Save key"; `settings.ai.key.checking` "Checking…"; `settings.ai.key.getKey` "Get a key from {provider}"; `settings.ai.key.rejected` "{provider} didn’t accept this key."; `settings.ai.key.saved` "Saved in your system keychain"; `settings.ai.key.replace` "Replace key…"; `settings.ai.key.remove` "Remove key…"; `settings.ai.key.removeTitle` "Remove the {provider} key?"; `settings.ai.key.removeBody` "The key is deleted from your keychain on this computer. It still works at {provider} until you revoke it there."; `settings.ai.key.removeConfirm` "Remove key"; `settings.ai.model.title` "Model"; `settings.ai.model.placeholder` "Choose a model"; `settings.ai.model.search` "Search models"; `settings.ai.model.loading` "Loading models…"; `settings.ai.model.empty` "This key has no text models available."; `settings.ai.model.noMatch` "No models match “{query}”"; `settings.ai.model.suggested` "Suggested"; `settings.ai.model.context` "{tokens} context"; `settings.ai.model.gone` "{model} isn’t available any more"; `settings.ai.model.refresh` "Refresh list"; `settings.ai.test.button` "Test connection"; `settings.ai.test.testing` "Testing…"; `settings.ai.test.ok` "{model} answered in {time}"; `settings.ai.language.title` "Language of AI writing"; `settings.ai.language.interface` "Your interface language ({language})"; `settings.ai.language.article` "Each article’s own language"; `settings.ai.desktopOnly` "AI needs the desktop app, because keys are kept in your system keychain." "Try again" reuses the existing key.

Provider names (Claude, Gemini, OpenAI, OpenRouter, Anthropic, Google) are product names in `PROVIDER_INFO`, not catalog strings. They are passed into messages as parameters and never translated.

## Waves

| Wave | Tasks (parallel)                  | Lands                                                                               |
| ---- | --------------------------------- | ----------------------------------------------------------------------------------- |
| 0    | T0, T1                            | Contracts, settings default and repair, preload and backend stubs, error codes      |
| 1    | A1, A2, A3, A4, A5                | SSE parser and transport; the four adapters, each checked against its provider docs |
| 2    | A6, A7, A8                        | Service (keys, models, test, generate), jobs runner, `suggestModel` and main prefs  |
| 3    | A10, A11, A12                     | IPC and main wiring; Combobox primitive; renderer AI store                          |
| 4    | A13, A14                          | Settings › AI UI; its strings in all 15 catalogs                                    |
| 5    | A15, A16                          | Screenshots and the finish review, then fixes; DESIGN.md, PRODUCT.md, CLAUDE.md     |
| —    | Smoke check (you, with real keys) | Recorded in Results                                                                 |

Checkpoints after waves 1, 3 and 5: the full suite, typecheck and lint pass, and the orchestrator reports to you before the next wave. After wave 3, the bridge works end to end against `MockAgent` (an IPC test drives save key → list → test). After wave 5, the section is reviewed in the running app.

## Risks

| Risk                                                                                            | Impact | Mitigation                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider APIs differ from the spec's summary (written from docs and knowledge as of 2026-12-02) | High   | Each adapter task starts by reading its provider's official API reference and records the URLs in Results. Fixtures are built from the documented examples. The real-key smoke check is the final proof. |
| OpenAI's model list has no capability flags, so the filter can let a non-chat model through     | Med    | One exclusion list, tested. Test connection proves the chosen model. `ai-model-unavailable` explains a failure.                                                                                          |
| Reasoning models spend the output budget thinking and return no text                            | Med    | Generous limits are set per feature. A completed stream with no text is `ai-empty`, with a message saying so. Test connection counts completion, not text.                                               |
| Linux keychain falls back to `basic_text`                                                       | Med    | `keychainUsable` is injected and tested on all three platform paths. AI keys are refused with `keychain-unavailable`.                                                                                    |
| Many tiny deltas flood IPC                                                                      | Low    | The jobs runner coalesces deltas, sending at most one event every 50 ms per job plus a final flush.                                                                                                      |
| A key leaks through an error, log or IPC payload                                                | High   | Transport and service tests serialise every thrown error and returned result and assert the key string is absent. No `console.*` call in `src/main/ai` logs requests.                                    |
| The Combobox primitive brings physical utilities                                                | Low    | Converted on arrival; `i18n.arch.test.ts` enforces it.                                                                                                                                                   |
| Merge conflicts with `feed-refresh`                                                             | Med    | Prerequisite: merge `feed-refresh` first and branch from the updated `main`.                                                                                                                             |

## Open Questions

1. **Prerequisite.** May I open the pull request for `feed-refresh` (one commit, not yet pushed for review)? And will you commit or stash the uncommitted code-block styling work in the working tree? It's yours, and I won't touch it. Once both are on `main` I'll branch `ai-providers` from it.
2. **Smoke check with real keys.** You run it in `npm run dev` with your own keys, following the checklist in the task list, so I never see a key. Does that work, or do you only have keys for some providers? Any provider without a key stays unchecked and is reported as such.

## Results

Built 2026-12-04, in vertical slices, one commit per wave on `claude/determined-dijkstra-cdhnf4`, branched from the latest `main`.

**Docs checked** (each adapter was written against its provider's reference, read on 2026-12-02 to 2026-12-04, and its fixtures follow the documented examples):

- Anthropic: https://docs.anthropic.com/en/api/messages-streaming (Messages API, streaming events, models list).
- Gemini: https://ai.google.dev/api (`models.list`, `streamGenerateContent` with `alt=sse`).
- OpenAI: https://platform.openai.com/docs/api-reference (Responses API streaming events, models list).
- OpenRouter: https://openrouter.ai/docs/api-reference (`/api/v1/models/user`, `/api/v1/key`, chat completions streaming).

**Deviations from the spec**

- `ProviderAdapter.parseEvent` is stateless and returns a `StreamOutput` that can hold several steps, because one provider event can carry both text and a finish reason.
- The empty-answer check (`ai-empty`) lives in `generate` only. Test connection counts a completed stream, so a model that spends its budget thinking still passes the test.
- OpenAI's list has no capability flags, so one exclusion list (`OPENAI_EXCLUDED`) filters it, as the risk table planned.
- Settings › AI loads a provider's model list when a key is saved, when the picker is opened or on Refresh list, not when the page opens, so opening Settings sends nothing.
- `DESIGN.md` (the short map) has no component or navigation sections, so the Settings Navigation change and the new "AI (Settings)" entry went into `.impeccable/design-full.md` and `.impeccable/design.json`; `DESIGN.md` needed no change, as no token, rule, elevation or don't changed.
- The Combobox primitive filters nothing itself; `AiModelPicker` filters (by name or id, with the locale-independent fold) and passes `ignore-filter`.
- Four languages write "AI" the same way as English (nl, ja, zh-CN, zh-TW), and "Model", "Provider" and "{tokens} context" are shared words in a few more; they are listed in `catalogs.test.ts`'s allow lists.
- A dev preview parameter, `?ai=off|nokey|saved|testerror|keychain`, opens Settings › AI on a fake in-memory bridge for screenshots.

**Looked at in the running renderer** (`npm run dev:web` with the preview parameter; Chromium, 1100 px wide): off, on with no key, key saved with models, failed test, keychain unavailable; light, dark, `ar-XB` (mirrors correctly) and `en-XA` (long text wraps, nothing clipped). The packaged Electron app has not been opened.

**Finish review:** one pass over the diff for the three things that matter here. A key never appears in a log, an error, an IPC payload or the DOM (no `console.*` in `src/main/ai`; tests assert the key string is absent from every result and thrown error). No model id is hardcoded. Nothing is sent before the reader acts. No material fixes came out of it.

**Smoke check with real keys:** not done. It is the reader's to run (`npm run dev`, own keys, never shown to me) and stays open for all four providers.

