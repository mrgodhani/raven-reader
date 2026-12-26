import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'vue-sonner'
import type { ManagedEdit, ManageReply, ManageResult } from '@shared/sync/manage'
import type { AccountSyncStatus } from '@shared/sync/types'
import { setBridge } from '@/lib/bridge/port'
import { WEB } from '@/lib/bridge/web'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useEdits } from './useEdits'
import { useManageMessages } from './useManageMessages'

vi.mock('vue-sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

const ID = 'feedbin-1'
const status = (over: Partial<AccountSyncStatus> = {}): AccountSyncStatus => ({
  accountId: ID,
  phase: 'synced',
  lastSyncAt: null,
  error: null,
  pending: 0,
  waitingEdits: 0,
  refusedEdits: 0,
  canManage: true,
  ...over
})
const made = (...results: ManageResult[]): ManageReply => ({ kind: 'made', results })
interface Shown {
  title: string
  description?: string
  action?: { label: string; onClick: () => void }
}
const shown = (fn: unknown): Shown[] =>
  vi
    .mocked(fn as (title: string, options?: Omit<Shown, 'title'>) => void)
    .mock.calls.map(([title, options]) => ({ title, ...options }))
const all = (): Shown[] => [toast, toast.success, toast.error].flatMap(shown)

beforeEach(async () => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend())
  settings.state.accounts.push({
    id: ID,
    service: 'feedbin',
    serverUrl: '',
    username: '',
    name: 'Work',
    hasSecret: true,
    addedAt: '2026-11-29T10:00:00Z'
  })
  settings.state.account = ID
  await useLibraryStore().init(await sampleLibraryBackend())
  useSyncStore().statuses = { [ID]: status() }
})

describe('one change', () => {
  const unsubscribe = { kind: 'unsubscribe', name: 'The Verge' } as const

  it('says it is done', () => {
    useManageMessages().report(unsubscribe, made({ state: 'done' }), ID)
    expect(all()).toEqual([{ title: 'Unsubscribed from The Verge' }])
  })

  it('says why it waits, and takes it back', async () => {
    const undoEdit = vi.fn(async () => ({ ok: true as const }))
    setBridge({ sync: { ...WEB.sync, undoEdit } })
    useSyncStore().statuses = { [ID]: status({ phase: 'failed', error: { code: 'network' } }) }
    useManageMessages().report(unsubscribe, made({ state: 'waiting', id: 'e1' }), ID)
    const [said] = all()
    expect(said.title).toBe('The Verge will be unsubscribed')
    expect(said.description).toContain('can’t reach Work right now')
    said.action?.onClick()
    await vi.waitFor(() => expect(undoEdit).toHaveBeenCalledWith(ID, 'e1'))
  })

  it('leads to the sign-in that a waiting change needs', () => {
    useSyncStore().statuses = { [ID]: status({ phase: 'needs-sign-in' }) }
    useManageMessages().report(unsubscribe, made({ state: 'waiting', id: 'e1' }), ID)
    const [said] = all()
    expect(said.description).toContain('sign in to Work again')
    said.action?.onClick()
    expect([useUiStore().view, useUiStore().settingsSection]).toEqual(['settings', 'sync'])
  })

  it('says why the service refused it, and shows it in the account it belongs to', () => {
    useSyncStore().statuses = { [ID]: status({ refusedEdits: 1, waitingEdits: 1 }) }
    useSettingsStore().state.account = 'local'
    const refused = made({ state: 'refused', id: 'e1', code: 'not-a-feed' })
    useManageMessages().report({ kind: 'edit', name: 'The Verge' }, refused, ID)
    const [said] = shown(toast.error)
    expect(said.title).toBe('Work didn’t make the change')
    expect(said.description).toBeTruthy()
    said.action?.onClick()
    const ui = useUiStore()
    expect([useSettingsStore().state.account, ui.settingsSection]).toEqual([ID, 'feeds'])
    expect(ui.feedsFilter).toBe('all')
  })

  it('says that the folder is gone when a feed couldn’t go there', () => {
    const kept = made({ state: 'refused', id: 'e1', code: 'sync-folder-kept' })
    const { report } = useManageMessages()
    report({ kind: 'move', folder: 'Tech' }, kept, ID)
    report({ kind: 'delete', name: 'Tech' }, kept, ID)
    expect(shown(toast.error).map((s) => s.description)).toEqual([
      'The folder is no longer on the service.',
      'The service didn’t delete or rename the folder, or it still has feeds.'
    ])
  })

  it('says nothing of an account that was removed, and opens nothing for it', () => {
    const { report } = useManageMessages()
    const settings = useSettingsStore()
    const refused = made({ state: 'refused', id: 'e1', code: 'sync-not-applied' })
    report(unsubscribe, refused, ID)
    settings.state.account = 'local'
    settings.state.accounts = []
    report(unsubscribe, refused, ID)
    report(unsubscribe, { kind: 'failed', why: 'not-found' }, ID)
    expect(all()).toHaveLength(1)
    all()[0].action?.onClick()
    expect([settings.state.account, useUiStore().view]).toEqual(['local', 'reader'])
    report(unsubscribe, made({ state: 'done' }), 'local')
    expect(all()).toHaveLength(2)
  })

  it('says nothing about a change the reader took back', () => {
    useManageMessages().report(unsubscribe, made({ state: 'undone' }), ID)
    expect(all()).toEqual([])
  })

  it('says why nothing was saved', () => {
    useManageMessages().report(unsubscribe, { kind: 'failed', why: 'last-folder' }, ID)
    expect(shown(toast.error)[0].title).toBe('An account on Feedbin needs at least one folder.')
  })

  it('says why it can’t be taken back', async () => {
    setBridge({
      sync: { ...WEB.sync, undoEdit: async () => ({ ok: false as const, why: 'busy' as const }) }
    })
    expect(await useManageMessages().undo(ID, 'e1')).toBe(false)
    expect(shown(toast.error)[0].title).toBe('This change was already sent.')
  })
})

describe('many changes', () => {
  const move = { kind: 'move', folder: 'News' } as const
  const waits: ManageResult = { state: 'waiting', id: 'e' }
  const refused: ManageResult = { state: 'refused', id: 'e', code: 'http' as never }

  it('gives one message, however they turned out', () => {
    const { report } = useManageMessages()
    report(move, made({ state: 'done' }, { state: 'done' }, waits, refused), ID)
    expect(all()).toHaveLength(1)
    const [said] = all()
    expect(said.title).toBe('Moved 2 feeds to News')
    expect(said.description).toBe('1 is waiting to be sent · 1 couldn’t be changed')
    expect(said.action?.label).toBe('Show')
  })

  it('never says that none were moved', () => {
    const { report } = useManageMessages()
    report(move, made(waits, waits, refused), ID)
    report(move, made(refused, refused), ID)
    report(move, made({ state: 'not-confirmed', id: 'a' }, { state: 'not-confirmed', id: 'b' }), ID)
    expect(all().map((s) => s.title)).toEqual([
      '2 feeds will move to News',
      'Work hasn’t confirmed this yet',
      'Work didn’t make the change'
    ])
    expect(all()[0].description).toBe('1 couldn’t be changed')
  })

  it('shows the waiting ones in the list', () => {
    useSyncStore().statuses = { [ID]: status({ waitingEdits: 2 }) }
    useManageMessages().report(move, made(waits, waits), ID)
    all()[0].action?.onClick()
    expect(useUiStore().feedsFilter).toBe('waiting')
  })
})

describe('useEdits', () => {
  it('finds a row’s change, and never a refused one', async () => {
    const base = { canUndo: true, undoAffects: 0, url: 'https://a.example/', title: 'A' }
    const edits = [
      { ...base, id: '1', state: 'waiting', subject: 'feed', change: 'edit', feedId: 'f1' },
      { ...base, id: '2', state: 'refused', subject: 'feed', change: 'edit', feedId: 'f2' },
      { ...base, id: '3', state: 'waiting', subject: 'feed', change: 'follow' }
    ] as ManagedEdit[]
    setBridge({ sync: { ...WEB.sync, edits: async () => edits } })
    await useSyncStore().refreshEdits(ID)
    const { waiting, refused, editOf } = useEdits()
    expect(waiting.value.map((e) => e.id)).toEqual(['1', '3'])
    expect(refused.value.map((e) => e.id)).toEqual(['2'])
    expect([editOf('f1')?.id, editOf('f2')]).toEqual(['1', undefined])
    useSettingsStore().state.account = 'local'
    expect(waiting.value).toEqual([])
  })
})
