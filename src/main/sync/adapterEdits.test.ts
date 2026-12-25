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
import { minifluxHarness } from './protocols/miniflux/mockMiniflux'
import type { SyncHttp } from './protocols/types'
import type { ProviderHarness } from './providerContract'
import { createMockAccount, type MockAccount } from './testing/mockAccount'
import { SyncHttpError } from './transport'

const HARNESSES: Record<string, (account: MockAccount) => ProviderHarness> = {
  miniflux: (account) => minifluxHarness(account, { pause: async () => {} })
}

const ACCOUNT = 'acc-1'
const NOW = new Date('2026-12-24T00:00:00.000Z')
const NEW_FEED = 'https://new.example.test/feed.xml'

const live: ProviderHarness[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const h of live.splice(0)) await h.dispose?.()
})

/** An account that has synced once: feeds 1 and 2 in Tech, 3 and 4 in News. */
async function start(service: string) {
  const remote = createMockAccount({ start: '2026-12-20T00:00:00.000Z' })
  const feeds = ['Tech', 'Tech', 'News', 'News'].map((name) => {
    const feed = remote.addFeed({ folderNames: [name] })
    remote.addEntries(feed.remoteId, 2)
    return feed
  })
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
    write: (send: () => ReturnType<SyncHttp['request']>) => send(),
    async sync(): Promise<SyncOutcome> {
      const { http, signal } = h.context()
      return createSyncEngine({ db, now: () => NOW }).sync({
        accountId: ACCOUNT,
        provider: h.provider,
        http: {
          request: (req) =>
            req.method === 'GET' ? http.request(req) : run.write(() => http.request(req))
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
    onService: () => ({
      feeds: remote
        .feedList()
        .map((f) => `${f.feedUrl}: ${f.title} in ${f.folderNames[0] ?? h.defaultFolder}`)
        .sort(),
      folders: remote
        .folderList()
        .map((f) => f.name)
        .sort()
    })
  }
  expect(await run.sync()).toMatchObject({ ok: true })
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
      run.write = (send) => {
        if (++writes === 2) return Promise.reject(new SyncHttpError({ code }))
        return send()
      }
      run.change({ kind: 'follow', url: NEW_FEED, title: 'Mine', folder: run.folder('News') })
      const { addFeed } = run.remote
      run.remote.addFeed = (feed) => (follows++, addFeed(feed))
      for (let i = 0; i < 3; i++) await run.sync()
      expectSettled(run, code)
      expect(writes, code).toBeGreaterThan(1)
      expect(follows, code).toBe(1)
      expect(run.shown().feeds).toContainEqual('https://moved.example.test/feed.xml: Mine in News')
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
})
