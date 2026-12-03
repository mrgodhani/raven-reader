# Tasks: AI providers (bring your own key)

Plan: `tasks/plan-ai-providers.md`. Spec: `spec/SPEC-ai-providers.md`.

Each task is run by one subagent on the model named in its title, test-first. A subagent edits only the files listed and runs only its own test files. The orchestrator runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` at the end of every wave. Tasks in the same wave run in parallel. Main-process tests start with `// @vitest-environment node`. No task adds an npm dependency.

## Wave 0 (2 agents)

- [ ] T0 [Sonnet]: Contracts, settings and bridge stubs
  - Acceptance:
    - `src/shared/ai/types.ts`, `src/shared/ai/providers.ts` and `src/main/ai/adapters/types.ts` exist as in the plan's Contracts. `PROVIDER_INFO` key-page URLs are checked by the orchestrator against each provider's site before the task closes.
    - `Settings.ai` has its default in `defaults.ts`. `sanitize` resets an unknown provider to `null`, drops non-string or over-200-character model ids and non-provider keys in `models`, and repairs `enabled` and `outputLanguage`. An old `settings.json` without `ai` merges to the default.
    - `RavenApi.ai` is typed. The preload invokes `ai:*` channels and subscribes `onJob` to `ai:job`, returning an unsubscribe.
    - `backend.ts` exports `aiBridge()`: the real bridge in Electron. Under `dev:web` a stub has `status()` reporting disabled with `keychain: 'unavailable'`, and every action returns `needs-desktop`.
  - Verify: `npm run typecheck`, `npx vitest run src/renderer/src/stores/settings.test.ts src/renderer/src/lib/backend.test.ts`
  - Depends on: none
  - Files: `src/shared/ai/types.ts`, `src/shared/ai/providers.ts`, `src/main/ai/adapters/types.ts`, `src/shared/types.ts`, `src/preload/index.ts`, `src/renderer/src/lib/backend.ts`, `src/renderer/src/stores/defaults.ts`, `src/renderer/src/stores/settings.ts` (+ tests). That's over five files, because the contracts must land together to typecheck. Each change is small.

- [ ] T1 [Sonnet]: AI error codes and their messages
  - Acceptance: the eleven codes in the spec's error table are in `ERROR_CODES` with doc comments. `errors.*` messages are in `en.json`, worded as in the plan's Copy table, and drafted in the 14 other catalogs following `TRANSLATING.md`, with typographic punctuation and no English left in place. `encodeError` and `decodeError` round-trip each new code. The `TRANSLATING.md` status table is updated.
  - Verify: `npx vitest run src/shared/errors.test.ts src/shared/i18n`
  - Depends on: none
  - Files: `src/shared/errors.ts` (+ test), `src/shared/i18n/catalogs/*.json`, `src/shared/i18n/TRANSLATING.md`

## Wave 1 (5 agents)

- [ ] A1 [Opus]: Server-sent events and the AI transport
  - Acceptance:
    - `parseSse` turns a byte stream into `SseEvent`s, correct for every chunk split, CRLF and LF, comment lines, multi-line `data` and a final event without a blank line.
    - `createTransport({ dispatcher?, now? })` sends HTTPS only to the four `PROVIDER_INFO` hosts, refuses anything else before connecting, never follows a redirect (a 3xx response throws), and uses `guardedLookup(null)` in its default agent.
    - Limits: 10 s to connect, 60 s to the first event, 60 s between events, 5 minutes in total. Above 512 KB of text it stops with `too-large`. These map to `timeout`, `network` and `too-large`.
    - Abort ends iteration and closes the connection.
    - A non-2xx response throws `TransportHttpError { status, body }`, with the body parsed as JSON when it can be.
    - No thrown error or its serialised form contains any request header value.
  - Verify: `npx vitest run src/main/ai/sse.test.ts src/main/ai/transport.test.ts`
  - Depends on: T0, T1
  - Files: `src/main/ai/sse.ts`, `src/main/ai/transport.ts` (+ tests)

- [ ] A2 [Sonnet]: Anthropic adapter
  - Acceptance:
    - First, read Anthropic's official reference for List Models, Messages, streaming and errors, and report the URLs and anything that differs from the spec's wire-format table.
    - Requests: `modelsRequest` (`x-api-key`, `anthropic-version`, cursor paging) and `generateRequest` (`system`, one user message, `max_tokens`, `stream: true`), with the key never in the URL.
    - `parseModels` keeps active models newest first and drops deprecated ones.
    - `parseEvent` yields text from `text_delta`, `end` at `message_stop`, truncated on `max_tokens`, `ai-refused` on `refusal`, and maps an in-stream `error` event.
    - `mapError` covers 400 (including too long and billing), 401, 403, 404, 413, 429, 500 and 529, plus an unparseable body.
  - Verify: `npx vitest run src/main/ai/adapters/anthropic.test.ts`
  - Depends on: T0, T1
  - Files: `src/main/ai/adapters/anthropic.ts` (+ test), `src/main/ai/adapters/__fixtures__/anthropic/*`

- [ ] A3 [Sonnet]: Gemini adapter
  - Acceptance:
    - First, read Google's Gemini API reference for `models.list`, `streamGenerateContent` (with `alt=sse`) and errors, and report the URLs and any differences.
    - Keys go only in `x-goog-api-key`, never in a URL. `pageSize=1000`, and page tokens are followed.
    - `parseModels` keeps models with `generateContent`, minus embedding, image, audio, TTS and live families, with `inputTokenLimit` as the context size.
    - `parseEvent` joins `parts[].text`. It maps `finishReason` `SAFETY`, `PROHIBITED_CONTENT` and `BLOCKLIST`, and `promptFeedback.blockReason`, to `ai-refused`; `MAX_TOKENS` gives truncated.
    - `mapError` covers 400 `API_KEY_INVALID` → `ai-auth`, 403, 404, 429 `RESOURCE_EXHAUSTED`, 500 and 503.
  - Verify: `npx vitest run src/main/ai/adapters/gemini.test.ts`
  - Depends on: T0, T1
  - Files: `src/main/ai/adapters/gemini.ts` (+ test), `src/main/ai/adapters/__fixtures__/gemini/*`

- [ ] A4 [Sonnet]: OpenAI adapter (Responses API)
  - Acceptance:
    - First, read OpenAI's API reference for List Models, Responses (streaming events) and error codes, and report the URLs and any differences.
    - `generateRequest` posts `instructions`, `input`, `max_output_tokens`, `stream: true` and `store: false`.
    - `parseModels` drops the embedding, moderation, audio, speech, transcription, realtime, image and search families from one exported exclusion list, and sorts by `created`, newest first.
    - `parseEvent` yields text from `response.output_text.delta` and ends at `response.completed`. `response.incomplete` gives truncated or `ai-refused` by its reason; `response.failed` and `error` are mapped.
    - `mapError` separates 429 `insufficient_quota` (`ai-quota`) from rate limits, and covers 401, 403, 404 and context-length 400s.
  - Verify: `npx vitest run src/main/ai/adapters/openai.test.ts`
  - Depends on: T0, T1
  - Files: `src/main/ai/adapters/openai.ts` (+ test), `src/main/ai/adapters/__fixtures__/openai/*`

- [ ] A5 [Sonnet]: OpenRouter adapter
  - Acceptance:
    - First, read OpenRouter's API reference for the user-filtered models list, `GET /api/v1/key`, chat completions streaming and errors, and report the URLs and any differences.
    - `modelsRequest` uses the key-scoped list and keeps text-output models, with `context_length` as the context size. `keyCheckRequest` is `GET /api/v1/key`.
    - `generateRequest` posts system and user messages, `max_tokens` and `stream: true`, with no `HTTP-Referer` or `X-Title` header.
    - `parseEvent` yields `choices[0].delta.content`, skips comment lines, ends at `[DONE]`, and maps a mid-stream `error` object.
    - `mapError` covers 401, 402 → `ai-quota`, 403 (moderation) → `ai-refused`, 404, 408, 429, 502 and 503.
  - Verify: `npx vitest run src/main/ai/adapters/openrouter.test.ts`
  - Depends on: T0, T1
  - Files: `src/main/ai/adapters/openrouter.ts` (+ test), `src/main/ai/adapters/__fixtures__/openrouter/*`

## Checkpoint: after wave 1

- [ ] `npm test`, `npm run typecheck`, `npm run lint` pass
- [ ] The differences each adapter found in the docs are reconciled and recorded in the plan's Results; the spec is updated if any changes behaviour
- [ ] Report to the user before wave 2

## Wave 2 (3 agents)

- [ ] A6 [Opus]: AI service
  - Acceptance:
    - `createAiService({ adapters, transport, secrets, prefs, keychainUsable, now })`, plus `src/main/ai/adapters/index.ts` as the registry.
    - `saveKey` validates the key's shape, refuses with `keychain-unavailable` when `keychainUsable()` is false, checks the key with the provider (`keyCheckRequest` or the models list, following pages), and saves it as `ai.<provider>` only on success, returning the models.
    - `removeKey` deletes the key.
    - `listModels` follows pages.
    - `status` asks the keychain for `hasKey`.
    - `generate` reads the key at call time and yields `StreamStep`s from the active provider and model. It throws `ai-off`, `ai-no-key` or `ai-model-unavailable` (no model chosen), turns a completed stream with no text into `ai-empty`, and maps `TransportHttpError` through the adapter.
    - `test` sends a tiny request and returns elapsed milliseconds on completion, even with empty text.
    - No result or thrown error, serialised, contains the key.
  - Verify: `npx vitest run src/main/ai/service.test.ts`
  - Depends on: A1–A5
  - Files: `src/main/ai/service.ts`, `src/main/ai/adapters/index.ts` (+ test)

- [ ] A7 [Opus]: Jobs runner
  - Acceptance:
    - `createAiJobs({ generate, emit, now })` registers kinds and validates a job's arguments through its kind, refusing unknown kinds and bad arguments.
    - At most two jobs run at once, and the rest queue in order. A job whose `target` matches a running or queued job joins it and gets the same id.
    - Deltas are coalesced to at most one `delta` event per job every 50 ms, plus a final flush before `done`.
    - `cancel` stops a job with no `error` event, keeping the text already sent. `cancelAll` stops everything. One job failing doesn't affect another.
    - Events for a job are strictly ordered.
    - The tests use a fake kind and fake timers.
  - Verify: `npx vitest run src/main/ai/jobs.test.ts`
  - Depends on: T0, T1
  - Files: `src/main/ai/jobs.ts` (+ test)

- [ ] A8 [Sonnet]: Suggested model and main-process preferences
  - Acceptance:
    - `suggestModel(provider, models)` returns the newest model in the provider's fast family: Haiku; Flash but not Lite, image or audio; `mini` but not audio, realtime or search; and the same under OpenRouter vendor prefixes. It returns `undefined` when none matches.
    - `repairAiPrefs` repairs each field like `repairRefreshPrefs`. `readSavedAiPrefs(userData)` reads `settings.json` at startup and falls back to defaults on any read or parse failure.
  - Verify: `npx vitest run src/shared/ai/models.test.ts src/main/ai/prefs.test.ts`
  - Depends on: T0
  - Files: `src/shared/ai/models.ts`, `src/main/ai/prefs.ts` (+ tests)

## Wave 3 (3 agents)

- [ ] A10 [Opus]: IPC and main-process wiring
  - Acceptance:
    - `createAiHandlers(service, jobs)` in `src/main/ai/ipc.ts`, with no Electron imports in the logic, validates every argument (provider, key shape, prefs through `repairAiPrefs`, job through the runner) and returns only the contract's shapes.
    - `registerAiIpc` binds the `ai:*` channels.
    - `index.ts` creates the transport, service and jobs once. It supplies `keychainUsable` (encryption available, and on Linux the backend isn't `basic_text`), seeds prefs from `readSavedAiPrefs`, and broadcasts `ai:job` events to every main window.
    - Turning AI off through `setPrefs`, or removing the active key, calls `cancelAll`.
    - `secrets:set` and `secrets:delete` refuse `ai.*` names.
    - An end-to-end handler test with `MockAgent` runs save key → list models → test → start fake job → events → cancel.
  - Verify: `npx vitest run src/main/ai/ipc.test.ts src/main/ipc.test.ts`
  - Depends on: A6, A7, A8
  - Files: `src/main/ai/ipc.ts` (+ test), `src/main/ipc.ts` (+ test), `src/main/index.ts`

- [ ] A11 [Sonnet]: Combobox primitive
  - Acceptance:
    - The shadcn-vue `combobox` primitive is in `components/ui/combobox/` on reka-ui v2's `modelValue` / `update:modelValue`, imported from `@/lib/utils` and `@lucide/vue` per conventions.
    - Every physical utility is converted to its logical form, with `rtl:` counterparts for horizontal transforms.
    - A small test covers typing to filter, choosing an item, keyboard navigation and portalled content on `document`.
    - No npm dependency is added.
  - Verify: `npx vitest run src/renderer/src/components/ui/combobox src/renderer/src/i18n.arch.test.ts`
  - Depends on: none
  - Files: `src/renderer/src/components/ui/combobox/*` (+ test)

- [ ] A12 [Sonnet]: Renderer AI store
  - Acceptance:
    - `stores/ai.ts` loads `status` through `aiBridge()` and pushes `settings.state.ai` with `setPrefs` on load and on every change, like `stores/refresh.ts`.
    - It caches model lists per provider for the session, with `loadModels(provider, { force })`. It exposes `saveKey`, `removeKey` and `test`, with per-action pending and error state, and preselects `suggestModel` when a list loads and nothing is chosen for that provider.
    - `ready` is enabled, active provider has a key, and the chosen model is in the last list.
    - It subscribes to `onJob` and offers `start` and `cancel` for later modules.
    - `stores/ui.ts` gains the `'ai'` section.
  - Verify: `npx vitest run src/renderer/src/stores/ai.test.ts src/renderer/src/stores/ui.test.ts`
  - Depends on: T0, A8
  - Files: `src/renderer/src/stores/ai.ts` (+ test), `src/renderer/src/stores/ui.ts` (+ test)

## Checkpoint: after wave 3

- [ ] Full suite, typecheck and lint pass
- [ ] The IPC end-to-end test passes against `MockAgent`
- [ ] Report to the user before the UI wave

## Wave 4 (2 agents)

- [ ] A13 [Sonnet]: Settings › AI
  - Before any UI edit, read the Impeccable craft floor (`reference/craft-floor.md`) and DESIGN.md's Settings, Accounts, Inputs, Buttons and Dialogs entries.
  - Acceptance:
    - `AiSettings.vue` and `AiModelPicker.vue` implement spec behaviours 1–11 with the plan's Copy keys:
      - header and connection notice; the switch with its disclosure;
      - the groups below hidden while off;
      - four provider option cards with the Key saved pill;
      - the key states: no key, checking, rejected, unreachable, keychain unavailable, saved, replace, remove confirmation;
      - the Combobox model picker: loading, failed, empty, search, no match, Suggested pill, context size in tabular numerals, a gone model, refresh;
      - test connection: testing, success, failure;
      - output language select;
      - the `dev:web` notice.
    - `SettingsPage.vue` lists "AI" between Appearance and Proxy.
    - No English in templates, logical utilities only, ids and URLs `dir="ltr"`.
  - Verify: `npx vitest run src/renderer/src/components/settings/AiSettings.test.ts src/renderer/src/components/settings/AiModelPicker.test.ts src/renderer/src/components/settings/SettingsPage.test.ts src/renderer/src/i18n.arch.test.ts`
  - Depends on: A11, A12
  - Files: `src/renderer/src/components/settings/AiSettings.vue`, `AiModelPicker.vue`, `SettingsPage.vue` (+ tests)

- [ ] A14 [Sonnet]: Settings › AI strings
  - Acceptance: every Settings › AI key in the plan's Copy list is in `en.json` worded as given, and drafted in the 14 other catalogs following `TRANSLATING.md`: register, glossary, typographic punctuation, plural categories where a count appears, placeholders kept. The `TRANSLATING.md` status table is updated.
  - Verify: `npx vitest run src/shared/i18n` (parity and unused-key checks pass once A13 lands; the orchestrator runs them at wave end)
  - Depends on: T0
  - Files: `src/shared/i18n/catalogs/*.json`, `src/shared/i18n/TRANSLATING.md`

## Wave 5

- [ ] A15 [orchestrator]: Look at it, then one finish review
  - Acceptance:
    - Settings › AI is captured with `impeccable shot` in light, dark, `ar-XB` and `en-XA`, in four states: off, on with no key, saved with models, and a test error.
    - One `impeccable-finish-reviewer` pass is run against DESIGN.md and the design brief in `spec/capability-map-ai.md`.
    - Its material fixes are applied in one batch and the tests rerun. What was fixed is recorded in the plan's Results.
    - Any dev preview parameter needed to reach a state is added to `dev/preview.ts`.
  - Depends on: A13, A14

- [ ] A16 [Haiku]: Documentation
  - Acceptance:
    - DESIGN.md: Settings Navigation lists seven items, with AI and its icon, and a new "AI (Settings)" component entry describes the section as built.
    - PRODUCT.md: the Build status says Settings › AI and the provider connection are real and that summaries and catch-ups are not built yet.
    - CLAUDE.md gains a short AI section under Architecture: where adapters, transport, service, jobs and the store live; the key and host rules; how to add a provider.
    - `spec/SPEC-ai-providers.md` Status is set to implemented, naming any open smoke checks.
  - Depends on: A15
  - Files: `DESIGN.md`, `PRODUCT.md`, `CLAUDE.md`, `spec/SPEC-ai-providers.md`

## Checkpoint: complete

- [ ] `npm test`, `npm run test:db`, `npm run typecheck`, `npm run lint` and `npx electron-vite build` pass
- [ ] Spec success criteria 1–13 are met
- [ ] Smoke check (you, in `npm run dev`, with your own keys), for each provider you have a key for:
  - Save a key: a wrong key is refused, then the right key is saved.
  - The model list loads, and the Suggested model is preselected.
  - Test connection succeeds.
  - Remove the key.
  - Afterwards, `<userData>/raven/settings.json` contains no key.
- [ ] Results recorded in the plan; ready for review and a squash-merge
