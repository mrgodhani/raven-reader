// @vitest-environment node
// Managing an account's feeds and folders, from the window's ids to the service and back: the real
// queue, service and engine over a fake provider (SPEC-sync-manage-feeds, rules 11 to 31). It
// writes to a real database, so it runs under `npm run test:db`.
import { inspect } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { localFeedId, localFolderId } from '../../shared/sync/ids'
import type { ManageChange, ManageReply } from '../../shared/sync/manage'
import { MANAGE_RULES } from '../../shared/sync/services'
import type { ProtocolId, SyncAccountRef } from '../../shared/sync/types'
import type { SyncService } from '../../shared/types'
import { loadMeta } from '../db/library'
import { createLibraryRepository } from '../db/repository'
import { readQueue } from '../db/syncEdits'
import { memoryDb } from '../db/testing'
import { createEditManager } from './manage'
import type { SyncProvider } from './protocols/types'
import { createSyncService } from './service'
import { createFakeProvider } from './testing/fakeProvider'
import { seedMockAccount } from './testing/mockAccount'
import { SyncHttpError } from './transport'

afterEach(() => {
  vi.restoreAllMocks()
})

/** An account with three feeds, in Tech, in Tech and News, and in none, that has synced once. */
async function setup(name: SyncService = 'feedbin', { synced = true } = {}) {
  const ref: SyncAccountRef = { id: `${name}-a1`, service: name, serverUrl: '', username: 'me' }
  const db = memoryDb()
  const account = seedMockAccount({
    feeds: 3,
    entriesPerFeed: 2,
    seed: 5,
    start: new Date(Date.now() - 86_400_000).toISOString(),
    stepMs: 60_000,
    opaqueIds: true
  })
  const remoteIds = account.feedList().map((f) => f.remoteId)
  account.setFeedFolders(remoteIds[0], ['Tech'])
  account.setFeedFolders(remoteIds[1], ['Tech', 'News'])
  account.setFeedFolders(remoteIds[2], name === 'feedbin' ? [] : ['News'])
  const rules = MANAGE_RULES[name]
  const fake = createFakeProvider(account, { stateMode: 'snapshot', manage: rules })
  let refs = [ref]
  const service = createSyncService({
    db,
    providers: { feedbin: () => fake, miniflux: () => fake, greader: () => fake } as Record<
      ProtocolId,
      () => SyncProvider
    >,
    transportFor: () => ({ request: () => Promise.reject(new Error('no http here')) }),
    readSecret: async () => 'secret',
    now: () => new Date(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    broadcast: () => {},
    initialAccounts: refs,
    manageRules: () => rules
  })
  let made = 0
  const manager = createEditManager({
    db,
    service,
    rulesFor: (id) => (refs.some((r) => r.id === id) ? rules : null),
    newId: () => `e${++made}`
  })
  if (synced) await service.syncNow(ref.id)
  const { id } = ref
  return {
    db,
    account,
    fake,
    service,
    manager,
    id,
    feedIds: remoteIds.map((r) => localFeedId(id, r)),
    remoteIds,
    folderId: (folder: string) => localFolderId(id, folder),
    edit: (...changes: ManageChange[]): Promise<ManageReply> => manager.edit(id, changes),
    queue: () => readQueue(db, id),
    /** A whole sync from now: an answered change may have left one running, past its list. */
    async freshSync(): Promise<void> {
      await service.syncNow(id)
      await service.syncNow(id)
    },
    foldersOf: (n: number) => account.feeds.get(remoteIds[n])?.folderNames,
    removeAccount(): void {
      refs = []
      service.setAccounts([])
    }
  }
}

/** No answer comes from the service until the returned function is called. */
function pause(fake: { during: unknown }): () => void {
  let release!: () => void
  const wait = new Promise<void>((resolve) => (release = resolve))
  fake.during = () => wait
  return () => {
    fake.during = null
    release()
  }
}

describe('changes that go through', () => {
  it('follows a feed in a new folder, and gives its id', async () => {
    const { edit, account, id, queue } = await setup()
    const url = 'https://new.example/feed'
    const reply = await edit({ kind: 'follow', url, folder: { name: 'Fresh' } })
    const feed = account.feedList().find((f) => f.feedUrl === url)!
    expect(feed.folderNames).toEqual(['Fresh'])
    expect(reply).toEqual({
      kind: 'made',
      results: [{ state: 'done', feedId: localFeedId(id, feed.remoteId) }]
    })
    expect(queue().edits).toEqual([])
  })

  it('knows a followed feed the service stored under another address', async () => {
    const { edit, account, id } = await setup()
    account.redirects.set('https://old.example/feed', 'https://moved.example/feed')
    const reply = await edit({ kind: 'follow', url: 'https://old.example/feed' })
    const feed = account.feedList().find((f) => f.feedUrl === 'https://moved.example/feed')!
    expect(reply).toEqual({
      kind: 'made',
      results: [{ state: 'done', feedId: localFeedId(id, feed.remoteId) }]
    })
  })

  it('puts several feeds in one new folder, also when the first needed no change', async () => {
    const { edit, account } = await setup()
    const known = account.feedList()[0].feedUrl
    const urls = [known, 'https://one.example/feed', 'https://two.example/feed']
    const reply = await edit(
      ...urls.map((url) => ({ kind: 'follow', url, folder: { name: 'Fresh' } }) as const)
    )
    expect(reply).toMatchObject({
      results: [{ state: 'done' }, { state: 'done' }, { state: 'done' }]
    })
    const fresh = account.feedList().filter((f) => f.folderNames.includes('Fresh'))
    expect(fresh.map((f) => f.feedUrl)).toEqual(urls.slice(1))
  })

  it('renames, moves and unsubscribes by Raven’s ids', async () => {
    const { edit, account, feedIds, remoteIds, folderId, foldersOf } = await setup()
    const reply = await edit(
      { kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed', folder: { id: folderId('News') } },
      { kind: 'unsubscribe', feedId: feedIds[2] }
    )
    expect(reply).toEqual({ kind: 'made', results: [{ state: 'done' }, { state: 'done' }] })
    expect(account.feeds.get(remoteIds[0])!.title).toBe('Renamed')
    expect(foldersOf(0)).toEqual(['News'])
    expect(account.feeds.has(remoteIds[2])).toBe(false)
  })

  it('makes, renames and deletes folders where they stand on their own', async () => {
    const { edit, account, folderId } = await setup('miniflux')
    await edit({ kind: 'new-folder', name: 'Empty' })
    await edit({ kind: 'rename-folder', folderId: folderId('Tech'), name: 'Gadgets' })
    await edit({ kind: 'delete-folder', folderId: folderId('News'), to: { id: folderId('Empty') } })
    const names = account.folderList().map((f) => f.name)
    expect(names).toEqual(expect.arrayContaining(['Empty', 'Gadgets']))
    expect(names.filter((name) => name === 'Tech' || name === 'News')).toEqual([])
  })

  it('is saved before it first waits, so the library read right after has it', async () => {
    const { db, fake, edit, feedIds } = await setup()
    const release = pause(fake)
    const reply = edit({ kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed' })
    expect(loadMeta(db).feeds.find((f) => f.id === feedIds[0])!.title).toBe('Renamed')
    release()
    await reply
  })
})

describe('changes that don’t, yet', () => {
  it('says which wait, weren’t confirmed or were refused', async () => {
    const { edit, fake, account, feedIds } = await setup()
    fake.breakEdits({ kind: 'offline' })
    expect(await edit({ kind: 'unsubscribe', feedId: feedIds[0] })).toEqual({
      kind: 'made',
      results: [{ state: 'waiting', id: 'e1' }]
    })
    account.unreadable.add('https://broken.example/feed')
    const refused = await edit({ kind: 'follow', url: 'https://broken.example/feed' })
    expect(refused).toEqual({
      kind: 'made',
      results: [{ state: 'refused', id: 'e2', code: 'sync-feed-refused' }]
    })
    // Made, but the list that would show it can't be read.
    fake.during = (path) => {
      if (path === '/structure') throw new Error('no list')
    }
    expect(await edit({ kind: 'unsubscribe', feedId: feedIds[2] })).toEqual({
      kind: 'made',
      results: [{ state: 'not-confirmed', id: 'e3' }]
    })
  })

  it('says an unsubscribe asked for twice still waits', async () => {
    const { edit, fake, feedIds, queue } = await setup()
    fake.breakEdits({ kind: 'offline' }, { kind: 'offline' })
    const change = { kind: 'unsubscribe', feedId: feedIds[0] } as const
    await edit(change)
    expect(await edit(change)).toEqual({ kind: 'made', results: [{ state: 'waiting', id: 'e1' }] })
    expect(queue().edits).toHaveLength(1)
  })

  it('says a change was undone while its answer was awaited', async () => {
    const { edit, fake, manager, id, feedIds } = await setup()
    const release = pause(fake)
    const first = edit({ kind: 'edit-feed', feedId: feedIds[0], title: 'One' })
    const second = edit({ kind: 'edit-feed', feedId: feedIds[1], title: 'Two' })
    await vi.waitFor(() => expect(fake.edits).toHaveLength(1))
    expect(manager.undo(id, 'e1')).toEqual({ ok: false, why: 'busy' })
    expect(manager.undo(id, 'e2')).toEqual({ ok: true })
    release()
    expect(await first).toEqual({ kind: 'made', results: [{ state: 'done' }] })
    expect(await second).toEqual({ kind: 'made', results: [{ state: 'undone' }] })
  })

  it('says an unsubscribe was undone when Undo brings back what waited before it', async () => {
    for (const takeBack of ['undo', 'follow'] as const) {
      const { edit, fake, manager, id, account, feedIds, remoteIds } = await setup()
      const release = pause(fake)
      const other = edit({ kind: 'edit-feed', feedId: feedIds[1], title: 'Other' })
      await vi.waitFor(() => expect(fake.edits).toHaveLength(1))
      const renamed = edit({ kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed' })
      const unsubscribed = edit({ kind: 'unsubscribe', feedId: feedIds[0] })
      const url = account.feeds.get(remoteIds[0])!.feedUrl
      if (takeBack === 'undo') expect(manager.undo(id, 'e2')).toEqual({ ok: true })
      else void edit({ kind: 'follow', url })
      release()
      expect(await unsubscribed).toEqual({ kind: 'made', results: [{ state: 'undone' }] })
      expect(await renamed).toEqual({ kind: 'made', results: [{ state: 'done' }] })
      await other
      expect(account.feeds.get(remoteIds[0])!.title).toBe('Renamed')
    }
  })

  it('says it was made when the reader unsubscribes once more after all', async () => {
    const { edit, fake, manager, freshSync, id, account, feedIds, remoteIds } = await setup()
    fake.during = () => {
      throw new SyncHttpError({ code: 'network' }, undefined, true)
    }
    await edit({ kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed' })
    await edit({ kind: 'unsubscribe', feedId: feedIds[0] })
    expect(manager.undo(id, 'e1')).toEqual({ ok: true })
    await freshSync()
    fake.during = null
    const reply = await edit({ kind: 'unsubscribe', feedId: feedIds[0] })
    expect(reply).toEqual({ kind: 'made', results: [{ state: 'done' }] })
    expect(account.feeds.has(remoteIds[0])).toBe(false)
  })

  it('never says a change was made on an account removed meanwhile', async () => {
    const { db, edit, fake, feedIds, removeAccount, id } = await setup()
    const release = pause(fake)
    const reply = edit({ kind: 'unsubscribe', feedId: feedIds[0] })
    await createLibraryRepository(db).removeAccountData(id)
    removeAccount()
    release()
    expect(await reply).toEqual({ kind: 'made', results: [{ state: 'not-confirmed', id: 'e1' }] })
  })

  it('saves none of them when one can’t be made', async () => {
    const { edit, queue, feedIds, folderId, fake } = await setup()
    const rename = { kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed' } as const
    for (const [change, why] of [
      [{ kind: 'rename-folder', folderId: folderId('Tech'), name: 'a,b' }, 'name-comma'],
      [{ kind: 'rename-folder', folderId: folderId('Tech'), name: 'news' }, 'name-taken'],
      [{ kind: 'edit-feed', feedId: feedIds[0], folder: { id: folderId('Nowhere') } }, 'not-found'],
      [{ kind: 'edit-feed', feedId: feedIds[0], folder: { name: 'Tech' } }, 'name-taken'],
      // Feedbin has no empty folders, so a folder comes with its first feed.
      [{ kind: 'new-folder', name: 'Empty' }, 'not-found']
    ] as Array<[ManageChange, string]>) {
      expect(await edit(rename, change)).toEqual({ kind: 'failed', why })
    }
    expect(queue().edits).toEqual([])
    expect(fake.edits).toEqual([])
  })

  it('needs a stored list, and says when saving fails', async () => {
    const { edit, id } = await setup('feedbin', { synced: false })
    const change = { kind: 'follow', url: 'https://new.example/feed' } as const
    expect(await edit(change)).toEqual({ kind: 'failed', why: 'no-list' })

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { edit: editBroken, db } = await setup()
    vi.spyOn(db, 'transaction').mockImplementation(() => {
      throw new Error(`disk full at ${change.url}`)
    })
    expect(await editBroken(change)).toEqual({ kind: 'failed', why: 'save-failed' })
    expect(warn).toHaveBeenCalled()
    expect(inspect(warn.mock.calls, { depth: 9 })).not.toContain('new.example')
    expect(id).toBe('feedbin-a1')
  })

  it('a feed that has gone is unsubscribed already, and can’t be renamed', async () => {
    const { edit, id } = await setup()
    const feedId = localFeedId(id, 'long-gone')
    const reply = await edit(
      { kind: 'unsubscribe', feedId },
      { kind: 'edit-feed', feedId, title: 'Renamed' }
    )
    expect(reply).toEqual({ kind: 'made', results: [{ state: 'done' }, { state: 'gone' }] })
  })
})

describe('what another app removed since Raven last looked', () => {
  it.each(['feedbin', 'miniflux'] as const)('a feed on %s can’t be renamed', async (name) => {
    const { edit, account, fake, feedIds, remoteIds } = await setup(name)
    account.removeFeed(remoteIds[0])
    expect(await edit({ kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed' })).toEqual({
      kind: 'made',
      results: [{ state: 'gone' }]
    })
    expect(fake.edits).toHaveLength(1)
  })

  it('a feed whose move was refused can’t be moved by trying again', async () => {
    const { edit, account, fake, freshSync, manager, id, feedIds, remoteIds, folderId } =
      await setup()
    account.setFeedFolders(remoteIds[0], ['Tech', 'Sport'])
    await edit({ kind: 'edit-feed', feedId: feedIds[0], folder: { id: folderId('News') } })
    account.removeFeed(remoteIds[0])
    await freshSync()
    expect(await manager.retry(id, 'e1', { leaves: ['Sport'] })).toEqual({
      kind: 'made',
      results: [{ state: 'gone' }]
    })
    expect(fake.edits).toHaveLength(1)
  })

  it.each(['feedbin', 'miniflux'] as const)('a folder on %s can’t be renamed', async (name) => {
    const { edit, account, folderId, remoteIds } = await setup(name)
    for (const remoteId of remoteIds) account.setFeedFolders(remoteId, ['News'])
    account.removeFolder('Tech')
    expect(
      await edit({ kind: 'rename-folder', folderId: folderId('Tech'), name: 'Gadgets' })
    ).toEqual({ kind: 'made', results: [{ state: 'gone' }] })
    expect(account.folderList().map((f) => f.name)).not.toContain('Gadgets')
  })

  it('a folder renamed twice was renamed both times', async () => {
    const { edit, fake, folderId } = await setup()
    const release = pause(fake)
    const first = edit({ kind: 'rename-folder', folderId: folderId('Tech'), name: 'One' })
    await vi.waitFor(() => expect(fake.edits).toHaveLength(1))
    const second = edit({ kind: 'rename-folder', folderId: folderId('One'), name: 'Two' })
    release()
    const done = { kind: 'made', results: [{ state: 'done' }] }
    expect([await first, await second]).toEqual([done, done])
  })
})

describe('a feed in several folders', () => {
  it('asks before a move takes it out of one Raven doesn’t show, and saves nothing', async () => {
    const { edit, feedIds, queue, foldersOf } = await setup()
    // Raven shows it in News, the first by name.
    const folder = { name: 'Fresh' }
    const move = { kind: 'edit-feed', feedId: feedIds[1], folder } as const
    const other = { kind: 'edit-feed', feedId: feedIds[0], folder } as const
    const asked = { kind: 'ask-folders', feeds: [{ feedId: feedIds[1], folders: ['Tech'] }] }
    expect(await edit(other, move)).toEqual(asked)
    // An answer about another folder isn't one about this.
    expect(await edit(other, { ...move, leaves: ['Sport'] })).toEqual(asked)
    expect(queue().edits).toEqual([])
    await edit(other, { ...move, leaves: ['Tech'] })
    expect([foldersOf(0), foldersOf(1)]).toEqual([['Fresh'], ['Fresh']])
  })

  it('answers a trial with the question or with nothing, and saves neither', async () => {
    const { id, manager, feedIds, queue } = await setup()
    const move = (feedId: string, name = 'Fresh'): ManageChange => ({
      kind: 'edit-feed',
      feedId,
      folder: { name }
    })
    expect(await manager.edit(id, [move(feedIds[0])], true)).toEqual({ kind: 'made', results: [] })
    expect(await manager.edit(id, [move(feedIds[1])], true)).toMatchObject({ kind: 'ask-folders' })
    expect(await manager.edit(id, [move(feedIds[0], '')], true)).toEqual({
      kind: 'failed',
      why: 'name-empty'
    })
    expect(queue().edits).toEqual([])
  })

  it('doesn’t ask when only the folder it shows is left, or for a rename', async () => {
    const { edit, feedIds, folderId, foldersOf } = await setup()
    await edit({ kind: 'edit-feed', feedId: feedIds[1], title: 'Renamed' })
    expect(foldersOf(1)).toEqual(['Tech', 'News'])
    await edit({ kind: 'edit-feed', feedId: feedIds[1], folder: { id: folderId('Tech') } })
    expect(foldersOf(1)).toEqual(['Tech'])
  })

  it('asks again on Try again when the service has it in another folder by then', async () => {
    const { edit, account, feedIds, remoteIds, folderId, manager, id, foldersOf } = await setup()
    account.setFeedFolders(remoteIds[0], ['Tech', 'Sport'])
    const reply = await edit({
      kind: 'edit-feed',
      feedId: feedIds[0],
      folder: { id: folderId('News') }
    })
    expect(reply).toMatchObject({ results: [{ state: 'refused', code: 'sync-folders-changed' }] })
    expect(await manager.retry(id, 'e1', {})).toEqual({
      kind: 'ask-folders',
      feeds: [{ feedId: feedIds[0], folders: ['Sport'] }]
    })
    const agreed = await manager.retry(id, 'e1', { leaves: ['Sport'] })
    expect(agreed).toEqual({ kind: 'made', results: [{ state: 'done' }] })
    expect(foldersOf(0)).toEqual(['News'])
  })
})

describe('a feed in several folders, with changes waiting', () => {
  it('asks about a folder it was found in after an earlier move', async () => {
    const { edit, fake, account, feedIds, remoteIds, folderId, foldersOf } = await setup()
    account.setFeedFolders(remoteIds[0], ['Tech', 'Extra'])
    fake.breakEdits({ kind: 'lost' })
    const move = { kind: 'edit-feed', feedId: feedIds[0] } as const
    expect(await edit({ ...move, folder: { name: 'Sport' } })).toMatchObject({
      results: [{ state: 'waiting' }]
    })
    const second = { ...move, folder: { id: folderId('News') } }
    expect(await edit(second)).toEqual({
      kind: 'ask-folders',
      feeds: [{ feedId: feedIds[0], folders: ['Extra'] }]
    })
    expect(await edit({ ...second, leaves: ['Extra'] })).toMatchObject({
      results: [{ state: 'done' }]
    })
    expect(foldersOf(0)).toEqual(['News'])
  })

  it('asks about one hidden by a waiting delete, but not about the one it was shown in', async () => {
    const { edit, fake, feedIds, folderId } = await setup()
    const offline = { kind: 'offline' } as const
    fake.breakEdits(offline, offline, offline)
    await edit({ kind: 'delete-folder', folderId: folderId('Tech') })
    const folder = { name: 'Sport' }
    expect(await edit({ kind: 'edit-feed', feedId: feedIds[1], folder })).toEqual({
      kind: 'ask-folders',
      feeds: [{ feedId: feedIds[1], folders: ['Tech'] }]
    })
    // Raven showed this one in Tech until the reader deleted that.
    expect(await edit({ kind: 'edit-feed', feedId: feedIds[0], folder })).toMatchObject({
      results: [{ state: 'waiting' }]
    })
  })

  it('doesn’t ask again about folders the reader agreed to leave', async () => {
    const { edit, fake, feedIds } = await setup()
    fake.breakEdits({ kind: 'offline' }, { kind: 'offline' })
    const move = { kind: 'edit-feed', feedId: feedIds[1] } as const
    await edit({ ...move, folder: { name: 'Sport' }, leaves: ['Tech'] })
    expect(await edit({ ...move, folder: { name: 'Games' } })).toMatchObject({
      results: [{ state: 'waiting' }]
    })
  })
})

describe('undo, try again and discard', () => {
  it('brings an unsubscribed feed back', async () => {
    const { db, edit, fake, manager, id, feedIds, queue } = await setup()
    fake.breakEdits({ kind: 'offline' })
    await edit({ kind: 'unsubscribe', feedId: feedIds[0] })
    const hidden = (): unknown => loadMeta(db).feeds.find((f) => f.id === feedIds[0])!.hidden
    expect(hidden()).toBe(true)
    expect(manager.undo(id, 'e1')).toEqual({ ok: true })
    expect(hidden()).toBeUndefined()
    expect(queue().edits).toEqual([])
    expect(manager.undo(id, 'e1')).toEqual({ ok: false, why: 'not-found' })
  })

  it('tries a refused change again as it was, or with another answer', async () => {
    const { edit, account, manager, id, folderId } = await setup('miniflux')
    const url = 'https://broken.example/feed'
    account.unreadable.add(url)
    await edit({ kind: 'follow', url, folder: { id: folderId('Tech') } })
    account.unreadable.delete(url)
    expect(await manager.retry(id, 'e1', {})).toMatchObject({ results: [{ state: 'done' }] })

    // Another app made it after Raven last looked.
    account.addFolder('Sport')
    const taken = await edit({ kind: 'new-folder', name: 'Sport' })
    expect(taken).toMatchObject({ results: [{ state: 'refused', code: 'sync-folder-exists' }] })
    const { id: refused } = manager.list(id)[0]
    expect(await manager.retry(id, refused, {})).toEqual({ kind: 'failed', why: 'needs-answer' })
    expect(await manager.retry(id, refused, { name: 'Games' })).toMatchObject({
      results: [{ state: 'done' }]
    })
    expect(account.folderList().map((f) => f.name)).toContain('Games')
  })

  it('says a change was made whose id was used before by one taken back', async () => {
    const { edit, account, fake, manager, freshSync, id, folderId } = await setup('miniflux')
    // Both are refused, as another app made the folder; then that folder goes again.
    account.addFolder('Fresh')
    await edit({ kind: 'follow', url: 'https://new.example/feed', folder: { name: 'Fresh' } })
    const [folder, follow] = manager.list(id)
    expect([folder.state, follow.state]).toEqual(['refused', 'refused'])
    account.removeFolder('Fresh')
    manager.discard(id, folder.id)
    await freshSync()
    fake.breakEdits({ kind: 'offline' })
    await manager.retry(id, follow.id, {})
    expect(manager.list(id).map((e) => e.id)).toContain(folder.id)
    expect(await edit({ kind: 'rename-folder', folderId: folderId('Fresh'), name: 'Two' })).toEqual(
      { kind: 'made', results: [{ state: 'done' }] }
    )
    expect(account.folderList().map((f) => f.name)).toContain('Two')
  })

  it('discards a refused change, and only a refused one', async () => {
    const { edit, account, fake, manager, service, id, feedIds, queue } = await setup()
    const url = 'https://broken.example/feed'
    account.unreadable.add(url)
    await edit({ kind: 'follow', url })
    expect(service.status()[0].refusedEdits).toBe(1)
    expect(manager.discard(id, 'e1')).toEqual({ ok: true })
    expect(service.status()[0].refusedEdits).toBe(0)
    fake.breakEdits({ kind: 'offline' })
    await edit({ kind: 'unsubscribe', feedId: feedIds[0] })
    expect(manager.discard(id, 'e2')).toEqual({ ok: false, why: 'busy' })
    expect(queue().edits).toHaveLength(1)
  })
})

describe('the list of changes', () => {
  it('says what each is, and what it was to do', async () => {
    const { edit, fake, manager, id, feedIds, folderId, account } = await setup('miniflux')
    const titles = account.feedList().map((f) => f.title)
    const urls = account.feedList().map((f) => f.feedUrl)
    fake.breakEdits({ kind: 'offline' }, { kind: 'offline' })
    await edit({ kind: 'new-folder', name: 'Fresh' })
    await edit(
      { kind: 'follow', url: 'https://new.example/feed', folder: { id: folderId('Fresh') } },
      { kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed', folder: { id: folderId('News') } },
      { kind: 'unsubscribe', feedId: feedIds[1] },
      { kind: 'rename-folder', folderId: folderId('News'), name: 'Current' },
      { kind: 'delete-folder', folderId: folderId('Tech'), to: { id: folderId('News') } }
    ).then((reply) => expect(reply).toEqual({ kind: 'failed', why: 'not-found' }))
    await edit(
      { kind: 'follow', url: 'https://new.example/feed', folder: { id: folderId('Fresh') } },
      { kind: 'edit-feed', feedId: feedIds[0], title: 'Renamed', folder: { id: folderId('News') } },
      { kind: 'unsubscribe', feedId: feedIds[1] },
      { kind: 'rename-folder', folderId: folderId('News'), name: 'Current' },
      { kind: 'delete-folder', folderId: folderId('Tech'), to: { id: folderId('Current') } }
    )
    const current = { id: folderId('Current'), name: 'Current' }
    const listed = manager.list(id)
    expect(listed).toMatchObject([
      {
        undoAffects: 1,
        subject: 'folder',
        change: 'create',
        folderId: folderId('Fresh'),
        name: 'Fresh'
      },
      {
        undoAffects: 0,
        subject: 'feed',
        change: 'follow',
        url: 'https://new.example/feed',
        title: 'https://new.example/feed',
        folder: { id: folderId('Fresh'), name: 'Fresh' }
      },
      {
        undoAffects: 0,
        subject: 'feed',
        change: 'edit',
        feedId: feedIds[0],
        url: urls[0],
        title: titles[0],
        newTitle: 'Renamed',
        folder: current
      },
      {
        undoAffects: 0,
        subject: 'feed',
        change: 'unsubscribe',
        feedId: feedIds[1],
        url: urls[1],
        title: titles[1]
      },
      {
        undoAffects: 0,
        subject: 'folder',
        change: 'rename',
        folderId: folderId('Current'),
        name: 'News',
        newName: 'Current'
      },
      { undoAffects: 0, subject: 'folder', change: 'delete', name: 'Tech', to: current }
    ])
    expect(listed.slice(1).every((e) => e.state === 'waiting' && e.canUndo)).toBe(true)
  })

  it('tells a change being sent from one a stopped Raven left behind', async () => {
    const { edit, fake, manager, service, id, feedIds } = await setup()
    const release = pause(fake)
    const reply = edit({ kind: 'unsubscribe', feedId: feedIds[0] })
    await vi.waitFor(() => expect(fake.edits).toHaveLength(1))
    expect(manager.list(id)).toMatchObject([{ state: 'sending', canUndo: false }])
    service.stop()
    release()
    await reply
    expect(manager.list(id)).toMatchObject([{ state: 'not-confirmed', canUndo: false }])
  })

  it('names a folder another app deleted, never by the service’s id', async () => {
    const { edit, account, manager, id, feedIds, remoteIds, folderId } = await setup('miniflux')
    for (const remoteId of remoteIds) account.setFeedFolders(remoteId, ['Tech'])
    account.removeFolder('News')
    await edit({ kind: 'edit-feed', feedId: feedIds[0], folder: { id: folderId('News') } })
    expect(manager.list(id)).toMatchObject([{ state: 'refused', folder: { name: 'News' } }])
    expect(manager.list(id)[0]).not.toHaveProperty('folder.id')
  })

  it('is empty for an account Raven can’t manage', async () => {
    const { manager } = await setup()
    expect(manager.list('miniflux-other')).toEqual([])
  })
})

describe('hundreds of changes at once', { timeout: 30_000 }, () => {
  async function many(count: number) {
    const run = await setup()
    while (run.account.feedList().length < count) run.account.addFeed()
    await run.service.syncNow(run.id)
    const feedIds = run.account.feedList().map((f) => localFeedId(run.id, f.remoteId))
    return { ...run, all: feedIds.map((feedId) => ({ kind: 'unsubscribe', feedId }) as const) }
  }

  it('are saved without holding the window up', async () => {
    const { edit, fake, all, service } = await many(500)
    fake.breakEdits({ kind: 'offline' })
    const started = performance.now()
    const reply = edit(...all)
    // About 0.3 s where this was written; going through the list for every pair took 7 s.
    expect(performance.now() - started).toBeLessThan(4000)
    await reply
    expect(service.status()[0].waitingEdits).toBe(500)
  })

  it('go out in one sync that reads the list once', async () => {
    const { edit, fake, account, all } = await many(200)
    const reads = (): number => fake.requests.filter((r) => r.path === '/structure').length
    const before = reads()
    const reply = await edit(...all)
    expect(reply.kind === 'made' && reply.results.every((r) => r.state === 'done')).toBe(true)
    expect(account.feedList()).toEqual([])
    expect(reads() - before).toBe(1)
  })
})
