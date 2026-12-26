// A sync account whose feeds and folders can be managed, for tests: its service's rules switched on
// (the real rows still say no), a small library, and a sync bridge that records what is asked.
import { createPinia, setActivePinia } from 'pinia'
import { vi, type Mock } from 'vitest'
import { localFeedId, localFolderId } from '@shared/sync/ids'
import type { ManagedEdit, ManageReply } from '@shared/sync/manage'
import { MANAGE_RULES, SERVICES } from '@shared/sync/services'
import type { AccountSyncStatus } from '@shared/sync/types'
import type { Feed, RavenApi, SyncService } from '@shared/types'
import { setBridge } from '@/lib/bridge/port'
import { WEB } from '@/lib/bridge/web'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'

type SyncApi = RavenApi['sync']
const REAL = { ...SERVICES }

/** Puts the real services back; call it after each test. */
export const restoreServices = (): void => void Object.assign(SERVICES, REAL)

export interface ManagedAccount {
  id: string
  feed(title: string): string
  folder(name: string): string
  edit: Mock<SyncApi['edit']>
  retryEdit: Mock<SyncApi['retryEdit']>
  undoEdit: Mock<SyncApi['undoEdit']>
  discardEdit: Mock<SyncApi['discardEdit']>
  /** What the account's list of changes holds from now on, with its counts. */
  setEdits(edits: ManagedEdit[]): Promise<void>
  setStatus(over: Partial<AccountSyncStatus>): void
}

export interface AccountSetup {
  service?: SyncService
  /** Folder names with the titles of their feeds; '' is no folder. */
  library?: Record<string, string[]>
  hidden?: string[]
}

const LIBRARY = { Daily: ['kottke.org'], Tech: ['The Verge', 'Ars Technica'] }

export const allDone: SyncApi['edit'] = async (_id, changes): Promise<ManageReply> => ({
  kind: 'made',
  results: changes.map(() => ({ state: 'done' }))
})

/** Opens the account in a new Pinia, with Local's sample library beside it. */
export async function openManagedAccount({
  service = 'miniflux',
  library: tree = LIBRARY,
  hidden = []
}: AccountSetup = {}): Promise<ManagedAccount> {
  setActivePinia(createPinia())
  SERVICES[service] = { ...REAL[service], manage: MANAGE_RULES[service] }
  const id = `${service}-1`
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend())
  settings.state.accounts.push({
    id,
    service,
    name: 'Work',
    serverUrl: 'https://news.example.com',
    username: '',
    hasSecret: true,
    addedAt: '2026-11-29T10:00:00Z'
  })
  const folder = (name: string): string => localFolderId(id, name)
  const feed = (title: string): string => localFeedId(id, title)
  const names = Object.keys(tree).filter((name) => name !== '')
  const feeds = Object.entries(tree).flatMap(([name, titles]) =>
    titles.map((title): Feed => ({
      id: feed(title),
      title,
      url: `https://${title.toLowerCase().replace(/[^a-z]/g, '')}.example/feed`,
      siteUrl: 'https://news.example.com',
      folderId: name === '' ? null : folder(name),
      color: '#64748b',
      kind: 'article',
      status: 'ok',
      accountId: id,
      ...(hidden.includes(title) && { hidden: true })
    }))
  )
  const backend = await sampleLibraryBackend()
  await backend.applyMetaChange({
    upsertFolders: names.map((name) => ({ id: folder(name), name, accountId: id })),
    deleteFolderIds: [],
    upsertFeeds: feeds,
    deleteFeedIds: []
  })
  await useLibraryStore().init(backend)

  let edits: ManagedEdit[] = []
  const api = {
    edit: vi.fn<SyncApi['edit']>(allDone),
    retryEdit: vi.fn<SyncApi['retryEdit']>(async () => ({
      kind: 'made',
      results: [{ state: 'done' }]
    })),
    undoEdit: vi.fn<SyncApi['undoEdit']>(async () => ({ ok: true })),
    discardEdit: vi.fn<SyncApi['discardEdit']>(async () => ({ ok: true }))
  }
  setBridge({ sync: { ...WEB.sync, ...api, edits: async () => edits } })

  const sync = useSyncStore()
  const setStatus = (over: Partial<AccountSyncStatus>): void => {
    const base: AccountSyncStatus = sync.statusOf(id) ?? {
      accountId: id,
      phase: 'synced',
      lastSyncAt: new Date().toISOString(),
      error: null,
      pending: 0,
      waitingEdits: 0,
      refusedEdits: 0,
      canManage: true
    }
    sync.statuses = { ...sync.statuses, [id]: { ...base, ...over } }
  }
  setStatus({})
  settings.state.account = id
  return {
    id,
    feed,
    folder,
    ...api,
    setStatus,
    async setEdits(next) {
      edits = next
      setStatus({
        waitingEdits: next.filter((e) => e.state !== 'refused').length,
        refusedEdits: next.filter((e) => e.state === 'refused').length
      })
      await sync.refreshEdits(id)
    }
  }
}
