// @vitest-environment node
// Waiting feed and folder changes going out as a step of the sync, against the fake provider and a
// real database (SPEC-sync-manage-feeds, rules 2, 4 to 8, 21, 29, 34, 36 and 37). Runs under
// `npm run test:db`.
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { localArticleId, localFeedId } from '../../shared/sync/ids'
import type { Edit, RemoteEdit } from '../../shared/sync/edits/types'
import { listedFolder } from '../../shared/sync/edits/types'
import { applyWish, type ReaderChange } from '../../shared/sync/edits/wishes'
import { MANAGE_RULES } from '../../shared/sync/services'
import type { SyncService } from '../../shared/types'
import { loadMeta } from '../db/library'
import { createLibraryRepository } from '../db/repository'
import { articles } from '../db/schema'
import { pendingCount, readSyncState, writeSyncState } from '../db/sync'
import {
  readFolderCheck,
  readQueue,
  readRefetch,
  saveQueue,
  writeFolderCheck,
  writeRefetch
} from '../db/syncEdits'
import { memoryDb } from '../db/testing'
import { createSyncEngine, type SyncInput, type SyncOutcome } from './engine'
import type { SyncHttp, SyncProvider } from './protocols/types'
import {
  createFakeProvider,
  FAKE_STRUCTURE_KEY,
  type FakeProviderOptions
} from './testing/fakeProvider'
import { createMockAccount, type MockAccount } from './testing/mockAccount'
import { SyncHttpError } from './transport'

const ACCOUNT = 'acc-1'
const NOW = new Date('2026-12-24T00:00:00.000Z')
const NO_HTTP: SyncHttp = {
  request: () => Promise.reject(new Error('no http in these tests'))
}
/** The account's listing has nothing new. */
async function* noEntries(): ReturnType<SyncProvider['entries']> {
  yield* []
}
const url = (n: number | string): string => `https://feed-${n}.example.test/feed.xml`

afterEach(() => vi.restoreAllMocks())

/**
 * An account that has synced once: feeds 1 to 4, in folders Tech, Tech, News and (where the
 * service allows it) none, with two articles each.
 */
async function managed(service: SyncService, options: Partial<FakeProviderOptions> = {}) {
  const rules = MANAGE_RULES[service]
  const remote = createMockAccount({ start: '2026-12-20T00:00:00.000Z' })
  ;[['Tech'], ['Tech'], ['News'], rules.unfiled ? [] : ['News']].forEach((folderNames, i) => {
    const feed = remote.addFeed({ remoteId: `f${i + 1}`, folderNames })
    remote.addEntries(feed.remoteId, 2)
  })
  const fake = createFakeProvider(remote, { stateMode: 'snapshot', manage: rules, ...options })
  const db = memoryDb()
  const library = createLibraryRepository(db)
  let made = 0

  const run = {
    db,
    rules,
    remote,
    fake,
    library,
    provider: fake as SyncProvider,
    get queue(): Edit[] {
      return readQueue(db, ACCOUNT).edits
    },
    sync: (input: Partial<SyncInput> = {}): Promise<SyncOutcome> =>
      createSyncEngine({ db, now: () => NOW }).sync({
        accountId: ACCOUNT,
        provider: run.provider,
        http: NO_HTTP,
        signal: new AbortController().signal,
        rules,
        ...input
      }),
    change(...changes: ReaderChange[]): void {
      for (const change of changes) {
        const result = applyWish({ rules, ...readQueue(db, ACCOUNT) }, change, `e${++made}`)
        if (!result.ok) throw new Error(`${change.kind}: ${result.why}`)
        saveQueue(db, ACCOUNT, rules, { edits: result.edits }, NOW.toISOString())
      }
    },
    /** The reference of a folder in the service's last list. */
    folder(name: string) {
      const found = readQueue(db, ACCOUNT).list?.folders.find((f) => f.name === name)
      if (!found) throw new Error(`no folder ${name}`)
      return found.ref
    },
    /** What was asked of the service since `mark`, by path. */
    paths: (): string[] => fake.requests.slice(run.mark).map((r) => r.path),
    mark: 0,
    sent: (): Array<RemoteEdit['kind']> => fake.edits.map((e) => e.kind)
  }
  expect(await run.sync()).toMatchObject({ ok: true })
  run.mark = fake.requests.length
  return run
}

type Run = Awaited<ReturnType<typeof managed>>

/** Each feed's title and folder, as Raven's library has it and as the service does. */
function shown({ db }: Run): Record<string, string> {
  const { feeds, folders } = loadMeta(db)
  const names = new Map(folders.map((f) => [f.id, f.name]))
  return Object.fromEntries(
    feeds.map((f) => [f.url, f.hidden ? 'hidden' : `${f.title} in ${names.get(f.folderId ?? '')}`])
  )
}
const onService = (remote: MockAccount): Record<string, string> =>
  Object.fromEntries(remote.feedList().map((f) => [f.feedUrl, `${f.title} in ${f.folderNames[0]}`]))

function expectSettled(run: Run): void {
  expect(run.queue).toEqual([])
  expect(shown(run)).toEqual(onService(run.remote))
}

const articlesOf = ({ db }: Run, remoteFeedId: string): number =>
  db
    .select()
    .from(articles)
    .where(eq(articles.feedId, localFeedId(ACCOUNT, remoteFeedId)))
    .all().length

describe('sending waiting changes', () => {
  it.each(['feedbin', 'miniflux', 'freshrss'] as const)(
    'makes every kind of change on %s, and the library ends as the service has it',
    async (service) => {
      const run = await managed(service)
      run.change(
        { kind: 'unsubscribe', url: url(1) },
        { kind: 'edit-feed', url: url(2), title: 'Second', folder: run.folder('News') },
        { kind: 'rename-folder', ref: run.folder('News'), name: 'World' },
        { kind: 'follow', url: 'https://new.example/feed', folder: run.folder('News') }
      )
      expect(await run.sync()).toMatchObject({ ok: true, changed: true })
      expectSettled(run)
      expect(run.sent()).toEqual(['rename-folder', 'unsubscribe', 'edit-feed', 'subscribe'])
      expect(onService(run.remote)[url(2)]).toBe('Second in World')

      run.change({
        kind: 'delete-folder',
        ref: run.folder('World'),
        ...(run.rules.deletedFolderFeeds === 'ask' && { to: run.folder('Tech') })
      })
      expect(await run.sync()).toMatchObject({ ok: true })
      expectSettled(run)
      expect(run.remote.folderList().map((f) => f.name)).not.toContain('World')
      expect(run.remote.feedList()).toHaveLength(4)
    }
  )

  it('goes after read and starred changes, and before the list', async () => {
    const run = await managed('feedbin')
    const article = localArticleId(ACCOUNT, run.remote.entryList()[0].remoteId)
    await run.library.toggleFavourite(article)
    run.change({ kind: 'unsubscribe', url: url(1) })
    await run.sync()
    expect(run.paths().slice(0, 3)).toEqual(['/push', '/edit', '/structure'])
  })

  it('sends a favourite made meanwhile before the unsubscribe that comes after it', async () => {
    const run = await managed('feedbin')
    const { remoteId } = run.remote.entryList().find((e) => e.remoteFeedId === 'f1')!
    run.change({ kind: 'edit-feed', url: url(2), title: 'Second' })
    let wasStarred = false
    run.fake.during = async (path) => {
      if (path !== '/edit') return
      if (run.fake.edits.length > 1) {
        wasStarred = run.remote.starred.has(remoteId)
        return
      }
      await run.library.toggleFavourite(localArticleId(ACCOUNT, remoteId))
      run.change({ kind: 'unsubscribe', url: url(1) })
    }
    await run.sync()
    expect(run.paths().slice(0, 4)).toEqual(['/edit', '/push', '/edit', '/structure'])
    expect(run.sent()).toEqual(['edit-feed', 'unsubscribe'])
    expect(wasStarred).toBe(true)
    expect(pendingCount(run.db, ACCOUNT)).toBe(0)
  })

  it('doesn’t unsubscribe when the reader takes it back while that favourite goes out', async () => {
    const run = await managed('feedbin')
    const { remoteId } = run.remote.entryList().find((e) => e.remoteFeedId === 'f1')!
    run.change({ kind: 'edit-feed', url: url(2), title: 'Second' })
    run.fake.during = async (path) => {
      if (path === '/push') saveQueue(run.db, ACCOUNT, run.rules, { edits: [] })
      if (path !== '/edit') return
      await run.library.toggleFavourite(localArticleId(ACCOUNT, remoteId))
      run.change({ kind: 'unsubscribe', url: url(1) })
    }
    await run.sync()
    expect(run.sent()).toEqual(['edit-feed'])
    expect(run.remote.feeds.has('f1')).toBe(true)
  })

  it('sends a favourite the service won’t settle once, not before every unsubscribe', async () => {
    const run = await managed('feedbin')
    const { remoteId } = run.remote.entryList().find((e) => e.remoteFeedId === 'f3')!
    await run.library.toggleFavourite(localArticleId(ACCOUNT, remoteId))
    let pushes = 0
    run.provider = {
      ...run.fake,
      push: async () => {
        pushes++
        return { accepted: [], gone: [] }
      }
    }
    run.change({ kind: 'unsubscribe', url: url(1) }, { kind: 'unsubscribe', url: url(2) })
    expect(await run.sync()).toMatchObject({ ok: true })
    expect(run.sent()).toEqual(['unsubscribe', 'unsubscribe'])
    expect(pushes).toBe(1)
  })

  it('marks a change as being sent before its request goes out', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    const seen: unknown[] = []
    run.fake.during = (path) => {
      if (path === '/edit') seen.push(run.queue[0].sent?.status, run.queue[0].due)
    }
    await run.sync()
    expect(seen).toEqual(['sending', false])
  })

  it('takes along a change made while another is being sent', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    run.fake.during = (path) => {
      if (path !== '/edit' || run.fake.edits.length > 1) return
      run.change({ kind: 'edit-feed', url: url(2), title: 'Second' })
    }
    await run.sync()
    expect(run.sent()).toEqual(['unsubscribe', 'edit-feed'])
    expectSettled(run)
  })

  it('tells when changes can no longer join it, and when what it sent is settled', async () => {
    const run = await managed('miniflux')
    run.change({ kind: 'new-folder', name: 'New' })
    const stages: string[] = []
    run.fake.during = (path) => void stages.push(path)
    await run.sync({ onStage: (stage) => void stages.push(stage) })
    expect(stages.slice(0, 5)).toEqual(['sending', '/edit', 'listing', '/structure', 'settled'])
  })

  it('sends nothing, and stores no list, for an account that can’t be managed', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    expect(await run.sync({ rules: null })).toMatchObject({ ok: true })
    expect(run.sent()).toEqual([])

    const readOnly = createFakeProvider(run.remote, { stateMode: 'snapshot' })
    const db = memoryDb()
    await createSyncEngine({ db, now: () => NOW }).sync({
      accountId: ACCOUNT,
      provider: readOnly,
      http: NO_HTTP,
      signal: new AbortController().signal,
      rules: run.rules
    })
    expect(readQueue(db, ACCOUNT).list).toBeNull()
    expect(loadMeta(db).feeds).toHaveLength(4)
  })
})

describe('a service that can’t take changes', () => {
  it('offline: the change waits as if untouched, and goes out once later', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) }, { kind: 'unsubscribe', url: url(2) })
    run.fake.breakEdits({ kind: 'offline' })
    expect(await run.sync()).toMatchObject({ ok: false, error: { code: 'network' } })
    expect(run.sent()).toEqual(['unsubscribe'])
    expect(run.paths()).toEqual(['/edit'])
    expect(run.queue.map((e) => [e.due, e.sent, e.tries])).toEqual([
      [true, undefined, 0],
      [true, undefined, 0]
    ])
    expect(shown(run)[url(1)]).toBe('hidden')
    expect(articlesOf(run, 'f1')).toBe(2)

    await run.sync()
    expect(run.sent()).toEqual(['unsubscribe', 'unsubscribe', 'unsubscribe'])
    expectSettled(run)
    expect(articlesOf(run, 'f1')).toBe(0)
  })

  it('a rate limit ends the sync and its wait is kept', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    run.fake.breakEdits({ kind: 'rate-limit' })
    expect(await run.sync()).toMatchObject({ ok: false, error: { code: 'sync-rate-limit' } })
    expect(readSyncState(run.db, ACCOUNT)?.retryAfter).not.toBeNull()
    expect(run.queue[0]).toMatchObject({ due: true })
    expect(run.queue[0].sent).toBeUndefined()
  })

  it('a refused sign-in ends the sync, and the change waits', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    run.fake.breakEdits({ kind: 'auth' })
    expect(await run.sync()).toMatchObject({ ok: false, error: { code: 'sync-auth' } })
    expect(run.queue[0]).toMatchObject({ due: true })
  })

  it('a server error ends the sending, but articles still arrive; the third one is a refusal', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) }, { kind: 'edit-feed', url: url(2), title: 'S' })
    for (const tries of [1, 2]) {
      run.remote.addEntries('f3', 1)
      run.fake.breakEdits({ kind: 'server' })
      expect(await run.sync()).toMatchObject({ ok: true, added: 1 })
      expect(run.sent()).toHaveLength(tries)
      expect(run.queue[0]).toMatchObject({ due: true, tries })
    }
    run.fake.breakEdits({ kind: 'server' })
    await run.sync()
    expect(run.queue).toMatchObject([{ refused: 'sync-server' }, { due: true }])
    expect(shown(run)[url(1)]).toBe('Feed 1 in Tech')
    expect(articlesOf(run, 'f1')).toBe(2)
    await run.sync()
    expect(run.sent().slice(3)).toEqual(['edit-feed'])
  })

  it('a busy service’s wait is kept, the list still decides, and nothing waits for good', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    let sent = 0
    run.provider = {
      ...run.fake,
      edit: () => {
        sent++
        return Promise.reject(new SyncHttpError({ code: 'sync-server' }, 600_000))
      }
    }
    expect(await run.sync()).toMatchObject({ ok: false, retryAfterMs: 600_000 })
    expect(run.paths()).toEqual([])
    expect(readSyncState(run.db, ACCOUNT)?.retryAfter).toBe('2026-12-24T00:10:00.000Z')
    expect(run.queue).toMatchObject([{ sent: { status: 'unknown' }, lost: true }])
    for (let i = 0; i < 3; i++) await run.sync()
    expect(sent).toBe(3)
    expect(run.queue).toMatchObject([{ refused: 'sync-server' }])
    expect(await run.sync()).toMatchObject({ ok: true })
  })

  it('a server error that did the change after all isn’t sent twice', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    run.fake.breakEdits({ kind: 'server', applied: true })
    await run.sync()
    expect(run.sent()).toHaveLength(1)
    expectSettled(run)
  })
})

describe('an answer that was lost', () => {
  it.each<[string, SyncService, (run: Run) => ReaderChange]>([
    ['follow', 'feedbin', (r) => ({ kind: 'follow', url: url(9), folder: r.folder('Tech') })],
    ['unsubscribe', 'feedbin', () => ({ kind: 'unsubscribe', url: url(1) })],
    ['move', 'feedbin', (r) => ({ kind: 'edit-feed', url: url(1), folder: r.folder('News') })],
    ['new folder', 'miniflux', () => ({ kind: 'new-folder', name: 'New' })],
    [
      'folder rename',
      'feedbin',
      (r) => ({ kind: 'rename-folder', ref: r.folder('Tech'), name: 'T' })
    ],
    [
      'folder delete',
      'miniflux',
      (r) => ({ kind: 'delete-folder', ref: r.folder('Tech'), to: r.folder('News') })
    ]
  ])(
    'to a %s that was made is found in the list, with nothing sent again',
    async (_, service, of) => {
      const run = await managed(service)
      run.change(of(run))
      run.fake.breakEdits({ kind: 'lost', applied: true })
      expect(await run.sync()).toMatchObject({ ok: true })
      expect(run.sent()).toHaveLength(1)
      expectSettled(run)
    }
  )

  it('isn’t tried again by the same sync, and is refused after the third', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    for (const tries of [1, 2, 3]) {
      run.fake.breakEdits({ kind: 'lost' })
      expect(await run.sync()).toMatchObject({ ok: true })
      expect(run.sent()).toHaveLength(tries)
    }
    expect(run.queue).toMatchObject([{ refused: 'sync-server' }])
  })

  it('isn’t held against what the reader wished for meanwhile, which goes out at once', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'edit-feed', url: url(1), title: 'A' })
    run.fake.breakEdits({ kind: 'lost' })
    run.fake.during = (path) => {
      if (path === '/edit' && run.fake.edits.length === 1)
        run.change({ kind: 'edit-feed', url: url(1), title: 'B' })
    }
    await run.sync()
    expect(run.fake.edits).toMatchObject([{ title: 'A' }, { title: 'B' }])
    expectSettled(run)
  })

  it('holds back only what involves the same folder, which goes out after the list', async () => {
    const run = await managed('miniflux')
    run.change({ kind: 'new-folder', name: 'New' })
    const folder = run.queue[0].subject === 'folder' ? run.queue[0].ref : null
    run.change(
      { kind: 'edit-feed', url: url(1), folder },
      { kind: 'edit-feed', url: url(2), title: 'Second' }
    )
    run.fake.breakEdits({ kind: 'lost', applied: true })
    await run.sync()
    expect(run.paths().slice(0, 5)).toEqual(['/edit', '/edit', '/structure', '/edit', '/structure'])
    expect(run.fake.edits[1]).toMatchObject({ title: 'Second' })
    expectSettled(run)
    expect(onService(run.remote)[url(1)]).toBe('Feed 1 in New')
  })

  it('twice in a row ends the sending, so a silent service can’t hold up a long queue', async () => {
    const run = await managed('feedbin')
    run.change(...[1, 2, 3, 4].map((n) => ({ kind: 'unsubscribe' as const, url: url(n) })))
    run.fake.breakEdits({ kind: 'lost' }, { kind: 'lost' }, { kind: 'lost' })
    expect(await run.sync()).toMatchObject({ ok: true })
    expect(run.sent()).toHaveLength(2)
    expect(run.queue).toHaveLength(4)
  })

  it('because Raven was stopped: the list is read before anything is sent again', async () => {
    for (const applied of [true, false]) {
      const run = await managed('feedbin')
      run.change({ kind: 'follow', url: url(9), folder: null })
      const stop = new AbortController()
      run.fake.during = (path) => {
        if (path !== '/edit' || stop.signal.aborted) return
        if (applied) run.remote.addFeed({ feedUrl: url(9) })
        stop.abort()
      }
      expect(await run.sync({ signal: stop.signal })).toMatchObject({ cancelled: true })
      expect(run.queue[0].sent?.status).toBe('sending')

      run.mark = run.fake.requests.length
      const resumed: unknown[] = []
      run.fake.during = () => void resumed.push(run.queue[0]?.sent?.status)
      expect(await run.sync()).toMatchObject({ ok: true })
      expect(resumed[0]).toBe('unknown')
      expect(run.paths()[0]).toBe('/structure')
      expect(run.sent()).toHaveLength(applied ? 1 : 2)
      expectSettled(run)
    }
  })

  it('halfway through a change: the part that was made is looked for in the list', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'edit-feed', url: url(1), title: 'First', folder: run.folder('News') })
    const http: SyncHttp = {
      request: async ({ path }) => {
        if (path === '/second') throw new SyncHttpError({ code: 'network' }, undefined, true)
        run.remote.renameFeed('f1', 'First')
        return { status: 200, headers: {}, body: null, notModified: false }
      }
    }
    run.provider = {
      ...run.fake,
      edit: async (ctx) => {
        await ctx.http.request({ method: 'PATCH', path: '/first' })
        await ctx.http.request({ method: 'POST', path: '/second' })
        return { kind: 'done' }
      }
    }
    expect(await run.sync({ http })).toMatchObject({ ok: false, error: { code: 'network' } })
    expect(run.queue[0]).toMatchObject({ sent: { status: 'unknown' }, lost: false })

    run.provider = run.fake
    await run.sync()
    expectSettled(run)
  })
})

describe('what the list decides', () => {
  it('an accepted change is kept until a list is read, and isn’t sent again', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    run.fake.during = (path) => {
      if (path === '/structure') throw new SyncHttpError({ code: 'network' })
    }
    expect(await run.sync()).toMatchObject({ ok: false })
    expect(run.queue[0].sent?.status).toBe('accepted')
    expect(articlesOf(run, 'f1')).toBe(2)
    run.fake.during = null
    await run.sync()
    expect(run.sent()).toHaveLength(1)
    expectSettled(run)
  })

  it('a refusal stays, with its reason, and Raven shows what the service has', async () => {
    const run = await managed('feedbin')
    run.remote.unreadable.add(url(9))
    run.change(
      { kind: 'follow', url: url(9), folder: null },
      { kind: 'edit-feed', url: url(2), title: 'Second' }
    )
    await run.sync()
    expect(run.queue).toMatchObject([{ url: url(9), refused: 'sync-feed-refused' }])
    expect(shown(run)).toEqual(onService(run.remote))
    await run.sync()
    expect(run.sent()).toHaveLength(2)
  })

  it('is read whole after a change, whatever the service said last time', async () => {
    const run = await managed('feedbin')
    const validators: unknown[] = []
    run.provider = {
      ...run.fake,
      structure: async (ctx) => {
        validators.push(ctx.validators[FAKE_STRUCTURE_KEY])
        if (validators.length === 2) throw new SyncHttpError({ code: 'network' })
        return run.fake.structure(ctx)
      }
    }
    await run.sync()
    expect(validators[0]).toBeDefined()
    run.change({ kind: 'edit-feed', url: url(1), title: 'First' })
    await run.sync()
    await run.sync()
    // Neither the failed read nor the next one may ask "anything new?".
    expect(validators.slice(1)).toEqual([undefined, undefined])
    expectSettled(run)
  })

  it('is read whole when none is stored', async () => {
    const run = await managed('feedbin')
    const db = memoryDb()
    writeSyncState(db, ACCOUNT, {
      validators: { [FAKE_STRUCTURE_KEY]: run.remote.structureTag() }
    })
    await createSyncEngine({ db, now: () => NOW }).sync({
      accountId: ACCOUNT,
      provider: run.fake,
      http: NO_HTTP,
      signal: new AbortController().signal,
      rules: run.rules
    })
    expect(readQueue(db, ACCOUNT).list?.feeds).toHaveLength(4)
  })

  it('is refused when a feed is in a folder the service didn’t list', async () => {
    const run = await managed('miniflux')
    run.remote.renameFeed('f1', 'changed, so that the list is read')
    run.provider = {
      ...run.fake,
      structure: async (ctx) => {
        const read = await run.fake.structure(ctx)
        return read === 'not-modified' ? read : { ...read, folders: [] }
      }
    }
    expect(await run.sync()).toMatchObject({ ok: false, error: { code: 'sync-bad-response' } })
    expect(loadMeta(run.db).feeds).toHaveLength(4)
  })

  it('knows Miniflux’s folders by their ids, empty ones included', async () => {
    const run = await managed('miniflux')
    run.remote.addFolder('Empty')
    await run.sync()
    const { remoteId } = run.remote.folderList().find((f) => f.name === 'Empty')!
    expect(run.folder('Empty')).toBe(listedFolder(remoteId))
    expect(loadMeta(run.db).folders.map((f) => f.name)).toContain('Empty')
  })
})

describe('articles, when feeds come and go', () => {
  it('starts an unfinished listing again when a feed has gone, and reads the cursor after', async () => {
    const run = await managed('feedbin')
    writeSyncState(run.db, ACCOUNT, { cursor: 'page 3' })
    const cursors: Array<string | null> = []
    run.provider = {
      ...run.fake,
      restartCursor: (cursor) => (cursor === 'page 3' ? 'page 1' : cursor),
      // eslint-disable-next-line require-yield
      entries: async function* (_ctx, cursor) {
        cursors.push(cursor)
      }
    }
    await run.sync()
    run.change({ kind: 'unsubscribe', url: url(1) })
    await run.sync()
    expect(cursors).toEqual(['page 3', 'page 1'])
    expect(readSyncState(run.db, ACCOUNT)?.cursor).toBe('page 1')
  })

  it('reads a followed feed’s own articles, once, even if stopped in between', async () => {
    const run = await managed('feedbin', { feedEntries: true, pageSize: 2 })
    // Its articles are older than what the account's listing has got to.
    run.provider = { ...run.fake, entries: noEntries }
    run.change({ kind: 'follow', url: url(9), folder: null })
    const stop = new AbortController()
    let followed = ''
    run.fake.during = (path) => {
      if (path === '/structure' && followed === '') {
        followed = run.remote.feedList().find((f) => f.feedUrl === url(9))!.remoteId
        run.remote.addEntries(followed, 3)
        run.remote.markRead(run.remote.entryList().map((e) => e.remoteId))
      }
      if (path === '/feedEntries') stop.abort()
    }
    expect(await run.sync({ signal: stop.signal })).toMatchObject({ cancelled: true })
    expect(readRefetch(run.db, ACCOUNT)).toEqual([followed])
    expect(articlesOf(run, followed)).toBe(0)

    run.fake.during = null
    expect(await run.sync()).toMatchObject({ ok: true, added: 3 })
    expect(articlesOf(run, followed)).toBe(3)
    expect(readRefetch(run.db, ACCOUNT)).toEqual([])
    run.mark = run.fake.requests.length
    await run.sync()
    expect(run.paths()).not.toContain('/feedEntries')
  })

  it('reads them too when the answer was lost and the service keeps another address', async () => {
    const run = await managed('feedbin', { feedEntries: true })
    run.provider = { ...run.fake, entries: noEntries }
    run.remote.redirects.set(url(9), url('moved'))
    run.change({ kind: 'follow', url: url(9), folder: null })
    run.fake.breakEdits({ kind: 'lost', applied: true })
    run.fake.during = (path) => {
      const feed = run.remote.feedList().find((f) => f.feedUrl === url('moved'))
      if (path !== '/structure' || run.sent().length > 1 || !feed) return
      run.remote.addEntries(feed.remoteId, 3)
      run.remote.markRead(run.remote.entryList().map((e) => e.remoteId))
    }
    await run.sync()
    expect(await run.sync()).toMatchObject({ ok: true, added: 3 })
    expect(run.sent()).toEqual(['subscribe', 'subscribe'])
    expect(run.queue).toEqual([])
  })

  it('forgets that need when the feed is gone again', async () => {
    const run = await managed('feedbin', { feedEntries: true })
    writeRefetch(run.db, ACCOUNT, ['no longer followed'])
    await run.sync()
    expect(run.paths()).not.toContain('/feedEntries')
    expect(readRefetch(run.db, ACCOUNT)).toEqual([])
  })

  it('keeps the need to read them when the service fails, and goes on without', async () => {
    const run = await managed('feedbin', { feedEntries: true })
    run.change({ kind: 'follow', url: url(9), folder: null })
    run.fake.during = (path) => {
      if (path === '/feedEntries') throw new SyncHttpError({ code: 'sync-server' })
    }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await run.sync()).toMatchObject({ ok: true })
    expect(readRefetch(run.db, ACCOUNT)).toHaveLength(1)
  })

  it('doesn’t read them for a feed another app added, or one that was only changed', async () => {
    const run = await managed('feedbin', { feedEntries: true })
    run.remote.addFeed({ feedUrl: url(9) })
    run.change({ kind: 'edit-feed', url: url(1), title: 'First' })
    await run.sync()
    expect(run.paths()).not.toContain('/feedEntries')
  })

  it('asks again for articles it couldn’t place, once a feed is added', async () => {
    const run = await managed('feedbin')
    const [entry] = run.remote.addEntries('f1', 1)
    const skipIds = new Set([entry.remoteId])
    const noListing = { ...run.fake, entries: noEntries }
    run.provider = noListing
    expect(await run.sync({ skipIds })).toMatchObject({ added: 0, feedsAdded: false })
    run.change({ kind: 'follow', url: url(9), folder: null })
    expect(await run.sync({ skipIds })).toMatchObject({ added: 1, feedsAdded: true })
  })
})

describe('the check of a folder rename', () => {
  it('is saved by the adapter, finished first next time, and then forgotten', async () => {
    const run = await managed('freshrss')
    run.change({ kind: 'rename-folder', ref: run.folder('Tech'), name: 'Gadgets' })
    const check = { from: 'Tech', to: 'Gadgets' }
    const stop = new AbortController()
    run.provider = {
      ...run.fake,
      edit: async (ctx) => {
        ctx.saveCheck(check)
        stop.abort()
        throw new DOMException('Aborted', 'AbortError')
      }
    }
    await run.sync({ signal: stop.signal })
    expect(readFolderCheck(run.db, ACCOUNT)).toEqual({ ...check, tries: 0 })

    const order: string[] = []
    const checking = (finish: () => Promise<void>): SyncProvider => ({
      ...run.fake,
      finishCheck: async (_ctx, saved) => {
        order.push(`${saved.from} to ${saved.to}`)
        await finish()
      }
    })
    run.fake.during = (path) => void order.push(path)
    run.provider = checking(() => Promise.reject(new SyncHttpError({ code: 'network' }, 0, true)))
    expect(await run.sync()).toMatchObject({ ok: false, error: { code: 'network' } })
    expect(readFolderCheck(run.db, ACCOUNT)).toEqual({ ...check, tries: 0 })
    expect(order).toEqual(['Tech to Gadgets'])

    run.provider = checking(async () => {})
    await run.sync()
    expect(order.slice(1, 3)).toEqual(['Tech to Gadgets', '/structure'])
    expect(readFolderCheck(run.db, ACCOUNT)).toBeNull()
    expectSettled(run)
  })

  it('is given up after three failures, with its rename, and the rest go out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const run = await managed('freshrss')
    run.change(
      { kind: 'rename-folder', ref: run.folder('Tech'), name: 'Gadgets' },
      { kind: 'unsubscribe', url: url(3) }
    )
    writeFolderCheck(run.db, ACCOUNT, { from: 'Tech', to: 'Gadgets' })
    const checked: unknown[] = []
    run.provider = {
      ...run.fake,
      finishCheck: (_ctx, saved) => {
        checked.push(saved)
        return Promise.reject(new SyncHttpError({ code: 'sync-server' }))
      }
    }
    for (const tries of [1, 2]) {
      expect(await run.sync()).toMatchObject({ ok: true })
      expect(readFolderCheck(run.db, ACCOUNT)).toMatchObject({ tries })
    }
    // A list that can't be read says nothing about the check.
    run.fake.inject({ kind: 'server' })
    expect(await run.sync()).toMatchObject({ ok: false })
    expect(readFolderCheck(run.db, ACCOUNT)).toMatchObject({ tries: 2 })
    expect(run.sent()).toEqual([])

    await run.sync()
    expect(readFolderCheck(run.db, ACCOUNT)).toBeNull()
    expect(run.queue).toMatchObject([{ refused: 'sync-server' }, { due: true }])
    await run.sync()
    expect(run.sent()).toEqual(['unsubscribe'])
    expect(checked).toEqual(Array(4).fill({ from: 'Tech', to: 'Gadgets' }))
  })
})

describe('safety', () => {
  it('a change that breaks the adapter doesn’t stop the sync, and nothing of it is logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const run = await managed('feedbin')
    run.change({ kind: 'follow', url: url(9), title: 'Private title', folder: run.folder('Tech') })
    run.provider = {
      ...run.fake,
      edit: () => Promise.reject(new Error(`${url(9)} Private title in Tech`))
    }
    for (let i = 0; i < 3; i++) expect(await run.sync()).toMatchObject({ ok: true })
    expect(run.queue).toMatchObject([{ refused: 'sync-server' }])
    expect(warn).toHaveBeenCalled()
    const logged = JSON.stringify(warn.mock.calls)
    for (const secret of ['example.test', 'Private title', 'Tech'])
      expect(logged).not.toContain(secret)
  })

  it('saves nothing once the account is removed, whatever step it was in', async () => {
    for (const step of ['/push', '/edit', '/structure', '/feedEntries', '/entries', '/state']) {
      const run = await managed('feedbin', { feedEntries: true })
      await run.library.toggleFavourite(localArticleId(ACCOUNT, run.remote.entryList()[0].remoteId))
      run.change({ kind: 'follow', url: url(9), folder: null })
      const stop = new AbortController()
      let reached = false
      run.fake.during = async (path) => {
        if (path !== step) return
        reached = true
        await run.library.removeAccountData(ACCOUNT)
        stop.abort()
      }
      expect(await run.sync({ signal: stop.signal }), step).toMatchObject({ cancelled: true })
      expect(reached, step).toBe(true)
      expect(readSyncState(run.db, ACCOUNT), step).toBeNull()
      expect(readQueue(run.db, ACCOUNT), step).toEqual({ list: null, edits: [] })
      expect(pendingCount(run.db, ACCOUNT), step).toBe(0)
      expect(loadMeta(run.db).feeds, step).toEqual([])
    }
  })

  it('saves no answer that comes after the sync was stopped', async () => {
    const run = await managed('feedbin')
    run.change({ kind: 'unsubscribe', url: url(1) })
    const stop = new AbortController()
    run.provider = {
      ...run.fake,
      edit: async () => {
        stop.abort()
        return { kind: 'done' }
      }
    }
    expect(await run.sync({ signal: stop.signal })).toMatchObject({ cancelled: true })
    expect(run.queue[0].sent?.status).toBe('sending')
  })

  // The limit is for a busy machine: it is about what is asked of the service, not how fast.
  it('unsubscribing from many feeds reads the list once', { timeout: 30_000 }, async () => {
    const run = await managed('feedbin')
    for (let i = 0; i < 200; i++) run.remote.addFeed({ feedUrl: `https://many-${i}.example/feed` })
    await run.sync()
    run.change(
      ...Array.from({ length: 200 }, (_, i) => ({
        kind: 'unsubscribe' as const,
        url: `https://many-${i}.example/feed`
      }))
    )
    run.mark = run.fake.requests.length
    await run.sync()
    expect(run.paths().filter((p) => p === '/structure')).toHaveLength(1)
    expect(run.sent()).toHaveLength(200)
    expectSettled(run)
  })
})
