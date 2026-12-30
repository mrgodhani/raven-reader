// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import {
  defaultAiPrefs,
  type AiPrefs,
  type AiProvider,
  type HostedProvider
} from '../../shared/ai/types'
import { SPEECH_FACTS } from '../../shared/ai/narration'
import { wavSeconds } from '../../shared/ai/wav'
import { HOSTED_PROVIDERS, PROVIDER_INFO } from '../../shared/ai/providers'
import type { SecretResult } from '../../shared/types'
import { adapters } from './adapters'
import type { HttpRequest, ProviderAdapter, SseEvent } from './adapters/types'
import { AiFailure } from './failure'
import { createAiService } from './service'
import { TransportFailure, TransportHttpError, type JsonOptions, type Transport } from './transport'

async function* none(): AsyncGenerator<never> {
  yield* []
}

const KEY = 'sk-test-SECRET-0123456789'
const fixtures = (provider: string, name: string): string =>
  readFileSync(join(__dirname, 'adapters', '__fixtures__', provider, name), 'utf8')

/** Server-sent events parsed out of a fixture, the way the transport would deliver them. */
function eventsOf(text: string): SseEvent[] {
  return text
    .split(/\n\n+/)
    .filter((block) => block.trim() && !block.startsWith(':'))
    .map((block) => {
      const event: SseEvent = { data: '' }
      const data: string[] = []
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event.event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).trim())
      }
      event.data = data.join('\n')
      return event
    })
}

function memorySecrets(initial: Record<string, string> = {}, writable = true) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    get: async (name: string) => map.get(name),
    has: async (name: string) => map.has(name),
    delete: async (name: string) => void map.delete(name),
    set: async (name: string, value: string): Promise<SecretResult> => {
      if (!writable) return { ok: false, error: 'unavailable' }
      map.set(name, value)
      return { ok: true }
    }
  }
}

interface Fake {
  transport: Transport
  requests: HttpRequest[]
  signals: AbortSignal[]
  /** What each getJson call was given besides the request. */
  jsonCalls: { signal?: AbortSignal; options?: JsonOptions }[]
}

type JsonOut = { status: number; json: unknown } | Error

function fakeTransport(options: {
  json?: (req: HttpRequest, signal?: AbortSignal) => JsonOut | Promise<JsonOut>
  stream?: (req: HttpRequest, signal: AbortSignal) => AsyncIterable<SseEvent>
}): Fake {
  const requests: HttpRequest[] = []
  const signals: AbortSignal[] = []
  const jsonCalls: Fake['jsonCalls'] = []
  const transport: Transport = {
    async getJson(req, signal, jsonOptions) {
      requests.push(req)
      jsonCalls.push({ signal, options: jsonOptions })
      const out = (await options.json?.(req, signal)) ?? { status: 200, json: {} }
      if (out instanceof Error) throw out
      return out
    },
    stream(req, signal) {
      requests.push(req)
      signals.push(signal)
      return options.stream?.(req, signal) ?? none()
    }
  }
  return { transport, requests, signals, jsonCalls }
}

const on = (provider: AiProvider | null, models: AiPrefs['models'] = {}): AiPrefs => ({
  ...defaultAiPrefs(),
  enabled: true,
  provider,
  models
})

const unreachable: Fake = {
  ...fakeTransport({}),
  transport: {
    getJson: () => Promise.reject(new Error('asked this computer')),
    stream: () => {
      throw new Error('asked this computer')
    }
  }
}

/** `prefs` is fixed, or a getter the test changes (main's mirror getter in the app). */
function service(
  fake: Fake,
  prefs: AiPrefs | (() => AiPrefs),
  secrets = memorySecrets(),
  extra: {
    keychainUsable?: () => boolean
    now?: () => number
    adapters?: Record<HostedProvider, ProviderAdapter>
    /** Ollama on this computer. A test that gives none must never reach it. */
    local?: Fake
  } = {}
) {
  return createAiService({
    adapters: extra.adapters ?? adapters,
    transport: fake.transport,
    local: (extra.local ?? unreachable).transport,
    secrets,
    prefs: typeof prefs === 'function' ? prefs : () => prefs,
    keychainUsable: extra.keychainUsable ?? (() => true),
    now: extra.now
  })
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const x of it) out.push(x)
  return out
}

const everything = (value: unknown): string =>
  [
    JSON.stringify(value),
    String(value),
    inspect(value, { depth: 8 }),
    (value as Error)?.stack
  ].join('\n')

const modelsJson: Record<HostedProvider, unknown> = {
  anthropic: JSON.parse(fixtures('anthropic', 'models-page2.json')),
  gemini: JSON.parse(fixtures('gemini', 'models-page2.json')),
  openai: JSON.parse(fixtures('openai', 'models.json')),
  openrouter: JSON.parse(fixtures('openrouter', 'models.json')),
  'ollama-cloud': JSON.parse(fixtures('ollama', 'tags-cloud.json'))
}

describe('saveKey', () => {
  it.each(HOSTED_PROVIDERS)(
    '%s: checks the key with the provider, then saves it as ai.<provider> and returns the models',
    async (provider) => {
      const fake = fakeTransport({ json: () => ({ status: 200, json: modelsJson[provider] }) })
      const secrets = memorySecrets()
      const svc = service(fake, on(provider), secrets)
      const result = await svc.saveKey(provider, `  ${KEY}  `)
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.models.length).toBeGreaterThan(0)
      expect(secrets.map.get(`ai.${provider}`)).toBe(KEY)
      // Every request went to this provider's host, and the key is in no URL.
      for (const req of fake.requests) {
        expect(new URL(req.url).host).toBe(PROVIDER_INFO[provider].host)
        expect(req.url).not.toContain(KEY)
      }
      expect(fake.requests.some((r) => JSON.stringify(r.headers).includes(KEY))).toBe(true)
    }
  )

  it('does not save a key the provider rejects', async () => {
    const fake = fakeTransport({
      json: () =>
        new TransportHttpError(401, {
          error: { type: 'authentication_error', message: `bad ${KEY}` }
        })
    })
    const secrets = memorySecrets()
    const result = await service(fake, on('anthropic'), secrets).saveKey('anthropic', KEY)
    expect(result).toEqual({ ok: false, error: { code: 'ai-auth' } })
    expect(secrets.map.size).toBe(0)
    expect(everything(result)).not.toContain(KEY)
  })

  it('does not save a key when the provider can’t be reached, and says why', async () => {
    const fake = fakeTransport({ json: () => new TransportFailure({ code: 'timeout' }) })
    const secrets = memorySecrets()
    expect(await service(fake, on('openai'), secrets).saveKey('openai', KEY)).toEqual({
      ok: false,
      error: { code: 'timeout' }
    })
    expect(secrets.map.size).toBe(0)
  })

  it('maps a thrown error that is not ours to network, with no message', async () => {
    const fake = fakeTransport({ json: () => new Error(`socket hang up ${KEY}`) })
    const result = await service(fake, on('openai')).saveKey('openai', KEY)
    expect(result).toEqual({ ok: false, error: { code: 'network' } })
    expect(everything(result)).not.toContain(KEY)
  })

  it('refuses with keychain-unavailable and sends and writes nothing', async () => {
    const fake = fakeTransport({})
    const secrets = memorySecrets()
    const svc = service(fake, on('openai'), secrets, { keychainUsable: () => false })
    expect(await svc.saveKey('openai', KEY)).toEqual({
      ok: false,
      error: { code: 'keychain-unavailable' }
    })
    expect(fake.requests).toHaveLength(0)
    expect(secrets.map.size).toBe(0)
  })

  it('reports keychain-unavailable when the store refuses the write, after the provider accepted', async () => {
    const fake = fakeTransport({ json: () => ({ status: 200, json: modelsJson.openai }) })
    const secrets = memorySecrets({}, false)
    expect(await service(fake, on('openai'), secrets).saveKey('openai', KEY)).toEqual({
      ok: false,
      error: { code: 'keychain-unavailable' }
    })
  })

  it('refuses a key of the wrong shape without sending it anywhere', async () => {
    const fake = fakeTransport({})
    for (const bad of ['short', 'has space inside-key', 'a'.repeat(2000)]) {
      expect(await service(fake, on('openai')).saveKey('openai', bad)).toEqual({
        ok: false,
        error: { code: 'ai-auth' }
      })
    }
    expect(fake.requests).toHaveLength(0)
  })

  it('sends nothing while AI is off', async () => {
    const fake = fakeTransport({})
    const svc = service(fake, { ...on('openai'), enabled: false })
    expect(await svc.saveKey('openai', KEY)).toEqual({ ok: false, error: { code: 'ai-off' } })
    expect(await svc.listModels('openai')).toEqual({ ok: false, error: { code: 'ai-off' } })
    expect(fake.requests).toHaveLength(0)
  })

  it('checks an OpenRouter key with GET /api/v1/key before listing', async () => {
    const fake = fakeTransport({ json: () => ({ status: 200, json: modelsJson.openrouter }) })
    await service(fake, on('openrouter')).saveKey('openrouter', KEY)
    expect(fake.requests[0].url).toBe('https://openrouter.ai/api/v1/key')
    expect(fake.requests[1].url).toBe('https://openrouter.ai/api/v1/models/user')
  })
})

describe('listModels', () => {
  it('follows pages and de-duplicates', async () => {
    const page1 = JSON.parse(fixtures('anthropic', 'models-page1.json'))
    const page2 = JSON.parse(fixtures('anthropic', 'models-page2.json'))
    const fake = fakeTransport({
      json: (req) => ({ status: 200, json: req.url.includes('after_id=') ? page2 : page1 })
    })
    const secrets = memorySecrets({ 'ai.anthropic': KEY })
    const result = await service(fake, on('anthropic'), secrets).listModels('anthropic')
    expect(result.ok && result.models.map((m) => m.id)).toEqual([
      'claude-haiku-5-5',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-no-name'
    ])
    expect(fake.requests).toHaveLength(2)
    expect(fake.requests[1].url).toContain('after_id=claude-2-gone')
  })

  it('stops following pages that never end', async () => {
    const fake = fakeTransport({
      json: () => ({
        status: 200,
        json: { data: [], has_more: true, last_id: String(Math.random()) }
      })
    })
    const secrets = memorySecrets({ 'ai.anthropic': KEY })
    await service(fake, on('anthropic'), secrets).listModels('anthropic')
    expect(fake.requests.length).toBeLessThanOrEqual(20)
  })

  it('says ai-no-key when no key is saved, and sends nothing', async () => {
    const fake = fakeTransport({})
    expect(await service(fake, on('openai')).listModels('openai')).toEqual({
      ok: false,
      error: { code: 'ai-no-key' }
    })
    expect(fake.requests).toHaveLength(0)
  })

  it('maps an HTTP failure through the adapter', async () => {
    const fake = fakeTransport({
      json: () => new TransportHttpError(429, { error: { code: 'rate_limit_exceeded' } })
    })
    const secrets = memorySecrets({ 'ai.openai': KEY })
    expect(await service(fake, on('openai'), secrets).listModels('openai')).toEqual({
      ok: false,
      error: { code: 'ai-rate-limit' }
    })
  })
})

describe('status and removeKey', () => {
  it('reports hasKey from the keychain, never storing a flag', async () => {
    const secrets = memorySecrets({ 'ai.gemini': KEY })
    const svc = service(fakeTransport({}), on('gemini', { gemini: 'g-1' }), secrets)
    expect(await svc.status()).toEqual({
      enabled: true,
      provider: 'gemini',
      model: 'g-1',
      hasKey: {
        anthropic: false,
        gemini: true,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok'
    })
    await svc.removeKey('gemini')
    expect((await svc.status()).hasKey.gemini).toBe(false)
  })

  it('reports an unusable keychain and no model', async () => {
    const svc = service(fakeTransport({}), on('openai'), memorySecrets(), {
      keychainUsable: () => false
    })
    expect(await svc.status()).toMatchObject({ model: null, keychain: 'unavailable' })
  })

  it('follows the preferences the renderer reports', async () => {
    // The live source stands in for main's mirror: the renderer's push changes it, then setPrefs.
    let current = defaultAiPrefs()
    const fake = fakeTransport({})
    const svc = service(fake, () => current)
    expect((await svc.status()).enabled).toBe(false)
    current = on('openai', { openai: 'gpt-5-mini' })
    svc.setPrefs(current)
    expect(await svc.status()).toMatchObject({
      enabled: true,
      provider: 'openai',
      model: 'gpt-5-mini'
    })
    // A change calls no provider.
    current = { ...current, enabled: false }
    svc.setPrefs(current)
    expect(fake.requests).toEqual([])
  })

  it('keeps no copy of the preferences: setPrefs only reacts', async () => {
    const svc = service(fakeTransport({}), defaultAiPrefs())
    svc.setPrefs(on('openai', { openai: 'gpt-5-mini' }))
    expect(await svc.status()).toMatchObject({ enabled: false, provider: null, model: null })
  })
})

describe('generate', () => {
  const req = (signal = new AbortController().signal, model = 'm') => ({
    target: { provider: 'openai' as const, model },
    system: 'S',
    input: 'I',
    maxOutputTokens: 100,
    signal
  })

  it('uses the target it is given, not the chosen provider, reading the key at call time', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield* eventsOf(fixtures('openai', 'stream-text.sse'))
      }
    })
    const secrets = memorySecrets({ 'ai.openai': 'first-key-0001' })
    const svc = service(fake, on('anthropic', { openai: 'other', anthropic: 'nope' }), secrets)
    const steps = await collect(svc.generate(req(undefined, 'gpt-5-mini')))
    expect(
      steps
        .filter((s) => s.type === 'text')
        .map((s) => (s as { text: string }).text)
        .join('')
    ).toBe('Hello, wörld!')
    expect(steps.at(-1)).toEqual({ type: 'end' })
    expect(fake.requests[0].url).toBe('https://api.openai.com/v1/responses')
    expect(JSON.parse(fake.requests[0].body as string).model).toBe('gpt-5-mini')
    expect(fake.requests[0].headers.authorization).toBe('Bearer first-key-0001')
    // The key is read again for the next call.
    secrets.map.set('ai.openai', 'second-key-0002')
    await collect(svc.generate(req()))
    expect(fake.requests[1].headers.authorization).toBe('Bearer second-key-0002')
  })

  it('throws ai-off and ai-no-key before sending anything, and prepare says so first', async () => {
    const fake = fakeTransport({})
    const secrets = memorySecrets({ 'ai.openai': KEY })
    const code = async (prefs: AiPrefs, s = secrets): Promise<string> => {
      const svc = service(fake, prefs, s)
      const early = await svc
        .prepare(req().target, req().signal)
        .catch((e: AiFailure) => e.error.code)
      try {
        await collect(svc.generate(req()))
      } catch (e) {
        expect(e).toBeInstanceOf(AiFailure)
        expect(early).toBe((e as AiFailure).error.code)
        return (e as AiFailure).error.code
      }
      return 'none'
    }
    expect(await code({ ...on('openai', { openai: 'm' }), enabled: false })).toBe('ai-off')
    expect(await code(on('openai', { openai: 'm' }), memorySecrets())).toBe('ai-no-key')
    expect(fake.requests).toHaveLength(0)
  })

  it('turns a completed stream with no text into ai-empty', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield { event: 'response.completed', data: '{"type":"response.completed"}' }
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await collect(svc.generate(req()))).toEqual([
      { type: 'error', error: { code: 'ai-empty' } }
    ])
  })

  it('treats a stream that just closes as finished', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield { data: '{"type":"response.output_text.delta","delta":"Hi"}' }
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await collect(svc.generate(req()))).toEqual([
      { type: 'text', text: 'Hi' },
      { type: 'end' }
    ])
  })

  it('maps an HTTP error through the adapter, as a step', async () => {
    const fake = fakeTransport({
      stream: () => {
        throw new TransportHttpError(429, { error: { code: 'insufficient_quota' } })
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await collect(svc.generate(req()))).toEqual([
      { type: 'error', error: { code: 'ai-quota' } }
    ])
  })

  it('maps a transport failure partway, keeping the text before it', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield { data: '{"type":"response.output_text.delta","delta":"Part"}' }
        throw new TransportFailure({ code: 'too-large' })
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await collect(svc.generate(req()))).toEqual([
      { type: 'text', text: 'Part' },
      { type: 'error', error: { code: 'too-large' } }
    ])
  })

  it('stops quietly when aborted: no error, no end', async () => {
    const controller = new AbortController()
    const fake = fakeTransport({
      stream: async function* (_req, signal) {
        yield { data: '{"type":"response.output_text.delta","delta":"One"}' }
        controller.abort()
        if (signal.aborted) throw new Error('aborted')
        yield { data: '{"type":"response.completed"}' }
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await collect(svc.generate(req(controller.signal)))).toEqual([
      { type: 'text', text: 'One' }
    ])
  })

  it('refuses when the keychain is unusable', async () => {
    const svc = service(
      fakeTransport({}),
      on('openai', { openai: 'm' }),
      memorySecrets({ 'ai.openai': KEY }),
      {
        keychainUsable: () => false
      }
    )
    await expect(collect(svc.generate(req()))).rejects.toMatchObject({
      error: { code: 'keychain-unavailable' }
    })
  })
})

describe('test', () => {
  it('needs a provider and a model, and sends nothing without them', async () => {
    const fake = fakeTransport({})
    const secrets = memorySecrets({ 'ai.openai': KEY })
    const code = async (p: AiPrefs): Promise<unknown> => service(fake, p, secrets).test()
    expect(await code(on(null))).toEqual({ ok: false, error: { code: 'ai-no-key' } })
    expect(await code(on('openai'))).toEqual({
      ok: false,
      error: { code: 'ai-model-unavailable' }
    })
    expect(fake.requests).toHaveLength(0)
  })

  const hanging = (): Parameters<typeof fakeTransport>[0] => ({
    stream: async function* (_req, signal) {
      yield { data: '{"type":"message_start","message":{"usage":{}}}' }
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    }
  })

  it('is stopped when the key is removed, and says the key is gone', async () => {
    const fake = fakeTransport(hanging())
    const svc = service(
      fake,
      on('anthropic', { anthropic: 'm' }),
      memorySecrets({ 'ai.anthropic': KEY })
    )
    const pending = svc.test()
    await new Promise((r) => setTimeout(r, 0))
    await svc.removeKey('anthropic')
    expect(await pending).toEqual({ ok: false, error: { code: 'ai-no-key' } })
    expect(fake.signals[0].aborted).toBe(true)
  })

  it('is stopped when AI is turned off', async () => {
    const fake = fakeTransport(hanging())
    let current = on('anthropic', { anthropic: 'm' })
    const svc = service(fake, () => current, memorySecrets({ 'ai.anthropic': KEY }))
    const pending = svc.test()
    await new Promise((r) => setTimeout(r, 0))
    current = { ...on('anthropic', { anthropic: 'm' }), enabled: false }
    svc.setPrefs(current)
    expect(await pending).toEqual({ ok: false, error: { code: 'ai-off' } })
    expect(fake.signals[0].aborted).toBe(true)
  })

  it('is not stopped by a change that keeps AI on', async () => {
    let t = 0
    let release: () => void = () => {}
    const fake = fakeTransport({
      stream: async function* () {
        await new Promise<void>((resolve) => (release = resolve))
        yield* eventsOf(fixtures('anthropic', 'stream-text.sse'))
      }
    })
    let current = on('anthropic', { anthropic: 'm' })
    const svc = service(fake, () => current, memorySecrets({ 'ai.anthropic': KEY }), {
      now: () => t++
    })
    const pending = svc.test()
    await new Promise((r) => setTimeout(r, 0))
    current = { ...current, outputLanguage: 'article' }
    svc.setPrefs(current)
    expect(fake.signals[0].aborted).toBe(false)
    release()
    expect((await pending).ok).toBe(true)
  })

  it('succeeds on a completed stream and reports the elapsed milliseconds', async () => {
    let t = 1000
    const fake = fakeTransport({
      stream: async function* () {
        t += 1234
        yield* eventsOf(fixtures('anthropic', 'stream-text.sse'))
      }
    })
    const svc = service(
      fake,
      on('anthropic', { anthropic: 'claude-haiku-5-5' }),
      memorySecrets({ 'ai.anthropic': KEY }),
      {
        now: () => t
      }
    )
    expect(await svc.test()).toEqual({ ok: true, ms: 1234 })
    const body = JSON.parse(fake.requests[0].body as string)
    expect(body.max_tokens).toBeLessThanOrEqual(64)
  })

  it('succeeds even when the model wrote no text', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield { data: '{"type":"response.completed"}' }
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await svc.test()).toMatchObject({ ok: true })
  })

  it('succeeds when the tiny budget was used up (truncated)', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield {
          data: '{"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}'
        }
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await svc.test()).toMatchObject({ ok: true })
  })

  it.each([
    [
      'ai-off',
      { ...on('openai', { openai: 'm' }), enabled: false },
      memorySecrets({ 'ai.openai': KEY })
    ],
    ['ai-no-key', on('openai', { openai: 'm' }), memorySecrets()],
    ['ai-model-unavailable', on('openai', {}), memorySecrets({ 'ai.openai': KEY })]
  ])('fails with %s as a result, not a throw', async (code, prefs, secrets) => {
    expect(await service(fakeTransport({}), prefs, secrets).test()).toEqual({
      ok: false,
      error: { code }
    })
  })

  it('fails with the coded error of a stream failure', async () => {
    const fake = fakeTransport({
      stream: () => {
        throw new TransportHttpError(404, { error: { code: 'model_not_found' } })
      }
    })
    const svc = service(fake, on('openai', { openai: 'm' }), memorySecrets({ 'ai.openai': KEY }))
    expect(await svc.test()).toEqual({ ok: false, error: { code: 'ai-model-unavailable' } })
  })
})

describe('the key never leaks', () => {
  it('appears in no result or thrown error, however things fail', async () => {
    const failures: (() => unknown)[] = [
      () =>
        new TransportHttpError(401, { error: { message: `Incorrect API key provided: ${KEY}` } }),
      () => new TransportFailure({ code: 'network' }),
      () => new Error(`ECONNRESET ${KEY}`)
    ]
    for (const make of failures) {
      const fake = fakeTransport({
        json: () => make() as Error,
        stream: () => {
          throw make()
        }
      })
      const secrets = memorySecrets({ 'ai.openai': KEY })
      const svc = service(fake, on('openai', { openai: 'm' }), secrets)
      const out = [
        await svc.saveKey('openai', KEY),
        await svc.listModels('openai'),
        await svc.test(),
        await collect(
          svc.generate({
            target: { provider: 'openai', model: 'm' },
            system: '',
            input: '',
            maxOutputTokens: 1,
            signal: new AbortController().signal
          })
        ),
        await svc.status()
      ]
      expect(everything(out)).not.toContain(KEY)
    }
  })

  it('does not log', async () => {
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) =>
      vi.spyOn(console, m)
    )
    const fake = fakeTransport({ json: () => new Error(KEY) })
    await service(fake, on('openai'), memorySecrets()).saveKey('openai', KEY)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    spies.forEach((s) => s.mockRestore())
  })
})

describe('synthesize', () => {
  const SPEECH = SPEECH_FACTS.gemini!
  const SENTINEL_KEY = 'AIzaSy-SENTINEL-KEY-do-not-leak-0001'
  const SENTINEL_TEXT = 'SENTINEL-ARTICLE-TEXT the quick brown fox'

  /** A 24 kHz mono 16-bit PCM WAV of `seconds` seconds. */
  function makeWav(seconds: number, fill = 0): Uint8Array {
    const dataBytes = Math.round(seconds * 24000) * 2
    const out = new Uint8Array(44 + dataBytes)
    const view = new DataView(out.buffer)
    const text = (at: number, s: string): void => {
      for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i)
    }
    text(0, 'RIFF')
    view.setUint32(4, 36 + dataBytes, true)
    text(8, 'WAVE')
    text(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 24000, true)
    view.setUint32(28, 48000, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    text(36, 'data')
    view.setUint32(40, dataBytes, true)
    out.fill(fill, 44)
    return out
  }

  const speechFixture = (name: string): unknown => JSON.parse(fixtures('gemini-speech', name))

  /** The documented reply carrying `wav`. */
  function reply(wav: Uint8Array): unknown {
    const json = speechFixture('reply-audio.json') as { steps: { content: { data: unknown }[] }[] }
    json.steps[0].content[0].data = Buffer.from(wav).toString('base64')
    return json
  }

  const ok = (wav = makeWav(1.5)) => ({ status: 200, json: reply(wav) })
  const keyed = () => memorySecrets({ 'ai.gemini': SENTINEL_KEY })
  const gemini = (models: AiPrefs['models'] = {}): AiPrefs => on('gemini', models)
  const args = (over: Partial<{ text: string; voice: string; signal: AbortSignal }> = {}) => ({
    text: SENTINEL_TEXT,
    voice: 'Puck',
    signal: new AbortController().signal,
    ...over
  })
  const bodyOf = (
    req: HttpRequest
  ): { model: string; input: unknown; generation_config: unknown } => JSON.parse(req.body as string)

  /** A getJson that waits for its signal and then fails the way the transport does. */
  const hangingJson = (): Parameters<typeof fakeTransport>[0] => ({
    json: (_req, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
  })

  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

  it('speaks with the table’s model, never the chat model, and returns the WAV', async () => {
    const wav = makeWav(1.5)
    const fake = fakeTransport({ json: () => ok(wav) })
    const svc = service(fake, gemini({ gemini: 'gemini-3-pro-chat' }), keyed())
    const result = await svc.synthesize(args())
    expect(result).toEqual({ ok: true, wav, provider: 'gemini', model: SPEECH.model })
    if (!result.ok) throw new Error('expected ok')
    expect(result.wav).toBeInstanceOf(Uint8Array)
    expect(wavSeconds(result.wav)).toBeCloseTo(1.5)
    expect(fake.requests).toHaveLength(1)
    const body = bodyOf(fake.requests[0])
    expect(body.model).toBe(SPEECH.model)
    expect(JSON.stringify(body)).not.toContain('gemini-3-pro-chat')
    expect(JSON.stringify(body.input)).toContain(SENTINEL_TEXT)
    expect(JSON.stringify(body.generation_config)).toContain('Puck')
    // The key goes in a header only.
    expect(fake.requests[0].url).not.toContain(SENTINEL_KEY)
    expect(JSON.stringify(fake.requests[0].headers)).toContain(SENTINEL_KEY)
  })

  it('sends one request with a 16 MB cap, a 90 s timeout and a signal', async () => {
    const fake = fakeTransport({ json: () => ok() })
    await service(fake, gemini(), keyed()).synthesize(args())
    expect(fake.jsonCalls).toHaveLength(1)
    expect(fake.jsonCalls[0].options).toEqual({ maxBytes: 16 * 1024 * 1024, timeoutMs: 90_000 })
    expect(fake.jsonCalls[0].signal).toBeInstanceOf(AbortSignal)
  })

  it('reads the key on every call', async () => {
    const fake = fakeTransport({ json: () => ok() })
    const secrets = memorySecrets({ 'ai.gemini': 'first-key-0001' })
    const svc = service(fake, gemini(), secrets)
    await svc.synthesize(args())
    secrets.map.set('ai.gemini', 'second-key-0002')
    await svc.synthesize(args())
    expect(JSON.stringify(fake.requests[0].headers)).toContain('first-key-0001')
    expect(JSON.stringify(fake.requests[1].headers)).toContain('second-key-0002')
  })

  it('falls back to the default voice for one the provider does not have', async () => {
    const fake = fakeTransport({ json: () => ok() })
    const svc = service(fake, gemini(), keyed())
    for (const voice of ['NotAVoice', '', 'kore', '__proto__']) {
      expect((await svc.synthesize(args({ voice }))).ok).toBe(true)
    }
    for (const req of fake.requests) {
      const config = JSON.stringify(bodyOf(req).generation_config)
      expect(config).toContain(`"${SPEECH.defaultVoice}"`)
    }
  })

  describe('refuses before any request', () => {
    type Make = (fake: Fake) => ReturnType<typeof service>
    const muteGemini = (): ProviderAdapter => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { speechRequest, parseSpeech, ...mute } = adapters.gemini
      return mute
    }
    const refusals: [string, string, Make][] = [
      ['AI off', 'ai-off', (f) => service(f, { ...gemini(), enabled: false }, keyed())],
      ['no provider', 'ai-no-key', (f) => service(f, on(null), keyed())],
      [
        'a provider with no speech row',
        'speech-unsupported',
        (f) =>
          service(f, on('openai', { openai: 'gpt-5-mini' }), memorySecrets({ 'ai.openai': KEY }))
      ],
      [
        'an adapter with no speech methods',
        'speech-unsupported',
        (f) => service(f, gemini(), keyed(), { adapters: { ...adapters, gemini: muteGemini() } })
      ],
      [
        'an unusable keychain',
        'keychain-unavailable',
        (f) => service(f, gemini(), keyed(), { keychainUsable: () => false })
      ],
      ['no stored key', 'ai-no-key', (f) => service(f, gemini(), memorySecrets())]
    ]

    it.each(refusals)('%s: %s', async (_name, code, make) => {
      const fake = fakeTransport({ json: () => ok() })
      expect(await make(fake).synthesize(args())).toEqual({ ok: false, error: { code } })
      expect(fake.requests).toHaveLength(0)
    })

    it.each(['', '   ', '\n\t '])('no text (%j): no-text', async (text) => {
      const fake = fakeTransport({ json: () => ok() })
      expect(await service(fake, gemini(), keyed()).synthesize(args({ text }))).toEqual({
        ok: false,
        error: { code: 'no-text' }
      })
      expect(fake.requests).toHaveLength(0)
    })

    it('checks in order: off before an unsupported provider before the keychain', async () => {
      const fake = fakeTransport({})
      const off = { ...on('openai'), enabled: false }
      expect(
        await service(fake, off, memorySecrets(), { keychainUsable: () => false }).synthesize(
          args({ text: '' })
        )
      ).toEqual({ ok: false, error: { code: 'ai-off' } })
      expect(
        await service(fake, on('openai'), memorySecrets(), {
          keychainUsable: () => false
        }).synthesize(args({ text: '' }))
      ).toEqual({ ok: false, error: { code: 'speech-unsupported' } })
      expect(
        await service(fake, gemini(), memorySecrets(), { keychainUsable: () => false }).synthesize(
          args({ text: '' })
        )
      ).toEqual({ ok: false, error: { code: 'keychain-unavailable' } })
      expect(await service(fake, gemini(), memorySecrets()).synthesize(args({ text: '' }))).toEqual(
        { ok: false, error: { code: 'ai-no-key' } }
      )
      expect(fake.requests).toHaveLength(0)
    })
  })

  describe('failures are codes', () => {
    it.each([
      ['error-401.json', 401, 'ai-auth'],
      ['error-429-minute.json', 429, 'ai-rate-limit'],
      ['error-500-internal.json', 500, 'ai-overloaded']
    ])('%s maps through the adapter', async (name, status) => {
      const body = speechFixture(name)
      const fake = fakeTransport({ json: () => new TransportHttpError(status, body) })
      const result = await service(fake, gemini(), keyed()).synthesize(args())
      expect(result).toEqual({ ok: false, error: adapters.gemini.mapError(status, body) })
    })

    it.each(['timeout', 'network', 'too-large'] as const)(
      'a transport failure (%s) keeps its code',
      async (code) => {
        const fake = fakeTransport({ json: () => new TransportFailure({ code }) })
        expect(await service(fake, gemini(), keyed()).synthesize(args())).toEqual({
          ok: false,
          error: { code }
        })
      }
    )

    it('a reply with no usable audio is ai-empty', async () => {
      for (const json of [
        speechFixture('reply-text-only.json'),
        speechFixture('reply-no-steps.json'),
        reply(new TextEncoder().encode('not a wav')),
        reply(makeWav(0.2))
      ]) {
        const fake = fakeTransport({ json: () => ({ status: 200, json }) })
        expect(await service(fake, gemini(), keyed()).synthesize(args())).toEqual({
          ok: false,
          error: { code: 'ai-empty' }
        })
      }
    })

    it('an unknown thrown error is network', async () => {
      const fake = fakeTransport({ json: () => new Error('socket hang up') })
      expect(await service(fake, gemini(), keyed()).synthesize(args())).toEqual({
        ok: false,
        error: { code: 'network' }
      })
    })
  })

  describe('stopping', () => {
    it('a caller abort returns check-failed quietly, and the transport saw it', async () => {
      const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) =>
        vi.spyOn(console, m)
      )
      const controller = new AbortController()
      const fake = fakeTransport(hangingJson())
      const pending = service(fake, gemini(), keyed()).synthesize(
        args({ signal: controller.signal })
      )
      await tick()
      controller.abort()
      expect(await pending).toEqual({ ok: false, error: { code: 'check-failed' } })
      expect(fake.jsonCalls[0].signal?.aborted).toBe(true)
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
      spies.forEach((s) => s.mockRestore())
    })

    it('a signal already aborted sends nothing', async () => {
      const controller = new AbortController()
      controller.abort()
      const fake = fakeTransport({ json: () => ok() })
      expect(
        await service(fake, gemini(), keyed()).synthesize(args({ signal: controller.signal }))
      ).toEqual({ ok: false, error: { code: 'check-failed' } })
      expect(fake.requests).toHaveLength(0)
    })

    it('turning AI off aborts calls in flight, and later calls refuse with ai-off', async () => {
      let current = gemini()
      const fake = fakeTransport(hangingJson())
      const svc = service(fake, () => current, keyed())
      const first = svc.synthesize(args())
      const second = svc.synthesize(args())
      await tick()
      current = { ...current, enabled: false }
      svc.setPrefs(current)
      expect(await first).toEqual({ ok: false, error: { code: 'ai-off' } })
      expect(await second).toEqual({ ok: false, error: { code: 'ai-off' } })
      expect(fake.jsonCalls.every((c) => c.signal?.aborted)).toBe(true)
      expect(await svc.synthesize(args())).toEqual({ ok: false, error: { code: 'ai-off' } })
      expect(fake.requests).toHaveLength(2)
    })

    it('a change that keeps AI on does not stop it', async () => {
      let current = gemini()
      let release: (value: JsonOut) => void = () => {}
      const fake = fakeTransport({ json: () => new Promise<JsonOut>((r) => (release = r)) })
      const svc = service(fake, () => current, keyed())
      const pending = svc.synthesize(args())
      await tick()
      current = { ...current, outputLanguage: 'article' }
      svc.setPrefs(current)
      expect(fake.jsonCalls[0].signal?.aborted).toBe(false)
      release(ok())
      expect((await pending).ok).toBe(true)
    })
  })

  it('two concurrent calls keep their own text, voice, signal and audio', async () => {
    const releases: ((value: JsonOut) => void)[] = []
    const fake = fakeTransport({ json: () => new Promise<JsonOut>((r) => releases.push(r)) })
    const svc = service(fake, gemini(), keyed())
    const a = new AbortController()
    const b = new AbortController()
    const first = svc.synthesize({ text: 'First text', voice: 'Puck', signal: a.signal })
    const second = svc.synthesize({ text: 'Second text', voice: 'Charon', signal: b.signal })
    await tick()
    expect(releases).toHaveLength(2)
    const wavA = makeWav(1.2, 1)
    const wavB = makeWav(2, 2)
    // Answered in reverse order; aborting one leaves the other alone.
    releases[1](ok(wavB))
    a.abort()
    expect(fake.jsonCalls[1].signal?.aborted).toBe(false)
    releases[0](ok(wavA))
    const [ra, rb] = await Promise.all([first, second])
    expect(rb).toEqual({ ok: true, wav: wavB, provider: 'gemini', model: SPEECH.model })
    // The first was aborted by its caller, so it carries no data even though audio arrived.
    expect(ra).toEqual({ ok: false, error: { code: 'check-failed' } })
    expect(JSON.stringify(bodyOf(fake.requests[0]))).toContain('First text')
    expect(JSON.stringify(bodyOf(fake.requests[0]))).toContain('Puck')
    expect(JSON.stringify(bodyOf(fake.requests[1]))).toContain('Second text')
    expect(JSON.stringify(bodyOf(fake.requests[1]))).toContain('Charon')
  })

  describe('the key and the text never leak', () => {
    const echo = { error: { message: `bad key ${SENTINEL_KEY} for "${SENTINEL_TEXT}"` } }
    const failures: [string, Parameters<typeof fakeTransport>[0]][] = [
      ['success', { json: () => ok() }],
      ['401', { json: () => new TransportHttpError(401, echo) }],
      ['429', { json: () => new TransportHttpError(429, echo) }],
      ['500', { json: () => new TransportHttpError(500, echo) }],
      ['timeout', { json: () => new TransportFailure({ code: 'timeout' }) }],
      ['network', { json: () => new Error(`ECONNRESET ${SENTINEL_KEY} ${SENTINEL_TEXT}`) }],
      [
        'bad audio',
        { json: () => ({ status: 200, json: { steps: [{ content: [{ text: SENTINEL_TEXT }] }] } }) }
      ]
    ]

    it.each(failures)('%s: not in the result, a throw or the console', async (_name, fake) => {
      const spies = (['log', 'warn', 'error', 'info', 'debug', 'trace'] as const).map((m) =>
        vi.spyOn(console, m)
      )
      try {
        let out: unknown
        try {
          out = await service(fakeTransport(fake), gemini(), keyed()).synthesize(args())
        } catch (error) {
          out = error
          expect.fail('synthesize threw')
        }
        const text = everything(out)
        expect(text).not.toContain(SENTINEL_KEY)
        expect(text).not.toContain('SENTINEL-ARTICLE-TEXT')
        for (const spy of spies) expect(spy).not.toHaveBeenCalled()
      } finally {
        spies.forEach((s) => s.mockRestore())
      }
    })

    it('a caller abort leaks nothing either', async () => {
      const controller = new AbortController()
      const pending = service(fakeTransport(hangingJson()), gemini(), keyed()).synthesize(
        args({ signal: controller.signal })
      )
      await tick()
      controller.abort()
      const text = everything(await pending)
      expect(text).not.toContain(SENTINEL_KEY)
      expect(text).not.toContain('SENTINEL-ARTICLE-TEXT')
    })
  })
})

describe('Ollama on this computer', () => {
  const AT = 'http://127.0.0.1:11434'
  const local = (model: string | null = 'qwen3:4b'): AiPrefs => ({
    ...on('ollama', model ? { ollama: model } : {}),
    ollamaAddress: AT
  })
  const target = { provider: 'ollama' as const, model: 'qwen3:4b', address: AT }
  const signal = new AbortController().signal
  const say = (content: string): SseEvent => ({
    data: JSON.stringify({ message: { content }, done: false })
  })
  const done = (reason = 'stop'): SseEvent => ({
    data: JSON.stringify({ message: { content: '' }, done: true, done_reason: reason })
  })
  const replies = (over: Record<string, JsonOut> = {}) =>
    fakeTransport({
      json: (req) => {
        const path = new URL(req.url).pathname
        const usual: Record<string, unknown> = {
          '/api/version': { version: '0.40.26' },
          '/api/tags': { models: [{ name: 'qwen3:4b', capabilities: ['completion'] }] },
          '/api/show': {
            capabilities: ['completion', 'thinking'],
            model_info: { 'general.architecture': 'q', 'q.context_length': 8192 }
          }
        }
        return over[path] ?? { status: 200, json: usual[path] }
      },
      stream: async function* () {
        yield say('OK')
        yield done()
      }
    })
  /** No key, no keychain, and a hosted transport that must stay silent. */
  function rig(fake: Fake, prefs: AiPrefs | (() => AiPrefs) = local()) {
    const hosted = fakeTransport({})
    const svc = service(hosted, prefs, memorySecrets(), {
      local: fake,
      keychainUsable: () => false
    })
    return { svc, hosted }
  }
  const http = (status: number, error = 'x'): Error => new TransportHttpError(status, { error })
  const paths = (fake: Fake): string[] => fake.requests.map((r) => new URL(r.url).pathname)
  const ask = { system: 's', input: 'i', maxOutputTokens: 9, contextTokens: 8192 }

  it('connects, prepares, writes and tests with no key and no keychain', async () => {
    const fake = replies()
    const { svc, hosted } = rig(fake)
    expect(await svc.listModels('ollama')).toEqual({
      ok: true,
      models: [{ id: 'qwen3:4b', name: 'qwen3:4b' }]
    })
    expect(await svc.prepare(target, signal)).toEqual({ window: 8192, thinking: true })
    expect(await collect(svc.generate({ target, signal, ...ask }))).toEqual([
      { type: 'text', text: 'OK' },
      { type: 'end' }
    ])
    expect((await svc.test()).ok).toBe(true)
    expect(paths(fake)).toEqual([
      '/api/version',
      '/api/tags',
      '/api/show',
      '/api/chat',
      '/api/show',
      '/api/chat'
    ])
    for (const r of fake.requests) expect(new URL(r.url).origin).toBe(AT)
    // The test asks for the window the features will, so the model isn't loaded twice.
    const bodies = fake.requests.filter((r) => r.url.endsWith('/chat')).map((r) => r.body as string)
    for (const body of bodies) {
      expect(JSON.parse(body)).toMatchObject({
        model: 'qwen3:4b:local',
        truncate: false,
        shift: false,
        options: { num_ctx: 8192 }
      })
    }
    expect(hosted.requests).toHaveLength(0)
  })

  it('takes no key, and never says it has one', async () => {
    const secrets = memorySecrets({ 'ai.ollama': KEY })
    const svc = service(fakeTransport({}), local(), secrets, { local: replies() })
    expect(await svc.saveKey('ollama', KEY)).toEqual({ ok: false, error: { code: 'check-failed' } })
    await svc.removeKey('ollama')
    expect((await svc.status()).hasKey.ollama).toBe(false)
  })

  const gone = new TransportFailure({ code: 'network' })
  const cut = new TransportFailure({ code: 'network' }, true)
  const slow = new TransportFailure({ code: 'timeout' })
  it.each<[string, Record<string, JsonOut>, string]>([
    ['nothing there', { '/api/version': gone }, 'ollama-unreachable'],
    ['something silent', { '/api/version': slow }, 'ollama-unreachable'],
    ['a page that isn’t JSON', { '/api/version': cut }, 'ollama-not-found'],
    ['a redirect', { '/api/version': http(302) }, 'ollama-not-found'],
    ['another server', { '/api/version': { status: 200, json: {} } }, 'ollama-not-found'],
    [
      'an old one',
      { '/api/version': { status: 200, json: { version: '0.9.1' } } },
      'ollama-outdated'
    ],
    ['a failing list', { '/api/tags': http(500) }, 'ollama-failed'],
    ['a list that isn’t one', { '/api/tags': { status: 200, json: 'x' } }, 'ollama-failed']
  ])('Connect finds %s', async (_name, over, code) => {
    expect(await rig(replies(over)).svc.listModels('ollama')).toEqual({
      ok: false,
      error: { code }
    })
  })

  it.each<[string, JsonOut, string]>([
    ['not running', gone, 'ollama-unreachable'],
    ['a removed model', http(404), 'ai-model-unavailable'],
    [
      'a model that runs elsewhere',
      { status: 200, json: { remote_host: 'x' } },
      'ollama-cloud-model'
    ]
  ])('refuses a job before it starts: %s', async (_name, reply, code) => {
    const { svc } = rig(replies({ '/api/show': reply }))
    await expect(svc.prepare(target, signal)).rejects.toMatchObject({ error: { code } })
  })

  it('refuses a cloud model by its name, asking nothing', async () => {
    const fake = replies()
    const cloud = { ...target, model: 'gpt-oss:20b-cloud' }
    await expect(rig(fake).svc.prepare(cloud, signal)).rejects.toMatchObject({
      error: { code: 'ollama-cloud-model' }
    })
    expect(fake.requests).toHaveLength(0)
  })

  async function* throwing(error: Error): AsyncGenerator<SseEvent> {
    yield* []
    throw error
  }
  it.each<[string, () => AsyncIterable<SseEvent>, string]>([
    ['refused', () => throwing(gone), 'ollama-unreachable'],
    ['slow to load', () => throwing(slow), 'ollama-timeout'],
    [
      'slow midway',
      () => throwing(new TransportFailure({ code: 'timeout' }, true)),
      'ollama-timeout'
    ],
    ['too big', () => throwing(new TransportFailure({ code: 'too-large' }, true)), 'ollama-failed'],
    ['cut off', () => throwing(cut), 'ollama-failed'],
    ['out of memory', () => throwing(http(500)), 'ollama-failed'],
    ['busy', () => throwing(http(503)), 'ai-overloaded'],
    ['too long', () => throwing(http(400, 'exceed_context_size_error')), 'ai-too-long']
  ])('a chat that is %s', async (_name, stream, code) => {
    const { svc } = rig(fakeTransport({ stream }))
    const steps = await collect(svc.generate({ target, signal, ...ask }))
    expect(steps).toEqual([{ type: 'error', error: { code } }])
  })

  it('takes a stream that just closes for a failure, not an answer', async () => {
    const { svc } = rig(
      fakeTransport({
        stream: async function* () {
          yield say('Half')
        }
      })
    )
    expect(await collect(svc.generate({ target, signal, ...ask }))).toEqual([
      { type: 'text', text: 'Half' },
      { type: 'error', error: { code: 'ollama-failed' } }
    ])
  })

  it('asks nothing while AI is off, or with no model', async () => {
    const fake = replies()
    const off = rig(fake, { ...local(), enabled: false }).svc
    expect(await off.listModels('ollama')).toEqual({ ok: false, error: { code: 'ai-off' } })
    await expect(off.prepare(target, signal)).rejects.toMatchObject({ error: { code: 'ai-off' } })
    expect(await rig(fake, local(null)).svc.test()).toEqual({
      ok: false,
      error: { code: 'ai-model-unavailable' }
    })
    expect(fake.requests).toHaveLength(0)
  })

  it('stops a test when the address it asked is no longer the one saved', async () => {
    const fake = fakeTransport({
      json: () => ({ status: 200, json: {} }),
      stream: async function* (_req, s) {
        yield* []
        await new Promise((resolve) => s.addEventListener('abort', resolve, { once: true }))
      }
    })
    let prefs = local()
    const { svc } = rig(fake, () => prefs)
    const run = svc.test()
    await vi.waitFor(() => expect(fake.signals).toHaveLength(1))
    svc.setPrefs(prefs)
    expect(fake.signals[0].aborted).toBe(false)
    prefs = { ...prefs, ollamaAddress: 'http://127.0.0.1:8080' }
    svc.setPrefs(prefs)
    expect(fake.signals[0].aborted).toBe(true)
    expect((await run).ok).toBe(false)
  })
})

describe('Ollama Cloud', () => {
  const target = { provider: 'ollama-cloud' as const, model: 'hy4' }
  const secrets = () => memorySecrets({ 'ai.ollama-cloud': KEY })

  it('refuses a wrong key though the model list is public', async () => {
    const fake = fakeTransport({
      json: (req) =>
        req.url.endsWith('/balance')
          ? new TransportHttpError(401, { error: 'invalid credentials' })
          : { status: 200, json: modelsJson['ollama-cloud'] }
    })
    const kept = memorySecrets()
    expect(await service(fake, on('ollama-cloud'), kept).saveKey('ollama-cloud', KEY)).toEqual({
      ok: false,
      error: { code: 'ai-auth' }
    })
    expect(kept.map.size).toBe(0)
  })

  it('accepts a key whose plan has no balance to show', async () => {
    const fake = fakeTransport({
      json: (req) =>
        req.url.endsWith('/balance')
          ? new TransportHttpError(403, null)
          : { status: 200, json: modelsJson['ollama-cloud'] }
    })
    const kept = memorySecrets()
    const result = await service(fake, on('ollama-cloud'), kept).saveKey('ollama-cloud', KEY)
    expect(result.ok).toBe(true)
    expect(kept.map.get('ai.ollama-cloud')).toBe(KEY)
  })

  it('is hosted: no limits to fit, and a cut stream is a network failure', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield { data: '{"message":{"content":"Half"},"done":false}' }
      }
    })
    const svc = service(fake, on('ollama-cloud', { 'ollama-cloud': 'hy4' }), secrets())
    const signal = new AbortController().signal
    expect(await svc.prepare(target, signal)).toBeNull()
    const req = { target, signal, system: 's', input: 'i', maxOutputTokens: 9 }
    expect(await collect(svc.generate(req))).toEqual([
      { type: 'text', text: 'Half' },
      { type: 'error', error: { code: 'network' } }
    ])
    expect(JSON.parse(fake.requests[0].body as string).options).toEqual({ num_predict: 9 })
  })
})
