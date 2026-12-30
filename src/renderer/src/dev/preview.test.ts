import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bridge } from '@/lib/bridge/port'
import { platform, setPlatformOverride } from '@/lib/backend'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useNarrationStore } from '@/stores/narration'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useUpdateStore } from '@/stores/update'
import { LOCALES } from '@shared/i18n/locales'
import {
  applyPreviewParams,
  parseAiParam,
  parseFullParam,
  parseLangParam,
  parseNarrateErrorParam,
  parseNarrateParam,
  parseFocusParam,
  parseWidthParam,
  parseSummaryErrorParam,
  parseSummaryParam,
  parseRefreshParam,
  parseSyncErrorParam,
  parseSyncParam,
  previewAiBridge,
  previewSyncBridge,
  previewSyncStatuses,
  restoreAdapters
} from './preview'
import { isSyncable } from '@shared/sync/services'

describe('parseLangParam', () => {
  it.each(LOCALES.map((l) => l.code))('accepts the language %s', (code) => {
    expect(parseLangParam(`?lang=${code}`)).toBe(code)
  })

  it.each(['en-XA', 'ar-XB'])('accepts the pseudo-locale %s', (code) => {
    expect(parseLangParam(`?theme=dark&lang=${code}`)).toBe(code)
  })

  it.each(['?lang=xx', '?lang=', '?lang=system', '?lang=pt-br', '?theme=dark', ''])(
    'ignores %j',
    (search) => {
      expect(parseLangParam(search)).toBeNull()
    }
  )
})

describe('parseFullParam', () => {
  it('returns null when no full-article state is asked for', () => {
    expect(parseFullParam('?select=a')).toBeNull()
    expect(parseFullParam('?full=other')).toBeNull()
  })

  it('opens loading for full=loading', () => {
    expect(parseFullParam('?full=loading')).toBe('loading')
  })

  it('opens the nothing-more note for full=same', () => {
    expect(parseFullParam('?full=same')).toBe('nothing-more')
  })

  it('opens shown with a fixture that has prose and a TypeScript code block', () => {
    const state = parseFullParam('?full=shown')
    expect(state).toEqual({ html: expect.stringContaining('<pre><code class="language-ts">') })
    expect((state as { html: string }).html).toContain('<p>')
  })

  it('opens an error with the code named by fullerror', () => {
    expect(parseFullParam('?full=error&fullerror=not-a-page')).toEqual({ code: 'not-a-page' })
  })

  it('defaults the error to no-article', () => {
    expect(parseFullParam('?full=error')).toEqual({ code: 'no-article' })
  })

  it.each(['bogus', 'http', ''])('falls back to no-article for fullerror=%j', (code) => {
    expect(parseFullParam(`?full=error&fullerror=${code}`)).toEqual({ code: 'no-article' })
  })
})

describe('parseRefreshParam', () => {
  const now = new Date('2026-12-01T10:00:00.000Z')

  it('returns null when no refresh state is asked for', () => {
    expect(parseRefreshParam('?theme=dark', now)).toBeNull()
    expect(parseRefreshParam('?refresh=sometimes', now)).toBeNull()
  })

  it('opens mid-run at 12 of 40 feeds', () => {
    expect(parseRefreshParam('?refresh=running', now)).toEqual({
      status: { phase: 'running', done: 12, total: 40, failed: 0, lastRunAt: null },
      failing: 0
    })
  })

  it('opens five minutes after a clean run', () => {
    expect(parseRefreshParam('?refresh=updated', now)?.status).toMatchObject({
      phase: 'idle',
      failed: 0,
      lastRunAt: '2026-12-01T09:55:00.000Z'
    })
  })

  it('opens after a run with two feeds that failed', () => {
    const state = parseRefreshParam('?refresh=failed', now)
    expect(state?.failing).toBe(2)
    expect(state?.status.failed).toBe(2)
  })
})

describe('parseAiParam', () => {
  it('reads its states and nothing else', () => {
    expect(parseAiParam('?ai=ollama-down')).toBe('ollama-down')
    expect(parseAiParam('?ai=ollama-bogus')).toBeNull()
    expect(parseAiParam('?ai=saved')).toBe('saved')
    expect(parseAiParam('?ai=keychain')).toBe('keychain')
    expect(parseAiParam('?ai=bogus')).toBeNull()
    expect(parseAiParam('?theme=dark')).toBeNull()
  })

  it('gives a bridge that stores no key and says what the state is', async () => {
    const bridge = previewAiBridge('nokey')
    expect((await bridge.status()).hasKey.anthropic).toBe(false)
    await bridge.saveKey('anthropic', 'anything')
    expect((await bridge.status()).hasKey.anthropic).toBe(true)
    expect((await previewAiBridge('keychain').status()).keychain).toBe('unavailable')
  })
})

describe('?catchup= in applyPreviewParams', () => {
  it('opens the briefing on the fake bridge', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, '?catchup=done&theme=dark')
    await flushPromises()
    const ui = useUiStore(pinia)
    expect(useSettingsStore(pinia).state.theme).toBe('dark')
    expect(ui.catchUp).toEqual({ kind: 'all' })
    expect(useAiDigestStore(pinia).stateByKey(ui.catchUpKey!).phase).toBe('done')
  })
})

describe('?summary= in applyPreviewParams', () => {
  const ID = 'margins-quiet-return'
  async function open(query: string) {
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, query)
    await flushPromises()
    return pinia
  }

  it('reads the ten states and nothing else', () => {
    expect(parseSummaryParam('?summary=streaming')).toBe('streaming')
    expect(parseSummaryParam('?summary=hidden')).toBe('hidden')
    expect(parseSummaryParam('?summary=idle')).toBeNull()
    expect(parseSummaryParam('?summary=bogus')).toBeNull()
    expect(parseSummaryParam('?theme=dark')).toBeNull()
  })

  it('reads an error code, excluding http and non-AI codes it cannot show', () => {
    expect(parseSummaryErrorParam('?summaryerror=ai-quota')).toBe('ai-quota')
    expect(parseSummaryErrorParam('?summaryerror=timeout')).toBe('timeout')
    expect(parseSummaryErrorParam('?summaryerror=http')).toBe('ai-overloaded')
    expect(parseSummaryErrorParam('?summaryerror=nope')).toBe('ai-overloaded')
    expect(parseSummaryErrorParam('?theme=dark')).toBe('ai-overloaded')
  })

  it.each(['fetching', 'loading', 'streaming', 'done', 'stopped', 'short', 'error'] as const)(
    'seeds %s on the selected article and makes AI ready',
    async (state) => {
      const pinia = await open(`?select=${ID}&summary=${state}`)
      expect(useAiSummaryStore(pinia).stateFor(ID).phase).toBe(state)
      expect(useAiStore(pinia).ready).toBe(true)
    }
  )

  it('seeds the named error and the model the label shows', async () => {
    const pinia = await open(`?select=${ID}&summary=error&summaryerror=ai-quota`)
    const state = useAiSummaryStore(pinia).stateFor(ID)
    expect(state.error?.code).toBe('ai-quota')
    expect(
      useAiStore(pinia).lists.anthropic.models.some((m) => m.id === 'claude-sonnet-demo')
    ).toBe(true)
  })

  it('seeds truncated, trimmed and hidden as done, and hides the block for hidden', async () => {
    const t = await open(`?select=${ID}&summary=truncated`)
    expect(useAiSummaryStore(t).stateFor(ID).truncated).toBe(true)
    const m = await open(`?select=${ID}&summary=trimmed`)
    expect(useAiSummaryStore(m).stateFor(ID).meta?.trimmed).toBe(true)
    const h = await open(`?select=${ID}&summary=hidden`)
    expect(useAiSummaryStore(h).visible(ID)).toBe(false)
  })

  it('does nothing without select or with an unknown value', async () => {
    const a = await open('?summary=done')
    expect(useAiStore(a).ready).toBe(false)
    const b = await open(`?select=${ID}&summary=bogus`)
    expect(useAiSummaryStore(b).stateFor(ID).phase).toBe('idle')
    expect(useAiStore(b).ready).toBe(false)
  })
})

describe('?narrate= in applyPreviewParams', () => {
  const ID = 'margins-quiet-return'
  async function open(query: string) {
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, query)
    await flushPromises()
    return pinia
  }

  it('reads the eight states and nothing else', () => {
    for (const s of [
      'preparing',
      'playing',
      'paused',
      'buffering',
      'error',
      'truncated',
      'done',
      'unsupported'
    ])
      expect(parseNarrateParam(`?narrate=${s}`)).toBe(s)
    expect(parseNarrateParam('?narrate=idle')).toBeNull()
    expect(parseNarrateParam('?theme=dark')).toBeNull()
  })

  it('reads an error code, falling back to ai-rate-limit', () => {
    expect(parseNarrateErrorParam('?narrateerror=ai-quota')).toBe('ai-quota')
    expect(parseNarrateErrorParam('?narrateerror=timeout')).toBe('timeout')
    expect(parseNarrateErrorParam('?narrateerror=http')).toBe('ai-rate-limit')
    expect(parseNarrateErrorParam('?narrateerror=sync-auth')).toBe('ai-rate-limit')
    expect(parseNarrateErrorParam('')).toBe('ai-rate-limit')
  })

  it.each([
    ['preparing', 'preparing'],
    ['playing', 'playing'],
    ['paused', 'paused'],
    ['buffering', 'preparing'],
    ['error', 'error'],
    ['truncated', 'playing'],
    ['done', 'playing']
  ] as const)('%s opens the dock in phase %s with Gemini ready', async (state, phase) => {
    const pinia = await open(`?select=${ID}&narrate=${state}`)
    const narration = useNarrationStore(pinia)
    expect(narration).toMatchObject({ open: true, phase, articleId: ID })
    expect(useAiStore(pinia).ready).toBe(true)
    expect(useAiStore(pinia).provider).toBe('gemini')
    if (state !== 'preparing') {
      expect(narration.meta).toEqual({
        provider: 'gemini',
        model: 'gemini-3.8-flash-tts',
        voice: 'Kore'
      })
    }
  })

  it('error names the code from narrateerror', async () => {
    const pinia = await open(`?select=${ID}&narrate=error&narrateerror=ai-quota`)
    expect(useNarrationStore(pinia).error).toEqual({ code: 'ai-quota' })
    const dflt = await open(`?select=${ID}&narrate=error`)
    expect(useNarrationStore(dflt).error).toEqual({ code: 'ai-rate-limit' })
  })

  it('unsupported makes AI ready on a provider that cannot speak, with no dock', async () => {
    const pinia = await open(`?select=${ID}&narrate=unsupported`)
    const ai = useAiStore(pinia)
    expect(ai.ready).toBe(true)
    expect(ai.provider).toBe('anthropic')
    const narration = useNarrationStore(pinia)
    expect(narration.open).toBe(false)
    const article = (await useLibraryStore(pinia).getArticle(ID))!
    expect(narration.available(article)).toBe('unsupported')
  })

  it('does nothing without select or with an unknown value', async () => {
    const a = await open('?narrate=playing')
    expect(useAiStore(a).ready).toBe(false)
    const b = await open(`?select=${ID}&narrate=bogus`)
    expect(useNarrationStore(b).open).toBe(false)
    expect(useAiStore(b).ready).toBe(false)
  })

  it('the seeded article can be listened to (Listen is ready, not hidden)', async () => {
    const pinia = await open(`?select=${ID}&narrate=paused`)
    const article = (await useLibraryStore(pinia).getArticle(ID))!
    expect(useNarrationStore(pinia).available(article)).toBe('ready')
  })
})

describe('sync preview', () => {
  it.each(['syncing', 'synced', 'failed', 'signin', 'unsupported'])('parses sync=%s', (v) => {
    expect(parseSyncParam(`?sync=${v}`)).toBe(v)
  })

  it.each(['?sync=other', '?sync=', '?theme=dark'])('ignores %j', (s) => {
    expect(parseSyncParam(s)).toBeNull()
  })

  it('names the error, defaulting to sync-server', () => {
    expect(parseSyncErrorParam('?syncerror=sync-auth')).toEqual({ code: 'sync-auth' })
    expect(parseSyncErrorParam('?syncerror=http')).toEqual({ code: 'sync-server' })
    expect(parseSyncErrorParam('?syncerror=nope')).toEqual({ code: 'sync-server' })
    expect(parseSyncErrorParam('')).toEqual({ code: 'sync-server' })
  })

  it('failed carries the error and pending changes; the others none', () => {
    const [failed] = previewSyncStatuses('failed', { code: 'sync-auth' })
    expect(failed).toMatchObject({ phase: 'failed', error: { code: 'sync-auth' }, pending: 3 })
    expect(previewSyncStatuses('synced')[0]).toMatchObject({ phase: 'synced', pending: 0 })
    expect(previewSyncStatuses('signin')[0].phase).toBe('needs-sign-in')
    expect(previewSyncStatuses('unsupported').map((s) => s.phase)).toEqual([
      'synced',
      'unsupported'
    ])
  })

  it('the fake bridge answers the state and keeps nothing', async () => {
    const bridge = previewSyncBridge(previewSyncStatuses('syncing'))
    expect((await bridge.status())[0].phase).toBe('syncing')
    expect(await bridge.verifyAndSave({} as never)).toEqual({ ok: true })
    const seen: string[] = []
    bridge.onStatus((s) => seen.push(s.phase))
    expect(seen).toEqual(['syncing'])
  })

  it('opens the demo Feedbin account behind the fake sync bridge', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore(pinia)
    await settings.init(createMemoryBackend())
    await applyPreviewParams(pinia, '?sync=failed&syncerror=sync-rate-limit')
    expect(settings.state.account).toBe('feedbin-demo')
    expect(await bridge().sync.status()).toEqual([
      expect.objectContaining({ phase: 'failed', error: { code: 'sync-rate-limit' } })
    ])
  })

  it('unsupported stands the demo Miniflux account in as a service with no adapter', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore(pinia)
    await settings.init(createMemoryBackend())
    expect(isSyncable('miniflux')).toBe(true)
    await applyPreviewParams(pinia, '?sync=unsupported')
    expect(settings.state.account).toBe('miniflux-demo')
    expect(isSyncable('miniflux')).toBe(false)
    expect(isSyncable('feedbin')).toBe(true)
    restoreAdapters()
    expect(isSyncable('miniflux')).toBe(true)
    delete (window as unknown as { api?: unknown }).api
  })
})

describe('?sync= after the real preload has frozen its bridge', () => {
  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
    restoreAdapters()
  })

  // main.ts runs the preview first and the sync store's init() after it, so the store reads
  // whatever bridge the preview left; a frozen window.api.sync must not keep the fake out.
  it('shows the fake’s statuses to a store started after the preview', async () => {
    const real = Object.freeze({
      verifyAndSave: vi.fn(async () => ({ ok: true })),
      syncNow: vi.fn(async () => undefined),
      status: vi.fn(async () => []),
      setAccounts: vi.fn(async () => undefined),
      onStatus: vi.fn(() => () => undefined)
    })
    ;(window as unknown as { api: unknown }).api = Object.freeze({ sync: real })
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, '?sync=failed&syncerror=sync-rate-limit')
    await useSyncStore(pinia).init()
    await flushPromises()
    expect(useSyncStore(pinia).statusOf('feedbin-demo')).toMatchObject({
      phase: 'failed',
      error: { code: 'sync-rate-limit' }
    })
    expect(real.status).not.toHaveBeenCalled()
    expect(real.onStatus).not.toHaveBeenCalled()
    expect(real.setAccounts).not.toHaveBeenCalled()
  })
})

describe('?platform= in applyPreviewParams', () => {
  afterEach(() => {
    setPlatformOverride(null)
    delete document.documentElement.dataset.platform
    document.querySelector('[data-win-controls]')?.remove()
  })

  it('combines with ?lang=ar, ?theme=dark and ?view=settings', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore().init(createMemoryBackend())
    await useLibraryStore().init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, '?platform=win32&lang=ar&theme=dark&view=settings')
    expect(platform()).toBe('win32')
    expect(document.documentElement.dataset.platform).toBe('win32')
    expect(useSettingsStore().state.theme).toBe('dark')
    expect(useUiStore().view).toBe('settings')
  })
})

describe('?update= in applyPreviewParams', () => {
  it('starts the update store on the fake bridge in the state named', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore().init(createMemoryBackend())
    await useLibraryStore().init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, '?update=available&updatekind=snap')
    try {
      await useUpdateStore().init()
      expect(useUpdateStore().status).toMatchObject({ phase: 'available', kind: 'snap' })
    } finally {
      delete (window as unknown as { api?: unknown }).api
    }
  })
})

describe('what each preview state shows the reader (characterisation)', () => {
  const ID = 'margins-quiet-return'
  const spy = () => vi.fn(async () => undefined)
  /**
   * A stand-in for the real bridge: anything it is asked to do is a preview that sent something.
   */
  const realBridge = () => {
    const ai = {
      status: spy(),
      setPrefs: spy(),
      saveKey: spy(),
      removeKey: spy(),
      listModels: spy(),
      test: spy(),
      start: spy(),
      cancel: spy(),
      digestLatest: spy(),
      summaryFor: spy(),
      onJob: vi.fn(() => () => undefined)
    }
    const sync = {
      verifyAndSave: spy(),
      syncNow: spy(),
      status: spy(),
      setAccounts: spy(),
      onStatus: vi.fn(() => () => undefined)
    }
    // A preview may replace `api.sync`, so the spies are kept apart from the object it edits.
    return { api: { ai: { ...ai }, sync: { ...sync } }, ai, sync }
  }
  const touched = (real: ReturnType<typeof realBridge>): number =>
    [...Object.values(real.ai), ...Object.values(real.sync)].reduce(
      (n, f) => n + f.mock.calls.length,
      0
    )

  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
    restoreAdapters()
  })

  async function open(query: string) {
    const real = realBridge()
    ;(window as unknown as { api: unknown }).api = real.api
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, query)
    await flushPromises()
    return { pinia, real }
  }

  describe('?ai=', () => {
    it('off: AI is switched off', async () => {
      const { pinia } = await open('?ai=off')
      const ai = useAiStore(pinia)
      expect(ai.desktop).toBe(true)
      expect(ai.status).toMatchObject({ enabled: false, keychain: 'ok' })
      expect(ai.hasKey.anthropic).toBe(false)
      expect(ai.ready).toBe(false)
    })

    it('nokey: on, with no key and no model chosen', async () => {
      const { pinia } = await open('?ai=nokey')
      const ai = useAiStore(pinia)
      expect(ai.status).toMatchObject({ enabled: true, provider: 'anthropic', model: null })
      expect(ai.hasKey.anthropic).toBe(false)
      expect(ai.ready).toBe(false)
    })

    it('saved: a key, a chosen model and a list of models, ready to use', async () => {
      const { pinia } = await open('?ai=saved')
      const ai = useAiStore(pinia)
      expect(ai.status).toMatchObject({ enabled: true, model: 'claude-sonnet-demo' })
      expect(ai.hasKey.anthropic).toBe(true)
      expect(ai.lists.anthropic.phase).toBe('ready')
      expect(ai.lists.anthropic.models.map((m) => m.id)).toContain('claude-sonnet-demo')
      expect(ai.testAction.error).toBeNull()
      expect(ai.ready).toBe(true)
    })

    it('testerror: the saved state, with a failed connection test that says ai-quota', async () => {
      const { pinia } = await open('?ai=testerror')
      const ai = useAiStore(pinia)
      expect(ai.hasKey.anthropic).toBe(true)
      expect(ai.testAction.error).toEqual({ code: 'ai-quota' })
      expect(ai.testAction.ms).toBeNull()
    })

    it('keychain: the keychain is unavailable', async () => {
      const { pinia } = await open('?ai=keychain')
      const ai = useAiStore(pinia)
      expect(ai.status?.keychain).toBe('unavailable')
      expect(ai.keychainOk).toBe(false)
    })

    it.each(['off', 'nokey', 'saved', 'testerror', 'keychain'])(
      '%s: nothing is stored or sent through the real bridge',
      async (state) => {
        const { pinia, real } = await open(`?ai=${state}`)
        const ai = useAiStore(pinia)
        await ai.saveKey('anthropic', 'sk-ant-abcdefgh')
        await ai.test()
        expect(touched(real)).toBe(0)
      }
    )
  })

  describe('?catchup=', () => {
    it.each([
      ['loading', 'loading'],
      ['streaming', 'streaming'],
      ['done', 'done'],
      ['stopped', 'stopped'],
      ['error', 'error'],
      ['truncated', 'done'],
      ['uncited', 'done'],
      ['stale', 'done'],
      ['nothing', 'empty']
    ])('%s opens the briefing in phase %s, and sends nothing', async (state, phase) => {
      const { pinia, real } = await open(`?catchup=${state}`)
      const ui = useUiStore(pinia)
      expect(ui.catchUp).toEqual({ kind: 'all' })
      expect(useAiDigestStore(pinia).stateByKey(ui.catchUpKey!).phase).toBe(phase)
      expect(touched(real)).toBe(0)
    })

    it('carries the chosen source, error and back-link through applyPreviewParams', async () => {
      const { pinia } = await open('?catchup=error&catchuperror=ai-auth&source=favourites')
      const ui = useUiStore(pinia)
      expect(ui.catchUp).toEqual({ kind: 'favourites' })
      expect(useAiDigestStore(pinia).stateByKey(ui.catchUpKey!).error).toEqual({
        code: 'ai-auth'
      })
      const back = await open('?catchup=done&catchupback=1')
      const state = useAiDigestStore(back.pinia).stateByKey(useUiStore(back.pinia).catchUpKey!)
      expect(useUiStore(back.pinia).selectedId).toBe(state.items.find((i) => i.n === 1)!.id)
      expect(useUiStore(back.pinia).returnToCatchUp).toBe(true)
    })
  })

  describe('?summary=', () => {
    it('fetching and short have no summary text, loading has none yet', async () => {
      for (const state of ['fetching', 'short'] as const) {
        const { pinia } = await open(`?select=${ID}&summary=${state}`)
        const s = useAiSummaryStore(pinia).stateFor(ID)
        expect(s.phase).toBe(state)
        expect(s.output).toBe('')
        expect(s.meta).toBeNull()
      }
      const { pinia } = await open(`?select=${ID}&summary=loading`)
      expect(useAiSummaryStore(pinia).stateFor(ID)).toMatchObject({ phase: 'loading', output: '' })
    })

    it('streaming and stopped show the same partial text, ending mid-line', async () => {
      for (const state of ['streaming', 'stopped'] as const) {
        const { pinia } = await open(`?select=${ID}&summary=${state}`)
        const s = useAiSummaryStore(pinia).stateFor(ID)
        expect(s.phase).toBe(state)
        expect(s.output.length).toBeGreaterThan(20)
        expect(s.output.endsWith('\n')).toBe(false)
        expect(s.meta).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-demo' })
      }
    })

    it('done, truncated, trimmed and hidden hold the full text and a time', async () => {
      for (const state of ['done', 'truncated', 'trimmed', 'hidden'] as const) {
        const { pinia } = await open(`?select=${ID}&summary=${state}`)
        const s = useAiSummaryStore(pinia).stateFor(ID)
        expect(s.phase).toBe('done')
        expect(s.output).toContain('central library')
        expect(s.createdAt).toBe('2026-12-06T09:30:00.000Z')
        expect(s.truncated).toBe(state === 'truncated')
        expect(s.meta?.trimmed).toBe(state === 'trimmed')
        expect(useAiSummaryStore(pinia).visible(ID)).toBe(state !== 'hidden')
      }
    })

    it.each(['ai-quota', 'ai-auth', 'timeout'])('error shows the code %s', async (code) => {
      const { pinia } = await open(`?select=${ID}&summary=error&summaryerror=${code}`)
      const s = useAiSummaryStore(pinia).stateFor(ID)
      expect(s.phase).toBe('error')
      expect(s.error).toEqual({ code })
    })

    it.each([
      'fetching',
      'loading',
      'streaming',
      'done',
      'stopped',
      'short',
      'error',
      'truncated',
      'trimmed',
      'hidden'
    ])('%s: nothing is stored or sent through the real bridge', async (state) => {
      const { real } = await open(`?select=${ID}&summary=${state}`)
      expect(touched(real)).toBe(0)
    })
  })

  // main.ts starts the ai store on the real bridge before the preview runs, so each AI preview
  // must init it again after swapping in its fake, or the store keeps the real one's answers.
  describe('AI previews after the ai store has started on the real bridge', () => {
    async function openAfterStart(query: string) {
      const real = realBridge()
      ;(window as unknown as { api: unknown }).api = real.api
      const pinia = createPinia()
      setActivePinia(pinia)
      await useSettingsStore(pinia).init(createMemoryBackend())
      await useLibraryStore(pinia).init(await sampleLibraryBackend())
      await useAiStore(pinia).init()
      await flushPromises()
      expect(real.ai.onJob).toHaveBeenCalledTimes(1)
      await applyPreviewParams(pinia, query)
      await flushPromises()
      return { pinia, real }
    }

    it('?ai=saved shows the fake’s status, not the real bridge’s', async () => {
      const { pinia, real } = await openAfterStart('?ai=saved')
      const ai = useAiStore(pinia)
      // The real bridge answered the store's own start (undefined), the fake everything after.
      expect(real.ai.status).toHaveBeenCalled()
      expect(ai.desktop).toBe(true)
      expect(ai.hasKey.anthropic).toBe(true)
      expect(ai.ready).toBe(true)
    })

    it('?summary=done makes AI ready from the fake', async () => {
      const { pinia } = await openAfterStart(`?select=${ID}&summary=done`)
      expect(useAiStore(pinia).ready).toBe(true)
    })

    it('?catchup=streaming hears the fake’s job events', async () => {
      const { pinia } = await openAfterStart('?catchup=streaming')
      const ui = useUiStore(pinia)
      expect(useAiDigestStore(pinia).stateByKey(ui.catchUpKey!).phase).toBe('streaming')
    })
  })

  describe('?sync=', () => {
    async function openSync(query: string) {
      const opened = await open(query)
      const sync = useSyncStore(opened.pinia)
      await sync.init()
      await flushPromises()
      return { ...opened, sync, settings: useSettingsStore(opened.pinia) }
    }

    it.each([
      ['syncing', 'syncing', 0],
      ['synced', 'synced', 0],
      ['failed', 'failed', 3],
      ['signin', 'needs-sign-in', 0],
      ['unsupported', 'synced', 0]
    ] as const)('%s: the demo Feedbin account is %s', async (state, phase, pending) => {
      const { sync, settings, real } = await openSync(`?sync=${state}`)
      expect(sync.statusOf('feedbin-demo')).toMatchObject({ phase, pending })
      expect(settings.state.accounts.some((a) => a.id === 'feedbin-demo')).toBe(true)
      expect(settings.state.account).toBe(
        state === 'unsupported' ? 'miniflux-demo' : 'feedbin-demo'
      )
      expect(touched(real)).toBe(0)
    })

    it('unsupported also reports the demo Miniflux account as unsupported', async () => {
      const { sync, settings } = await openSync('?sync=unsupported')
      expect(sync.statusOf('miniflux-demo')?.phase).toBe('unsupported')
      expect(settings.state.accounts.map((a) => a.id).sort()).toEqual([
        'feedbin-demo',
        'miniflux-demo'
      ])
    })

    it('failed names the error from syncerror, defaulting to sync-server', async () => {
      const named = await openSync('?sync=failed&syncerror=sync-auth')
      expect(named.sync.statusOf('feedbin-demo')?.error).toEqual({ code: 'sync-auth' })
      const dflt = await openSync('?sync=failed')
      expect(dflt.sync.statusOf('feedbin-demo')?.error).toEqual({ code: 'sync-server' })
      const other = await openSync('?sync=synced&syncerror=sync-auth')
      expect(other.sync.statusOf('feedbin-demo')?.error).toBeNull()
    })

    it('Sync now and signing in change nothing and reach no real bridge', async () => {
      const { sync, real } = await openSync('?sync=failed')
      await sync.syncNow('feedbin-demo')
      expect(
        await sync.verifyAndSave({ accountId: 'feedbin-demo', service: 'feedbin', secret: 'x' })
      ).toEqual({ ok: true })
      expect(sync.statusOf('feedbin-demo')?.phase).toBe('failed')
      expect(touched(real)).toBe(0)
    })
  })
})

describe('?width= and ?focus= in applyPreviewParams', () => {
  const ID = 'margins-quiet-return'
  async function open(query: string, saved?: { width: 'fixed' | 'fluid' }) {
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    if (saved) useSettingsStore(pinia).state.reader.width = saved.width
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, query)
    await flushPromises()
    return pinia
  }

  it('reads the width', () => {
    expect(parseWidthParam('?width=fluid')).toBe('fluid')
    expect(parseWidthParam('?width=fixed')).toBe('fixed')
    expect(parseWidthParam('?width=wide')).toBeNull()
    expect(parseWidthParam('')).toBeNull()
  })

  it('reads Focus only as 1', () => {
    expect(parseFocusParam('?focus=1')).toBe(true)
    expect(parseFocusParam('?focus=0')).toBe(false)
    expect(parseFocusParam('')).toBe(false)
  })

  it('turns Focus on with an article selected', async () => {
    const pinia = await open(`?select=${ID}&focus=1`)
    expect(useUiStore(pinia).focus).toBe(true)
  })

  it('leaves Focus off when only an article is selected', async () => {
    const pinia = await open(`?select=${ID}`)
    expect(useUiStore(pinia).selectedId).toBe(ID)
    expect(useUiStore(pinia).focus).toBe(false)
  })

  it('leaves Focus off with no article', async () => {
    const pinia = await open('?focus=1')
    expect(useUiStore(pinia).focus).toBe(false)
  })

  it('leaves Focus off when Settings opens', async () => {
    const pinia = await open(`?select=${ID}&focus=1&view=settings`)
    expect(useUiStore(pinia).focus).toBe(false)
  })

  it('sets the width', async () => {
    const pinia = await open('?width=fluid')
    expect(useSettingsStore(pinia).state.reader.width).toBe('fluid')
  })

  it('sets the width back to Fixed over a saved Fluid', async () => {
    const pinia = await open('?width=fixed', { width: 'fluid' })
    expect(useSettingsStore(pinia).state.reader.width).toBe('fixed')
  })

  it('leaves the saved width alone when ?width= is junk or missing', async () => {
    for (const query of ['?width=wide', '']) {
      for (const width of ['fixed', 'fluid'] as const) {
        const pinia = await open(query, { width })
        expect(useSettingsStore(pinia).state.reader.width).toBe(width)
      }
    }
  })
})
