// @vitest-environment node
// What only Miniflux does when its feeds and folders are changed (SPEC-sync-manage-feeds). The
// shared contract, run in `miniflux.test.ts`, covers what every service does.
//
// `close()` of the mock throws when a category was deleted with feeds in it, so every test here
// also shows that its path never does that.
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  RemoteEdit,
  RemoteEditResult,
  RemoteFolder
} from '../../../../shared/sync/edits/types'
import { SUBSCRIBE_TIMEOUT_MS } from '../../../../shared/sync/types'
import { errorOf } from '../../providerContract'
import { createMockAccount, type MockAccount } from '../../testing/mockAccount'
import type { EditContext, RemoteStructure, SyncRequest } from '../types'
import { createMinifluxProvider } from './adapter'
import { MESSAGE_MARK, minifluxHarness, type MockMiniflux, type RawAnswer } from './mockMiniflux'

const URL = 'https://followed.example.test/feed.xml'

const disposers: Array<() => void | Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dispose of disposers.splice(0)) await dispose()
})

interface Run {
  account: MockAccount
  mock: MockMiniflux
  edit(change: RemoteEdit): Promise<RemoteEditResult>
  structure(): Promise<RemoteStructure>
  folder(name: string): RemoteFolder
  folderOf(remoteId: string): string | undefined
  /** The requests so far, as `METHOD /v1/…`. */
  sent(): string[]
  /** What the adapter asked of the transport, with its limits. */
  asked: SyncRequest[]
  /** Runs instead of a pause the adapter takes, with its length. */
  pause: (ms: number, signal: AbortSignal) => void | Promise<void>
  /** The ids of followed feeds the adapter handed over at once. */
  followed: string[]
}

/** An account with the folders All (empty), Alpha and Beta, and three feeds in Alpha. */
function start(): Run & { feeds: string[] } {
  const account = createMockAccount()
  const h = minifluxHarness(account, { pause: async (ms, signal) => run.pause(ms, signal) })
  disposers.push(() => h.dispose?.())
  account.addFolder('Alpha')
  account.addFolder('Beta')
  const feeds = [1, 2, 3].map(() => account.addFeed({ folderNames: ['Alpha'] }).remoteId)
  const asked: SyncRequest[] = []
  const context = (): EditContext => {
    const ctx = h.context()
    return {
      ...ctx,
      http: {
        request: (req) => {
          asked.push(req)
          return ctx.http.request(req)
        }
      },
      saveCheck: () => {},
      saveFollowed: (remoteId) => followed.push(remoteId)
    }
  }
  const followed: string[] = []
  const run: Run & { feeds: string[] } = {
    account,
    followed,
    pause: () => {},
    feeds,
    mock: h.mock,
    asked,
    edit: (change) => h.provider.edit!(context(), change),
    structure: async () => {
      const read = await h.provider.structure(h.context())
      if (read === 'not-modified') throw new Error('Miniflux has no validators')
      return read
    },
    folder: (name) => ({ remote: account.addFolder(name).remoteId, name }),
    folderOf: (remoteId) => account.feeds.get(remoteId)?.folderNames[0],
    sent: () => h.mock.requests.map((r) => `${r.method} ${r.path.replace('/miniflux', '')}`)
  }
  return run
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  const thrown = await promise.then(
    (value) => {
      throw new Error(`expected the call to fail, got ${JSON.stringify(value)}`)
    },
    (error: unknown) => error
  )
  return errorOf(thrown).code
}

const isDelete = (method: string, path: string): boolean =>
  method === 'DELETE' && path.includes('/categories/')
const BAD_GATEWAY: RawAnswer = { status: 404, body: '404 page not found' }

describe('miniflux: the list of folders', () => {
  it('has every folder with its id, the empty ones too', async () => {
    const run = start()
    const { feeds, folders } = await run.structure()
    expect(folders).toEqual(
      ['All', 'Alpha', 'Beta'].map((name) => ({ remoteId: run.folder(name).remote, name }))
    )
    expect(feeds.map((f) => f.folderNames)).toEqual([['Alpha'], ['Alpha'], ['Alpha']])
  })

  // The feeds and the folders are two requests, and another app may change a folder in between.
  it('agrees with the feeds when a folder is renamed between the two requests', async () => {
    const run = start()
    run.mock.before = ({ path }) => {
      if (path.endsWith('/categories')) run.account.renameFolder('Alpha', 'Gamma')
    }
    const { feeds, folders } = await run.structure()
    expect(folders?.map((f) => f.name)).toContain('Gamma')
    expect(folders?.map((f) => f.name)).not.toContain('Alpha')
    expect(feeds.map((f) => f.folderNames)).toEqual([['Gamma'], ['Gamma'], ['Gamma']])
  })

  it('names every folder a feed is in, one deleted between the two requests included', async () => {
    const run = start()
    const alpha = run.folder('Alpha')
    run.mock.before = ({ path }) => {
      if (path.endsWith('/categories')) run.account.removeFolder('Alpha')
    }
    const { feeds, folders } = await run.structure()
    expect(feeds.map((f) => f.folderNames)).toEqual([['Alpha'], ['Alpha'], ['Alpha']])
    expect(folders).toContainEqual({ remoteId: alpha.remote, name: 'Alpha' })
  })

  it('is no list at all when the folders can’t be read', async () => {
    const run = start()
    run.mock.before = ({ path }) =>
      path.endsWith('/categories')
        ? { status: 200, body: '{}', type: 'application/json' }
        : undefined
    expect(await codeOf(run.structure())).toBe('sync-bad-response')
  })
})

describe('miniflux: following a feed', () => {
  it('always names a folder, and gives the server a minute', async () => {
    const run = start()
    const folder = run.folder('Beta')
    await run.edit({ kind: 'subscribe', url: URL, folder })
    expect(run.sent()).toEqual(['POST /v1/feeds'])
    expect(run.mock.requests[0].body).toBe(`{"feed_url":"${URL}","category_id":${folder.remote}}`)
    expect(run.asked[0].timeoutMs).toBe(SUBSCRIBE_TIMEOUT_MS)
  })

  it('names the server’s first folder when the change names none', async () => {
    const run = start()
    const result = await run.edit({ kind: 'subscribe', url: URL })
    expect(result.kind).toBe('done')
    expect(run.sent()).toEqual(['GET /v1/categories', 'POST /v1/feeds'])
    expect(run.account.feedList().find((f) => f.feedUrl === URL)?.folderNames).toEqual(['All'])
  })

  it('is refused, unsent, on an account with no folder', async () => {
    const run = start()
    for (const { name } of run.account.folderList()) run.account.removeFolder(name)
    for (const id of run.feeds) run.account.removeFeed(id)
    const result = await run.edit({ kind: 'subscribe', url: URL })
    expect(result).toEqual({ kind: 'refused', code: 'sync-folder-kept' })
    expect(run.sent()).toEqual(['GET /v1/categories'])
  })

  it('renames and moves a feed the account has already, and only as wished', async () => {
    const run = start()
    const [id] = run.feeds
    const url = run.account.feeds.get(id)!.feedUrl
    expect(await run.edit({ kind: 'subscribe', url })).toEqual({ kind: 'done', remoteId: id })
    expect(run.folderOf(id)).toBe('Alpha')
    const place = { title: 'Mine', folder: run.folder('Beta') }
    expect(await run.edit({ kind: 'subscribe', url, ...place })).toEqual({
      kind: 'done',
      remoteId: id
    })
    expect(run.account.feeds.get(id)).toMatchObject({ title: 'Mine', folderNames: ['Beta'] })
  })

  it('says a feed it has already was found when only its folder is refused', async () => {
    const run = start()
    const url = run.account.feeds.get(run.feeds[0])!.feedUrl
    const folder = run.folder('Beta')
    run.account.removeFolder('Beta')
    expect(await run.edit({ kind: 'subscribe', url, folder })).toEqual({
      kind: 'refused',
      code: 'sync-folder-kept',
      partly: true
    })
  })

  it('is refused for an address that redirects to a feed the account has', async () => {
    const run = start()
    run.account.redirects.set(URL, run.account.feeds.get(run.feeds[0])!.feedUrl)
    const before = structuredClone(run.account.feedList())
    expect(await run.edit({ kind: 'subscribe', url: URL, folder: run.folder('Beta') })).toEqual({
      kind: 'refused',
      code: 'sync-feed-refused'
    })
    expect(run.account.feedList()).toEqual(before)
  })

  it('hands over the new feed’s id before it names the feed', async () => {
    const run = start()
    run.account.redirects.set(URL, 'https://moved.example.test/feed.xml')
    let known: string[] = []
    run.mock.before = ({ method }) => {
      if (method !== 'PUT') return
      known = [...run.followed]
      return { status: 502, body: 'Bad gateway' }
    }
    const change: RemoteEdit = {
      kind: 'subscribe',
      url: URL,
      title: 'Mine',
      folder: run.folder('Beta')
    }
    expect(await codeOf(run.edit(change))).toBe('sync-server')
    expect(known).toEqual([run.account.feedList().at(-1)!.remoteId])
  })

  it('says so when the new feed is gone before it could be named', async () => {
    const run = start()
    run.mock.before = ({ method }) => {
      if (method === 'PUT') run.account.removeFeed(run.account.feedList().at(-1)!.remoteId)
    }
    const folder = run.folder('Beta')
    expect(await run.edit({ kind: 'subscribe', url: URL, title: 'Mine', folder })).toEqual({
      kind: 'gone'
    })
  })

  // Miniflux stores the feed before its articles, and can fail at those.
  it('finds a feed that was stored although the answer was a 500', async () => {
    const run = start()
    run.mock.before = ({ method }) => {
      if (method !== 'POST') return
      run.account.addFeed({ feedUrl: URL, folderNames: ['Alpha'] })
      return { status: 500, body: '{"error_message":"no"}', type: 'application/json' }
    }
    const change: RemoteEdit = {
      kind: 'subscribe',
      url: URL,
      title: 'Mine',
      folder: run.folder('Beta')
    }
    const result = await run.edit(change)
    const added = run.account.feedList().at(-1)!
    expect(result).toEqual({ kind: 'done', remoteId: added.remoteId })
    expect(added).toMatchObject({ title: 'Mine', folderNames: ['Beta'] })
  })

  it.for([
    [{ status: 500, body: '<h1>Oops</h1>', type: 'text/html' }, 'sync-server'],
    [{ status: 502, body: 'Bad gateway' }, 'sync-server'],
    [{ status: 400, body: 'Bad request' }, 'http'],
    [{ status: 201, body: '{"id":1}', type: 'application/json' }, 'sync-bad-response']
  ] as const)(
    'takes $0.status with a body that isn’t Miniflux’s for no answer',
    async ([raw, code]) => {
      const run = start()
      run.mock.before = () => raw
      const change: RemoteEdit = { kind: 'subscribe', url: URL, folder: run.folder('Beta') }
      expect(await codeOf(run.edit(change))).toBe(code)
    }
  )
})

describe('miniflux: changing and unsubscribing from a feed', () => {
  it('sends the name and the folder in one request, and only what is wished', async () => {
    const run = start()
    const [remoteId] = run.feeds
    const folder = run.folder('Beta')
    await run.edit({ kind: 'edit-feed', remoteId, title: 'A', leaves: [] })
    await run.edit({ kind: 'edit-feed', remoteId, folder, leaves: [] })
    await run.edit({ kind: 'edit-feed', remoteId, title: 'B', folder, leaves: [] })
    expect(run.sent()).toEqual(Array(3).fill(`PUT /v1/feeds/${remoteId}`))
    expect(run.mock.requests.map((r) => r.body)).toEqual([
      '{"title":"A"}',
      `{"category_id":${folder.remote}}`,
      `{"title":"B","category_id":${folder.remote}}`
    ])
  })

  it('keeps ids above 2^53 exact', async () => {
    const run = start()
    const remoteId = '9223372036854775807'
    run.account.addFeed({ remoteId, folderNames: ['Alpha'] })
    const folder = { remote: '9223372036854775806', name: 'Big' }
    await run.edit({ kind: 'edit-feed', remoteId, folder, leaves: [] })
    expect(run.sent()[0]).toBe(`PUT /v1/feeds/${remoteId}`)
    expect(run.mock.requests[0].body).toBe('{"category_id":9223372036854775806}')
  })

  it('doesn’t call the folder gone when it is there', async () => {
    const run = start()
    const [remoteId] = run.feeds
    // Miniflux says `400` for a missing folder and also when its database fails to look for it.
    run.mock.before = ({ method }) =>
      method === 'PUT'
        ? { status: 400, body: '{"error_message":"no"}', type: 'application/json' }
        : undefined
    const change: RemoteEdit = {
      kind: 'edit-feed',
      remoteId,
      folder: run.folder('Beta'),
      leaves: []
    }
    expect(await codeOf(run.edit(change))).toBe('http')
  })

  // A proxy in front of the server answers like this while the server restarts.
  it('doesn’t take a proxy’s 404 for a feed or folder that is gone', async () => {
    const run = start()
    const [remoteId] = run.feeds
    const folder = run.folder('Alpha')
    run.mock.before = () => BAD_GATEWAY
    const changes: RemoteEdit[] = [
      { kind: 'unsubscribe', remoteId },
      { kind: 'edit-feed', remoteId, title: 'New', leaves: [] },
      { kind: 'rename-folder', folder, name: 'New' }
    ]
    for (const change of changes) expect(await codeOf(run.edit(change)), change.kind).toBe('http')
  })
})

describe('miniflux: a success that isn’t Miniflux’s own', () => {
  // A sign-in or maintenance page can come with status 200. Nothing was changed.
  it.for([
    ['a page', { status: 200, body: '<h1>Sign in</h1>', type: 'text/html' }],
    ['other JSON', { status: 200, body: '{"ok":true}', type: 'application/json' }]
  ] as const)('is no answer: %s', async ([, raw]) => {
    const run = start()
    const [remoteId] = run.feeds
    run.mock.before = ({ method }) => (method === 'GET' ? undefined : raw)
    const changes: RemoteEdit[] = [
      { kind: 'unsubscribe', remoteId },
      { kind: 'edit-feed', remoteId, title: 'New', leaves: [] },
      { kind: 'create-folder', name: 'New' },
      { kind: 'rename-folder', folder: run.folder('Alpha'), name: 'New' },
      { kind: 'delete-folder', folder: run.folder('Beta') },
      { kind: 'delete-folder', folder: run.folder('Alpha'), to: run.folder('Beta') }
    ]
    for (const change of changes)
      expect(await codeOf(run.edit(change)), change.kind).toBe('sync-bad-response')
  })
})

describe('miniflux: folder names', () => {
  it('are taken in any capitals, except by the folder itself', async () => {
    const run = start()
    const exists = { kind: 'refused', code: 'sync-folder-exists' }
    expect(await run.edit({ kind: 'create-folder', name: 'ALPHA' })).toEqual(exists)
    const folder = run.folder('Beta')
    expect(await run.edit({ kind: 'rename-folder', folder, name: 'alpha' })).toEqual(exists)
    expect(await run.edit({ kind: 'rename-folder', folder, name: 'BETA' })).toEqual({
      kind: 'done'
    })
    expect(run.account.folderList().map((f) => f.name)).toEqual(['All', 'Alpha', 'BETA'])
  })

  it('are refused as names when no other folder has them', async () => {
    const run = start()
    const refused = { kind: 'refused', code: 'sync-folder-name' }
    expect(await run.edit({ kind: 'create-folder', name: '' })).toEqual(refused)
    const folder = run.folder('Beta')
    expect(await run.edit({ kind: 'rename-folder', folder, name: '' })).toEqual(refused)
  })
})

describe('miniflux: deleting a folder', () => {
  const KEPT = { kind: 'refused', code: 'sync-folder-kept' }
  const remove = (run: Run, to?: RemoteFolder): RemoteEdit => ({
    kind: 'delete-folder',
    folder: run.folder('Alpha'),
    ...(to && { to })
  })

  it('moves its feeds, looks again, and only then deletes it', async () => {
    const run = start()
    const { remote } = run.folder('Alpha')
    expect(await run.edit(remove(run, run.folder('Beta')))).toEqual({ kind: 'done' })
    expect(run.feeds.map(run.folderOf)).toEqual(['Beta', 'Beta', 'Beta'])
    expect(run.sent().slice(-6)).toEqual([
      `GET /v1/categories/${remote}/feeds`,
      ...run.feeds.map((id) => `PUT /v1/feeds/${id}`),
      `GET /v1/categories/${remote}/feeds`,
      `DELETE /v1/categories/${remote}`
    ])
  })

  // Miniflux writes a feed back whole after fetching it, with the folder it had when it began.
  it('outwaits a refresh that began before the moves and puts a feed back', async () => {
    const run = start()
    const pauses: number[] = []
    run.pause = (ms) => {
      pauses.push(ms)
      expect(run.feeds.map(run.folderOf)).toEqual(['Beta', 'Beta', 'Beta'])
      run.account.setFeedFolders(run.feeds[2], ['Alpha'])
    }
    expect(await run.edit(remove(run, run.folder('Beta')))).toEqual({ ...KEPT, partly: true })
    expect(run.account.feedList()).toHaveLength(3)
    expect(pauses).toHaveLength(1)
    // Miniflux gives a fetch 20 seconds unless its owner says otherwise.
    expect(pauses[0]).toBeGreaterThan(20_000)
  })

  it('really waits, and stops at once when the sync is stopped', async () => {
    const run = start()
    const h = minifluxHarness(run.account)
    disposers.push(() => h.dispose?.())
    const sync = new AbortController()
    const provider = createMinifluxProvider()
    const ctx = h.context({ signal: sync.signal })
    const deleting = provider.edit!(
      { ...ctx, saveCheck: () => {}, saveFollowed: () => {} },
      { kind: 'delete-folder', folder: run.folder('Beta') }
    )
    const isDone = await Promise.race([deleting.then(() => true), sleep(100, false)])
    expect(isDone).toBe(false)
    sync.abort()
    await expect(deleting).rejects.toMatchObject({ name: 'AbortError' })
    expect(h.mock.requests.map((r) => r.method)).toEqual(['GET', 'GET'])
  })

  it('stops waiting, deleting nothing, when the sync is stopped', async () => {
    const run = start()
    run.pause = () => Promise.reject(new DOMException('Aborted', 'AbortError'))
    await expect(run.edit(remove(run, run.folder('Beta')))).rejects.toMatchObject({
      name: 'AbortError'
    })
    expect(run.mock.requests.some((r) => isDelete(r.method, r.path))).toBe(false)
  })

  // The reader may have moved its feeds out by hand a moment ago.
  it('outwaits such a refresh for a folder that is empty already', async () => {
    const run = start()
    const folder = run.folder('Beta')
    for (const remoteId of run.feeds)
      await run.edit({ kind: 'edit-feed', remoteId, folder, leaves: ['Alpha'] })
    run.pause = () => run.account.setFeedFolders(run.feeds[0], ['Alpha'])
    expect(await run.edit(remove(run, folder))).toEqual(KEPT)
    expect(run.account.feedList()).toHaveLength(3)
  })

  it('waits only for what is left of that time since the last move', async () => {
    let now = 1_000_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const run = start()
    const pauses: number[] = []
    run.pause = (ms) => void pauses.push(ms)
    const empty = (name: string): RemoteEdit => ({
      kind: 'delete-folder',
      folder: run.folder(name)
    })
    const [remoteId] = run.feeds
    now += 10_000
    await run.edit(empty('One'))
    now += 60_000
    await run.edit(empty('Two'))
    await run.edit({ kind: 'edit-feed', remoteId, folder: run.folder('Beta'), leaves: [] })
    now += 5_000
    await run.edit(empty('Three'))
    expect(pauses).toEqual([15_000, 20_000])
  })

  it('looks into an empty folder just before deleting it', async () => {
    const run = start()
    const folder = run.folder('Beta')
    expect(await run.edit({ kind: 'delete-folder', folder })).toEqual({ kind: 'done' })
    expect(run.sent().slice(-2)).toEqual([
      `GET /v1/categories/${folder.remote}/feeds`,
      `DELETE /v1/categories/${folder.remote}`
    ])
  })

  it('keeps it when a feed has appeared between the moves and the check', async () => {
    const run = start()
    let moves = 0
    let added = ''
    run.mock.before = ({ method, path }) => {
      if (method === 'PUT') moves++
      const isCheck = method === 'GET' && path.endsWith('/feeds') && moves === 3
      if (isCheck && !added) added = run.account.addFeed({ folderNames: ['Alpha'] }).remoteId
    }
    expect(await run.edit(remove(run, run.folder('Beta')))).toEqual({ ...KEPT, partly: true })
    expect(run.folderOf(added)).toBe('Alpha')
    expect(run.mock.requests.some((r) => isDelete(r.method, r.path))).toBe(false)
  })

  it('keeps it when another app puts a feed back during the moves', async () => {
    const run = start()
    let moves = 0
    run.mock.before = ({ method }) => {
      if (method === 'PUT' && ++moves === 3) run.account.setFeedFolders(run.feeds[0], ['Alpha'])
    }
    expect(await run.edit(remove(run, run.folder('Beta')))).toEqual({ ...KEPT, partly: true })
    expect(run.account.feedList()).toHaveLength(3)
  })

  it('keeps it when a feed has appeared in an empty folder', async () => {
    const run = start()
    const folder = run.folder('Beta')
    run.mock.before = ({ method, path }) => {
      if (method === 'GET' && path.endsWith('/feeds'))
        run.account.setFeedFolders(run.feeds[0], ['Beta'])
    }
    expect(await run.edit({ kind: 'delete-folder', folder })).toEqual(KEPT)
  })

  it('goes on when a feed was unsubscribed from meanwhile', async () => {
    const run = start()
    run.mock.before = ({ method }) => {
      if (method === 'PUT') run.account.removeFeed(run.feeds[1])
    }
    expect(await run.edit(remove(run, run.folder('Beta')))).toEqual({ kind: 'done' })
    expect(run.account.feedList().map((f) => f.folderNames)).toEqual([['Beta'], ['Beta']])
  })

  it('keeps it, moving nothing, when the feeds have no other folder to go to', async () => {
    const run = start()
    const beta = run.folder('Beta')
    run.account.removeFolder('Beta')
    for (const to of [beta, run.folder('Alpha'), { name: 'Unsent' }, undefined])
      expect(await run.edit(remove(run, to))).toEqual(KEPT)
    expect(run.feeds.map(run.folderOf)).toEqual(['Alpha', 'Alpha', 'Alpha'])
    expect(run.mock.requests.every((r) => r.method === 'GET')).toBe(true)
  })

  it('keeps it when the destination goes away during the moves', async () => {
    const run = start()
    let moves = 0
    run.mock.before = ({ method }) => {
      if (method !== 'PUT' || ++moves !== 2) return
      run.account.setFeedFolders(run.feeds[0], ['All'])
      run.account.removeFolder('Beta')
    }
    expect(await run.edit(remove(run, run.folder('Beta')))).toEqual({ ...KEPT, partly: true })
    expect(run.feeds.map(run.folderOf)).toEqual(['All', 'Alpha', 'Alpha'])
    // The rest would be refused as well, so they aren't tried.
    expect(moves).toBe(2)
  })

  it('stops at a move the server has trouble with, and finishes when it is sent again', async () => {
    const run = start()
    let moves = 0
    run.mock.before = ({ method }) =>
      method === 'PUT' && ++moves === 2 ? { status: 502, body: 'Bad gateway' } : undefined
    const change = remove(run, run.folder('Beta'))
    expect(await codeOf(run.edit(change))).toBe('sync-server')
    expect(run.feeds.map(run.folderOf)).toEqual(['Beta', 'Alpha', 'Alpha'])
    expect(await run.edit(change)).toEqual({ kind: 'done' })
    expect(run.feeds.map(run.folderOf)).toEqual(['Beta', 'Beta', 'Beta'])
  })

  it('deletes nothing when the folder’s feeds can’t be read', async () => {
    for (const body of ['null', '{}', '{"feeds":[]}', '""']) {
      const run = start()
      run.mock.before = ({ path }) =>
        path.endsWith('/feeds') ? { status: 200, body, type: 'application/json' } : undefined
      const folder = run.folder('Beta')
      expect(await codeOf(run.edit({ kind: 'delete-folder', folder })), body).toBe(
        'sync-bad-response'
      )
      expect(run.mock.requests.some((r) => isDelete(r.method, r.path))).toBe(false)
    }
  })

  it('keeps the account’s last folder', async () => {
    const run = start()
    for (const id of run.feeds) run.account.removeFeed(id)
    for (const name of ['All', 'Beta']) run.account.removeFolder(name)
    expect(await run.edit(remove(run))).toEqual(KEPT)
    expect(run.account.folderList().map((f) => f.name)).toEqual(['Alpha'])
  })
})

describe('miniflux: what the server writes', () => {
  // Its messages can name an address, and its feeds carry their own sign-in.
  it('is never in a result, an error or the log', async () => {
    const run = start()
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    )
    const [remoteId] = run.feeds
    const alpha = run.folder('Alpha')
    const gone = { remote: '999', name: 'Gone' }
    run.account.unreadable.add(URL)
    const changes: RemoteEdit[] = [
      { kind: 'subscribe', url: URL, folder: alpha },
      { kind: 'subscribe', url: run.account.feeds.get(remoteId)!.feedUrl, folder: gone },
      { kind: 'edit-feed', remoteId, title: '', leaves: [] },
      { kind: 'edit-feed', remoteId, title: 'Named', leaves: [] },
      { kind: 'edit-feed', remoteId, folder: gone, leaves: [] },
      { kind: 'unsubscribe', remoteId: '999' },
      { kind: 'create-folder', name: 'Alpha' },
      { kind: 'rename-folder', folder: alpha, name: 'Beta' },
      { kind: 'rename-folder', folder: gone, name: 'New' },
      { kind: 'delete-folder', folder: alpha, to: gone }
    ]
    const kept: unknown[] = [await run.structure()]
    for (const change of changes) {
      kept.push(
        await run.edit(change).catch((error: Error) => ({
          ...error,
          message: error.message,
          stack: error.stack,
          cause: error.cause
        }))
      )
    }
    const text = JSON.stringify([kept, logs.map((log) => log.mock.calls)])
    expect(text).not.toContain(MESSAGE_MARK)
    expect(text).not.toContain('SECRET')
  })
})
