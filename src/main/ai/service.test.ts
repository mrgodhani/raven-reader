// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { AI_PROVIDERS, defaultAiPrefs, type AiPrefs, type AiProvider } from '../../shared/ai/types'
import { PROVIDER_INFO } from '../../shared/ai/providers'
import type { SecretResult } from '../../shared/types'
import { adapters } from './adapters'
import type { HttpRequest, SseEvent } from './adapters/types'
import { AiFailure } from './failure'
import { createAiService } from './service'
import { TransportFailure, TransportHttpError, type Transport } from './transport'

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
}

function fakeTransport(options: {
  json?: (req: HttpRequest) => { status: number; json: unknown } | Error
  stream?: (req: HttpRequest, signal: AbortSignal) => AsyncIterable<SseEvent>
}): Fake {
  const requests: HttpRequest[] = []
  const signals: AbortSignal[] = []
  const transport: Transport = {
    async getJson(req) {
      requests.push(req)
      const out = options.json?.(req) ?? { status: 200, json: {} }
      if (out instanceof Error) throw out
      return out
    },
    stream(req, signal) {
      requests.push(req)
      signals.push(signal)
      return options.stream?.(req, signal) ?? none()
    }
  }
  return { transport, requests, signals }
}

const on = (provider: AiProvider | null, models: AiPrefs['models'] = {}): AiPrefs => ({
  ...defaultAiPrefs(),
  enabled: true,
  provider,
  models
})

/** `prefs` is fixed, or a getter the test changes (main's mirror getter in the app). */
function service(
  fake: Fake,
  prefs: AiPrefs | (() => AiPrefs),
  secrets = memorySecrets(),
  extra: { keychainUsable?: () => boolean; now?: () => number } = {}
) {
  return createAiService({
    adapters,
    transport: fake.transport,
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

const modelsJson: Record<AiProvider, unknown> = {
  anthropic: JSON.parse(fixtures('anthropic', 'models-page2.json')),
  gemini: JSON.parse(fixtures('gemini', 'models-page2.json')),
  openai: JSON.parse(fixtures('openai', 'models.json')),
  openrouter: JSON.parse(fixtures('openrouter', 'models.json'))
}

describe('saveKey', () => {
  it.each(AI_PROVIDERS)(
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
      hasKey: { anthropic: false, gemini: true, openai: false, openrouter: false },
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
  const req = (signal = new AbortController().signal) => ({
    system: 'S',
    input: 'I',
    maxOutputTokens: 100,
    signal
  })

  it('uses the active provider and its model, reading the key at call time', async () => {
    const fake = fakeTransport({
      stream: async function* () {
        yield* eventsOf(fixtures('openai', 'stream-text.sse'))
      }
    })
    const secrets = memorySecrets({ 'ai.openai': 'first-key-0001' })
    const svc = service(fake, on('openai', { openai: 'gpt-5-mini', anthropic: 'nope' }), secrets)
    const steps = await collect(svc.generate(req()))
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

  it('throws ai-off, ai-no-key and ai-model-unavailable before sending anything', async () => {
    const fake = fakeTransport({})
    const secrets = memorySecrets({ 'ai.openai': KEY })
    const code = async (prefs: AiPrefs, s = secrets): Promise<string> => {
      try {
        await collect(service(fake, prefs, s).generate(req()))
      } catch (e) {
        expect(e).toBeInstanceOf(AiFailure)
        return (e as AiFailure).error.code
      }
      return 'none'
    }
    expect(await code({ ...on('openai', { openai: 'm' }), enabled: false })).toBe('ai-off')
    expect(await code(on(null))).toBe('ai-no-key')
    expect(await code(on('openai', { openai: 'm' }), memorySecrets())).toBe('ai-no-key')
    expect(await code(on('openai', {}))).toBe('ai-model-unavailable')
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
