import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from './settings'

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.unstubAllEnvs())

describe('settings store', () => {
  it('starts from defaults when nothing was saved', async () => {
    const store = useSettingsStore()
    await store.init(createMemoryBackend())
    expect(store.state.theme).toBe('system')
    expect(store.state.list).toEqual({
      showSummary: true,
      showThumbnail: true,
      showFeed: true,
      showReadingTime: true
    })
    expect(store.state.reader.fontSize).toBe(18)
  })

  it('restores what was saved last time', async () => {
    const backend = createMemoryBackend({
      settings: { theme: 'dark', list: { showSummary: false }, reader: { fontSize: 21 } }
    })
    const store = useSettingsStore()
    await store.init(backend)
    expect(store.state.theme).toBe('dark')
    expect(store.state.list.showSummary).toBe(false)
    expect(store.state.list.showThumbnail).toBe(true)
    expect(store.state.reader.fontSize).toBe(21)
  })

  it('persists a change so the next launch sees it', async () => {
    const backend = createMemoryBackend()
    const first = useSettingsStore()
    await first.init(backend)
    first.state.list.showThumbnail = false
    first.state.layout.sidebar = 22
    await nextTick()
    await first.flush()

    setActivePinia(createPinia())
    const second = useSettingsStore()
    await second.init(backend)
    expect(second.state.list.showThumbnail).toBe(false)
    expect(second.state.layout.sidebar).toBe(22)
  })

  it('clamps a corrupt font size back into range', async () => {
    const store = useSettingsStore()
    await store.init(createMemoryBackend({ settings: { reader: { fontSize: 400 } } }))
    expect(store.state.reader.fontSize).toBe(24)
  })

  it('keeps saved pane widths above the minimums that fit a 1024px window', async () => {
    const store = useSettingsStore()
    await store.init(createMemoryBackend({ settings: { layout: { sidebar: 12, list: 20 } } }))
    expect(store.state.layout).toEqual({ sidebar: 17, list: 28 })
  })

  it('reopens the account the reader had open, or Local if that account is gone', async () => {
    const account = {
      id: 'miniflux-1',
      service: 'miniflux',
      serverUrl: 'https://reader.example.com',
      username: '',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    }
    const kept = useSettingsStore()
    await kept.init(
      createMemoryBackend({ settings: { accounts: [account], account: 'miniflux-1' } })
    )
    expect(kept.state.account).toBe('miniflux-1')

    setActivePinia(createPinia())
    const gone = useSettingsStore()
    await gone.init(createMemoryBackend({ settings: { accounts: [], account: 'miniflux-1' } }))
    expect(gone.state.account).toBe('local')
  })

  describe('language', () => {
    it('defaults to System', async () => {
      const store = useSettingsStore()
      await store.init(createMemoryBackend())
      expect(store.state.language).toBe('system')
    })

    it('keeps a saved language across a reload', async () => {
      const backend = createMemoryBackend()
      const first = useSettingsStore()
      await first.init(backend)
      first.state.language = 'zh-TW'
      await nextTick()
      await first.flush()

      setActivePinia(createPinia())
      const second = useSettingsStore()
      await second.init(backend)
      expect(second.state.language).toBe('zh-TW')
    })

    it.each([[42], ['pt-br'], ['xx'], [null], [''], [{}]])(
      'turns the saved value %j back into System',
      async (bad) => {
        const store = useSettingsStore()
        await store.init(createMemoryBackend({ settings: { language: bad } }))
        expect(store.state.language).toBe('system')
      }
    )

    it.each(['en-XA', 'ar-XB'])(
      'keeps the pseudo-locale %s in a development build',
      async (code) => {
        vi.stubEnv('DEV', true)
        const store = useSettingsStore()
        await store.init(createMemoryBackend({ settings: { language: code } }))
        expect(store.state.language).toBe(code)
      }
    )

    it.each(['en-XA', 'ar-XB'])(
      'turns the pseudo-locale %s into System when packaged',
      async (code) => {
        vi.stubEnv('DEV', false)
        const store = useSettingsStore()
        await store.init(createMemoryBackend({ settings: { language: code } }))
        expect(store.state.language).toBe('system')
      }
    )

    it('loads an old settings file without the field as System', async () => {
      const store = useSettingsStore()
      await store.init(createMemoryBackend({ settings: { version: 1, theme: 'dark' } }))
      expect(store.state.language).toBe('system')
      expect(store.state.theme).toBe('dark')
    })
  })

  it('keeps refreshing in the background by default, and repairs a bad saved value', async () => {
    const fresh = useSettingsStore()
    await fresh.init(createMemoryBackend())
    expect(fresh.state.refresh.keepRunning).toBe(true)

    setActivePinia(createPinia())
    const broken = useSettingsStore()
    await broken.init(createMemoryBackend({ settings: { refresh: { keepRunning: 'yes' } } }))
    expect(broken.state.refresh.keepRunning).toBe(true)

    setActivePinia(createPinia())
    const off = useSettingsStore()
    await off.init(createMemoryBackend({ settings: { refresh: { keepRunning: false } } }))
    expect(off.state.refresh.keepRunning).toBe(false)
  })
})

describe('settings store: AI preferences', () => {
  it('merges the default into a settings.json saved before AI existed', async () => {
    const store = useSettingsStore()
    await store.init(createMemoryBackend({ settings: { theme: 'dark' } }))
    expect(store.state.ai).toEqual({
      enabled: false,
      provider: null,
      models: {},
      outputLanguage: 'interface'
    })
  })

  it('repairs bad saved AI values', async () => {
    const store = useSettingsStore()
    await store.init(
      createMemoryBackend({
        settings: {
          ai: {
            enabled: 'yes',
            provider: 'cohere',
            models: { anthropic: 5, gemini: 'x'.repeat(300), openai: 'gpt-x', evil: 'y' },
            outputLanguage: 'klingon'
          }
        }
      })
    )
    expect(store.state.ai).toEqual({
      enabled: false,
      provider: null,
      models: { openai: 'gpt-x' },
      outputLanguage: 'interface'
    })
  })
})

describe('settings store: updates', () => {
  it('checks for updates automatically unless the reader turned it off', async () => {
    const fresh = useSettingsStore()
    await fresh.init(createMemoryBackend({ settings: { theme: 'dark' } }))
    expect(fresh.state.updates).toEqual({ autoCheck: true })

    setActivePinia(createPinia())
    const off = useSettingsStore()
    await off.init(createMemoryBackend({ settings: { updates: { autoCheck: false } } }))
    expect(off.state.updates).toEqual({ autoCheck: false })
  })

  it('repairs a bad saved value', async () => {
    const store = useSettingsStore()
    await store.init(
      createMemoryBackend({ settings: { updates: { autoCheck: 'no', channel: 'beta' } } })
    )
    expect(store.state.updates).toEqual({ autoCheck: true })
  })
})
