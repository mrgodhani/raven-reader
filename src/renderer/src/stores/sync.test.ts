import { createPinia, setActivePinia } from 'pinia'
import { nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountSyncStatus } from '@shared/sync/types'
import { setBridge } from '@/lib/bridge/port'
import { WEB } from '@/lib/bridge/web'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
import { useSyncStore } from './sync'

const status = (over: Partial<AccountSyncStatus> = {}): AccountSyncStatus => ({
  accountId: 'feedbin-1',
  phase: 'idle',
  lastSyncAt: null,
  error: null,
  pending: 0,
  waitingEdits: 0,
  refusedEdits: 0,
  ...over
})

function fakeBridge(initial: AccountSyncStatus[] = []) {
  let listener: (s: AccountSyncStatus) => void = () => {}
  const sync = {
    ...WEB.sync,
    verifyAndSave: vi.fn(async () => ({ ok: true as const })),
    syncNow: vi.fn(async () => undefined),
    status: vi.fn(async () => initial),
    setAccounts: vi.fn(async () => undefined),
    onStatus: vi.fn((cb: (s: AccountSyncStatus) => void) => {
      listener = cb
      return () => undefined
    })
  }
  setBridge({ sync })
  return { sync, emit: (s: AccountSyncStatus) => listener(s) }
}

const feedbin = {
  id: 'feedbin-1',
  service: 'feedbin' as const,
  serverUrl: 'https://api.feedbin.com',
  username: 'a@example.com',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

describe('sync store', () => {
  it('holds the statuses from the bridge and follows broadcasts', async () => {
    const { emit } = fakeBridge([status({ lastSyncAt: '2026-12-01T10:00:00Z' })])
    const store = useSyncStore()
    await store.init()
    expect(store.statusOf('feedbin-1')?.lastSyncAt).toBe('2026-12-01T10:00:00Z')
    emit(status({ phase: 'syncing' }))
    expect(store.statusOf('feedbin-1')?.phase).toBe('syncing')
    expect(store.statusOf('nobody')).toBeUndefined()
  })

  it('sends the account list on load and again on every change, without the secret', async () => {
    const { sync } = fakeBridge()
    const settings = useSettingsStore()
    settings.state.accounts.push(feedbin)
    const store = useSyncStore()
    await store.init()
    expect(sync.setAccounts).toHaveBeenLastCalledWith([
      {
        id: 'feedbin-1',
        service: 'feedbin',
        serverUrl: 'https://api.feedbin.com',
        username: 'a@example.com'
      }
    ])
    settings.state.accounts.pop()
    await nextTick()
    expect(sync.setAccounts).toHaveBeenLastCalledWith([])
    await store.pushAccounts()
    expect(sync.setAccounts).toHaveBeenCalledTimes(3)
  })

  it('never throws from init, since the app mounts after it: a failing bridge still leaves it following changes', async () => {
    const { sync, emit } = fakeBridge()
    sync.status.mockRejectedValueOnce(new Error('no handler'))
    sync.setAccounts.mockRejectedValueOnce(new Error('no handler'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = useSyncStore()
    await expect(store.init()).resolves.toBeUndefined()
    emit(status({ phase: 'syncing' }))
    expect(store.statusOf('feedbin-1')?.phase).toBe('syncing')
    useSettingsStore().state.accounts.push(feedbin)
    await nextTick()
    expect(sync.setAccounts).toHaveBeenCalledTimes(2)
  })

  it('rejects pushAccounts when the bridge fails, but logs and swallows an automatic push failure', async () => {
    const { sync } = fakeBridge()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = useSyncStore()
    await store.init()
    sync.setAccounts.mockRejectedValueOnce(new Error('gone'))
    await expect(store.pushAccounts()).rejects.toThrow('gone')
    sync.setAccounts.mockRejectedValueOnce(new Error('later'))
    useSettingsStore().state.accounts.push(feedbin)
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(
      'Couldn’t send the sync accounts',
      expect.objectContaining({ message: 'later' })
    )
  })

  it('sends each change once when init runs again before the first one finishes', async () => {
    const { sync } = fakeBridge()
    let answer: (value: AccountSyncStatus[]) => void = () => {}
    sync.status.mockImplementationOnce(
      () => new Promise<AccountSyncStatus[]>((resolve) => (answer = resolve))
    )
    const store = useSyncStore()
    const first = store.init()
    const second = store.init()
    answer([])
    await Promise.all([first, second])
    sync.setAccounts.mockClear()
    useSettingsStore().state.accounts.push(feedbin)
    await nextTick()
    expect(sync.setAccounts).toHaveBeenCalledTimes(1)
  })

  it('reloads the account when a sync finishes with a new time, and not otherwise', async () => {
    const { emit } = fakeBridge([status({ lastSyncAt: '2026-12-01T10:00:00Z' })])
    const reload = vi.spyOn(useLibraryStore(), 'reloadAccount').mockResolvedValue()
    await useSyncStore().init()
    emit(status({ phase: 'synced', lastSyncAt: '2026-12-01T10:00:00Z' }))
    emit(status({ phase: 'syncing', lastSyncAt: '2026-12-01T10:00:00Z' }))
    expect(reload).not.toHaveBeenCalled()
    emit(status({ phase: 'synced', lastSyncAt: '2026-12-02T10:00:00Z' }))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledWith('feedbin-1')
  })

  it('passes syncNow and verifyAndSave to the bridge', async () => {
    const { sync } = fakeBridge()
    const store = useSyncStore()
    await store.syncNow('feedbin-1')
    expect(sync.syncNow).toHaveBeenCalledWith('feedbin-1')
    const input = { accountId: 'feedbin-1', service: 'feedbin' as const, secret: 'x' }
    expect(await store.verifyAndSave(input)).toEqual({ ok: true })
    expect(sync.verifyAndSave).toHaveBeenCalledWith(input)
  })
})

describe('sync store: events and unsubscribing', () => {
  it('delivers statuses in the order sent, each as its own copy', async () => {
    const { emit } = fakeBridge()
    const store = useSyncStore()
    await store.init()
    const seen: string[] = []
    for (const phase of ['syncing', 'synced', 'failed'] as const) {
      emit(status({ phase }))
      seen.push(store.statusOf('feedbin-1')!.phase)
    }
    expect(seen).toEqual(['syncing', 'synced', 'failed'])
  })

  it('stops listening to the previous subscription when init runs again', async () => {
    const { sync } = fakeBridge()
    const stops: ReturnType<typeof vi.fn>[] = []
    sync.onStatus.mockImplementation(() => {
      const stop = vi.fn()
      stops.push(stop)
      return stop
    })
    const store = useSyncStore()
    await store.init()
    expect(stops[0]).not.toHaveBeenCalled()
    await store.init()
    expect(stops[0]).toHaveBeenCalledTimes(1)
    expect(stops[1]).not.toHaveBeenCalled()
  })
})

describe('sync store: plain data to the real bridge', () => {
  it('sends a reactive sign-in and the account list as plain data', async () => {
    const { sync } = fakeBridge()
    sync.verifyAndSave.mockImplementation(async (...input: unknown[]) => {
      structuredClone(input)
      return { ok: true as const }
    })
    sync.setAccounts.mockImplementation(async (...list: unknown[]) => {
      structuredClone(list)
    })
    const store = useSyncStore()
    await store.init()
    const input = reactive({ accountId: 'feedbin-1', service: 'feedbin' as const, secret: 'x' })
    expect(await store.verifyAndSave(input)).toEqual({ ok: true })
    expect(sync.verifyAndSave).toHaveBeenLastCalledWith({
      accountId: 'feedbin-1',
      service: 'feedbin',
      secret: 'x'
    })
    useSettingsStore().state.accounts.push(reactive({ ...feedbin }))
    await nextTick()
    expect(sync.setAccounts).toHaveBeenLastCalledWith([
      {
        id: 'feedbin-1',
        service: 'feedbin',
        serverUrl: 'https://api.feedbin.com',
        username: 'a@example.com'
      }
    ])
  })
})

describe('sync store: with no bridge at all (dev:web)', () => {
  it('has no statuses, signing in needs the desktop, and nothing throws', async () => {
    delete (window as unknown as { api?: unknown }).api
    const store = useSyncStore()
    await expect(store.init()).resolves.toBeUndefined()
    expect(store.statuses).toEqual({})
    expect(store.statusOf('feedbin-1')).toBeUndefined()
    expect(
      await store.verifyAndSave({ accountId: 'feedbin-1', service: 'feedbin', secret: 'x' })
    ).toEqual({ ok: false, error: { code: 'needs-desktop' } })
    await expect(store.syncNow('feedbin-1')).resolves.toBeUndefined()
    await expect(store.pushAccounts()).resolves.toBeUndefined()
  })
})
