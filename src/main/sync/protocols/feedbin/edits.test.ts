// @vitest-environment node
// What only Feedbin does when its feeds and folders are changed (SPEC-sync-manage-feeds). The
// shared contract, run in `feedbin.test.ts`, covers what every service does.
import { afterEach, describe, expect, it } from 'vitest'
import type {
  RemoteEdit,
  RemoteEditResult,
  RemoteFolder
} from '../../../../shared/sync/edits/types'
import { SUBSCRIBE_TIMEOUT_MS } from '../../../../shared/sync/types'
import { errorOf } from '../../providerContract'
import { ABOVE_SAFE_INTEGER, createMockAccount, type MockAccount } from '../../testing/mockAccount'
import type { EditContext, SyncProvider, SyncRequest } from '../types'
import { createFeedbinProvider } from './adapter'
import { feedbinHarness, type MockFeedbin, type RawAnswer } from './mockFeedbin'

const URL = 'https://followed.example.test/feed.xml'

const disposers: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
})

interface Run {
  account: MockAccount
  mock: MockFeedbin
  provider: SyncProvider
  context(): EditContext
  edit(change: RemoteEdit): Promise<RemoteEditResult>
  foldersOf(remoteId: string): string[] | undefined
  /** The requests so far, as `METHOD /v2/…`, with row ids left out. */
  sent(): string[]
  /** What the adapter asked of the transport, with its limits. */
  asked: SyncRequest[]
  /** What was asked and handed over, in order. */
  steps: string[]
}

/** An account with a feed in Alpha, one in Alpha and Beta, and one in no folder. */
function start(firstId?: bigint): Run & { a: string; both: string; none: string } {
  const account = createMockAccount({ firstId })
  const h = feedbinHarness(account)
  disposers.push(() => h.dispose?.())
  const [a, both, none] = [['Alpha'], ['Alpha', 'Beta'], []].map(
    (folderNames) => account.addFeed({ folderNames }).remoteId
  )
  const asked: SyncRequest[] = []
  const steps: string[] = []
  const context = (): EditContext => {
    const ctx = h.context()
    return {
      ...ctx,
      http: {
        request: (req) => {
          asked.push(req)
          steps.push(`${req.method} ${req.path}`)
          return ctx.http.request(req)
        }
      },
      saveCheck: () => {},
      saveFollowed: (remoteId) => steps.push(`followed ${remoteId}`)
    }
  }
  return {
    account,
    mock: h.mock,
    provider: h.provider,
    context,
    asked,
    steps,
    a,
    both,
    none,
    edit: (change) => h.provider.edit!(context(), change),
    foldersOf: (remoteId) => account.feeds.get(remoteId)?.folderNames,
    sent: () => h.mock.requests.map((r) => `${r.method} ${r.path.replace(/\/\d+\.json$/, '/id')}`)
  }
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

const named = (name: string): RemoteFolder => ({ remote: name, name })
type Move = Extract<RemoteEdit, { kind: 'edit-feed' }>
const move = (remoteId: string, folder: string | null, ...leaves: string[]): Move => ({
  kind: 'edit-feed',
  remoteId,
  folder: folder === null ? null : named(folder),
  leaves
})
const NOT_FOLLOWED = { kind: 'refused', code: 'sync-feed-refused' }
const BAD_NAME = { kind: 'refused', code: 'sync-folder-name' }
/** Names Feedbin would drop, cut in two or not store. */
const UNUSABLE = [' ', 'News, daily', 'x'.repeat(256)]

describe('feedbin: following a feed', () => {
  it('follows, hands over the id, then names it and puts it in its folder', async () => {
    const run = start()
    const result = await run.edit({
      kind: 'subscribe',
      url: URL,
      title: 'Mine',
      folder: named('Beta')
    })
    const added = run.account.feedList().find((f) => f.feedUrl === URL)!
    expect(result).toEqual({ kind: 'done', remoteId: added.remoteId })
    expect(added).toMatchObject({ title: 'Mine', folderNames: ['Beta'] })
    expect(run.steps.slice(0, 2)).toEqual([
      'POST /v2/subscriptions.json',
      `followed ${added.remoteId}`
    ])
    expect(run.sent().filter((s) => !s.startsWith('GET'))).toEqual([
      'POST /v2/subscriptions.json',
      'PATCH /v2/subscriptions/id',
      'POST /v2/taggings.json'
    ])
    // The answer has the new row's id, so the list of all the feeds isn't needed.
    expect(run.sent()).not.toContain('GET /v2/subscriptions.json')
  })

  it('gives only the follow itself longer to answer', async () => {
    const run = start()
    await run.edit({ kind: 'subscribe', url: URL, title: 'Mine', folder: named('Beta') })
    expect(run.asked.map((r) => r.timeoutMs)).toEqual([
      SUBSCRIBE_TIMEOUT_MS,
      ...run.asked.slice(1).map(() => undefined)
    ])
  })

  it('is done when the feed is followed already, in no folder or in the chosen one', async () => {
    const run = start()
    const { a, none } = run
    for (const remoteId of [a, none]) {
      const url = run.account.feeds.get(remoteId)!.feedUrl
      const change = { kind: 'subscribe', url, folder: named('Alpha') } as const
      expect(await run.edit(change)).toEqual({ kind: 'done', remoteId })
      expect(run.foldersOf(remoteId)).toEqual(['Alpha'])
    }
    expect(run.account.feedList()).toHaveLength(3)
  })

  // Another app follows it, in a folder the reader never agreed to take it out of (rule 25).
  it('leaves a feed another app filed elsewhere where it is, and says so', async () => {
    const run = start()
    // Read the folders first, so that what the adapter remembers is out of date.
    await run.edit(move(run.a, 'Alpha'))
    const { remoteId } = run.account.addFeed({ feedUrl: URL, folderNames: ['Gamma'] })
    for (const folder of [named('Beta'), null]) {
      expect(await run.edit({ kind: 'subscribe', url: URL, title: 'Mine', folder })).toEqual({
        kind: 'refused',
        code: 'sync-folders-changed',
        partly: true
      })
      expect(run.foldersOf(remoteId)).toEqual(['Gamma'])
    }
    // With no wish about the folder, there is nothing to ask.
    expect(await run.edit({ kind: 'subscribe', url: URL })).toEqual({ kind: 'done', remoteId })
  })

  it('is refused when the address leads to several feeds, or to none', async () => {
    const run = start()
    const before = structuredClone(run.account.feedList())
    run.mock.before = () => ({
      status: 300,
      body: JSON.stringify([
        { feed_url: `${URL}?1`, title: 'One' },
        { feed_url: `${URL}?2`, title: 'Two' }
      ])
    })
    expect(await run.edit({ kind: 'subscribe', url: URL })).toEqual(NOT_FOLLOWED)
    run.mock.before = null
    run.account.unreadable.add(URL)
    expect(await run.edit({ kind: 'subscribe', url: URL })).toEqual(NOT_FOLLOWED)
    expect(run.account.feedList()).toEqual(before)
  })

  it('isn’t refused by an error page that isn’t Feedbin’s', async () => {
    const run = start()
    for (const answer of [
      { status: 404, body: '<h1>Not found</h1>', type: 'text/html' },
      { status: 404 },
      { status: 404, body: '{"status":502}' }
    ] satisfies RawAnswer[]) {
      run.mock.before = () => answer
      expect(await codeOf(run.edit({ kind: 'subscribe', url: URL }))).toBe('http')
    }
  })

  it('isn’t started when the folder’s name can’t be used', async () => {
    const run = start()
    for (const name of UNUSABLE)
      expect(await run.edit({ kind: 'subscribe', url: URL, folder: { name } })).toEqual(BAD_NAME)
    expect(run.sent()).toEqual([])
  })
})

describe('feedbin: unsubscribing', () => {
  it('reads the ids once for 200 feeds', async () => {
    const run = start()
    const feeds = Array.from({ length: 200 }, () => run.account.addFeed().remoteId)
    for (const remoteId of feeds)
      expect(await run.edit({ kind: 'unsubscribe', remoteId })).toEqual({ kind: 'done' })
    expect(run.account.feedList()).toHaveLength(3)
    expect(run.sent().filter((s) => s.startsWith('GET'))).toEqual(['GET /v2/subscriptions.json'])
    expect(run.sent()).toHaveLength(201)
  })

  // Its documentation says 403 and its source 404 when the row isn't there.
  it.for([403, 404])(
    'looks the feed up again after a %i, and says when it is gone',
    async (status) => {
      const run = start()
      await run.edit({ kind: 'unsubscribe', remoteId: run.none })
      run.mock.before = ({ method }) => {
        if (method === 'DELETE') run.account.removeFeed(run.a)
        return method === 'DELETE' ? { status, body: '{}' } : undefined
      }
      expect(await run.edit({ kind: 'unsubscribe', remoteId: run.a })).toEqual({ kind: 'gone' })
    }
  )

  it('finds a feed that another app followed again, under its new row', async () => {
    const run = start()
    await run.edit({ kind: 'edit-feed', remoteId: run.a, title: 'First', leaves: [] })
    const { feedUrl } = run.account.feeds.get(run.a)!
    run.account.removeFeed(run.a)
    run.account.addFeed({ remoteId: run.a, feedUrl })
    const change: RemoteEdit = {
      kind: 'edit-feed',
      remoteId: run.a,
      title: 'Second',
      leaves: []
    }
    expect(await run.edit(change)).toEqual({ kind: 'done' })
    expect(run.account.feeds.get(run.a)?.title).toBe('Second')
  })

  it('forgets the feed’s folders, so that it can be followed again in another', async () => {
    const run = start()
    const { feedUrl: url } = run.account.feeds.get(run.a)!
    await run.edit(move(run.a, 'Alpha'))
    await run.edit({ kind: 'unsubscribe', remoteId: run.a })
    const { addFeed } = run.account
    run.account.addFeed = (feed) => addFeed({ ...feed, remoteId: run.a })
    const again = await run.edit({ kind: 'subscribe', url, folder: named('Beta') })
    expect(again).toEqual({ kind: 'done', remoteId: run.a })
    expect(run.foldersOf(run.a)).toEqual(['Beta'])
  })

  it('isn’t settled by a refusal of a feed that is still there', async () => {
    const run = start()
    run.mock.before = ({ method }) => (method === 'DELETE' ? { status: 404 } : undefined)
    expect(await codeOf(run.edit({ kind: 'unsubscribe', remoteId: run.a }))).toBe('http')
    expect(run.sent().filter((s) => s.startsWith('DELETE'))).toHaveLength(1)
  })

  // A suspended account gets 403 for everything.
  it('is a sign-in problem when the list is refused too', async () => {
    const run = start()
    await run.edit({ kind: 'edit-feed', remoteId: run.a, title: 'First', leaves: [] })
    run.mock.before = () => ({ status: 403, body: '{"status":403}' })
    expect(await codeOf(run.edit({ kind: 'unsubscribe', remoteId: run.a }))).toBe('sync-auth')
    expect(await codeOf(run.edit(move(run.a, 'Beta', 'Alpha')))).toBe('sync-auth')
    expect(await codeOf(run.edit(move(run.a, null, 'Alpha')))).toBe('sync-auth')
  })
})

describe('feedbin: renaming a feed', () => {
  // Feedbin makes the Pages feed itself. It answers 200 with the new title, and keeps the old one.
  it('is refused when Feedbin kept the title, and nothing else is changed', async () => {
    const run = start()
    run.mock.generated.add(run.a)
    const { title } = run.account.feeds.get(run.a)!
    expect(await run.edit({ ...move(run.a, 'Beta', 'Alpha'), title: 'Saved' })).toEqual({
      kind: 'refused',
      code: 'sync-not-applied'
    })
    expect(run.account.feeds.get(run.a)).toMatchObject({ title, folderNames: ['Alpha'] })
  })
})

describe('feedbin: moving a feed', () => {
  it('puts it in the new folder before taking it out of the others', async () => {
    const run = start()
    const seen: number[] = []
    run.mock.before = () => void seen.push(run.foldersOf(run.both)!.length)
    expect(await run.edit(move(run.both, 'Gamma', 'Alpha', 'Beta'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.both)).toEqual(['Gamma'])
    expect(Math.min(...seen)).toBeGreaterThan(0)
    expect(run.sent()).toEqual([
      'GET /v2/subscriptions.json',
      'GET /v2/taggings.json',
      'POST /v2/taggings.json',
      'DELETE /v2/taggings/id',
      'DELETE /v2/taggings/id'
    ])
  })

  it('reads the ids once for many moves, and follows its own', async () => {
    const run = start()
    for (const folder of ['One', 'Two', 'Three'])
      await run.edit(move(run.a, folder, 'Alpha', 'One', 'Two'))
    expect(run.foldersOf(run.a)).toEqual(['Three'])
    expect(run.sent().filter((s) => s.startsWith('GET'))).toHaveLength(2)
  })

  it('finishes a move that was stopped halfway', async () => {
    const run = start()
    run.mock.before = ({ method }) => (method === 'DELETE' ? { status: 500 } : undefined)
    const change = move(run.a, 'Gamma', 'Alpha')
    expect(await codeOf(run.edit(change))).toBe('sync-server')
    expect(run.foldersOf(run.a)).toEqual(['Alpha', 'Gamma'])
    run.mock.before = null
    const next = createFeedbinProvider()
    expect(await next.edit!(run.context(), change)).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.a)).toEqual(['Gamma'])
  })

  // Feedbin answers 403 here, which anywhere else means that the sign-in was refused.
  it('is done, and stays signed in, when another app took it out of a folder first', async () => {
    const run = start()
    run.mock.before = ({ method }) => {
      if (method === 'DELETE') run.account.setFeedFolders(run.a, ['Gamma'])
    }
    expect(await run.edit(move(run.a, 'Gamma', 'Alpha'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.a)).toEqual(['Gamma'])
  })

  it('stops at a folder another app put it in meanwhile', async () => {
    const run = start()
    run.mock.before = ({ method }) => {
      if (method === 'DELETE') run.account.setFeedFolders(run.a, ['Gamma', 'Daily'])
    }
    expect(await run.edit(move(run.a, 'Gamma', 'Alpha'))).toEqual({
      kind: 'refused',
      code: 'sync-folders-changed',
      partly: true
    })
    expect(run.foldersOf(run.a)).toEqual(['Gamma', 'Daily'])
  })

  it('takes it out of a folder it was put in again, where the reader agreed to that', async () => {
    const run = start()
    let deletes = 0
    run.mock.before = ({ method }) => {
      if (method !== 'DELETE' || ++deletes > 1) return
      run.account.setFeedFolders(run.a, ['Gamma'])
      void run.mock.taggings()
      run.account.setFeedFolders(run.a, ['Gamma', 'Alpha'])
    }
    expect(await run.edit(move(run.a, 'Gamma', 'Alpha'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.a)).toEqual(['Gamma'])
  })

  it('gives up on a folder it is refused for and still in', async () => {
    const run = start()
    run.mock.before = ({ method }) =>
      method === 'DELETE' ? { status: 403, body: '{}' } : undefined
    expect(await codeOf(run.edit(move(run.a, 'Gamma', 'Alpha')))).toBe('http')
    expect(run.sent().filter((s) => s.startsWith('DELETE'))).toHaveLength(1)
  })

  // One sync may send changes, read the list, and then send what the list has made possible.
  it('knows the feeds and folders of a list read since, without reading them again', async () => {
    const run = start()
    await run.edit(move(run.a, 'Gamma', 'Alpha'))
    const { remoteId } = run.account.addFeed({ feedUrl: URL, folderNames: ['Daily'] })
    expect(await run.provider.structure(run.context())).not.toBe('not-modified')
    const before = run.sent().length
    expect(await run.edit(move(remoteId, 'Gamma', 'Daily'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(remoteId)).toEqual(['Gamma'])
    expect(run.sent().slice(before)).toEqual(['POST /v2/taggings.json', 'DELETE /v2/taggings/id'])
  })

  it('says when the feed went while it was moved', async () => {
    const run = start()
    run.mock.before = ({ method }) => {
      if (method === 'POST') run.account.removeFeed(run.a)
    }
    expect(await run.edit(move(run.a, 'Gamma', 'Alpha'))).toEqual({ kind: 'gone' })
  })

  it('isn’t settled by a refusal of a folder for a feed that is still there', async () => {
    const run = start()
    run.mock.before = ({ method }) => (method === 'POST' ? { status: 403 } : undefined)
    expect(await codeOf(run.edit(move(run.a, 'Gamma', 'Alpha')))).toBe('http')
    expect(run.foldersOf(run.a)).toEqual(['Alpha'])
  })

  it('isn’t started when the folder’s name can’t be used', async () => {
    const run = start()
    for (const name of UNUSABLE)
      expect(await run.edit(move(run.a, name, 'Alpha'))).toEqual(BAD_NAME)
    expect(run.sent().filter((s) => !s.startsWith('GET'))).toEqual([])
  })

  it('writes ids above 2^53 digit for digit', async () => {
    const run = start(ABOVE_SAFE_INTEGER)
    expect(await run.edit(move(run.a, 'Gamma', 'Alpha'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.a)).toEqual(['Gamma'])
  })
})

// "News ," renamed on Feedbin is stored as "News ". Feedbin strips what is put in a folder, so a
// feed would go in a new folder "News" instead.
describe('feedbin: a folder whose name ends in a space', () => {
  it('takes no feeds, and no other folder is made', async () => {
    const run = start()
    run.account.setFeedFolders(run.none, ['News '])
    expect(await run.edit(move(run.a, 'News ', 'Alpha'))).toEqual(BAD_NAME)
    expect(await run.edit({ kind: 'subscribe', url: URL, folder: named('News ') })).toEqual(
      BAD_NAME
    )
    expect(run.foldersOf(run.a)).toEqual(['Alpha'])
    expect(run.sent().filter((s) => !s.startsWith('GET'))).toEqual([])
  })

  it('can still be left, renamed and deleted', async () => {
    const run = start()
    run.account.setFeedFolders(run.a, ['News '])
    run.account.setFeedFolders(run.none, ['Old '])
    expect(await run.edit(move(run.a, 'Beta', 'News '))).toEqual({ kind: 'done' })
    const change = { kind: 'rename-folder', folder: named('Old '), name: 'Old' } as const
    expect(await run.edit(change)).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.none)).toEqual(['Old'])
  })

  // Feedbin strips only what ASCII calls a space.
  it('isn’t one that ends in a space Feedbin keeps', async () => {
    const run = start()
    expect(await run.edit(move(run.a, 'News\u00a0', 'Alpha'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.a)).toEqual(['News\u00a0'])
  })
})

describe('feedbin: folders', () => {
  const rename = (from: string, name: string): RemoteEdit => ({
    kind: 'rename-folder',
    folder: named(from),
    name
  })

  // Feedbin would merge the two folders without a word, and nothing could part them again.
  it('looks right before a rename whether another app has taken the name', async () => {
    const run = start()
    await run.edit(move(run.a, 'Alpha'))
    run.account.setFeedFolders(run.none, ['Gamma'])
    for (const name of ['Gamma', 'gamma'])
      expect(await run.edit(rename('Alpha', name))).toEqual({
        kind: 'refused',
        code: 'sync-folder-exists'
      })
    expect(run.foldersOf(run.a)).toEqual(['Alpha'])
    expect(run.foldersOf(run.none)).toEqual(['Gamma'])
  })

  it('changes only the capitals of a name', async () => {
    const run = start()
    expect(await run.edit(rename('Alpha', 'ALPHA'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.both)).toEqual(['ALPHA', 'Beta'])
  })

  it('never sends a name Feedbin can’t use, and sees when it ignored one', async () => {
    const run = start()
    for (const name of UNUSABLE) expect(await run.edit(rename('Alpha', name))).toEqual(BAD_NAME)
    expect(run.sent()).toEqual([])
    const taggings = JSON.stringify([{ id: 1, feed_id: Number(run.a), name: 'Alpha' }])
    run.mock.before = ({ method }) =>
      method === 'POST' ? { status: 200, body: taggings } : undefined
    expect(await run.edit(rename('Alpha', 'Gamma'))).toEqual(BAD_NAME)
  })

  // Asked to change a folder it has never heard of, Feedbin crashes.
  it('that aren’t there are gone, without asking Feedbin to change them', async () => {
    const run = start()
    expect(await run.edit(rename('Nowhere', 'Gamma'))).toEqual({ kind: 'gone' })
    expect(await run.edit({ kind: 'delete-folder', folder: named('Nowhere') })).toEqual({
      kind: 'gone'
    })
    expect(run.sent().filter((s) => !s.startsWith('GET'))).toEqual([])
  })

  it('keep their feeds when they are deleted, and only the other folders', async () => {
    const run = start()
    expect(await run.edit({ kind: 'delete-folder', folder: named('Alpha') })).toEqual({
      kind: 'done'
    })
    expect([run.a, run.both, run.none].map(run.foldersOf)).toEqual([[], ['Beta'], []])
    // What the answers said is remembered: the feed in no folder needs nobody's leave to move.
    const reads = run.sent().filter((s) => s === 'GET /v2/taggings.json').length
    expect(await run.edit(move(run.a, 'Beta'))).toEqual({ kind: 'done' })
    expect(run.sent().filter((s) => s === 'GET /v2/taggings.json')).toHaveLength(reads)
  })

  it('are known by their new name after a rename', async () => {
    const run = start()
    await run.edit(rename('Alpha', 'Gamma'))
    expect(await run.edit(move(run.a, 'Beta'))).toMatchObject({ code: 'sync-folders-changed' })
    expect(await run.edit(move(run.a, 'Beta', 'Gamma'))).toEqual({ kind: 'done' })
    expect(run.foldersOf(run.a)).toEqual(['Beta'])
  })
})

// A sign-in or maintenance page can come with status 200.
describe('feedbin: a success Feedbin wouldn’t send', () => {
  const PAGE: RawAnswer = { status: 200, body: '<p>Back soon</p>', type: 'text/html' }

  it.for<[string, (run: ReturnType<typeof start>) => RemoteEdit]>([
    ['POST /v2/subscriptions.json', () => ({ kind: 'subscribe', url: URL })],
    ['PATCH /v2/subscriptions/id', ({ a }) => ({ ...move(a, 'Beta', 'Alpha'), title: 'New' })],
    ['DELETE /v2/subscriptions/id', ({ a }) => ({ kind: 'unsubscribe', remoteId: a })],
    ['POST /v2/taggings.json', ({ a }) => move(a, 'Beta', 'Alpha')],
    ['DELETE /v2/taggings/id', ({ a }) => move(a, 'Beta', 'Alpha')],
    ['POST /v2/tags.json', () => ({ kind: 'rename-folder', folder: named('Alpha'), name: 'New' })],
    ['DELETE /v2/tags.json', () => ({ kind: 'delete-folder', folder: named('Alpha') })]
  ])('isn’t taken for one: %s', async ([request, change]) => {
    const run = start()
    run.mock.before = () => (run.sent().at(-1) === request ? PAGE : undefined)
    expect(await codeOf(run.edit(change(run)))).toBe('sync-bad-response')
  })

  it('isn’t taken for one when it is about another feed', async () => {
    const run = start()
    const other = Number(run.none)
    const tagging = JSON.stringify({ id: 1, feed_id: other, name: 'Beta' })
    run.mock.before = ({ method }) =>
      method === 'POST' ? { status: 201, body: tagging } : undefined
    expect(await codeOf(run.edit(move(run.a, 'Beta', 'Alpha')))).toBe('sync-bad-response')
    expect(run.foldersOf(run.a)).toEqual(['Alpha'])
  })
})

describe('feedbin: a feed’s own articles', () => {
  async function read(run: Run, remoteId: string, from = new Date(0)): Promise<string[][]> {
    const pages: string[][] = []
    for await (const page of run.provider.feedEntries!(run.context(), remoteId, from))
      pages.push(page.map((e) => e.remoteId))
    return pages
  }

  it('are read page by page from the given day, and no other feed’s', async () => {
    const run = start()
    run.account.addEntries(run.none, 3)
    const added = run.account.addEntries(run.a, 250)
    const from = new Date(added[10].createdAt)
    const pages = await read(run, run.a, from)
    expect(pages.map((p) => p.length)).toEqual([100, 100, 39])
    const wanted = added.slice(11).map((e) => e.remoteId)
    expect(pages.flat().sort()).toEqual(wanted.sort())
    expect(run.mock.requests.at(-1)?.query).toEqual({
      since: from.toISOString().replace('Z', '000Z'),
      per_page: '100',
      include_enclosure: 'true',
      page: '3'
    })
  })

  it('end on a page past the last one', async () => {
    const run = start()
    run.account.addEntries(run.a, 100)
    expect((await read(run, run.a)).flat()).toHaveLength(100)
  })

  it('are none when Feedbin no longer has the feed', async () => {
    const run = start()
    expect((await read(run, '999')).flat()).toEqual([])
  })

  // Feedbin says the same about a feed that isn't followed and to a suspended account. The need to
  // read them has to stay for the second; for the first, the next list ends it.
  it('aren’t none because of a 403, which leaves the account signed in', async () => {
    const run = start()
    run.mock.before = () => ({ status: 403, body: '{"status":403,"errors":[]}' })
    expect(await codeOf(read(run, run.a))).toBe('http')
  })

  // The need to read them is forgotten once they were read, so a page of a proxy mustn't count.
  it('aren’t none because of an error page that isn’t Feedbin’s', async () => {
    const run = start()
    run.mock.before = () => ({ status: 404, body: '<h1>Not found</h1>', type: 'text/html' })
    expect(await codeOf(read(run, run.a))).toBe('http')
  })
})

describe('feedbin: starting an unfinished listing again', () => {
  it('starts at its first page, from the same moment, and leaves a finished one alone', async () => {
    const run = start()
    run.account.addEntries(run.a, 150)
    const from = new Date('2026-10-01T00:00:00.000Z')
    let unfinished = ''
    for await (const page of run.provider.entries(run.context(), null, from)) {
      unfinished = page.cursor
      break
    }
    const restarted = run.provider.restartCursor!(unfinished)
    const ids: string[] = []
    let finished = ''
    for await (const page of run.provider.entries(run.context(), restarted, new Date())) {
      ids.push(...page.entries.map((e) => e.remoteId))
      finished = page.cursor
    }
    expect(new Set(ids).size).toBe(150)
    expect(run.provider.restartCursor!(finished)).toBe(finished)
  })

  // `entries` says what is wrong with it; saving the list mustn't fail over it.
  it('hands back a cursor it can’t read', () => {
    const { provider } = start()
    expect(provider.restartCursor!('page:nonsense')).toBe('page:nonsense')
  })
})
