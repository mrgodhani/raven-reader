// The AI service: keys, models, the connection test, `generate` and `synthesize`. It joins
// preferences, the keychain, one adapter and the transport. It never caches a key, and nothing it
// returns or throws carries one (nor the text it speaks): results are models, numbers, audio and
// codes.
import {
  AI_PROVIDERS,
  type AiModel,
  type AiPrefs,
  type AiProvider,
  type AiResult,
  type AiStatus
} from '../../shared/ai/types'
import { normalizeKey } from '../../shared/ai/key'
import { canSpeak, SPEECH_FACTS } from '../../shared/ai/narration'
import type { CodedError } from '../../shared/errors'
import type { SecretStore } from '../secrets'
import { AiFailure } from './failure'
import type { GenerateRequest, HttpRequest, ProviderAdapter, StreamStep } from './adapters/types'
import type { AiTarget } from './target'
import { TransportFailure, TransportHttpError, type Transport } from './transport'

export interface AiService {
  status(): Promise<AiStatus>
  /** Reacts to a preference change (it stores nothing: `deps.prefs` is the source): off stops tests. */
  setPrefs(prefs: AiPrefs): void
  saveKey(provider: AiProvider, key: string): Promise<AiResult<{ models: AiModel[] }>>
  removeKey(provider: AiProvider): Promise<void>
  listModels(provider: AiProvider): Promise<AiResult<{ models: AiModel[] }>>
  test(): Promise<AiResult<{ ms: number }>>
  /** Throws an AiFailure when the target can't be used now. It sends nothing. */
  prepare(target: AiTarget): Promise<void>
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
  adapters: Record<AiProvider, ProviderAdapter>
  transport: Transport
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
  const { adapters, transport, secrets, keychainUsable } = deps
  const now = deps.now ?? Date.now
  const prefs = (): AiPrefs => deps.prefs()

  // Connection tests and speech requests in flight, so turning AI off or removing the key can stop
  // them.
  const tests = new Set<AbortController>()
  const syntheses = new Set<AbortController>()
  function abortInFlight(): void {
    for (const controller of tests) controller.abort()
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
    provider: AiProvider,
    key: string
  ): Promise<AiResult<{ models: AiModel[] }>> {
    const adapter = adapters[provider]
    try {
      const check: HttpRequest | undefined = adapter.keyCheckRequest?.(key)
      if (check) await transport.getJson(check)
      return { ok: true, models: await fetchPages(adapter, key) }
    } catch (error) {
      return { ok: false, error: toCode(adapter, error) }
    }
  }

  /** The target's key, read at call time and held only for that call. Throws when there is none to use. */
  async function keyFor({ provider }: AiTarget): Promise<string> {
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
    const key = await keyFor(target)
    if (signal.aborted) return
    const { provider, model } = target
    const adapter = adapters[provider]
    try {
      for await (const event of transport.stream(
        adapter.generateRequest(key, model, req),
        signal
      )) {
        const output = adapter.parseEvent(event)
        const steps = Array.isArray(output)
          ? (output as readonly StreamStep[])
          : [output as StreamStep]
        for (const step of steps) {
          if (step.type === 'skip') continue
          yield step
          if (step.type === 'end' || step.type === 'error') return
        }
      }
      // The stream closed without a closing event: it finished.
      if (!signal.aborted) yield { type: 'end' }
    } catch (error) {
      if (signal.aborted) return
      yield { type: 'error', error: toCode(adapter, error) }
    }
  }

  return {
    async status() {
      const p = prefs()
      const hasKey = {} as Record<AiProvider, boolean>
      for (const provider of AI_PROVIDERS)
        hasKey[provider] = await secrets.has(secretName(provider))
      return {
        enabled: p.enabled,
        provider: p.provider,
        model: p.provider ? (p.models[p.provider] ?? null) : null,
        hasKey,
        keychain: keychainUsable() ? 'ok' : 'unavailable'
      }
    },

    setPrefs(next) {
      if (!next.enabled) abortInFlight()
    },

    async saveKey(provider, rawKey) {
      if (!prefs().enabled) return { ok: false, error: { code: 'ai-off' } }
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
      // A connection test or a speech request is using the key being removed: stop it.
      if (provider === prefs().provider) abortInFlight()
      await secrets.delete(secretName(provider))
    },

    async listModels(provider) {
      if (!prefs().enabled) return { ok: false, error: { code: 'ai-off' } }
      if (!keychainUsable()) return { ok: false, error: { code: 'keychain-unavailable' } }
      const key = await secrets.get(secretName(provider))
      if (!key) return { ok: false, error: { code: 'ai-no-key' } }
      return listWith(provider, key)
    },

    async test() {
      const { enabled, provider, models } = prefs()
      if (!enabled) return { ok: false, error: { code: 'ai-off' } }
      if (!provider) return { ok: false, error: { code: 'ai-no-key' } }
      const model = models[provider]
      if (!model) return { ok: false, error: { code: 'ai-model-unavailable' } }
      const started = now()
      const controller = new AbortController()
      tests.add(controller)
      try {
        for await (const step of run({ provider, model }, TEST_REQUEST, controller.signal)) {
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

    async prepare(target) {
      await keyFor(target)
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
      const adapter = adapters[provider]
      const facts = canSpeak(provider) ? SPEECH_FACTS[provider] : undefined
      if (!facts || !adapter.speechRequest || !adapter.parseSpeech)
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
