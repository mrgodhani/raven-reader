// @vitest-environment node
// Feed and folder changes from the reader's queue to a service and back, with the real engine, a
// real database and each service's real adapter over its mock server (SPEC-sync-manage-feeds,
// success criteria 1 and 5). Runs under `npm run test:db`.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Edit } from '../../shared/sync/edits/types'
import { applyWish, type ReaderChange } from '../../shared/sync/edits/wishes'
import { loadMeta } from '../db/library'
import { readQueue, saveQueue } from '../db/syncEdits'
import { memoryDb } from '../db/testing'
import { createSyncEngine, type SyncOutcome } from './engine'
import { feedbinHarness } from './protocols/feedbin/mockFeedbin'
import { greaderHarness } from './protocols/greader/mockGreader'
import { minifluxHarness } from './protocols/miniflux/mockMiniflux'
import type { SyncHttp, SyncRequest } from './protocols/types'
import type { ProviderHarness } from './providerContract'
import { createMockAccount, type MockAccount } from './testing/mockAccount'
import { SyncHttpError } from './transport'

const HARNESSES: Record<string, (account: MockAccount) => ProviderHarness> = {
  miniflux: (account) => minifluxHarness(account, { pause: async () => {} }),
  feedbin: feedbinHarness,
  freshrss: greaderHarness,
  'freshrss 1.24': (account) =>
    greaderHarness(account, { isOld: true, isMysql: true, defaultFolder: 'Unkategorisiert' })
}

type Write = (
  send: () => ReturnType<SyncHttp['request']>,
  req: SyncRequest
) => ReturnType<SyncHttp['request']>

const ACCOUNT = 'acc-1'
const NOW = new Date('2026-12-24T00:00:00.000Z')
const NEW_FEED = 'https://new.example.test/feed.xml'

const live: ProviderHarness[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const h of live.splice(0)) await h.dispose?.()
})

/** An account that has synced once: feeds 1 and 2 in Tech, 3 and 4 in News. */
async function start(service: string, { entries = 2, isSynced = true } = {}) {
  const remote = createMockAccount({ start: '2026-12-20T00:00:00.000Z' })
  const feeds = ['Tech', 'Tech', 'News', 'News'].map((name) =>
    remote.addFeed({ folderNames: [name] })
  )
  for (let i = 0; i < entries; i++)
    for (const feed of feeds) remote.addEntries(feed.remoteId, [{ unread: i < 2 }])
  const h = HARNESSES[service](remote)
  live.push(h)
  const rules = h.manage!
  const db = memoryDb()
  let made = 0
  const run = {
    remote,
    rules,
    url: (n: number): string => feeds[n - 1].feedUrl,
    /** Every write goes through this, so a test can lose its answer. */
    write: ((send) => send()) as Write,
    /** Runs before each read, with a way to stop the sync. */
    beforeRead: (() => {}) as (stop: () => void) => void,
    async sync(): Promise<SyncOutcome> {
      const stop = new AbortController()
      const { signal } = stop
      const { http } = h.context({ signal })
      return createSyncEngine({ db, now: () => NOW }).sync({
        accountId: ACCOUNT,
        provider: h.provider,
        http: {
          request: (req) => {
            if (req.method !== 'GET') return run.write(() => http.request(req), req)
            run.beforeRead(() => stop.abort())
            return http.request(req)
          }
        },
        signal,
        rules
      })
    },
    change(...changes: ReaderChange[]): void {
      for (const change of changes) {
        const result = applyWish({ rules, ...readQueue(db, ACCOUNT) }, change, `e${++made}`)
        if (!result.ok) throw new Error(`${change.kind}: ${result.why}`)
        saveQueue(db, ACCOUNT, rules, { edits: result.edits }, NOW.toISOString())
      }
    },
    folder(name: string) {
      const found = readQueue(db, ACCOUNT).list?.folders.find((f) => f.name === name)
      if (!found) throw new Error(`no folder ${name}`)
      return found.ref
    },
    queue: (): Edit[] => readQueue(db, ACCOUNT).edits,
    /** Each feed's title and folder, and every folder, as Raven's library has them. */
    shown() {
      const meta = loadMeta(db)
      const names = new Map(meta.folders.map((f) => [f.id, f.name]))
      return {
        feeds: meta.feeds
          .map((f) => `${f.url}: ${f.title} in ${names.get(f.folderId ?? '')}`)
          .sort(),
        folders: [...names.values()].sort()
      }
    },
    articles: (): string[] =>
      db.$client.prepare('select url from articles order by url').pluck().all() as string[],
    articlesOnService: (): string[] =>
      remote
        .entryList()
        .map((e) => e.url)
        .sort(),
    onService: () => ({
      feeds: remote
        .feedList()
        .map((f) => `${f.feedUrl}: ${f.title} in ${f.folderNames[0] ?? h.defaultFolder}`)
        .sort(),
      folders: [
        ...remote.folderList().map((f) => f.name),
        ...(h.defaultFolder && remote.feedList().some((f) => f.folderNames.length === 0)
          ? [h.defaultFolder]
          : [])
      ].sort()
    })
  }
  if (isSynced) expect(await run.sync()).toMatchObject({ ok: true })
  return run
}

type Run = Awaited<ReturnType<typeof start>>

/** Every kind of change there is, in two rounds: the second is about what the first one made. */
const ROUNDS: Array<(run: Run) => ReaderChange[]> = [
  (run) => [
    { kind: 'unsubscribe', url: run.url(1) },
    { kind: 'edit-feed', url: run.url(2), title: 'Second', folder: run.folder('News') },
    { kind: 'edit-feed', url: run.url(3), title: 'Third' },
    { kind: 'rename-folder', ref: run.folder('News'), name: 'World' },
    ...(run.rules.emptyFolders ? [{ kind: 'new-folder', name: 'Later' } as const] : []),
    { kind: 'follow', url: NEW_FEED, title: 'New', folder: run.folder('News') }
  ],
  (run) => [
    {
      kind: 'delete-folder',
      ref: run.folder('World'),
      ...(run.rules.deletedFolderFeeds === 'ask' && { to: run.folder('Later') })
    }
  ]
]

function expectSettled(run: Run, context?: string): void {
  expect(run.queue(), context).toEqual([])
  expect(run.shown(), context).toEqual(run.onService())
}

describe.each(Object.keys(HARNESSES))('managing a %s account', (service) => {
  /** Makes every change, with one write going wrong. Returns how many writes there were. */
  async function makeAll(
    breaks: number,
    breakIt: (send: () => ReturnType<SyncHttp['request']>) => ReturnType<SyncHttp['request']>
  ): Promise<{ run: Run; writes: number }> {
    const run = await start(service)
    let writes = 0
    run.write = (send) => (++writes === breaks ? breakIt(send) : send())
    for (const round of ROUNDS) {
      run.change(...round(run))
      // One sync to meet the trouble, one to send again what the list shows wasn't made.
      for (let i = 0; i < 2 || (i < 4 && run.queue().length > 0); i++) await run.sync()
    }
    return { run, writes }
  }

  it('makes every kind of change, and the library ends as the service has it', async () => {
    const { run } = await makeAll(0, (send) => send())
    expectSettled(run)
    const { feeds, folders } = run.shown()
    expect(feeds.map((f) => f.split(': ')[1].split(' in ')[0]).sort()).toEqual(
      [
        'New',
        'Second',
        'Third',
        run.remote.feedList().find((f) => f.feedUrl === run.url(4))!.title
      ].sort()
    )
    expect(folders).not.toContain('World')
    expect(folders).not.toContain('News')
  })

  // The service stores the address it was redirected to, so only the new feed's id finds it.
  it('finishes following a redirected feed when a later step fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const code of ['sync-server', 'timeout', 'network'] as const) {
      const run = await start(service)
      run.remote.redirects.set(NEW_FEED, 'https://moved.example.test/feed.xml')
      let writes = 0
      let follows = 0
      run.write = (send, { timeoutMs }) => {
        // Only a follow gets longer to answer.
        if (timeoutMs !== undefined) follows++
        if (++writes === 2) return Promise.reject(new SyncHttpError({ code }))
        return send()
      }
      run.change({ kind: 'follow', url: NEW_FEED, title: 'Mine', folder: run.folder('News') })
      for (let i = 0; i < 3; i++) await run.sync()
      expectSettled(run, code)
      expect(writes, code).toBeGreaterThan(1)
      expect(follows, code).toBe(1)
      expect(run.shown().feeds).toContainEqual('https://moved.example.test/feed.xml: Mine in News')
    }
  })

  // The queue goes out before the list is read, so the rename meets a folder that has gone.
  it('puts feeds in a folder under its new name when another app renamed it first', async () => {
    const others: Array<(run: Run) => void> = [(run) => run.remote.renameFolder('Tech', 'World')]
    const run = await start(service)
    if (!run.rules.emptyFolders)
      others.push(
        (run) => run.remote.renameFolder('Tech', 'Third'),
        (run) => run.remote.removeFolder('Tech')
      )
    for (const [i, otherApp] of others.entries()) {
      const run = await start(service)
      const tech = run.folder('Tech')
      run.change(
        { kind: 'rename-folder', ref: tech, name: 'World' },
        { kind: 'edit-feed', url: run.url(3), folder: tech },
        { kind: 'follow', url: NEW_FEED, folder: tech }
      )
      if (i === 0) run.change({ kind: 'edit-feed', url: run.url(1), folder: run.folder('News') })
      otherApp(run)
      for (let n = 0; n < 3; n++) await run.sync()
      expectSettled(run, `case ${i}`)
      const folderOf = (url: string): string | undefined =>
        run.remote.feedList().find((f) => f.feedUrl === url)?.folderNames[0]
      expect([run.url(3), NEW_FEED].map(folderOf), `case ${i}`).toEqual(['World', 'World'])
      if (i === 0) expect(folderOf(run.url(1))).toBe('News')
    }
  })

  it('ends the same when any one answer is lost, the change made or not', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const clean = await makeAll(0, (send) => send())
    const wanted = clean.run.shown()
    expect(clean.writes).toBeGreaterThan(6)
    for (let n = 1; n <= clean.writes; n++) {
      const made = await makeAll(n, async (send) => {
        await send()
        throw new SyncHttpError({ code: 'timeout' })
      })
      expectSettled(made.run, `answer ${n} lost, made`)
      expect(made.run.shown(), `answer ${n} lost, made`).toEqual(wanted)
      const unmade = await makeAll(n, () =>
        Promise.reject(new SyncHttpError({ code: 'sync-server' }))
      )
      expectSettled(unmade.run, `write ${n} not made`)
      expect(unmade.run.shown(), `write ${n} not made`).toEqual(wanted)
    }
  })

  // Success criterion 10. Feedbin's listing is kept by page number, and unsubscribing moves older
  // articles up a page. Those on later pages are read, so nothing else would bring them in.
  it('misses no article when a first sync is stopped anywhere for an unsubscribe', async () => {
    for (let at = 1; ; at++) {
      const run = await start(service, { entries: 70, isSynced: false })
      let reads = 0
      run.beforeRead = (stop) => {
        if (++reads === at) stop()
      }
      const isStopped = !(await run.sync()).ok
      run.beforeRead = () => {}
      // Until a list was saved there is nothing to unsubscribe from.
      if (run.shown().feeds.length > 0) run.change({ kind: 'unsubscribe', url: run.url(4) })
      expect(await run.sync()).toMatchObject({ ok: true })
      expect(run.articles(), `stopped at read ${at}`).toEqual(run.articlesOnService())
      if (!isStopped) {
        expect(at).toBeGreaterThan(5)
        return
      }
    }
  })
})

// Of a feed it knew already, Feedbin's listing has only what came after the last sync.
it('brings a feed followed on Feedbin its articles of the last 30 days', async () => {
  const run = await start('feedbin')
  const { addFeed } = run.remote
  run.remote.addFeed = (input) => {
    const feed = addFeed(input)
    const days = ['2026-12-01', '2026-12-10', '2026-11-01']
    run.remote.addEntries(feed.remoteId, 3).forEach((entry, i) => {
      entry.createdAt = `${days[i]}T00:00:00.000Z`
    })
    run.remote.markRead(run.remote.entryList().map((e) => e.remoteId))
    return feed
  }
  const before = run.articles()
  run.change({ kind: 'follow', url: NEW_FEED, folder: null })
  expect(await run.sync()).toMatchObject({ ok: true, added: 2 })
  const added = run.remote.entryList().slice(-3, -1)
  expect(run.articles()).toEqual([...before, ...added.map((e) => e.url)].sort())
})
