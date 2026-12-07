import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useUpdateStore } from '@/stores/update'
import { LOCALES } from '@shared/i18n/locales'
import {
  applyPreviewParams,
  parseAiParam,
  parseFullParam,
  parseLangParam,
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
  it('reads the five states and nothing else', () => {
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

  it('opens the demo Feedbin account behind window.api.sync', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore(pinia)
    await settings.init(createMemoryBackend())
    await applyPreviewParams(pinia, '?sync=failed&syncerror=sync-rate-limit')
    expect(settings.state.account).toBe('feedbin-demo')
    const api = (window as unknown as { api: { sync: { status(): Promise<unknown[]> } } }).api
    expect(await api.sync.status()).toEqual([
      expect.objectContaining({ phase: 'failed', error: { code: 'sync-rate-limit' } })
    ])
    delete (window as unknown as { api?: unknown }).api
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
