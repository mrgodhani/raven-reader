// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MANAGE_RULES } from '../../shared/sync/services'
import { localFeedId } from '../../shared/sync/ids'
import { markSending, nextEdit, settleAnswer } from '../../shared/sync/edits/settle'
import { feedIn, listOf, url } from '../../shared/sync/edits/testing/account'
import { listedFolder, type Edit, type ServiceList } from '../../shared/sync/edits/types'
import { applyWish, undoWish, type ReaderChange } from '../../shared/sync/edits/wishes'
import type { SyncService } from '../../shared/types'
import { markAllRead, page } from './articles'
import type { Db } from './index'
import { applyMetaChange, applyServiceChange, loadMeta } from './library'
import { articles, feeds, syncEdits } from './schema'
import {
  queueCounts,
  readFolderCheck,
  readQueue,
  readRefetch,
  saveQueue,
  writeFolderCheck,
  writeRefetch
} from './syncEdits'
import { readSyncState, writeSyncState } from './sync'
import { memoryDb } from './testing'

afterEach(() => vi.restoreAllMocks())

const ACCOUNT = 'acc-1'
const NOW = '2026-12-24T00:00:00.000Z'
const [a, b] = [listedFolder('A'), listedFolder('B')]
const list: ServiceList = listOf({ A: 'A', B: 'B' }, feedIn(1, a), feedIn(2, b))

/** An account with this list saved, and the reader's changes made on it. */
function accountWith(
  from: ServiceList,
  service: SyncService = 'feedbin',
  ...changes: ReaderChange[]
): { db: Db; change: (change: ReaderChange) => void; save: (edits: Edit[]) => void } {
  const db = memoryDb()
  const rules = MANAGE_RULES[service]
  saveQueue(db, ACCOUNT, rules, { list: from, edits: [] }, NOW)
  let made = 0
  const save = (edits: Edit[]): void => {
    saveQueue(db, ACCOUNT, rules, { edits }, NOW)
  }
  const change = (wanted: ReaderChange): void => {
    const result = applyWish({ rules, ...readQueue(db, ACCOUNT) }, wanted, `e${++made}`)
    if (!result.ok) throw new Error(result.why)
    save(result.edits)
  }
  changes.forEach(change)
  return { db, change, save }
}

/** Each feed's folder in the library, or `hidden`. */
function library(db: Db): Record<string, string | null> {
  const { feeds, folders } = loadMeta(db)
  const nameOf = new Map(folders.map((f) => [f.id, f.name]))
  return Object.fromEntries(
    feeds.map((f) => [f.title, f.hidden ? 'hidden' : (nameOf.get(f.folderId ?? '') ?? null)])
  )
}
const folderNames = (db: Db): string[] =>
  loadMeta(db)
    .folders.map((f) => f.name)
    .sort()

function addArticle(db: Db, remoteFeedId: string, id: string): void {
  db.insert(articles)
    .values({
      id,
      feedId: localFeedId(ACCOUNT, remoteFeedId),
      title: id,
      url: `https://x.example/${id}`,
      publishedAt: NOW,
      summary: '',
      contentHtml: '',
      readingMinutes: 1,
      isFavourite: true
    })
    .run()
}

describe('a stored queue', () => {
  it('is empty, with no list, for an account that never had one', () => {
    expect(readQueue(memoryDb(), ACCOUNT)).toEqual({ list: null, edits: [] })
  })

  it('comes back the same in every state a restart can find it in', () => {
    const { db, save } = accountWith(
      list,
      'feedbin',
      { kind: 'edit-feed', url: url(1), title: 'One', folder: b },
      { kind: 'unsubscribe', url: url(1) },
      { kind: 'rename-folder', ref: b, name: 'C' },
      { kind: 'follow', url: url(9), folder: a }
    )
    const state = (): Parameters<typeof nextEdit>[0] => ({
      rules: MANAGE_RULES.feedbin,
      ...readQueue(db, ACCOUNT)
    })
    const { id } = nextEdit(state())!
    save(markSending(state(), id))
    expect(readQueue(db, ACCOUNT).edits.find((e) => e.id === id)?.sent?.status).toBe('sending')
    for (const answer of [
      { kind: 'lost' },
      { kind: 'done' },
      { kind: 'refused', code: 'sync-folder-exists' }
    ] as const) {
      const wanted = settleAnswer(state(), id, answer)
      save(wanted)
      expect(readQueue(db, ACCOUNT)).toEqual({ list, edits: wanted })
    }
  })

  it('keeps the order the changes were made in, and one account’s apart from another’s', () => {
    const { db } = accountWith(
      list,
      'feedbin',
      { kind: 'edit-feed', url: url(2), title: 'Two' },
      { kind: 'edit-feed', url: url(1), title: 'One' }
    )
    saveQueue(db, 'acc-2', MANAGE_RULES.feedbin, { list, edits: [] }, NOW)
    expect(readQueue(db, ACCOUNT).edits.map((e) => e.id)).toEqual(['e1', 'e2'])
    expect(readQueue(db, 'acc-2').edits).toEqual([])
  })

  it('leaves the account’s other sync state as it was', () => {
    const db = memoryDb()
    writeSyncState(db, ACCOUNT, { cursor: 'c', validators: { feeds: 'v' } })
    saveQueue(db, ACCOUNT, MANAGE_RULES.feedbin, { list, edits: [] }, NOW)
    expect(readSyncState(db, ACCOUNT)).toMatchObject({ cursor: 'c', validators: { feeds: 'v' } })
    writeSyncState(db, ACCOUNT, { cursor: 'd' })
    expect(readQueue(db, ACCOUNT).list).toEqual(list)
  })

  it('counts what waits and what was refused', () => {
    const { db, save } = accountWith(
      list,
      'feedbin',
      { kind: 'edit-feed', url: url(1), title: 'One' },
      { kind: 'edit-feed', url: url(2), title: 'Two' }
    )
    const [first, second] = readQueue(db, ACCOUNT).edits
    save([first, { ...second, due: false, refused: 'sync-server' }])
    expect(queueCounts(db, ACCOUNT)).toEqual({ waiting: 1, refused: 1 })
    expect(queueCounts(db, 'acc-2')).toEqual({ waiting: 0, refused: 0 })
  })

  it('takes a damaged list for none, and leaves out a damaged change, saying so without its text', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { db } = accountWith(list, 'feedbin', {
      kind: 'edit-feed',
      url: url(1),
      title: 'Private'
    })
    db.insert(syncEdits)
      .values([
        { accountId: ACCOUNT, id: 'bad', position: 5, editJson: '{"title":"Private"' },
        { accountId: ACCOUNT, id: 'odd', position: 6, editJson: '{"subject":"feed"}' }
      ])
      .run()
    expect(readQueue(db, ACCOUNT).edits.map((e) => e.id)).toEqual(['e1'])
    db.$client.exec(`update sync_state set list_json = '{"feeds":[{}],"folders":[]}'`)
    expect(readQueue(db, ACCOUNT).list).toBeNull()
    expect(warn).toHaveBeenCalled()
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/Private|example/)
  })
})

describe('the library of an account with waiting changes', () => {
  it('shows the list with the changes applied, and the list again once they are undone', () => {
    const { db, change, save } = accountWith(list)
    expect(library(db)).toEqual({ 'Feed 1': 'A', 'Feed 2': 'B' })
    change({ kind: 'edit-feed', url: url(1), title: 'One', folder: b })
    expect(library(db)).toEqual({ One: 'B', 'Feed 2': 'B' })
    expect(folderNames(db)).toEqual(['B'])
    save([])
    expect(library(db)).toEqual({ 'Feed 1': 'A', 'Feed 2': 'B' })
    expect(folderNames(db)).toEqual(['A', 'B'])
  })

  it('has no folder for one that only holds feeds Raven shows in another', () => {
    const { db, change } = accountWith(listOf({ A: 'A', B: 'B' }, feedIn(1, a, b)))
    expect(library(db)).toEqual({ 'Feed 1': 'A' })
    expect(folderNames(db)).toEqual(['A'])
    change({ kind: 'delete-folder', ref: a })
    expect(library(db)).toEqual({ 'Feed 1': 'B' })
    expect(folderNames(db)).toEqual(['B'])
  })

  it('has the folder of a feed still to be added, and Miniflux’s empty ones', () => {
    const { db, change } = accountWith(listOf({ A: 'A', B: 'B' }, feedIn(1, a)))
    expect(folderNames(db)).toEqual(['A'])
    change({ kind: 'follow', url: url(9), folder: b })
    expect(folderNames(db)).toEqual(['A', 'B'])
    const miniflux = accountWith(listOf({ A: 'A', B: 'B' }, feedIn(1, a)), 'miniflux')
    expect(folderNames(miniflux.db)).toEqual(['A', 'B'])
  })

  it('keeps an unsubscribed feed’s articles, hidden, until a list lacks the feed', () => {
    const { db, change } = accountWith(list)
    addArticle(db, '1', 'kept')
    change({ kind: 'unsubscribe', url: url(1) })
    expect(library(db)).toEqual({ 'Feed 1': 'hidden', 'Feed 2': 'B' })
    expect(db.select().from(articles).all()).toHaveLength(1)

    const undone = undoWish({ rules: MANAGE_RULES.feedbin, ...readQueue(db, ACCOUNT) }, 'e1')
    saveQueue(db, ACCOUNT, MANAGE_RULES.feedbin, { edits: undone.ok ? undone.edits : [] }, NOW)
    expect(library(db)).toEqual({ 'Feed 1': 'A', 'Feed 2': 'B' })
    expect(db.select().from(articles).all()).toMatchObject([{ id: 'kept', isFavourite: true }])

    const without = { ...list, feeds: [feedIn(2, b)] }
    saveQueue(db, ACCOUNT, MANAGE_RULES.feedbin, { list: without, edits: [] }, NOW)
    expect(library(db)).toEqual({ 'Feed 2': 'B' })
    expect(db.select().from(articles).all()).toEqual([])
  })

  it('brings an unsubscribed feed’s articles back as they were, whatever was read meanwhile', () => {
    const { db, change, save } = accountWith(list)
    addArticle(db, '1', 'one')
    addArticle(db, '2', 'two')
    const all = { account: ACCOUNT, source: { kind: 'all' }, unreadOnly: false } as const
    const rows = (): string[] =>
      page(db, { ...all, limit: 10 }).items.map((i) => `${i.id} ${i.read} ${i.favourite}`)
    change({ kind: 'unsubscribe', url: url(1) })
    expect(rows()).toEqual(['two false true'])
    markAllRead(db, all)
    save([])
    expect(rows().sort()).toEqual(['one false true', 'two true true'])
  })

  it('hides a feed in no folder, and shows it again', () => {
    const { db, change, save } = accountWith(listOf({}, feedIn(1)))
    change({ kind: 'unsubscribe', url: url(1) })
    expect(library(db)).toEqual({ 'Feed 1': 'hidden' })
    save([])
    expect(library(db)).toEqual({ 'Feed 1': null })
  })

  it('doesn’t hold a feed that is still to be added', () => {
    const { db } = accountWith(list, 'feedbin', { kind: 'follow', url: url(9), folder: a })
    expect(library(db)).toEqual({ 'Feed 1': 'A', 'Feed 2': 'B' })
  })

  it('has the empty folders of a service that keeps them, new ones included', () => {
    const withIds = listOf({ 1: 'A', 2: 'Empty' }, feedIn(1, listedFolder('1')))
    const { db, change } = accountWith(withIds, 'miniflux')
    expect(folderNames(db)).toEqual(['A', 'Empty'])
    change({ kind: 'new-folder', name: 'New' })
    change({ kind: 'delete-folder', ref: listedFolder('2') })
    expect(folderNames(db)).toEqual(['A', 'New'])
  })

  it('is left alone without a stored list, however many feeds it has', () => {
    const db = memoryDb()
    saveQueue(db, ACCOUNT, MANAGE_RULES.feedbin, { list, edits: [] }, NOW)
    db.$client.exec('update sync_state set list_json = null')
    expect(saveQueue(db, ACCOUNT, MANAGE_RULES.feedbin, { edits: [] }, NOW)).toBe(false)
    expect(library(db)).toEqual({ 'Feed 1': 'A', 'Feed 2': 'B' })
  })

  it('says whether anything changed, and never touches another account or Local', () => {
    const { db } = accountWith(list)
    const local = { id: 'l', title: 'Mine', url: url(1), siteUrl: '', folderId: null }
    const mine = { ...local, color: '#000', kind: 'article', status: 'ok' } as const
    const none = { upsertFolders: [], deleteFolderIds: [], deleteFeedIds: [] }
    applyMetaChange(db, { ...none, upsertFeeds: [mine] })
    saveQueue(db, 'acc-2', MANAGE_RULES.feedbin, { list, edits: [] }, NOW)
    const { edits } = readQueue(db, ACCOUNT)
    expect(saveQueue(db, ACCOUNT, MANAGE_RULES.feedbin, { list, edits }, NOW)).toBe(false)
    const empty = { feeds: [], folders: [] }
    expect(saveQueue(db, ACCOUNT, MANAGE_RULES.feedbin, { list: empty, edits }, NOW)).toBe(true)
    const left = loadMeta(db).feeds.map((f) => f.accountId ?? 'local')
    expect(left.sort()).toEqual(['acc-2', 'acc-2', 'local'])
  })

  it('and the changes are saved together or not at all', () => {
    const { db, change } = accountWith(list)
    db.$client.exec(
      `create trigger stop before update on feeds begin select raise(abort, 'no'); end`
    )
    expect(() => change({ kind: 'unsubscribe', url: url(1) })).toThrow()
    expect(readQueue(db, ACCOUNT).edits).toEqual([])
  })

  it('keeps a feed hidden when its row is written from a copy that doesn’t say so', () => {
    const { db } = accountWith(list, 'feedbin', { kind: 'unsubscribe', url: url(1) })
    const [feed] = loadMeta(db).feeds.filter((f) => f.hidden)
    const copy = { ...feed }
    delete copy.hidden
    const none = { upsertFolders: [], deleteFolderIds: [], deleteFeedIds: [] }
    applyMetaChange(db, { ...none, upsertFeeds: [copy] })
    expect(library(db)['Feed 1']).toBe('hidden')
    applyServiceChange(db, { ...none, upsertFeeds: [copy] })
    expect(
      db
        .select()
        .from(feeds)
        .all()
        .some((f) => f.hidden)
    ).toBe(false)
  })
})

describe('what a sync still has to do', () => {
  it('is kept until it is cleared: feeds to read again, and a rename to check', () => {
    const db = memoryDb()
    expect(readRefetch(db, ACCOUNT)).toEqual([])
    expect(readFolderCheck(db, ACCOUNT)).toBeNull()
    writeRefetch(db, ACCOUNT, ['1', '2'])
    writeFolderCheck(db, ACCOUNT, { from: 'A', to: 'B' })
    saveQueue(db, ACCOUNT, MANAGE_RULES.freshrss, { list, edits: [] }, NOW)
    expect(readRefetch(db, ACCOUNT)).toEqual(['1', '2'])
    expect(readFolderCheck(db, ACCOUNT)).toEqual({ from: 'A', to: 'B', tries: 0 })
    writeFolderCheck(db, ACCOUNT, { from: 'A', to: 'B' }, 2)
    expect(readFolderCheck(db, ACCOUNT)).toEqual({ from: 'A', to: 'B', tries: 2 })
    writeRefetch(db, ACCOUNT, [])
    writeFolderCheck(db, ACCOUNT, null)
    expect(readRefetch(db, ACCOUNT)).toEqual([])
    expect(readFolderCheck(db, ACCOUNT)).toBeNull()
  })

  it('is nothing when what was stored is damaged, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const db = memoryDb()
    writeRefetch(db, ACCOUNT, ['1'])
    db.$client.exec(`update sync_state set refetch_json = '{', check_json = '{"from":1}'`)
    expect(readRefetch(db, ACCOUNT)).toEqual([])
    expect(readFolderCheck(db, ACCOUNT)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
