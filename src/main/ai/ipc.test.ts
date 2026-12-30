// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MockAgent } from 'undici'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DigestRecord, DigestRequest } from '../../shared/ai/digest'
import { parseSummaryArgs, type SummaryRecord } from '../../shared/ai/summary'
import { defaultAiPrefs, type AiJobEvent, type AiPrefs, type AiStatus } from '../../shared/ai/types'
import type { SecretResult } from '../../shared/types'
import { adapters } from './adapters'
import { aiPrefsListener, createAiHandlers, type AiHandlers, type AiPrefsSource } from './ipc'
import { createAiJobs, textOf, type AiJobKind, type AiJobs } from './jobs'
import { createAiService, type AiService } from './service'
import { aiTarget } from './target'
import { createTransport } from './transport'
import { createSettingsMirror, type SettingsMirror } from '../settings/mirror'
import { defaultMainSettings } from '../settings/testing'

/** A real settings mirror from every slice's defaults, as main builds it with nothing saved. */
function defaultMirror(): SettingsMirror {
  return createSettingsMirror(defaultMainSettings())
}

/** The handlers' view of a mirror: its `ai` getter and setter. */
const sourceOf = (mirror: SettingsMirror): AiPrefsSource => ({
  prefs: () => mirror.get('ai'),
  set: (value) => mirror.set('ai', value)
})

/** For handlers that never touch the preferences. */
const unusedSource = (): AiPrefsSource => sourceOf(defaultMirror())

/** Nothing here may ask Ollama on this computer. */
const noTransport = null as never

const KEY = 'sk-proj-SECRET-0123456789'
const fixture = (provider: string, name: string): string =>
  readFileSync(join(__dirname, 'adapters', '__fixtures__', provider, name), 'utf8')

function memorySecrets() {
  const map = new Map<string, string>()
  return {
    map,
    get: async (n: string) => map.get(n),
    has: async (n: string) => map.has(n),
    delete: async (n: string) => void map.delete(n),
    set: async (n: string, v: string): Promise<SecretResult> => (map.set(n, v), { ok: true })
  }
}

interface Rig {
  handlers: AiHandlers
  events: AiJobEvent[]
  secrets: ReturnType<typeof memorySecrets>
  agent: MockAgent
  mirror: SettingsMirror
}

function rig(options: { keychain?: boolean } = {}): Rig {
  const agent = new MockAgent()
  agent.disableNetConnect()
  const secrets = memorySecrets()
  // Wired as main wires it: the service reads the mirror, and a subscription carries changes.
  const mirror = defaultMirror()
  const service = createAiService({
    adapters,
    local: noTransport,
    transport: createTransport({ dispatcher: agent }),
    secrets,
    prefs: () => mirror.get('ai'),
    keychainUsable: () => options.keychain ?? true
  })
  const events: AiJobEvent[] = []
  const jobs = createAiJobs({
    target: () => aiTarget(mirror.get('ai')),
    prepare: service.prepare,
    generate: service.generate,
    emit: (e) => events.push(e)
  })
  // A feature module's kind: write the article's title back, streamed from the active model.
  const kind: AiJobKind<{ id: string }> = {
    validate: (a) =>
      typeof (a as { id?: unknown })?.id === 'string' ? { id: (a as { id: string }).id } : null,
    target: (a) => a.id,
    run: (a, ctx) =>
      textOf(
        ctx.generate({ system: 'S', input: a.id, maxOutputTokens: 100, signal: ctx.signal }),
        ctx
      )
  }
  jobs.register('fake', kind)
  mirror.subscribe('ai', aiPrefsListener(service, jobs))
  return {
    handlers: createAiHandlers(service, jobs, sourceOf(mirror)),
    events,
    secrets,
    agent,
    mirror
  }
}

let r: Rig
beforeEach(() => {
  r = rig()
})
afterEach(() => r.agent.close())

const enable = (): Promise<void> =>
  r.handlers.setPrefs({ enabled: true, provider: 'openai', models: { openai: 'gpt-5-mini' } })

const waitFor = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(cond()).toBe(true)
}

describe('the bridge, end to end against a mocked provider', () => {
  it('saves a key, lists models, tests the connection, runs a job and cancels it', async () => {
    const pool = r.agent.get('https://api.openai.com')
    pool
      .intercept({ path: '/v1/models', method: 'GET' })
      .reply(200, fixture('openai', 'models.json'), {
        headers: { 'content-type': 'application/json' }
      })
      .persist()
    pool
      .intercept({ path: '/v1/responses', method: 'POST' })
      .reply(200, fixture('openai', 'stream-text.sse'), {
        headers: { 'content-type': 'text/event-stream' }
      })
      .persist()
    await enable()

    // Save a key.
    const saved = await r.handlers.saveKey('openai', `  ${KEY}\n`)
    expect(saved.ok).toBe(true)
    expect(r.secrets.map.get('ai.openai')).toBe(KEY)
    expect(JSON.stringify(saved)).not.toContain(KEY)

    // Status asks the keychain.
    expect(await r.handlers.status()).toEqual({
      enabled: true,
      provider: 'openai',
      model: 'gpt-5-mini',
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: true,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok'
    })

    // List models.
    const listed = await r.handlers.listModels('openai')
    expect(listed.ok && listed.models.map((m) => m.id)).toEqual([
      'gpt-5-mini',
      'gpt-5',
      'gpt-4o-mini',
      'no-date-model'
    ])

    // Test the connection.
    const tested = await r.handlers.test()
    expect(tested.ok && tested.ms).toBeGreaterThanOrEqual(0)

    // Start a job: events arrive in order, ending in done.
    const started = await r.handlers.start({ kind: 'fake', args: { id: 'article-1' } })
    expect(started.ok).toBe(true)
    const jobId = started.ok ? started.jobId : ''
    await waitFor(() => r.events.some((e) => e.type === 'done'))
    // The first piece goes at once and the rest are coalesced, so deltas then done, in order.
    expect(r.events.at(-1)?.type).toBe('done')
    expect(r.events.slice(0, -1).every((e) => e.type === 'delta')).toBe(true)
    expect(r.events.every((e) => e.jobId === jobId)).toBe(true)
    expect(r.events.map((e) => (e.type === 'delta' ? e.text : '')).join('')).toBe('Hello, wörld!')

    // Cancel a second job before it finishes: no events follow.
    r.events.length = 0
    const second = await r.handlers.start({ kind: 'fake', args: { id: 'article-2' } })
    await r.handlers.cancel(second.ok ? second.jobId : '')
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(r.events.filter((e) => e.type === 'error')).toEqual([])

    // Remove the key.
    await r.handlers.removeKey('openai')
    expect((await r.handlers.status()).hasKey.openai).toBe(false)
    expect(JSON.stringify([saved, listed, tested, started])).not.toContain(KEY)
  })

  it('does not save a key the provider rejects', async () => {
    r.agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/models', method: 'GET' })
      .reply(401, {
        error: { message: `Incorrect API key provided: ${KEY}`, code: 'invalid_api_key' }
      })
    await enable()
    const result = await r.handlers.saveKey('openai', KEY)
    expect(result).toEqual({ ok: false, error: { code: 'ai-auth' } })
    expect(r.secrets.map.size).toBe(0)
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it('refuses with keychain-unavailable and writes nothing', async () => {
    r.agent.close()
    r = rig({ keychain: false })
    await enable()
    expect(await r.handlers.saveKey('openai', KEY)).toEqual({
      ok: false,
      error: { code: 'keychain-unavailable' }
    })
    expect(r.secrets.map.size).toBe(0)
    expect((await r.handlers.status()).keychain).toBe('unavailable')
  })

  it('sends nothing to any host until the reader acts', async () => {
    // The agent has no interceptors and refuses net connects: any request would throw and fail the call.
    expect((await r.handlers.status()).enabled).toBe(false)
    expect(await r.handlers.saveKey('openai', KEY)).toEqual({
      ok: false,
      error: { code: 'ai-off' }
    })
    expect(await r.handlers.listModels('openai')).toEqual({ ok: false, error: { code: 'ai-off' } })
    expect(await r.handlers.test()).toEqual({ ok: false, error: { code: 'ai-off' } })
  })
})

describe('validation', () => {
  it('rejects a provider that is not one of the four', async () => {
    for (const bad of ['cohere', '', null, undefined, 5, {}, 'OPENAI', '__proto__']) {
      expect(await r.handlers.saveKey(bad, KEY)).toEqual({
        ok: false,
        error: { code: 'check-failed' }
      })
      expect(await r.handlers.listModels(bad)).toEqual({
        ok: false,
        error: { code: 'check-failed' }
      })
      await expect(r.handlers.removeKey(bad)).rejects.toThrow('Invalid provider')
    }
  })

  it('rejects a key of the wrong shape without touching the network or the keychain', async () => {
    await enable()
    for (const bad of [
      'short',
      'has a space inside',
      'a'.repeat(1025),
      'tab\there-12345',
      null,
      12345678,
      {}
    ]) {
      expect(await r.handlers.saveKey('openai', bad)).toEqual({
        ok: false,
        error: { code: 'ai-auth' }
      })
    }
    expect(r.secrets.map.size).toBe(0)
  })

  it('refuses unknown job kinds and bad job shapes', async () => {
    const bad = [
      { kind: 'nope', args: {} },
      { kind: 'fake', args: { id: 5 } },
      { kind: '', args: {} },
      { kind: 'x'.repeat(65), args: {} },
      { kind: 5, args: {} },
      null,
      'job',
      undefined
    ]
    for (const job of bad) {
      expect(await r.handlers.start(job)).toEqual({ ok: false, error: { code: 'check-failed' } })
    }
  })

  it('rebuilds preferences from known fields and refuses a non-object', async () => {
    const before = r.mirror.get('ai')
    await expect(r.handlers.setPrefs('on')).rejects.toThrow('Invalid AI settings')
    await expect(r.handlers.setPrefs(null)).rejects.toThrow('Invalid AI settings')
    // A refused call changes nothing.
    expect(r.mirror.get('ai')).toBe(before)
    expect((await r.handlers.status()).enabled).toBe(false)
    await r.handlers.setPrefs({
      enabled: true,
      provider: 'gemini',
      evil: 1,
      models: { gemini: 'g', evil: 'x' }
    })
    expect(await r.handlers.status()).toMatchObject({
      enabled: true,
      provider: 'gemini',
      model: 'g'
    })
  })

  it('ignores a cancel that is not a short string', async () => {
    await expect(r.handlers.cancel(5)).resolves.toBeUndefined()
    await expect(r.handlers.cancel('x'.repeat(500))).resolves.toBeUndefined()
  })
})

describe('cancelling', () => {
  function stall(): void {
    // A response that never completes before the test cancels: MockAgent delays its reply.
    r.agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/responses', method: 'POST' })
      .reply(200, fixture('openai', 'stream-text.sse'))
      .delay(300)
      .persist()
  }

  it('turning AI off cancels running jobs', async () => {
    stall()
    await enable()
    r.secrets.map.set('ai.openai', KEY)
    await r.handlers.start({ kind: 'fake', args: { id: 'a' } })
    await r.handlers.setPrefs({
      enabled: false,
      provider: 'openai',
      models: { openai: 'gpt-5-mini' }
    })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(r.events).toEqual([])
    // The key stays.
    expect(r.secrets.map.has('ai.openai')).toBe(true)
  })

  it('a preference change that keeps AI on does not cancel running jobs', async () => {
    stall()
    await enable()
    r.secrets.map.set('ai.openai', KEY)
    await r.handlers.start({ kind: 'fake', args: { id: 'a' } })
    await r.handlers.setPrefs({
      enabled: true,
      provider: 'openai',
      models: { openai: 'gpt-5-mini' },
      outputLanguage: 'article',
      narration: { voice: {}, speed: 1 }
    })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(r.events.some((e) => e.type === 'done')).toBe(true)
  })

  it('removing the active key cancels running jobs, and removing another key does not', async () => {
    stall()
    await enable()
    r.secrets.map.set('ai.openai', KEY)
    r.secrets.map.set('ai.gemini', 'AIza-other-key-1')
    await r.handlers.start({ kind: 'fake', args: { id: 'a' } })
    await r.handlers.removeKey('gemini')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(r.events.some((e) => e.type === 'done')).toBe(true)

    r.events.length = 0
    await r.handlers.start({ kind: 'fake', args: { id: 'b' } })
    await r.handlers.removeKey('openai')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(r.events).toEqual([])
    expect(r.secrets.map.has('ai.openai')).toBe(false)
  })
})

describe('aiPrefsListener and Ollama’s address', () => {
  const at = (provider: AiPrefs['provider'], ollamaAddress: string): AiPrefs => ({
    ...defaultAiPrefs(),
    enabled: true,
    provider,
    ollamaAddress
  })

  it('stops the jobs when the Ollama in use moves, and only then', () => {
    const jobs = { cancelAll: vi.fn() }
    const listener = aiPrefsListener({ setPrefs: vi.fn() }, jobs)
    const [a, b] = ['http://127.0.0.1:11434', 'http://127.0.0.1:8080']
    listener(at('ollama', a), at('ollama', a))
    listener(at('openai', b), at('openai', a))
    expect(jobs.cancelAll).not.toHaveBeenCalled()
    listener(at('ollama', b), at('ollama', a))
    expect(jobs.cancelAll).toHaveBeenCalledTimes(1)
  })
})

describe('aiPrefsListener', () => {
  const prefs = (enabled: boolean): AiPrefs => ({
    ...defaultAiPrefs(),
    enabled,
    provider: 'openai',
    models: { openai: 'gpt-5-mini' }
  })
  function wired() {
    const calls: string[] = []
    const service = { setPrefs: vi.fn(() => void calls.push('service.setPrefs')) }
    const jobs = { cancelAll: vi.fn(() => void calls.push('jobs.cancelAll')) }
    return { calls, service, jobs, listener: aiPrefsListener(service, jobs) }
  }

  it('turning AI off cancels the jobs before the service hears of it', () => {
    const { calls, service, listener } = wired()
    listener(prefs(false), prefs(true))
    expect(calls).toEqual(['jobs.cancelAll', 'service.setPrefs'])
    expect(service.setPrefs).toHaveBeenCalledWith(prefs(false))
  })

  it('cancels nothing when AI stays on, stays off or is turned on', () => {
    for (const [next, previous] of [
      [prefs(true), prefs(true)],
      [prefs(false), prefs(false)],
      [prefs(true), prefs(false)]
    ]) {
      const { calls, service, listener } = wired()
      listener(next, previous)
      expect(calls).toEqual(['service.setPrefs'])
      expect(service.setPrefs).toHaveBeenCalledWith(next)
    }
  })

  it('changing provider cancels the jobs of the old one; changing its model does not', () => {
    const gemini = { ...prefs(true), provider: 'gemini' as const }
    const changed = wired()
    changed.listener(gemini, prefs(true))
    expect(changed.calls).toEqual(['jobs.cancelAll', 'service.setPrefs'])
    const model = wired()
    model.listener({ ...prefs(true), models: { openai: 'gpt-5' } }, prefs(true))
    expect(model.calls).toEqual(['service.setPrefs'])
  })

  it('reads the previous value from the mirror it is subscribed to', () => {
    const mirror = defaultMirror()
    const { calls, listener } = wired()
    mirror.subscribe('ai', listener)
    mirror.set('ai', prefs(true))
    calls.length = 0
    mirror.set('ai', prefs(false))
    expect(calls).toEqual(['jobs.cancelAll', 'service.setPrefs'])
  })
})

describe('digestLatest', () => {
  const record = (): DigestRecord => ({
    items: [
      {
        n: 1,
        id: 'f1:rust',
        feedId: 'f1',
        title: 'Rust tooling update',
        publishedAt: '2026-11-29T09:00:00.000Z',
        read: false,
        favourite: true,
        missing: false
      },
      {
        n: 2,
        id: 'f3:gone',
        feedId: 'f3',
        title: 'Gone',
        publishedAt: '2026-11-28T09:00:00.000Z',
        read: false,
        favourite: false,
        missing: true
      }
    ],
    sent: 2,
    total: 7,
    language: 'en',
    provider: 'openai',
    model: 'gpt-5-mini',
    text: '# Headline\n\n## Topic\n- A point [1]',
    newer: 1,
    truncated: false,
    createdAt: '2026-11-29T10:00:00.000Z'
  })

  // digestLatest uses neither the service nor the jobs runner: any call to them would throw.
  const handlersWith = (digest?: {
    digestLatest(request: DigestRequest): DigestRecord | null
  }): AiHandlers => createAiHandlers({} as AiService, {} as AiJobs, unusedSource(), digest)

  it('refuses bad arguments with null and never asks the database', async () => {
    const digestLatest = vi.fn(() => record())
    const handlers = handlersWith({ digestLatest })
    const bad: unknown[] = [
      null,
      undefined,
      'all',
      5,
      [],
      {},
      { account: 'local' },
      { source: { kind: 'all' } },
      { account: 'local', source: { kind: 'nope' } },
      { account: 'local', source: 'all' },
      { account: 'local', source: { kind: 'feed' } },
      { account: 'local', source: { kind: 'today' } },
      {
        account: 'local',
        source: { kind: 'today' },
        today: { from: '2026-11-30T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z' }
      },
      { account: 'local', source: { kind: 'feed', id: 'f1\u0000x' } },
      { account: 'lo\u0000cal', source: { kind: 'all' } },
      { account: '', source: { kind: 'all' } },
      { account: 'x'.repeat(201), source: { kind: 'all' } },
      { account: 5, source: { kind: 'all' } }
    ]
    for (const request of bad) expect(await handlers.digestLatest(request)).toBeNull()
    expect(digestLatest).not.toHaveBeenCalled()
  })

  it('passes the database only the request rebuilt from known fields', async () => {
    const digestLatest = vi.fn((): DigestRecord | null => null)
    const handlers = handlersWith({ digestLatest })
    const today = { from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' }
    expect(
      await handlers.digestLatest({
        account: 'local',
        source: { kind: 'feed', id: 'f1', evil: 1 },
        today,
        evil: 2
      })
    ).toBeNull()
    await handlers.digestLatest({
      account: 'acct1',
      source: { kind: 'today' },
      today: { ...today, evil: 3 }
    })
    expect(digestLatest.mock.calls).toEqual([
      [{ account: 'local', source: { kind: 'feed', id: 'f1' } }],
      [{ account: 'acct1', source: { kind: 'today' }, today }]
    ])
  })

  it('returns null with no database to read', async () => {
    expect(
      await handlersWith().digestLatest({ account: 'local', source: { kind: 'all' } })
    ).toBeNull()
  })

  it('returns null, never throws, and logs a fixed line without data when reading fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const throwing = handlersWith({
      digestLatest: () => {
        throw new Error('SQLITE_CORRUPT at /Users/someone/raven.db')
      }
    })
    await expect(
      throwing.digestLatest({ account: 'local', source: { kind: 'all' } })
    ).resolves.toBeNull()
    // A record that isn't the contract's shape is treated the same way.
    const malformed = handlersWith({
      digestLatest: () => ({ items: 5 }) as unknown as DigestRecord
    })
    await expect(
      malformed.digestLatest({ account: 'local', source: { kind: 'all' } })
    ).resolves.toBeNull()
    expect(warn).toHaveBeenCalledTimes(2)
    for (const args of warn.mock.calls) {
      expect(args).toHaveLength(1)
      expect(typeof args[0]).toBe('string')
    }
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/SQLITE|raven\.db|someone/)
  })

  it('rebuilds the record field by field, dropping anything else', async () => {
    const expected = record()
    const dirty = {
      ...record(),
      evil: 'x',
      key: 'sk-proj-SECRET-0123456789',
      items: record().items.map((i) => ({ ...i, contentHtml: '<script>1</script>', summary: 's' }))
    }
    const handlers = handlersWith({ digestLatest: () => dirty })
    const result = await handlers.digestLatest({ account: 'local', source: { kind: 'all' } })
    expect(result).toStrictEqual(expected)
    expect(result).not.toBe(dirty)
    expect(result?.items[0]).not.toBe(dirty.items[0])
  })
})

describe('summaryFor', () => {
  const record = (): SummaryRecord => ({
    articleId: 'f1:a',
    output: '- one\n- two',
    text: 'feed',
    trimmed: false,
    truncated: false,
    provider: 'openai',
    model: 'gpt-5-mini',
    language: 'article',
    createdAt: '2026-12-01T10:00:00.000Z'
  })
  // summaryFor uses neither the service nor the jobs runner.
  const handlersWith = (summaryFor?: (id: string) => SummaryRecord | null): AiHandlers =>
    createAiHandlers({} as AiService, {} as AiJobs, unusedSource(), { summaryFor })

  it('refuses a bad id with null and never asks the database', async () => {
    const reader = vi.fn(() => record())
    const handlers = handlersWith(reader)
    for (const id of [undefined, null, 5, {}, [], '', 'x'.repeat(501)]) {
      expect(await handlers.summaryFor(id)).toBeNull()
    }
    expect(reader).not.toHaveBeenCalled()
  })

  it('is null with no reader', async () => {
    expect(await handlersWith().summaryFor('f1:a')).toBeNull()
  })

  it('returns the record rebuilt from known fields', async () => {
    const dirty = { ...record(), secret: 'x', nested: { a: 1 } } as unknown as SummaryRecord
    const reader = vi.fn(() => dirty)
    const result = await handlersWith(reader).summaryFor('f1:a')
    expect(reader).toHaveBeenCalledWith('f1:a')
    expect(result).toEqual(record())
    expect(result).not.toBe(dirty)
  })

  it('is null when the record is absent or the reader throws, logging no article data', async () => {
    expect(await handlersWith(() => null).summaryFor('f1:a')).toBeNull()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const throwing = handlersWith(() => {
      throw new Error('database says f1:a-private')
    })
    expect(await throwing.summaryFor('f1:a')).toBeNull()
    expect(JSON.stringify(warn.mock.calls)).not.toContain('f1:a')
  })

  it('refuses a summary job with bad arguments as check-failed', async () => {
    // Neither the provider nor the job's body is reached: the arguments are refused first.
    const never = (): never => {
      throw new Error('not reached')
    }
    const jobs = createAiJobs({
      target: never,
      prepare: never,
      generate: never,
      emit: () => undefined
    })
    jobs.register('summary', {
      validate: parseSummaryArgs,
      target: (a) => a.articleId,
      run: never
    })
    const handlers = createAiHandlers({} as AiService, jobs, unusedSource())
    const bad = [
      null,
      {},
      { articleId: '', text: 'feed', language: 'article' },
      { articleId: 'a', text: 'x', language: 'article' }
    ]
    for (const args of bad) {
      expect(await handlers.start({ kind: 'summary', args })).toEqual({
        ok: false,
        error: { code: 'check-failed' }
      })
    }
  })
})

describe('handler replies and secrecy, against a stand-in service', () => {
  const SECRET_KEY = 'sk-proj-SECRET-0123456789'
  const STATUS: AiStatus = {
    enabled: true,
    provider: 'openai',
    model: 'gpt-5-mini',
    hasKey: {
      anthropic: false,
      gemini: false,
      openai: true,
      openrouter: false,
      ollama: false,
      'ollama-cloud': false
    },
    keychain: 'ok'
  }

  interface Stand {
    handlers: AiHandlers
    service: Record<string, ReturnType<typeof vi.fn>>
    jobs: Record<string, ReturnType<typeof vi.fn>>
    source: AiPrefsSource
  }

  function stand(over: Record<string, unknown> = {}, provider: string | null = 'openai'): Stand {
    const service = {
      status: vi.fn(async () => STATUS),
      saveKey: vi.fn(async () => ({ ok: true, models: [] })),
      removeKey: vi.fn(async () => undefined),
      listModels: vi.fn(async () => ({ ok: true, models: [] })),
      test: vi.fn(async () => ({ ok: true, ms: 5 })),
      ...over
    }
    const jobs = {
      start: vi.fn(() => ({ ok: true, jobId: 'j1' })),
      cancel: vi.fn(),
      cancelAll: vi.fn()
    }
    const mirror = defaultMirror()
    const source: AiPrefsSource = {
      prefs: () => ({ ...mirror.get('ai'), provider: provider as AiPrefs['provider'] }),
      set: (value) => mirror.set('ai', value)
    }
    return {
      handlers: createAiHandlers(
        service as unknown as AiService,
        jobs as unknown as AiJobs,
        source
      ),
      service,
      jobs,
      source
    }
  }

  const consoleCalls = (): unknown[][] =>
    (['log', 'info', 'warn', 'error', 'debug'] as const).flatMap(
      (m) => vi.spyOn(console, m).mock.calls
    )

  it('rebuilds the status from known fields, dropping anything else', async () => {
    const { handlers } = stand({
      status: async () => ({
        ...STATUS,
        extra: 'x',
        key: SECRET_KEY,
        hasKey: { ...STATUS.hasKey, evil: true }
      })
    })
    const result = await handlers.status()
    expect(result).toStrictEqual(STATUS)
  })

  it('rebuilds the test result: ok keeps only ms, a failure keeps its error', async () => {
    const ok = stand({ test: async () => ({ ok: true, ms: 7, extra: 'x' }) })
    expect(await ok.handlers.test()).toStrictEqual({ ok: true, ms: 7 })
    const bad = stand({ test: async () => ({ ok: false, error: { code: 'ai-quota' }, extra: 1 }) })
    expect(await bad.handlers.test()).toStrictEqual({ ok: false, error: { code: 'ai-quota' } })
  })

  it.each(['saveKey', 'listModels'] as const)(
    'rebuilds the models %s returns, field by field',
    async (name) => {
      const dirty = {
        ok: true,
        extra: 'x',
        models: [
          { id: 'a', name: 'A', contextTokens: 10, createdAt: '2026-01-01', secret: 'x' },
          { id: 'b', name: 'B', createdAt: undefined }
        ]
      }
      const { handlers } = stand({ [name]: async () => dirty })
      const args = name === 'saveKey' ? ['openai', SECRET_KEY] : ['openai']
      const result = await (handlers[name] as (...a: unknown[]) => Promise<unknown>)(...args)
      expect(result).toStrictEqual({
        ok: true,
        models: [
          { id: 'a', name: 'A', contextTokens: 10, createdAt: '2026-01-01' },
          { id: 'b', name: 'B' }
        ]
      })
      expect(JSON.stringify(result)).not.toContain(SECRET_KEY)
    }
  )

  it.each(['saveKey', 'listModels'] as const)(
    'passes on only the error code of a failed %s',
    async (name) => {
      const { handlers } = stand({
        [name]: async () => ({ ok: false, error: { code: 'ai-auth' }, extra: SECRET_KEY })
      })
      const args = name === 'saveKey' ? ['openai', SECRET_KEY] : ['openai']
      const result = await (handlers[name] as (...a: unknown[]) => Promise<unknown>)(...args)
      expect(result).toStrictEqual({ ok: false, error: { code: 'ai-auth' } })
    }
  )

  it('hands the service the provider and the cleaned key, and only for a valid pair', async () => {
    const { handlers, service } = stand()
    await handlers.saveKey('openai', `  ${SECRET_KEY}\n`)
    expect(service.saveKey).toHaveBeenCalledWith('openai', SECRET_KEY)
    service.saveKey.mockClear()
    await handlers.saveKey('nope', SECRET_KEY)
    await handlers.saveKey('openai', 'bad key')
    expect(service.saveKey).not.toHaveBeenCalled()
  })

  it('never lets the key into a reply, an error or the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined)
    )
    const replies: unknown[] = []
    const ok = stand()
    replies.push(await ok.handlers.saveKey('openai', SECRET_KEY))
    const refused = stand({ saveKey: async () => ({ ok: false, error: { code: 'ai-auth' } }) })
    replies.push(await refused.handlers.saveKey('openai', SECRET_KEY))
    replies.push(await refused.handlers.saveKey('openai', 'bad key'))
    replies.push(await refused.handlers.saveKey('nope', SECRET_KEY))
    const throwing = stand({
      saveKey: async () => {
        throw new Error('provider down')
      }
    })
    const error = await throwing.handlers.saveKey('openai', SECRET_KEY).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('provider down')
    replies.push(String(error))
    expect(JSON.stringify(replies)).not.toContain(SECRET_KEY)
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET_KEY)
    expect(consoleCalls().length).toBe(0)
  })

  it('removeKey cancels running jobs only when it removes the active provider’s key', async () => {
    const active = stand({}, 'openai')
    await active.handlers.removeKey('openai')
    expect(active.jobs.cancelAll).toHaveBeenCalledTimes(1)
    expect(active.service.removeKey).toHaveBeenCalledWith('openai')
    const other = stand({}, 'openai')
    await other.handlers.removeKey('gemini')
    expect(other.jobs.cancelAll).not.toHaveBeenCalled()
    expect(other.service.removeKey).toHaveBeenCalledWith('gemini')
    const bad = stand()
    await expect(bad.handlers.removeKey('nope')).rejects.toThrow('Invalid provider')
    expect(bad.service.removeKey).not.toHaveBeenCalled()
  })

  it('start passes the job only its kind and args, and replies with just the id or the error', async () => {
    const { handlers, jobs } = stand()
    const reply = await handlers.start({ kind: 'digest', args: { a: 1 }, evil: true })
    expect(jobs.start).toHaveBeenCalledWith({ kind: 'digest', args: { a: 1 } })
    expect(reply).toStrictEqual({ ok: true, jobId: 'j1' })
    jobs.start.mockReturnValueOnce({ ok: true, jobId: 'j2', extra: 'x' })
    expect(await handlers.start({ kind: 'digest' })).toStrictEqual({ ok: true, jobId: 'j2' })
    jobs.start.mockReturnValueOnce({ ok: false, error: { code: 'ai-off' }, extra: 'x' })
    expect(await handlers.start({ kind: 'digest' })).toStrictEqual({
      ok: false,
      error: { code: 'ai-off' }
    })
    jobs.start.mockClear()
    await handlers.start({ kind: '' })
    expect(jobs.start).not.toHaveBeenCalled()
  })

  it('cancel reaches the jobs only for a short string', async () => {
    const { handlers, jobs } = stand()
    await handlers.cancel('job-1')
    await handlers.cancel(5)
    await handlers.cancel('x'.repeat(101))
    expect(jobs.cancel.mock.calls).toEqual([['job-1']])
  })

  it('setPrefs hands exactly what the renderer sent to the preferences source', async () => {
    const set = vi.fn()
    const handlers = createAiHandlers({} as AiService, {} as AiJobs, {
      prefs: () => defaultAiPrefs(),
      set
    })
    const value = { enabled: true, evil: 1 }
    await handlers.setPrefs(value)
    expect(set).toHaveBeenCalledWith(value)
    set.mockImplementationOnce(() => {
      throw new Error('Invalid AI settings')
    })
    await expect(handlers.setPrefs(1)).rejects.toThrow('Invalid AI settings')
  })
})
