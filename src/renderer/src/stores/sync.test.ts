import { createPinia, setActivePinia } from 'pinia'
import { nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_CHANGES,
  type ManageChange,
  type ManagedEdit,
  type ManageReply
} from '@shared/sync/manage'
import type { AccountSyncStatus } from '@shared/sync/types'
import type { RavenApi } from '@shared/types'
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
  canManage: true,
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

describe('sync store: feed and folder changes', () => {
  const ID = 'feedbin-1'
  const rename: ManageChange = { kind: 'edit-feed', feedId: `${ID}:f:1`, title: 'New' }
  const made: ManageReply = { kind: 'made', results: [{ state: 'done' }] }
  const waiting: ManagedEdit = {
    id: 'e1',
    state: 'waiting',
    canUndo: true,
    undoAffects: 0,
    subject: 'feed',
    change: 'edit',
    url: 'https://a.example/feed',
    title: 'Old',
    newTitle: 'New'
  }

  /** Main's side: `list` is what it lists, `edit` its answer, and `log` the order of the calls. */
  async function managed(edit: () => Promise<ManageReply> = async () => made) {
    const { sync, emit } = fakeBridge([status({ lastSyncAt: '2026-12-01T10:00:00Z' })])
    const log: string[] = []
    const main = { list: [waiting] }
    const api = {
      ...sync,
      edit: vi.fn((_id: string, _changes: ManageChange[], isTrial?: boolean) => {
        log.push(isTrial ? 'trial' : 'edit')
        return edit()
      }),
      edits: vi.fn(async () => (log.push('edits'), main.list)),
      undoEdit: vi.fn(async () => ({ ok: true as const })),
      discardEdit: vi.fn(async () => ({ ok: true as const })),
      retryEdit: vi.fn(async () => made),
      online: vi.fn(async () => undefined)
    }
    setBridge({ sync: api })
    const library = useLibraryStore()
    vi.spyOn(library, 'flush').mockImplementation(async () => void log.push('flush'))
    const reload = vi.spyOn(library, 'reloadAccount').mockImplementation(async () => {
      log.push('reload')
    })
    const store = useSyncStore()
    await store.init()
    return { store, api, emit, log, main, reload }
  }

  it('waits for the reader’s earlier writes, then shows the change before the service answers', async () => {
    let answer: (reply: ManageReply) => void = () => {}
    const { store, log, main } = await managed(() => new Promise((resolve) => (answer = resolve)))
    const started = await store.edit(ID, [rename])
    expect(log).toEqual(['flush', 'edit', 'edits', 'reload'])
    expect(store.editsOf(ID)).toEqual([waiting])
    if (started.kind !== 'saved') throw new Error(started.kind)
    main.list = []
    answer(made)
    expect(await started.reply).toEqual(made)
    expect(store.editsOf(ID)).toEqual([])
    expect(log.slice(4).sort()).toEqual(['edits', 'reload'])
  })

  it.each<ManageReply>([
    { kind: 'failed', why: 'name-taken' },
    { kind: 'ask-folders', feeds: [{ feedId: 'x', folders: ['Tech'] }] }
  ])('answers at once when nothing was saved: $kind', async (reply) => {
    const { store, reload } = await managed(async () => reply)
    expect(await store.edit(ID, [rename])).toEqual(reply)
    expect(reload).not.toHaveBeenCalled()
  })

  it('takes a call that breaks for one that couldn’t be saved, and logs it without the change', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { store } = await managed(() => Promise.reject(new Error('Invalid change')))
    expect(await store.edit(ID, [rename])).toEqual({ kind: 'failed', why: 'save-failed' })
    expect(JSON.stringify(log.mock.calls)).not.toContain('New')
  })

  it('sends a large move in parts, asking about all of it before any is saved', async () => {
    const moves = Array.from({ length: MAX_CHANGES + 1 }, (_, n): ManageChange => ({
      kind: 'edit-feed',
      feedId: `${ID}:f:${n}`,
      folder: null
    }))
    const ask: ManageReply = { kind: 'ask-folders', feeds: [{ feedId: 'x', folders: ['A'] }] }
    const answers = [made, ask]
    const asked = await managed(async () => answers.shift() ?? made)
    expect(await asked.store.edit(ID, moves)).toEqual(ask)
    expect(asked.log.filter((l) => l === 'edit')).toEqual([])

    const agreed = await managed()
    const started = await agreed.store.edit(ID, moves)
    expect(agreed.log.filter((l) => l !== 'edits').slice(0, 6)).toEqual([
      'trial',
      'trial',
      'flush',
      'edit',
      'edit',
      'reload'
    ])
    expect(started.kind === 'saved' && (await started.reply)).toEqual({
      kind: 'made',
      results: [{ state: 'done' }, { state: 'done' }]
    })
  })

  it('has no question to ask about a large unsubscribe', async () => {
    const { store, log } = await managed()
    await store.edit(
      ID,
      Array.from({ length: MAX_CHANGES + 1 }, (_, n) => ({
        kind: 'unsubscribe' as const,
        feedId: `${ID}:f:${n}`
      }))
    )
    expect(log).not.toContain('trial')
  })

  it('takes back and forgets a change, then shows what is left', async () => {
    const { store, api, main, reload } = await managed()
    await store.edit(ID, [rename])
    main.list = []
    reload.mockClear()
    expect(await store.undoEdit(ID, 'e1')).toEqual({ ok: true })
    expect(api.undoEdit).toHaveBeenCalledWith(ID, 'e1')
    expect(store.editsOf(ID)).toEqual([])
    expect(reload).toHaveBeenCalledWith(ID)
    await store.discardEdit(ID, 'e2')
    expect(api.discardEdit).toHaveBeenCalledWith(ID, 'e2')
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('tries a refused change again like a new one, with the reader’s other answer', async () => {
    const { store, api } = await managed()
    const started = await store.retryEdit(ID, 'e1', { name: 'Gadgets' })
    expect(started.kind).toBe('saved')
    expect(api.retryEdit).toHaveBeenCalledWith(ID, 'e1', { name: 'Gadgets' })
  })

  it('answers, and never throws, when asking about a long list fails', async () => {
    const { store, api } = await managed()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    api.edit.mockRejectedValue(new Error('gone'))
    const moves = Array.from({ length: MAX_CHANGES + 1 }, (_, i) => ({
      kind: 'edit-feed' as const,
      feedId: `f${i}`,
      folder: null
    }))
    expect(await store.edit(ID, moves)).toEqual({ kind: 'failed', why: 'save-failed' })
  })

  it('reads the changes when it starts, but only of accounts that have some', async () => {
    const { sync } = fakeBridge([
      status({ waitingEdits: 1 }),
      status({ accountId: 'miniflux-1', refusedEdits: 1 }),
      status({ accountId: 'miniflux-2' })
    ])
    const edits = vi.fn<RavenApi['sync']['edits']>(async () => [waiting])
    setBridge({ sync: { ...sync, edits } })
    await useSyncStore().init()
    expect(edits.mock.calls.map(([id]) => id)).toEqual([ID, 'miniflux-1'])
  })

  it('follows a sync: reads the changes as they move on, and the library when any was settled', async () => {
    const { api, emit, reload, store } = await managed()
    const counts = { lastSyncAt: '2026-12-01T10:00:00Z', waitingEdits: 2 }
    emit(status(counts))
    // The window that made them reads the library itself.
    expect([api.edits.mock.calls.length, reload.mock.calls.length]).toEqual([1, 0])
    emit(status({ ...counts, phase: 'syncing' }))
    expect([api.edits.mock.calls.length, reload.mock.calls.length]).toEqual([2, 0])
    emit(status({ ...counts, phase: 'syncing', waitingEdits: 1, refusedEdits: 1 }))
    expect([api.edits.mock.calls.length, reload.mock.calls.length]).toEqual([3, 1])
    emit(status({ ...counts, phase: 'failed', waitingEdits: 0, refusedEdits: 0 }))
    await vi.waitFor(() => expect(store.editsOf(ID)).toEqual([waiting]))
    expect([api.edits.mock.calls.length, reload.mock.calls.length]).toEqual([4, 2])
    // Nothing waits any more, so a sync's phases say nothing about changes.
    emit(status({ ...counts, phase: 'syncing', waitingEdits: 0 }))
    expect(api.edits).toHaveBeenCalledTimes(4)
  })

  it('keeps the newest list when an older answer comes late', async () => {
    const { store, api } = await managed()
    let late: (list: ManagedEdit[]) => void = () => {}
    api.edits.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
    const older = store.refreshEdits(ID)
    api.edits.mockResolvedValueOnce([])
    await store.refreshEdits(ID)
    late([waiting])
    await older
    expect(store.editsOf(ID)).toEqual([])
  })

  it('tells main when the computer is back online, as often after it starts again', async () => {
    const { store, api } = await managed()
    const heard = (): number => {
      api.online.mockClear()
      window.dispatchEvent(new Event('online'))
      return api.online.mock.calls.length
    }
    // The stores of earlier tests listen too.
    const once = heard()
    expect(once).toBeGreaterThan(0)
    await store.init()
    expect(heard()).toBe(once)
  })
})
