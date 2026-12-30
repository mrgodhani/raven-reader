// The AI service: keys, models, the connection test, `generate` and `synthesize`. It joins
// preferences, the keychain, one adapter and the transport. It never caches a key, and nothing it
// returns or throws carries one (nor the text it speaks): results are models, numbers, audio and
// codes.
import {
  AI_PROVIDERS,
  type AiModel,
  type AiModelList,
  type AiPrefs,
  type AiProvider,
  type AiResult,
  type AiStatus,
  type HostedProvider
} from '../../shared/ai/types'
import type { LocalFit } from '../../shared/ai/budget'
import { isHostedProvider, isLocalProvider } from '../../shared/ai/providers'
import { normalizeKey } from '../../shared/ai/key'
import { canSpeak, SPEECH_FACTS } from '../../shared/ai/narration'
import type { CodedError } from '../../shared/errors'
import type { SecretStore } from '../secrets'
import { AiFailure } from './failure'
import type {
  GenerateRequest,
  HttpRequest,
  ProviderAdapter,
  SseEvent,
  StreamParser,
  StreamStep
} from './adapters/types'
import * as ollama from './adapters/ollama'
import { aiTarget, type AiTarget } from './target'
import { TransportFailure, TransportHttpError, type Transport } from './transport'

export interface AiService {
  status(): Promise<AiStatus>
  /** Reacts to a preference change (it stores nothing: `deps.prefs` is the source): off stops tests. */
  setPrefs(prefs: AiPrefs): void
  saveKey(provider: AiProvider, key: string): Promise<AiResult<{ models: AiModel[] }>>
  removeKey(provider: AiProvider): Promise<void>
  listModels(provider: AiProvider): Promise<AiResult<AiModelList>>
  test(): Promise<AiResult<{ ms: number }>>
  /**
   * Checks the target before a job reads or announces anything, and throws an AiFailure when it
   * can't be used now. A hosted provider is asked nothing and gives null: its own limits apply. For
   * a model on this computer, Ollama says what the model can take, and that it really is here.
   */
  prepare(target: AiTarget, signal: AbortSignal): Promise<LocalFit | null>
  /** Streams text from the target. Throws AiFailure before it starts; after, errors are steps. */
  generate(
    req: GenerateRequest & { target: AiTarget; signal: AbortSignal }
  ): AsyncIterable<StreamStep>
  /**
   * Speaks one piece of text with the active provider's speech model (never the chat model).
   * Never throws. After the caller aborts it answers `check-failed` with no data.
   */
  synthesize(req: {
    text: string
    voice: string
    signal: AbortSignal
  }): Promise<AiResult<{ wav: Uint8Array; provider: AiProvider; model: string }>>
}

export interface AiServiceDeps {
  adapters: Record<HostedProvider, ProviderAdapter>
  transport: Transport
  /** The transport that reaches only this computer (`localTransport.ts`). */
  local: Transport
  secrets: Pick<SecretStore, 'get' | 'set' | 'has' | 'delete'>
  /** The live preferences (main's settings mirror), read on every call. */
  prefs: () => AiPrefs
  /** Whether the OS keychain can keep a key safely. */
  keychainUsable: () => boolean
  now?: () => number
}

const MAX_MODEL_PAGES = 20
/** A base64 WAV reply runs to several megabytes; a speech model can take a while to answer. */
const SPEECH_LIMITS = { maxBytes: 16 * 1024 * 1024, timeoutMs: 90_000 } as const
const TEST_REQUEST: GenerateRequest = {
  system: 'Reply with one short word.',
  input: 'Hello',
  // A small budget: a model that reasons may spend it all thinking, which still proves the connection.
  maxOutputTokens: 64
}

export const secretName = (provider: AiProvider): string => `ai.${provider}`

export function createAiService(deps: AiServiceDeps): AiService {
  const { adapters, transport, local, secrets, keychainUsable } = deps
  const now = deps.now ?? Date.now
  const prefs = (): AiPrefs => deps.prefs()

  // Connection tests and speech requests in flight, so turning AI off or removing the key can stop
  // them.
  const tests = new Map<AbortController, AiTarget>()
  const syntheses = new Set<AbortController>()
  function abortInFlight(): void {
    for (const controller of tests.keys()) controller.abort()
    for (const controller of syntheses) controller.abort()
  }
  /** What a stopped call reports: AI was turned off, or its key went. */
  function stopped(): { ok: false; error: CodedError } {
    return { ok: false, error: { code: prefs().enabled ? 'ai-no-key' : 'ai-off' } }
  }

  /** A failed call, as a code: the provider's own words and the request's headers are dropped. */
  function toCode(adapter: ProviderAdapter, error: unknown): CodedError {
    if (error instanceof TransportHttpError) return adapter.mapError(error.status, error.body)
    if (error instanceof TransportFailure) return error.error
    if (error instanceof AiFailure) return error.error
    // A call the caller stopped is not a network failure.
    if (error instanceof DOMException && error.name === 'AbortError')
      return { code: 'check-failed' }
    return { code: 'network' }
  }

  /**
   * A failed call to Ollama on this computer, as a code. Only `chat` waits for a model to load, so
   * only there can silence mean slowness; anywhere else it means that nothing is there.
   */
  function toLocalCode(error: unknown, asking: 'version' | 'list' | 'show' | 'chat'): CodedError {
    if (error instanceof AiFailure) return error.error
    if (error instanceof TransportHttpError) {
      if (asking === 'version') return { code: 'ollama-not-found' }
      if (asking === 'list') return { code: 'ollama-failed' }
      return ollama.mapError(error.status, error.body)
    }
    if (error instanceof DOMException && error.name === 'AbortError')
      return { code: 'check-failed' }
    if (!(error instanceof TransportFailure)) return { code: 'ollama-failed' }
    const slow = error.error.code === 'timeout'
    if (!error.answered && !(slow && asking === 'chat')) return { code: 'ollama-unreachable' }
    if (slow) return { code: 'ollama-timeout' }
    return { code: asking === 'version' ? 'ollama-not-found' : 'ollama-failed' }
  }

  async function listLocal(): Promise<AiResult<AiModelList>> {
    const address = prefs().ollamaAddress
    let asking: 'version' | 'list' = 'version'
    try {
      const version = await local.getJson(ollama.versionRequest(address))
      const problem = ollama.checkVersion(version.json)
      if (problem) return { ok: false, error: problem }
      asking = 'list'
      const list = ollama.parseModels((await local.getJson(ollama.tagsRequest(address))).json)
      return list ? { ok: true, ...list } : { ok: false, error: { code: 'ollama-failed' } }
    } catch (error) {
      return { ok: false, error: toLocalCode(error, asking) }
    }
  }

  /** The address of a target on this computer. `aiTarget` always gives one. */
  function addressOf(target: AiTarget): string {
    if (!target.address) throw new AiFailure({ code: 'check-failed' })
    return target.address
  }

  async function localFit(target: AiTarget, signal?: AbortSignal): Promise<LocalFit> {
    if (!prefs().enabled) throw new AiFailure({ code: 'ai-off' })
    if (ollama.isCloudName(target.model)) throw new AiFailure({ code: 'ollama-cloud-model' })
    const request = ollama.showRequest(addressOf(target), target.model)
    let json: unknown
    try {
      ;({ json } = await local.getJson(request, signal))
    } catch (error) {
      throw new AiFailure(toLocalCode(error, 'show'))
    }
    const fit = ollama.parseShow(json)
    if ('code' in fit) throw new AiFailure(fit)
    return fit
  }

  async function fetchPages(adapter: ProviderAdapter, key: string): Promise<AiModel[]> {
    const models: AiModel[] = []
    const seen = new Set<string>()
    let page: string | undefined
    for (let i = 0; i < MAX_MODEL_PAGES; i++) {
      const res = await transport.getJson(adapter.modelsRequest(key, page))
      const parsed = adapter.parseModels(res.json)
      for (const model of parsed.models) {
        if (seen.has(model.id)) continue
        seen.add(model.id)
        models.push(model)
      }
      if (!parsed.nextPage || parsed.nextPage === page) break
      page = parsed.nextPage
    }
    return models
  }

  async function listWith(
    provider: HostedProvider,
    key: string
  ): Promise<AiResult<{ models: AiModel[] }>> {
    const adapter = adapters[provider]
    try {
      const check: HttpRequest | undefined = adapter.keyCheckRequest?.(key)
      if (check) {
        try {
          await transport.getJson(check)
        } catch (error) {
          const accepted =
            error instanceof TransportHttpError && adapter.keyAcceptedDespite?.(error.status)
          if (!accepted) throw error
        }
      }
      return { ok: true, models: await fetchPages(adapter, key) }
    } catch (error) {
      return { ok: false, error: toCode(adapter, error) }
    }
  }

  /** The target's key, read at call time and held only for that call. Throws when there is none to use. */
  async function keyFor(provider: HostedProvider): Promise<string> {
    if (!prefs().enabled) throw new AiFailure({ code: 'ai-off' })
    if (!keychainUsable()) throw new AiFailure({ code: 'keychain-unavailable' })
    const key = await secrets.get(secretName(provider))
    if (!key) throw new AiFailure({ code: 'ai-no-key' })
    return key
  }

  /** The raw steps of one generation, with no empty-text check: `test` needs them as they come. */
  async function* run(
    target: AiTarget,
    req: GenerateRequest,
    signal: AbortSignal
  ): AsyncGenerator<StreamStep> {
    const { provider, model } = target
    if (isLocalProvider(provider)) {
      if (!prefs().enabled) throw new AiFailure({ code: 'ai-off' })
      yield* stepsOf(
        () => local.stream(ollama.chatRequest(addressOf(target), model, req), signal, 'ndjson'),
        ollama.createParser(),
        { signal, codeOf: (error) => toLocalCode(error, 'chat'), cutOff: { code: 'ollama-failed' } }
      )
      return
    }
    const key = await keyFor(provider)
    if (signal.aborted) return
    const adapter = adapters[provider]
    yield* stepsOf(
      () =>
        transport.stream(adapter.generateRequest(key, model, req), signal, adapter.streamFormat),
      adapter.createParser?.() ?? ((event) => adapter.parseEvent(event)),
      {
        signal,
        codeOf: (error) => toCode(adapter, error),
        cutOff: adapter.saysWhenDone ? { code: 'network' } : null
      }
    )
  }

  /** The steps of one stream. `cutOff` is what a stream that just closes means: null, it finished. */
  async function* stepsOf(
    open: () => AsyncIterable<SseEvent>,
    parse: StreamParser,
    how: {
      signal: AbortSignal
      codeOf: (error: unknown) => CodedError
      cutOff: CodedError | null
    }
  ): AsyncGenerator<StreamStep> {
    const { signal, codeOf, cutOff } = how
    try {
      for await (const event of open()) {
        const output = parse(event)
        const steps = Array.isArray(output)
          ? (output as readonly StreamStep[])
          : [output as StreamStep]
        for (const step of steps) {
          if (step.type === 'skip') continue
          yield step
          if (step.type === 'end' || step.type === 'error') return
        }
      }
      if (!signal.aborted) yield cutOff ? { type: 'error', error: cutOff } : { type: 'end' }
    } catch (error) {
      if (signal.aborted) return
      yield { type: 'error', error: codeOf(error) }
    }
  }

  return {
    async status() {
      const p = prefs()
      const hasKey = {} as Record<AiProvider, boolean>
      for (const provider of AI_PROVIDERS)
        hasKey[provider] = isHostedProvider(provider) && (await secrets.has(secretName(provider)))
      return {
        enabled: p.enabled,
        provider: p.provider,
        model: p.provider ? (p.models[p.provider] ?? null) : null,
        hasKey,
        keychain: keychainUsable() ? 'ok' : 'unavailable'
      }
    },

    setPrefs(next) {
      if (!next.enabled) return abortInFlight()
      // A test that is still waiting for a provider or an address no longer chosen says nothing.
      for (const [controller, target] of tests) {
        const now = aiTarget(next)
        if (now?.provider !== target.provider || now.address !== target.address) controller.abort()
      }
    },

    async saveKey(provider, rawKey) {
      if (!prefs().enabled) return { ok: false, error: { code: 'ai-off' } }
      if (isLocalProvider(provider)) return { ok: false, error: { code: 'check-failed' } }
      const key = normalizeKey(rawKey)
      if (!key) return { ok: false, error: { code: 'ai-auth' } }
      if (!keychainUsable()) return { ok: false, error: { code: 'keychain-unavailable' } }
      const listed = await listWith(provider, key)
      if (!listed.ok) return listed
      // Saved only once the provider has accepted it.
      const saved = await secrets.set(secretName(provider), key)
      if (!saved.ok) return { ok: false, error: { code: 'keychain-unavailable' } }
      return listed
    },

    async removeKey(provider) {
      if (isLocalProvider(provider)) return
      // A connection test or a speech request is using the key being removed: stop it.
      if (provider === prefs().provider) abortInFlight()
      await secrets.delete(secretName(provider))
    },

    async listModels(provider) {
      if (!prefs().enabled) return { ok: false, error: { code: 'ai-off' } }
      if (isLocalProvider(provider)) return listLocal()
      if (!keychainUsable()) return { ok: false, error: { code: 'keychain-unavailable' } }
      const key = await secrets.get(secretName(provider))
      if (!key) return { ok: false, error: { code: 'ai-no-key' } }
      return listWith(provider, key)
    },

    async test() {
      const p = prefs()
      if (!p.enabled) return { ok: false, error: { code: 'ai-off' } }
      if (!p.provider) return { ok: false, error: { code: 'ai-no-key' } }
      const target = aiTarget(p)
      if (!target) return { ok: false, error: { code: 'ai-model-unavailable' } }
      const started = now()
      const controller = new AbortController()
      tests.set(controller, target)
      try {
        let request = TEST_REQUEST
        if (isLocalProvider(target.provider)) {
          // The window the features will ask for, so the model isn't loaded twice.
          const fit = await localFit(target, controller.signal)
          request = { ...request, contextTokens: fit.window }
        }
        for await (const step of run(target, request, controller.signal)) {
          if (step.type === 'error') return { ok: false, error: step.error }
          if (step.type === 'end') return { ok: true, ms: Math.max(0, now() - started) }
        }
      } catch (error) {
        if (controller.signal.aborted) return stopped()
        if (error instanceof AiFailure) return { ok: false, error: error.error }
        return { ok: false, error: { code: 'check-failed' } }
      } finally {
        tests.delete(controller)
      }
      return controller.signal.aborted ? stopped() : { ok: false, error: { code: 'network' } }
    },

    async prepare(target, signal) {
      if (isLocalProvider(target.provider)) return localFit(target, signal)
      await keyFor(target.provider)
      return null
    },

    async *generate({ target, signal, ...req }) {
      let wroteText = false
      for await (const step of run(target, req, signal)) {
        if (step.type === 'text') wroteText = true
        // A model that finished without writing anything has not answered.
        if (step.type === 'end' && !wroteText) {
          yield { type: 'error', error: { code: 'ai-empty' } }
          return
        }
        yield step
      }
    },

    async synthesize({ text, voice, signal }) {
      const p = prefs()
      if (!p.enabled) return { ok: false, error: { code: 'ai-off' } }
      if (!p.provider) return { ok: false, error: { code: 'ai-no-key' } }
      const provider = p.provider
      const adapter = isHostedProvider(provider) ? adapters[provider] : null
      const facts = canSpeak(provider) ? SPEECH_FACTS[provider] : undefined
      if (!facts || !adapter?.speechRequest || !adapter.parseSpeech)
        return { ok: false, error: { code: 'speech-unsupported' } }
      if (!keychainUsable()) return { ok: false, error: { code: 'keychain-unavailable' } }

      // The caller's signal joined with ours, so turning AI off or removing the key stops it too.
      const controller = new AbortController()
      const onCaller = (): void => controller.abort()
      if (signal.aborted) controller.abort()
      else signal.addEventListener('abort', onCaller, { once: true })
      syntheses.add(controller)
      // Callers ignore a result after aborting: theirs is a quiet code with no data; ours says why.
      const stoppedResult = (): { ok: false; error: CodedError } =>
        signal.aborted ? { ok: false, error: { code: 'check-failed' } } : stopped()
      try {
        // Read at call time, held only for this request.
        const key = await secrets.get(secretName(provider))
        if (!key) return { ok: false, error: { code: 'ai-no-key' } }
        if (typeof text !== 'string' || text.trim() === '')
          return { ok: false, error: { code: 'no-text' } }
        if (controller.signal.aborted) return stoppedResult()

        const model = facts.model
        const spoken = facts.voices.includes(voice) ? voice : facts.defaultVoice
        const res = await transport.getJson(
          adapter.speechRequest(key, model, { text, voice: spoken }),
          controller.signal,
          SPEECH_LIMITS
        )
        if (controller.signal.aborted) return stoppedResult()
        const parsed = adapter.parseSpeech(res.json)
        if (!parsed.ok) return { ok: false, error: parsed.error }
        return { ok: true, wav: parsed.wav, provider, model }
      } catch (error) {
        if (controller.signal.aborted) return stoppedResult()
        return { ok: false, error: toCode(adapter, error) }
      } finally {
        syntheses.delete(controller)
        signal.removeEventListener('abort', onCaller)
      }
    }
  }
}
