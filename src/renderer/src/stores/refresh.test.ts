import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RefreshPrefs, RefreshStatus } from '@shared/types'
import type { RefreshDriver } from '@/lib/refreshDriver'
import { resetBridge, setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from './library'
import { useRefreshStore } from './refresh'
import { useSettingsStore } from './settings'
import { useSyncStore } from './sync'

// These tests include a service with no adapter; Miniflux stands in as one.
vi.mock('@shared/sync/services', async (importOriginal) =>
  (await import('@/test/withoutAdapter')).withoutAdapter(await importOriginal(), 'miniflux')
)

const idle = (over: Partial<RefreshStatus> = {}): RefreshStatus => ({
  phase: 'idle',
  done: 0,
  total: 0,
  failed: 0,
  lastRunAt: null,
  ...over
})

function fakeDriver(initial = idle()) {
  let listener: (s: RefreshStatus) => void = () => {}
  const unlisten = vi.fn()
  const driver = {
    now: vi.fn(async () => {}),
    status: vi.fn(async () => initial),
    onStatus: vi.fn((cb: (s: RefreshStatus) => void) => {
      listener = cb
      return unlisten
    }),
    setPrefs: vi.fn<(p: RefreshPrefs) => Promise<void>>(async () => {})
  } satisfies RefreshDriver
  return { driver, emit: (s: RefreshStatus) => listener(s), unlisten }
}

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

describe('refresh store', () => {
  it('logs a rejected setPrefs once and leaves no unhandled rejection', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { driver } = fakeDriver()
      const failure = new Error('bridge down')
      driver.setPrefs.mockRejectedValue(failure)
      await useRefreshStore().init(driver)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(error).toHaveBeenCalledTimes(1)
      expect(error).toHaveBeenCalledWith('Couldn’t send the refresh settings', failure)
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      error.mockRestore()
    }
  })

  it('starts from the driver’s status and tells it the saved schedule', async () => {
    const { driver } = fakeDriver(idle({ lastRunAt: '2026-12-01T10:00:00.000Z' }))
    const store = useRefreshStore()
    await store.init(driver)
    expect(store.status.lastRunAt).toBe('2026-12-01T10:00:00.000Z')
    expect(store.running).toBe(false)
    expect(driver.setPrefs).toHaveBeenCalledWith(useSettingsStore().state.refresh)
  })

  it('follows the driver’s progress', async () => {
    const { driver, emit } = fakeDriver()
    const store = useRefreshStore()
    await store.init(driver)
    emit(idle({ phase: 'running', done: 3, total: 10 }))
    expect(store.running).toBe(true)
    expect(store.status).toMatchObject({ done: 3, total: 10 })
  })

  it('sends a changed schedule at once, as plain data', async () => {
    const { driver } = fakeDriver()
    const store = useRefreshStore()
    await store.init(driver)
    driver.setPrefs.mockClear()
    useSettingsStore().state.refresh.mode = 'manual'
    await nextTick()
    expect(driver.setPrefs).toHaveBeenCalledTimes(1)
    const sent = driver.setPrefs.mock.calls[0][0]
    expect(sent.mode).toBe('manual')
    expect(() => structuredClone(sent)).not.toThrow()
  })

  it('reloads the library when a run ends, and not for other changes', async () => {
    const { driver, emit } = fakeDriver()
    const library = useLibraryStore()
    const reload = vi.spyOn(library, 'reloadAfterRefresh').mockResolvedValue()
    await useRefreshStore().init(driver)
    emit(idle({ phase: 'running', done: 1, total: 2 }))
    expect(reload).not.toHaveBeenCalled()
    emit(idle({ phase: 'idle', done: 2, total: 2, lastRunAt: '2026-12-01T10:00:00.000Z' }))
    await nextTick()
    expect(reload).toHaveBeenCalledTimes(1)
    emit(idle())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('Refresh now asks the driver for the Local library', async () => {
    const { driver } = fakeDriver()
    const store = useRefreshStore()
    await store.init(driver)
    await store.refreshNow()
    expect(driver.now).toHaveBeenCalledTimes(1)
  })

  it('under dev:web (no bridge) uses the web driver: init works and Refresh now runs', async () => {
    expect((window as unknown as { api?: unknown }).api).toBeUndefined()
    const store = useRefreshStore()
    await store.init()
    expect(store.status.phase).toBe('idle')
    await store.refreshNow()
    await nextTick()
    expect(store.canRefresh).toBe(true)
    expect(store.status.phase).toBe('idle')
    expect(store.status.lastRunAt).not.toBeNull()
  })

  const account = (service: 'miniflux' | 'feedbin') => ({
    id: `${service}-1`,
    service,
    serverUrl: 'https://r.example',
    username: '',
    hasSecret: true,
    addedAt: '2026-11-29T10:00:00Z'
  })

  it('Refresh now does nothing in a sync account whose service has no adapter', async () => {
    const { driver } = fakeDriver()
    const settings = useSettingsStore()
    settings.state.accounts.push(account('miniflux'))
    settings.state.account = 'miniflux-1'
    const store = useRefreshStore()
    await store.init(driver)
    const syncNow = vi.spyOn(useSyncStore(), 'syncNow').mockResolvedValue()
    expect(store.canRefresh).toBe(false)
    await store.refreshNow()
    expect(driver.now).not.toHaveBeenCalled()
    expect(syncNow).not.toHaveBeenCalled()
  })

  it('Refresh now syncs a syncable account instead of running the Local refresh', async () => {
    const { driver } = fakeDriver()
    const settings = useSettingsStore()
    settings.state.accounts.push(account('feedbin'))
    settings.state.account = 'feedbin-1'
    const store = useRefreshStore()
    await store.init(driver)
    const syncNow = vi.spyOn(useSyncStore(), 'syncNow').mockResolvedValue()
    expect(store.canRefresh).toBe(true)
    await store.refreshNow()
    expect(syncNow).toHaveBeenCalledWith('feedbin-1')
    expect(driver.now).not.toHaveBeenCalled()
  })

  it('counts the feeds in the open account that could not be checked', async () => {
    const { driver } = fakeDriver()
    const library = useLibraryStore()
    const store = useRefreshStore()
    await store.init(driver)
    const withStatus = (errors: number): void => {
      library.lib = {
        ...library.lib,
        feeds: library.lib.feeds.map((f, i) => ({
          ...f,
          status: i < errors ? ('error' as const) : ('ok' as const)
        }))
      }
    }
    withStatus(0)
    expect(store.failingFeeds).toBe(0)
    withStatus(2)
    expect(store.failingFeeds).toBe(2)
  })

  it('stops listening when disposed', async () => {
    const { driver, unlisten } = fakeDriver()
    const store = useRefreshStore()
    await store.init(driver)
    store.dispose()
    expect(unlisten).toHaveBeenCalled()
  })

  // Characterisation (spec-bridge-capabilities, rows 6 to 8): through the real bridge driver.
  describe('over window.api.refresh', () => {
    afterEach(() => {
      resetBridge()
    })

    it('sends the schedule as clonable data, and logs a rejection without throwing', async () => {
      const sent: unknown[] = []
      const failure = new Error('bridge down')
      const setPrefs = vi.fn(async (p: unknown) => {
        sent.push(structuredClone(p))
        if (sent.length > 1) throw failure
      })
      setBridge({
        refresh: {
          now: vi.fn(async () => {}),
          status: vi.fn(async () => idle()),
          setPrefs,
          onStatus: vi.fn(() => () => {})
        }
      })
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        await useRefreshStore().init()
        useSettingsStore().state.refresh.mode = 'manual'
        await nextTick()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(sent.at(-1)).toMatchObject({ mode: 'manual' })
        expect(error).toHaveBeenCalledWith('Couldn’t send the refresh settings', failure)
      } finally {
        error.mockRestore()
      }
    })
  })
})
