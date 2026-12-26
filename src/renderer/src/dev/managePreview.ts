// Development-only: opens a sync account whose feeds and folders can be managed, from `?edits=`
// (see preview.ts for the grammar), on a fake in-memory sync bridge. Nothing is sent. The account
// gets a small library of its own, seeded again each time, and what the reader changes there is
// answered in the state asked for but not made.
import type { Pinia } from 'pinia'
import type { ErrorCode } from '@shared/errors'
import type { ApiOf } from '@shared/bridge/declare'
import type { sync } from '@shared/bridge/capabilities'
import { localArticleId, localFeedId, localFolderId } from '@shared/sync/ids'
import type { ManageChange, ManagedEdit, ManageReply, ManageResult } from '@shared/sync/manage'
import { MANAGE_RULES, SERVICES, type ManageRules } from '@shared/sync/services'
import type { AccountSyncStatus } from '@shared/sync/types'
import type { Feed, Folder, ParsedItem, SyncAccount, SyncService } from '@shared/types'
import { setBridge } from '@/lib/bridge/port'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

const STATES = ['none', 'waiting', 'sent', 'refused', 'several', 'nofolders', 'aftersync'] as const
export type EditsPreview = (typeof STATES)[number]

/** The state a `?edits=` value asks for, or null. */
export function parseEditsParam(search: string): EditsPreview | null {
  const value = new URLSearchParams(search).get('edits')
  return STATES.find((s) => s === value) ?? null
}

/** The service `&service=` names; Miniflux when it names none. */
export function parseServiceParam(search: string): SyncService {
  const value = new URLSearchParams(search).get('service')
  return value === 'feedbin' || value === 'freshrss' ? value : 'miniflux'
}

const FOLDERS = ['Daily', 'Design', 'Technology and science']
const FEEDS = [
  ['The Verge', 'https://www.theverge.com/rss/index.xml', 'Technology and science'],
  ['Ars Technica', 'https://feeds.arstechnica.com/arstechnica/index', 'Technology and science'],
  ['Quanta Magazine', 'https://www.quantamagazine.org/feed/', 'Technology and science'],
  ['It’s Nice That', 'https://feeds.feedburner.com/itsnicethat/SlXC', 'Design'],
  ['Smashing Magazine', 'https://www.smashingmagazine.com/feed/', 'Design'],
  ['kottke.org', 'https://feeds.kottke.org/main', 'Daily'],
  ['Pluralistic: Daily links from Cory Doctorow', 'https://pluralistic.net/feed/', 'Daily'],
  ['xkcd', 'https://xkcd.com/atom.xml', 'Daily']
] as const
const UNSUBSCRIBED = 1 // Ars Technica

export function demoAccount(service: SyncService): SyncAccount {
  return {
    id: `${service}-demo`,
    service,
    serverUrl: service === 'feedbin' ? 'https://api.feedbin.com' : 'https://news.example.com',
    username: service === 'miniflux' ? '' : 'reader@example.com',
    hasSecret: true,
    addedAt: '2026-11-29T09:00:00Z'
  }
}

/** The changes listed in each state, as main would list them for this service. */
export function previewEdits(
  state: EditsPreview,
  accountId: string,
  rules: ManageRules
): ManagedEdit[] {
  const isRefused = state === 'refused'
  if (state !== 'waiting' && state !== 'sent' && !isRefused) return []
  const base = (id: string, code: ErrorCode, undoAffects = 0): object => ({
    id: `edit-${id}`,
    state: isRefused ? 'refused' : state === 'sent' ? 'not-confirmed' : 'waiting',
    ...(isRefused && { code }),
    canUndo: state === 'waiting',
    undoAffects
  })
  const feed = (index: number): object => ({
    subject: 'feed',
    feedId: localFeedId(accountId, String(index + 1)),
    title: FEEDS[index][0],
    url: FEEDS[index][1]
  })
  const folder = (name: string): object => ({
    subject: 'folder',
    folderId: localFolderId(accountId, name),
    name
  })
  const edits = [
    {
      ...base('follow', 'sync-feed-refused'),
      subject: 'feed',
      change: 'follow',
      url: 'https://blog.example.com/feed.xml',
      title: 'A new blog',
      folder: folder('Daily')
    },
    { ...base('gone', 'sync-server'), ...feed(UNSUBSCRIBED), change: 'unsubscribe' },
    {
      ...base('move', 'sync-folders-changed'),
      ...feed(0),
      change: 'edit',
      newTitle: 'Verge',
      folder: folder('Daily')
    },
    {
      ...base('rename', rules.folderName ? 'sync-folder-kept' : 'sync-folder-exists'),
      ...folder('Design'),
      change: 'rename',
      newName: 'Design and typography'
    },
    ...(rules.emptyFolders
      ? [
          {
            ...base('create', 'sync-folder-name', 2),
            subject: 'folder',
            change: 'create',
            name: 'Podcasts'
          }
        ]
      : []),
    {
      ...base('delete', 'sync-folder-kept'),
      ...folder('Technology and science'),
      change: 'delete',
      ...(rules.deletedFolderFeeds === 'ask' && { to: folder('Daily') })
    },
    ...(isRefused
      ? [{ ...base('title', 'sync-not-applied'), ...feed(6), change: 'edit', newTitle: 'Links' }]
      : [])
  ]
  return edits as ManagedEdit[]
}

/** Answers the reader's changes in the state asked for, after `delay`. */
export function answerChanges(
  state: EditsPreview,
  changes: readonly ManageChange[],
  isTrial: boolean
): ManageReply {
  const moved = changes.flatMap((c) =>
    c.kind === 'edit-feed' && c.folder !== undefined && !c.leaves ? [c.feedId] : []
  )
  if (state === 'several' && moved.length > 0) {
    const feeds = moved.map((feedId) => ({ feedId, folders: ['Design', 'Reading list'] }))
    return { kind: 'ask-folders', feeds }
  }
  if (isTrial) return { kind: 'made', results: [] }
  const result = (i: number): ManageResult => {
    const id = `new-${i}`
    if (state === 'waiting') return { state: 'waiting', id }
    if (state === 'sent') return { state: 'not-confirmed', id }
    if (state === 'refused') return { state: 'refused', id, code: 'sync-feed-refused' }
    return { state: 'done' }
  }
  return { kind: 'made', results: changes.map((_, i) => result(i)) }
}

function bridgeFor(
  state: EditsPreview,
  status: AccountSyncStatus,
  list: ManagedEdit[],
  delay: number
): ApiOf<typeof sync> {
  let edits = list
  const listeners = new Set<(status: AccountSyncStatus) => void>()
  const isRefused = (e: ManagedEdit): boolean => e.state === 'refused'
  const current = (): AccountSyncStatus => ({
    ...status,
    waitingEdits: edits.filter((e) => !isRefused(e)).length,
    refusedEdits: edits.filter(isRefused).length
  })
  const drop = async (_account: string, id: string): Promise<{ ok: true }> => {
    edits = edits.filter((e) => e.id !== id)
    for (const listener of listeners) listener(current())
    return { ok: true }
  }
  const later = (reply: ManageReply): Promise<ManageReply> =>
    reply.kind === 'made'
      ? new Promise((resolve) => setTimeout(resolve, delay, reply))
      : Promise.resolve(reply)
  return {
    verifyAndSave: async () => ({ ok: true }),
    syncNow: async () => undefined,
    status: async () => [current()],
    setAccounts: async () => undefined,
    edit: (_account, changes, isTrial) => later(answerChanges(state, changes, isTrial === true)),
    edits: async () => edits,
    undoEdit: drop,
    discardEdit: drop,
    retryEdit: (_account, _id, answer) =>
      later(
        answer
          ? { kind: 'made', results: [{ state: 'done' }] }
          : { kind: 'failed', why: 'needs-answer' }
      ),
    online: async () => undefined,
    onStatus: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

function demoLibrary(
  accountId: string,
  state: EditsPreview
): { folders: Folder[]; feeds: Feed[]; items: ParsedItem[][] } {
  if (state === 'nofolders' || state === 'aftersync') return { folders: [], feeds: [], items: [] }
  const folders = FOLDERS.map((name) => ({ id: localFolderId(accountId, name), name, accountId }))
  const feeds = FEEDS.map(([title, url, folder], i): Feed => ({
    id: localFeedId(accountId, String(i + 1)),
    title,
    url,
    siteUrl: new URL(url).origin,
    folderId: localFolderId(accountId, folder),
    color: '#64748b',
    kind: 'article',
    status: 'ok',
    addedAt: '2026-11-29T09:00:00Z',
    accountId,
    ...(i === UNSUBSCRIBED && (state === 'waiting' || state === 'sent') && { hidden: true })
  }))
  const items = FEEDS.map(([title], i) =>
    Array.from({ length: (i % 3) + 1 }, (_, n): ParsedItem => ({
      guid: localArticleId(accountId, `${i}-${n}`),
      title: `Demo article ${n + 1} from ${title}`,
      url: `https://news.example.com/${i}/${n}`,
      publishedAt: new Date(Date.now() - (i * 5 + n + 1) * 3_600_000).toISOString(),
      summary: 'A short demo article for the preview.',
      contentHtml: '<p>A short demo article for the preview.</p>'
    }))
  )
  return { folders, feeds, items }
}

/**
 * Opens the demo account of `&service=` with its changes in the state `?edits=` asks for. `status`
 * is what its last sync did (`?sync=`). `restoreAdapters` in preview.ts puts the real rules back.
 */
export async function applyEditsPreview(
  pinia: Pinia,
  search: string,
  status: Pick<AccountSyncStatus, 'phase' | 'lastSyncAt' | 'error'>
): Promise<void> {
  const state = parseEditsParam(search)
  if (!state) return
  const service = parseServiceParam(search)
  const rules = MANAGE_RULES[service]
  const account = demoAccount(service)
  const accountId = account.id
  SERVICES[service] = { ...SERVICES[service], manage: rules }

  const delay = Number(new URLSearchParams(search).get('editdelay')) || 700
  const isBeforeSync = state === 'aftersync'
  setBridge({
    sync: bridgeFor(
      state,
      {
        accountId,
        pending: 0,
        waitingEdits: 0,
        refusedEdits: 0,
        ...status,
        canManage: !isBeforeSync,
        ...(isBeforeSync && { phase: 'idle', lastSyncAt: null })
      },
      previewEdits(state, accountId, rules),
      delay
    )
  })

  const { folders, feeds, items } = demoLibrary(accountId, state)
  const library = useLibraryStore(pinia)
  await library.run(async (b) => {
    await b.removeAccountData(accountId)
    await b.applyMetaChange({
      upsertFolders: folders,
      deleteFolderIds: [],
      upsertFeeds: feeds,
      deleteFeedIds: []
    })
    for (const [i, feed] of feeds.entries()) await b.importItems(feed.id, items[i])
  })
  const settings = useSettingsStore(pinia)
  if (!settings.state.accounts.some((a) => a.id === accountId))
    settings.state.accounts.push(account)
  await library.reloadAccount(accountId)
  useUiStore(pinia).switchAccount(accountId)
}
