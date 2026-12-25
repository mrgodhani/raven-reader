// The part of the provider contract about changing feeds and folders (SPEC-sync-manage-feeds): what
// every adapter's `edit` must do, by the `ManageRules` of its service and never by its name. It is
// run by `runProviderContract`, and skipped for a harness that says nothing of `manage`.
//
// A change may reach the service twice, when Raven never heard the first answer. So each is made
// twice here, and the account must look the same after the second.
import { describe, expect, it, type TestContext } from 'vitest'
import type {
  FolderCheck,
  RemoteEdit,
  RemoteEditResult,
  RemoteFolder
} from '../../shared/sync/edits/types'
import type { ManageRules } from '../../shared/sync/services'
import type { EditContext, RemoteStructure, SyncContext, SyncProvider } from './protocols/types'
import type { ProviderHarness } from './providerContract'
import type { MockAccount, MockFeed } from './testing/mockAccount'
import { SyncHttpError } from './transport'

interface Setup {
  account: MockAccount
  h: ProviderHarness
  provider: SyncProvider
  ctx: SyncContext
}

interface Run extends Omit<Setup, 'ctx'> {
  rules: ManageRules
  edit(change: RemoteEdit): Promise<RemoteEditResult>
  list(): Promise<RemoteStructure>
  /** A folder as the engine names it: by id where folders have one, else by name. */
  folder(name: string): Promise<RemoteFolder>
  feed(id: string): MockFeed | undefined
  /** What the account holds, to see that a refusal or a repeat changed none of it. */
  held(): unknown
  context(signal?: AbortSignal): EditContext
  /** What the adapter saved for `finishCheck`. */
  checks: Array<FolderCheck | null>
  /** The ids of followed feeds it handed over with `saveFollowed`. */
  followed: string[]
  a: string
  b: string
  c: string
}

type Place = Pick<Extract<RemoteEdit, { kind: 'edit-feed' }>, 'title' | 'folder'>

const URL = 'https://followed.example.test/feed.xml'

export function describeEdits(setup: () => Promise<Setup>): void {
  describe('edit', () => {
    /** An account with a feed in Alpha, one in Beta, one in both or none, and what changes it. */
    async function start(test: TestContext): Promise<Run> {
      const { account, h, provider, ctx } = await setup()
      if (!h.manage) test.skip('this harness can’t write yet')
      const rules = h.manage as ManageRules
      const [a, b, c] = account.feedList().map((f) => f.remoteId)
      account.setFeedFolders(a, ['Alpha'])
      account.setFeedFolders(b, ['Beta'])
      account.setFeedFolders(c, rules.severalFolders ? ['Alpha', 'Beta'] : ['Alpha'])

      const checks: Array<FolderCheck | null> = []
      const followed: string[] = []
      const context = (signal?: AbortSignal): EditContext => ({
        ...(signal ? h.context({ signal }) : ctx),
        saveCheck: (check) => checks.push(check),
        saveFollowed: (remoteId) => followed.push(remoteId)
      })
      const edit = (change: RemoteEdit): Promise<RemoteEditResult> =>
        provider.edit!(context(), change)
      const list = async (): Promise<RemoteStructure> => {
        const read = await provider.structure({ ...ctx, validators: {} })
        if (read === 'not-modified') throw new Error('a list without validators is read whole')
        return read
      }
      const folder = async (name: string): Promise<RemoteFolder> => {
        const { folders } = await list()
        if (!folders) return { remote: name, name }
        const found = folders.find((f) => f.name === name)
        if (!found) throw new Error(`no folder ${name}`)
        return { remote: found.remoteId, name }
      }
      const feed = (id: string): MockFeed | undefined => account.feeds.get(id)
      const held = (): unknown => ({
        feeds: account.feedList().map((f) => structuredClone(f)),
        folders: account.folderList()
      })
      return {
        account,
        h,
        provider,
        rules,
        edit,
        list,
        folder,
        feed,
        held,
        context,
        checks,
        followed,
        a,
        b,
        c
      }
    }

    /** Makes a change twice: the same answer, and nothing changed by the second. */
    async function twice({ edit, held }: Run, change: RemoteEdit): Promise<RemoteEditResult> {
      const first = await edit(change)
      const after = held()
      const second = await edit(change)
      expect(held()).toEqual(after)
      expect(second.kind === 'gone' ? first.kind : second.kind).toBe(first.kind)
      return first
    }

    describe('follow', () => {
      it('adds the feed in a folder, under its name, and gives its id', async (test) => {
        const run = await start(test)
        const place = { title: 'Followed', folder: await run.folder('Beta') }
        const result = await twice(run, { kind: 'subscribe', url: URL, ...place })
        const added = run.account.feedList().filter((f) => f.feedUrl === URL)
        expect(added).toMatchObject([{ title: 'Followed', folderNames: ['Beta'] }])
        expect(result).toEqual({ kind: 'done', remoteId: added[0].remoteId })
        expect(run.followed).toContain(added[0].remoteId)
        const listed = (await run.list()).feeds.find((f) => f.feedUrl === URL)
        expect(listed?.remoteId).toBe(added[0].remoteId)
      })

      it('leaves the folder to the service when the change names none', async (test) => {
        const run = await start(test)
        if (run.rules.deletedFolderFeeds === 'ask') test.skip('this service needs a folder')
        expect(await twice(run, { kind: 'subscribe', url: URL })).toMatchObject({ kind: 'done' })
        const added = run.account.feedList().find((f) => f.feedUrl === URL)
        expect(added?.folderNames).toEqual([])
      })

      it('makes a new folder with the feed, where folders come with their feeds', async (test) => {
        const run = await start(test)
        if (run.rules.emptyFolders) test.skip('folders are made on their own here')
        const change = { kind: 'subscribe', url: URL, folder: { name: 'Fresh' } } as const
        expect(await twice(run, change)).toMatchObject({ kind: 'done' })
        const added = run.account.feedList().find((f) => f.feedUrl === URL)
        expect(added?.folderNames).toEqual(['Fresh'])
      })

      it('gives the id of a feed the service stores under another address', async (test) => {
        const run = await start(test)
        const stored = 'https://moved.example.test/feed.xml'
        run.account.redirects.set(URL, stored)
        const result = await run.edit({
          kind: 'subscribe',
          url: URL,
          folder: await run.folder('Alpha')
        })
        const added = run.account.feedList().find((f) => f.feedUrl === stored)
        expect(result).toEqual({ kind: 'done', remoteId: added?.remoteId })
      })

      it('is refused, with nothing changed, for an address the service can’t read', async (test) => {
        const run = await start(test)
        const before = run.held()
        run.account.unreadable.add(URL)
        const folder = await run.folder('Alpha')
        expect(await run.edit({ kind: 'subscribe', url: URL, folder })).toEqual({
          kind: 'refused',
          code: 'sync-feed-refused'
        })
        expect(run.held()).toEqual(before)
      })
    })

    describe('unsubscribe', () => {
      it('takes the feed away, and no other', async (test) => {
        const run = await start(test)
        const others = run.account.feedList().filter((f) => f.remoteId !== run.a)
        expect(await twice(run, { kind: 'unsubscribe', remoteId: run.a })).toEqual({ kind: 'done' })
        expect(run.account.feedList()).toEqual(others)
      })
    })

    describe('changing a feed', () => {
      const change = (remoteId: string, place: Place, leaves: string[] = []): RemoteEdit => ({
        kind: 'edit-feed',
        remoteId,
        ...place,
        leaves
      })

      it('renames it and leaves it where it is', async (test) => {
        const run = await start(test)
        const before = [...run.feed(run.c)!.folderNames]
        expect(await twice(run, change(run.c, { title: 'Renamed & more' }))).toEqual({
          kind: 'done'
        })
        expect(run.feed(run.c)).toMatchObject({ title: 'Renamed & more', folderNames: before })
      })

      it('moves it, alone or with a new name', async (test) => {
        const run = await start(test)
        const { title } = run.feed(run.a)!
        const beta = await run.folder('Beta')
        const alpha = await run.folder('Alpha')
        expect(await twice(run, change(run.a, { folder: beta }, ['Alpha']))).toEqual({
          kind: 'done'
        })
        expect(run.feed(run.a)).toMatchObject({ title, folderNames: ['Beta'] })
        const both = change(run.b, { title: 'Both', folder: alpha }, ['Beta'])
        expect(await twice(run, both)).toEqual({ kind: 'done' })
        expect(run.feed(run.b)).toMatchObject({ title: 'Both', folderNames: ['Alpha'] })
      })

      it('moves it to a new folder, where folders come with their feeds', async (test) => {
        const run = await start(test)
        if (run.rules.emptyFolders) test.skip('folders are made on their own here')
        const move = change(run.a, { folder: { name: 'Fresh' } }, ['Alpha'])
        expect(await twice(run, move)).toEqual({ kind: 'done' })
        expect(run.feed(run.a)?.folderNames).toEqual(['Fresh'])
      })

      it('takes it out of its folder, where a feed may be in none', async (test) => {
        const run = await start(test)
        if (!run.rules.unfiled) test.skip('every feed is in a folder here')
        expect(await twice(run, change(run.a, { folder: null }, ['Alpha']))).toEqual({
          kind: 'done'
        })
        expect(run.feed(run.a)?.folderNames).toEqual([])
      })

      it('leaves it only in the chosen folder, once the reader agreed to the others', async (test) => {
        const run = await start(test)
        if (!run.rules.severalFolders) test.skip('a feed is in one folder here')
        const before = run.held()
        const beta = await run.folder('Beta')
        expect(await run.edit(change(run.c, { title: 'No', folder: beta }))).toEqual({
          kind: 'refused',
          code: 'sync-folders-changed'
        })
        expect(run.held()).toEqual(before)
        expect(await twice(run, change(run.c, { folder: beta }, ['Alpha']))).toEqual({
          kind: 'done'
        })
        expect(run.feed(run.c)?.folderNames).toEqual(['Beta'])
      })

      it('says when the feed is gone', async (test) => {
        const run = await start(test)
        const beta = await run.folder('Beta')
        run.account.removeFeed(run.a)
        const before = run.held()
        const said = { kind: run.h.saysOkForGoneFeeds ? 'done' : 'gone' }
        expect(await run.edit(change(run.a, { title: 'Renamed' }))).toEqual(said)
        expect(await run.edit(change(run.a, { folder: beta }, ['Alpha']))).toEqual(said)
        expect(run.held()).toEqual(before)
      })

      it('is refused when the folder is gone, and says whether some of it was made', async (test) => {
        const run = await start(test)
        if (!run.rules.emptyFolders) test.skip('a missing folder is made again here')
        const gone = await run.folder('Beta')
        run.account.removeFolder('Beta')
        const before = run.held()
        const moved = await run.edit(change(run.a, { folder: gone }))
        expect(moved).toMatchObject({ kind: 'refused', code: 'sync-folder-kept' })
        expect(run.held()).toEqual(before)
        const followed = await run.edit({ kind: 'subscribe', url: URL, folder: gone })
        const isThere = run.account.feedList().some((f) => f.feedUrl === URL)
        expect(followed).toEqual({
          kind: 'refused',
          code: 'sync-folder-kept',
          ...(isThere && { partly: true })
        })
      })
    })

    describe('folders', () => {
      it('are made empty, with an id, where they stand on their own', async (test) => {
        const run = await start(test)
        if (!run.rules.emptyFolders) test.skip('folders come with their feeds here')
        const result = await run.edit({ kind: 'create-folder', name: 'Fresh' })
        const made = await run.folder('Fresh')
        expect(result).toEqual({ kind: 'done', remoteId: made.remote })
        const before = run.held()
        // The queue tells a folder it made from another app's by its id, so a repeat is refused.
        expect(await run.edit({ kind: 'create-folder', name: 'Fresh' })).toEqual({
          kind: 'refused',
          code: 'sync-folder-exists'
        })
        expect(run.held()).toEqual(before)
      })

      it('are renamed with their feeds', async (test) => {
        const run = await start(test)
        const folder = await run.folder('Alpha')
        const inside = run.account.feedList().filter((f) => f.folderNames.includes('Alpha')).length
        expect(await twice(run, { kind: 'rename-folder', folder, name: 'Gamma' })).toEqual({
          kind: 'done'
        })
        const names = run.account.feedList().flatMap((f) => f.folderNames)
        expect(names).not.toContain('Alpha')
        expect(names.filter((name) => name === 'Gamma')).toHaveLength(inside)
        // Nothing is left to look at once the rename has been checked.
        expect(run.checks.at(-1) ?? null).toBeNull()
      })

      it('keep their name when the new one is in use', async (test) => {
        const run = await start(test)
        const folder = await run.folder('Alpha')
        const before = run.held()
        expect(await run.edit({ kind: 'rename-folder', folder, name: 'Beta' })).toEqual({
          kind: 'refused',
          code: 'sync-folder-exists'
        })
        expect(run.held()).toEqual(before)
      })

      it('are deleted, and their feeds go where the service puts them', async (test) => {
        const run = await start(test)
        const count = run.account.feedList().length
        const asks = run.rules.deletedFolderFeeds === 'ask'
        const change: RemoteEdit = {
          kind: 'delete-folder',
          folder: await run.folder('Alpha'),
          ...(asks && { to: await run.folder('Beta') })
        }
        expect(await twice(run, change)).toEqual({ kind: 'done' })
        expect(run.account.folderList().map((f) => f.name)).not.toContain('Alpha')
        expect(run.account.feedList()).toHaveLength(count)
        expect(run.feed(run.a)?.folderNames).toEqual(asks ? ['Beta'] : [])
        expect(run.feed(run.b)?.folderNames).toEqual(['Beta'])
      })

      it('are never deleted with feeds that have nowhere to go', async (test) => {
        const run = await start(test)
        if (run.rules.deletedFolderFeeds !== 'ask') test.skip('the feeds always stay here')
        const folder = await run.folder('Alpha')
        const before = run.held()
        expect(await run.edit({ kind: 'delete-folder', folder })).toEqual({
          kind: 'refused',
          code: 'sync-folder-kept'
        })
        expect(run.held()).toEqual(before)
        run.account.addFolder('Empty')
        const empty = await run.folder('Empty')
        expect(await run.edit({ kind: 'delete-folder', folder: empty })).toEqual({ kind: 'done' })
        expect(run.held()).toEqual(before)
      })

      it('that are gone can’t be renamed, and are deleted already', async (test) => {
        const run = await start(test)
        const folder = await run.folder('Alpha')
        const to = await run.folder('Beta')
        run.account.removeFolder('Alpha')
        const before = run.held()
        expect(await run.edit({ kind: 'rename-folder', folder, name: 'Gamma' })).toEqual({
          kind: 'gone'
        })
        const deleted = await run.edit({
          kind: 'delete-folder',
          folder,
          ...(run.rules.deletedFolderFeeds === 'ask' && { to })
        })
        expect(['gone', 'done']).toContain(deleted.kind)
        expect(run.held()).toEqual(before)
      })
    })

    it.for([
      ['auth', 'sync-auth'],
      ['rate-limit', 'sync-rate-limit'],
      ['server', 'sync-server']
    ] as const)('throws what isn’t about the change: %s', async ([kind, code], test) => {
      const run = await start(test)
      const before = run.held()
      run.h.inject({ kind })
      const thrown = await run.edit({ kind: 'unsubscribe', remoteId: run.a }).then(
        () => null,
        (error: unknown) => error
      )
      expect(thrown).toBeInstanceOf(SyncHttpError)
      expect((thrown as SyncHttpError).error.code).toBe(code)
      expect(run.held()).toEqual(before)
    })

    it('sends nothing once the sync is stopped', async (test) => {
      const run = await start(test)
      const before = run.held()
      const controller = new AbortController()
      controller.abort()
      const stopped = run.provider.edit!(run.context(controller.signal), {
        kind: 'unsubscribe',
        remoteId: run.a
      })
      await expect(stopped).rejects.toMatchObject({ name: 'AbortError' })
      expect(run.held()).toEqual(before)
    })
  })
}
