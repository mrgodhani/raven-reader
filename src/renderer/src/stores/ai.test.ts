import { createPinia, setActivePinia } from 'pinia'
import { nextTick, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiJobEvent, AiModel, AiStatus } from '@shared/ai/types'
import type { RavenApi } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { useAiStore } from './ai'
import { useSettingsStore } from './settings'

const model = (id: string, createdAt?: string): AiModel => ({ id, name: id, createdAt })

type Bridge = RavenApi['ai']

function fakeBridge(initial: Partial<AiStatus> = {}) {
  let status: AiStatus = {
    enabled: false,
    provider: null,
    model: null,
    hasKey: {
      anthropic: false,
      gemini: false,
      openai: false,
      openrouter: false,
      ollama: false,
      'ollama-cloud': false
    },
    keychain: 'ok',
    ...initial
  }
  let listener: (e: AiJobEvent) => void = () => undefined
  const unlisten = vi.fn()
  const bridge = {
    status: vi.fn(async () => status),
    setPrefs: vi.fn<Bridge['setPrefs']>(async () => undefined),
    saveKey: vi.fn<Bridge['saveKey']>(async () => ({ ok: true, models: [] })),
    removeKey: vi.fn<Bridge['removeKey']>(async () => undefined),
    listModels: vi.fn<Bridge['listModels']>(async () => ({ ok: true, models: [] })),
    test: vi.fn<Bridge['test']>(async () => ({ ok: true, ms: 1200 })),
    start: vi.fn<Bridge['start']>(async () => ({ ok: true, jobId: 'j1' })),
    cancel: vi.fn<Bridge['cancel']>(async () => undefined),
    digestLatest: vi.fn<Bridge['digestLatest']>(async () => null),
    summaryFor: vi.fn<Bridge['summaryFor']>(async () => null),
    onJob: vi.fn((cb: (e: AiJobEvent) => void) => {
      listener = cb
      return unlisten
    })
  } satisfies Bridge
  return {
    bridge,
    emit: (e: AiJobEvent) => listener(e),
    unlisten,
    setStatus: (next: Partial<AiStatus>) => {
      status = { ...status, ...next }
    }
  }
}

async function setup(initialStatus: Partial<AiStatus> = {}, saved: object = {}) {
  setActivePinia(createPinia())
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend({ settings: { ai: saved } }))
  const fake = fakeBridge(initialStatus)
  const store = useAiStore()
  setBridge({ ai: fake.bridge })
  await store.init()
  return { settings, store, ...fake }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await nextTick()
  await Promise.resolve()
}

beforeEach(() => vi.restoreAllMocks())

describe('ai store: loading and pushing preferences', () => {
  it('loads the main process’s status and pushes the saved preferences', async () => {
    const { store, bridge } = await setup(
      { keychain: 'unavailable' },
      { enabled: true, provider: 'openai', models: { openai: 'gpt-5-mini' } }
    )
    expect(store.status?.keychain).toBe('unavailable')
    expect(store.keychainOk).toBe(false)
    expect(bridge.setPrefs).toHaveBeenCalledWith({
      enabled: true,
      provider: 'openai',
      models: { openai: 'gpt-5-mini' },
      outputLanguage: 'interface',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: {}, speed: 1 }
    })
  })

  it('pushes the preferences again on every change, as plain data', async () => {
    const { store, bridge } = await setup()
    bridge.setPrefs.mockClear()
    store.setEnabled(true)
    await flush()
    store.chooseProvider('gemini')
    await flush()
    store.chooseModel('g-1')
    await flush()
    store.setOutputLanguage('article')
    await flush()
    expect(bridge.setPrefs).toHaveBeenCalledTimes(4)
    expect(bridge.setPrefs).toHaveBeenLastCalledWith({
      enabled: true,
      provider: 'gemini',
      models: { gemini: 'g-1' },
      outputLanguage: 'article',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: {}, speed: 1 }
    })
  })

  it('pushes a changed narration voice or speed to main', async () => {
    const { store, bridge } = await setup()
    bridge.setPrefs.mockClear()
    const settings = useSettingsStore()
    settings.state.ai.narration.voice.gemini = 'Puck'
    settings.state.ai.narration.speed = 1.5
    await flush()
    expect(bridge.setPrefs).toHaveBeenCalled()
    expect(bridge.setPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ narration: { voice: { gemini: 'Puck' }, speed: 1.5 } })
    )
    expect(store.enabled).toBe(false)
  })

  it('setNarrationVoice and setNarrationSpeed persist and push to main', async () => {
    const { store, bridge } = await setup()
    bridge.setPrefs.mockClear()
    store.setNarrationVoice('gemini', 'Puck')
    store.setNarrationSpeed(2)
    await flush()
    expect(useSettingsStore().state.ai.narration).toEqual({ voice: { gemini: 'Puck' }, speed: 2 })
    expect(bridge.setPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ narration: { voice: { gemini: 'Puck' }, speed: 2 } })
    )
  })

  it('asks for the status again after a change, so keychain facts stay current', async () => {
    const { store, bridge, setStatus } = await setup()
    bridge.status.mockClear()
    setStatus({ enabled: true })
    store.setEnabled(true)
    await flush()
    expect(bridge.status).toHaveBeenCalled()
    expect(store.status?.enabled).toBe(true)
  })

  it('refreshes the status after a push that succeeds', async () => {
    const { store, bridge } = await setup()
    bridge.status.mockClear()
    store.setEnabled(true)
    await flush()
    expect(bridge.setPrefs).toHaveBeenCalled()
    expect(bridge.status).toHaveBeenCalledTimes(1)
  })

  it('does not refresh the status after a push that is rejected', async () => {
    const { store, bridge } = await setup()
    bridge.status.mockClear()
    const failure = new Error('main is gone')
    bridge.setPrefs.mockReturnValueOnce(
      Promise.reject(failure) as unknown as ReturnType<Bridge['setPrefs']>
    )
    const unhandled: unknown[] = []
    const onUnhandled = (e: unknown): void => void unhandled.push(e)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    process.on('unhandledRejection', onUnhandled)
    try {
      store.setEnabled(true)
      await flush()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(errors).toHaveBeenCalledTimes(1)
      expect(errors).toHaveBeenCalledWith('Couldn’t send the AI settings', failure)
    } finally {
      process.off('unhandledRejection', onUnhandled)
      errors.mockRestore()
    }
    expect(bridge.setPrefs).toHaveBeenCalled()
    expect(bridge.status).not.toHaveBeenCalled()
    expect(unhandled).toEqual([])
  })

  it('copes with a bridge that fails to answer', async () => {
    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend())
    const store = useAiStore()
    const broken = fakeBridge().bridge
    broken.status.mockRejectedValue(new Error('gone'))
    setBridge({ ai: broken })
    await store.init()
    expect(store.status).toBeNull()
    expect(store.hasKey.openai).toBe(false)
    expect(store.ready).toBe(false)
  })
})

describe('ai store: model lists', () => {
  it('loads a provider’s models once and reuses them until forced', async () => {
    const { store, bridge } = await setup()
    bridge.listModels.mockResolvedValue({ ok: true, models: [model('a'), model('b')] })
    await store.loadModels('openai')
    await store.loadModels('openai')
    expect(bridge.listModels).toHaveBeenCalledTimes(1)
    expect(store.lists.openai.models.map((m) => m.id)).toEqual(['a', 'b'])
    await store.loadModels('openai', { force: true })
    expect(bridge.listModels).toHaveBeenCalledTimes(2)
  })

  it('keeps a list for each provider apart', async () => {
    const { store, bridge } = await setup()
    bridge.listModels.mockImplementation(async (p) => ({ ok: true, models: [model(`${p}-1`)] }))
    await store.loadModels('openai')
    await store.loadModels('gemini')
    expect(store.lists.openai.models[0].id).toBe('openai-1')
    expect(store.lists.gemini.models[0].id).toBe('gemini-1')
    expect(store.lists.anthropic.phase).toBe('idle')
  })

  it('shows loading while it waits, and shares one request between callers', async () => {
    const { store, bridge } = await setup()
    let finish: (v: Awaited<ReturnType<Bridge['listModels']>>) => void = () => undefined
    bridge.listModels.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const a = store.loadModels('openai')
    const b = store.loadModels('openai')
    expect(store.lists.openai.phase).toBe('loading')
    finish({ ok: true, models: [model('x')] })
    await Promise.all([a, b])
    expect(bridge.listModels).toHaveBeenCalledTimes(1)
    expect(store.lists.openai.phase).toBe('ready')
  })

  it('records a failure with its code, and tries again on request', async () => {
    const { store, bridge } = await setup()
    bridge.listModels.mockResolvedValueOnce({ ok: false, error: { code: 'timeout' } })
    await store.loadModels('openai')
    expect(store.lists.openai).toEqual({ phase: 'failed', models: [], error: { code: 'timeout' } })
    bridge.listModels.mockResolvedValueOnce({ ok: true, models: [model('x')] })
    await store.loadModels('openai')
    expect(store.lists.openai.phase).toBe('ready')
    expect(store.lists.openai.error).toBeNull()
  })

  it('turns a thrown bridge error into check-failed', async () => {
    const { store, bridge } = await setup()
    bridge.listModels.mockRejectedValue(new Error('IPC died'))
    await store.loadModels('openai')
    expect(store.lists.openai.error).toEqual({ code: 'check-failed' })
  })

  it('preselects the suggested model when nothing is chosen for that provider', async () => {
    const { store, bridge, settings } = await setup({}, { provider: 'anthropic' })
    bridge.listModels.mockResolvedValue({
      ok: true,
      models: [
        model('claude-opus-5-5', '2026-10-01T00:00:00Z'),
        model('claude-haiku-5-5', '2026-10-20T00:00:00Z')
      ]
    })
    await store.loadModels('anthropic')
    expect(settings.state.ai.models.anthropic).toBe('claude-haiku-5-5')
  })

  it('does not overwrite a choice the reader already made', async () => {
    const { store, bridge, settings } = await setup(
      {},
      { provider: 'anthropic', models: { anthropic: 'claude-opus-5-5' } }
    )
    bridge.listModels.mockResolvedValue({ ok: true, models: [model('claude-haiku-5-5')] })
    await store.loadModels('anthropic')
    expect(settings.state.ai.models.anthropic).toBe('claude-opus-5-5')
  })

  it('chooses nothing when no model matches the fast family', async () => {
    const { store, bridge, settings } = await setup()
    bridge.listModels.mockResolvedValue({ ok: true, models: [model('claude-opus-5-5')] })
    await store.loadModels('anthropic')
    expect(settings.state.ai.models.anthropic).toBeUndefined()
  })
})

describe('ai store: keys', () => {
  it('saves a key, adopts the models the check listed, and refreshes the status', async () => {
    const { store, bridge, setStatus } = await setup()
    bridge.saveKey.mockResolvedValue({ ok: true, models: [model('gemini-3-flash')] })
    setStatus({
      hasKey: {
        anthropic: false,
        gemini: true,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      }
    })
    const result = await store.saveKey('gemini', 'AIza-key-12345')
    expect(result).toEqual({ ok: true })
    expect(bridge.saveKey).toHaveBeenCalledWith('gemini', 'AIza-key-12345')
    expect(store.lists.gemini.phase).toBe('ready')
    expect(store.hasKey.gemini).toBe(true)
    expect(store.keyAction.pending).toBe(false)
    expect(store.keyAction.error).toBeNull()
  })

  it('is pending while saving, and keeps the error code when refused', async () => {
    const { store, bridge } = await setup()
    let finish: (v: Awaited<ReturnType<Bridge['saveKey']>>) => void = () => undefined
    bridge.saveKey.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const pending = store.saveKey('openai', 'sk-12345678')
    expect(store.keyAction).toMatchObject({ provider: 'openai', pending: true, error: null })
    finish({ ok: false, error: { code: 'ai-auth' } })
    expect(await pending).toEqual({ ok: false, error: { code: 'ai-auth' } })
    expect(store.keyAction).toMatchObject({ pending: false, error: { code: 'ai-auth' } })
    expect(store.lists.openai.phase).toBe('idle')
  })

  it('never keeps the key itself anywhere in the store', async () => {
    const { store } = await setup()
    await store.saveKey('openai', 'sk-SECRET-12345678')
    expect(
      JSON.stringify([store.status, store.lists, store.keyAction, store.testAction])
    ).not.toContain('SECRET')
  })

  it('clears a provider’s models and refreshes the status when its key is removed', async () => {
    const { store, bridge, setStatus } = await setup()
    bridge.listModels.mockResolvedValue({ ok: true, models: [model('a')] })
    await store.loadModels('openai')
    setStatus({
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      }
    })
    await store.removeKey('openai')
    expect(bridge.removeKey).toHaveBeenCalledWith('openai')
    expect(store.lists.openai.phase).toBe('idle')
    expect(store.hasKey.openai).toBe(false)
  })
})

describe('ai store: test connection', () => {
  it('records the time on success and the code on failure, pending in between', async () => {
    const { store, bridge } = await setup()
    let finish: (v: Awaited<ReturnType<Bridge['test']>>) => void = () => undefined
    bridge.test.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const pending = store.test()
    expect(store.testAction.pending).toBe(true)
    finish({ ok: true, ms: 1234 })
    await pending
    expect(store.testAction).toMatchObject({ pending: false, ms: 1234, error: null })

    bridge.test.mockResolvedValue({ ok: false, error: { code: 'ai-quota' } })
    await store.test()
    expect(store.testAction).toMatchObject({ ms: null, error: { code: 'ai-quota' } })
  })

  it('forgets a result when the provider or model changes', async () => {
    const { store } = await setup({}, { provider: 'openai', models: { openai: 'a' } })
    await store.test()
    expect(store.testAction.ms).toBe(1200)
    store.chooseModel('b')
    await flush()
    expect(store.testAction.ms).toBeNull()
    await store.test()
    store.chooseProvider('gemini')
    await flush()
    expect(store.testAction.ms).toBeNull()
  })
})

describe('ai store: ready', () => {
  const on = { enabled: true, provider: 'openai', models: { openai: 'gpt-5-mini' } }
  const keyed = {
    hasKey: {
      anthropic: false,
      gemini: false,
      openai: true,
      openrouter: false,
      ollama: false,
      'ollama-cloud': false
    }
  }

  it('needs the switch on, a key for the active provider, and a chosen model', async () => {
    expect((await setup(keyed, on)).store.ready).toBe(true)
    expect((await setup(keyed, { ...on, enabled: false })).store.ready).toBe(false)
    expect((await setup({}, on)).store.ready).toBe(false)
    expect((await setup(keyed, { ...on, models: {} })).store.ready).toBe(false)
    expect((await setup(keyed, { ...on, provider: null })).store.ready).toBe(false)
    expect(
      (await setup({ hasKey: { ...keyed.hasKey, openai: false, gemini: true } }, on)).store.ready
    ).toBe(false)
  })

  it('stays ready before any list is fetched: nothing is sent just to find out', async () => {
    const { store, bridge } = await setup(keyed, on)
    expect(store.ready).toBe(true)
    expect(bridge.listModels).not.toHaveBeenCalled()
  })

  it('is false once the last list no longer has the chosen model, and true again after another is chosen', async () => {
    const { store, bridge } = await setup(keyed, on)
    bridge.listModels.mockResolvedValue({ ok: true, models: [model('gpt-5')] })
    await store.loadModels('openai')
    expect(store.modelGone).toBe(true)
    expect(store.ready).toBe(false)
    store.chooseModel('gpt-5')
    expect(store.modelGone).toBe(false)
    expect(store.ready).toBe(true)
  })

  it('is true when the list has the chosen model', async () => {
    const { store, bridge } = await setup(keyed, on)
    bridge.listModels.mockResolvedValue({ ok: true, models: [model('gpt-5-mini')] })
    await store.loadModels('openai')
    expect(store.ready).toBe(true)
  })

  it('stays ready when the list failed to load: a failure is not a verdict on the model', async () => {
    const { store, bridge } = await setup(keyed, on)
    bridge.listModels.mockResolvedValue({ ok: false, error: { code: 'timeout' } })
    await store.loadModels('openai')
    expect(store.modelGone).toBe(false)
    expect(store.ready).toBe(true)
  })

  it('follows the switch', async () => {
    const { store } = await setup(keyed, on)
    store.setEnabled(false)
    expect(store.ready).toBe(false)
    store.setEnabled(true)
    expect(store.ready).toBe(true)
  })
})

describe('ai store: jobs', () => {
  it('starts and cancels through the bridge', async () => {
    const { store, bridge } = await setup()
    expect(await store.start({ kind: 'summary', args: { id: 'a' } })).toEqual({
      ok: true,
      jobId: 'j1'
    })
    expect(bridge.start).toHaveBeenCalledWith({ kind: 'summary', args: { id: 'a' } })
    await store.cancel('j1')
    expect(bridge.cancel).toHaveBeenCalledWith('j1')
  })

  it('fans job events out to every listener, until one stops listening', async () => {
    const { store, emit } = await setup()
    const a = vi.fn()
    const b = vi.fn()
    const stopA = store.onJob(a)
    store.onJob(b)
    emit({ jobId: 'j1', type: 'delta', text: 'hi' })
    stopA()
    emit({ jobId: 'j1', type: 'done' })
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
  })

  it('stops listening to the bridge when disposed, and init again does not double up', async () => {
    const { store, unlisten, emit } = await setup()
    const listener = vi.fn()
    store.onJob(listener)
    await store.init()
    expect(unlisten).toHaveBeenCalledTimes(1)
    emit({ jobId: 'j', type: 'done' })
    expect(listener).toHaveBeenCalledTimes(1)
    store.dispose()
    expect(unlisten).toHaveBeenCalledTimes(2)
  })
})

describe('ai store: outside the desktop app', () => {
  it('reports itself as desktop-only and never ready', async () => {
    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend())
    const store = useAiStore()
    await store.init()
    expect(store.desktop).toBe(false)
    expect(store.ready).toBe(false)
    expect(store.status?.keychain).toBe('unavailable')
  })

  it('ignores a test result that arrives after the key was removed', async () => {
    const { store, bridge } = await setup()
    let finish: (r: { ok: true; ms: number }) => void = () => undefined
    bridge.test.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const pending = store.test()
    await store.removeKey('anthropic')
    finish({ ok: true, ms: 900 })
    await pending
    expect(store.testAction.ms).toBeNull()
    expect(store.testAction.pending).toBe(false)
  })
})

describe('ai store: digestLatest', () => {
  it('passes the request to the bridge and returns its answer', async () => {
    const { store, bridge } = await setup()
    const request = { account: 'local', source: { kind: 'all' } } as const
    bridge.digestLatest.mockResolvedValue(null)
    expect(await store.digestLatest(request)).toBeNull()
    expect(bridge.digestLatest).toHaveBeenCalledWith(request)
  })
})

describe('ai store: the job stream keeps its order', () => {
  it('delivers meta, deltas and the end to a listener in the order main sent them', async () => {
    const { store, emit } = await setup()
    const seen: string[] = []
    store.onJob((e) => seen.push(e.type === 'delta' ? `delta:${e.text}` : e.type))
    emit({ jobId: 'j1', type: 'meta', meta: { n: 1 } })
    emit({ jobId: 'j1', type: 'delta', text: 'a' })
    emit({ jobId: 'j1', type: 'delta', text: 'b' })
    emit({ jobId: 'j1', type: 'delta', text: 'c' })
    emit({ jobId: 'j1', type: 'done' })
    expect(seen).toEqual(['meta', 'delta:a', 'delta:b', 'delta:c', 'done'])
  })

  it('gives every listener the same order, and a stopped one nothing after it stopped', async () => {
    const { store, emit } = await setup()
    const first: string[] = []
    const second: string[] = []
    store.onJob((e) => first.push(e.type))
    const stop = store.onJob((e) => second.push(e.type))
    emit({ jobId: 'j1', type: 'meta', meta: {} })
    emit({ jobId: 'j1', type: 'delta', text: 'x' })
    stop()
    emit({ jobId: 'j1', type: 'error', error: { code: 'ai-overloaded' } })
    expect(first).toEqual(['meta', 'delta', 'error'])
    expect(second).toEqual(['meta', 'delta'])
  })
})

describe('ai store: with no bridge at all (dev:web)', () => {
  async function bare() {
    delete (window as unknown as { api?: unknown }).api
    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend())
    const store = useAiStore()
    await store.init()
    return store
  }

  it('is off with no key and an unavailable keychain, and never ready', async () => {
    const store = await bare()
    expect(store.desktop).toBe(false)
    expect(store.status).toEqual({
      enabled: false,
      provider: null,
      model: null,
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'unavailable'
    })
    expect(store.ready).toBe(false)
  })

  it('answers every action with needs-desktop, or null for a saved record', async () => {
    const store = await bare()
    const needs = { code: 'needs-desktop' }
    expect(await store.saveKey('openai', 'sk-abcdefgh')).toEqual({ ok: false, error: needs })
    expect(store.keyAction.error).toEqual(needs)
    await store.loadModels('openai')
    expect(store.lists.openai).toMatchObject({ phase: 'failed', error: needs })
    await store.test()
    expect(store.testAction.error).toEqual(needs)
    expect(await store.start({ kind: 'digest', args: null })).toEqual({ ok: false, error: needs })
    expect(await store.digestLatest({ account: 'local', source: { kind: 'all' } })).toBeNull()
    await expect(store.cancel('j1')).resolves.toBeUndefined()
    await expect(store.removeKey('openai')).resolves.toBeUndefined()
  })
})

describe('ai store: plain data to the real bridge', () => {
  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
  })

  it('sends a reactive job and digest request as plain data', async () => {
    const seen: unknown[] = []
    const real = {
      ...fakeBridge().bridge,
      start: vi.fn(async (job: unknown) => {
        structuredClone(job)
        seen.push(job)
        return { ok: true as const, jobId: 'j1' }
      }),
      digestLatest: vi.fn(async (request: unknown) => {
        structuredClone(request)
        seen.push(request)
        return null
      })
    }
    ;(window as unknown as { api: unknown }).api = { ai: real }
    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend())
    const store = useAiStore()
    await store.init()
    expect(store.desktop).toBe(true)
    const job = reactive({ kind: 'summary', args: reactive({ articleId: 'a' }) })
    expect(await store.start(job)).toEqual({ ok: true, jobId: 'j1' })
    const request = reactive({ account: 'local', source: reactive({ kind: 'all' as const }) })
    expect(await store.digestLatest(request)).toBeNull()
    expect(seen).toEqual([
      { kind: 'summary', args: { articleId: 'a' } },
      { account: 'local', source: { kind: 'all' } }
    ])
  })
})

describe('Ollama on this computer', () => {
  const at = 'http://127.0.0.1:11434'
  const saved = { enabled: true, provider: 'ollama', models: { ollama: 'm:1b' } }
  /** listModels answers when the test says so, once per call. */
  function held(bridge: Bridge) {
    const answers: ((r: Awaited<ReturnType<Bridge['listModels']>>) => void)[] = []
    vi.mocked(bridge.listModels).mockImplementation(
      () => new Promise((resolve) => answers.push(resolve))
    )
    return answers
  }

  it('is ready after a restart with no key, no keychain and no request', async () => {
    const { store, bridge } = await setup({ keychain: 'unavailable' }, saved)
    expect(store.local).toBe(true)
    expect(store.ready).toBe(true)
    expect(bridge.listModels).not.toHaveBeenCalled()
  })

  it('is not ready with no model, or one the list no longer has', async () => {
    const { store, bridge } = await setup({}, { ...saved, models: {} })
    expect(store.ready).toBe(false)
    vi.mocked(bridge.listModels).mockResolvedValue({
      ok: true,
      models: [model('a'), model('b')]
    })
    await store.connectOllama(at)
    expect(store.model).toBeNull()
    store.chooseModel('a')
    expect(store.ready).toBe(true)
    store.chooseModel('gone')
    expect(store.modelGone).toBe(true)
    expect(store.ready).toBe(false)
  })

  it('selects the only model', async () => {
    const { store, bridge } = await setup({}, { ...saved, models: {} })
    vi.mocked(bridge.listModels).mockResolvedValue({ ok: true, models: [model('only')] })
    await store.connectOllama(at)
    expect(store.model).toBe('only')
  })

  it('gives main the address before it asks for the models', async () => {
    const { store, bridge, settings } = await setup({}, saved)
    vi.mocked(bridge.setPrefs).mockClear()
    expect(await store.connectOllama('localhost:8080')).toBe(true)
    expect(settings.state.ai.ollamaAddress).toBe('http://localhost:8080')
    expect(vi.mocked(bridge.setPrefs).mock.calls[0][0]).toMatchObject({
      ollamaAddress: 'http://localhost:8080'
    })
    expect(vi.mocked(bridge.setPrefs).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(bridge.listModels).mock.invocationCallOrder[0]
    )
  })

  it('refuses an address elsewhere: nothing is saved or sent', async () => {
    const { store, bridge, settings } = await setup({}, saved)
    expect(await store.connectOllama('http://192.168.1.5:11434')).toBe(false)
    expect(settings.state.ai.ollamaAddress).toBe(at)
    expect(bridge.listModels).not.toHaveBeenCalled()
  })

  it('ignores a late list from the last address', async () => {
    const { store, bridge } = await setup({}, saved)
    const answers = held(bridge)
    const first = store.connectOllama(at)
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    const second = store.connectOllama('127.0.0.1:8080')
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]({ ok: true, models: [model('new')] })
    await second
    answers[0]({ ok: true, models: [model('old')] })
    await first
    expect(store.lists.ollama.models.map((m) => m.id)).toEqual(['new'])
  })

  it('counts a move of the Ollama in use as an interruption, and forgets what it knew', async () => {
    const { store, bridge, settings } = await setup({}, saved)
    vi.mocked(bridge.listModels).mockResolvedValue({ ok: true, models: [model('m:1b')] })
    await store.connectOllama(at)
    const before = store.interrupted
    settings.state.ai.ollamaAddress = 'http://127.0.0.1:8080'
    expect(store.interrupted).toBe(before + 1)
    expect(store.lists.ollama.phase).toBe('idle')
    store.chooseProvider('openai')
    const elsewhere = store.interrupted
    settings.state.ai.ollamaAddress = at
    expect(store.interrupted).toBe(elsewhere)
  })

  it('shows a failure when main can’t be given the address', async () => {
    const { store, bridge } = await setup({}, saved)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(bridge.setPrefs).mockRejectedValue(new Error('gone'))
    await store.connectOllama('127.0.0.1:8080')
    expect(store.lists.ollama).toMatchObject({ phase: 'failed', error: { code: 'check-failed' } })
    expect(bridge.listModels).not.toHaveBeenCalled()
  })
})
