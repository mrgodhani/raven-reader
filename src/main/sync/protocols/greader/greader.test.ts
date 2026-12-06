// @vitest-environment node
// The Google Reader API adapter: the shared provider contract over the mock FreshRSS server, then
// what the contract can't see.
import { runProviderContract } from '../../providerContract'
import { greaderHarness } from './mockGreader'

runProviderContract('greader', (account) => greaderHarness(account))

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RemoteEntry } from '../../../../shared/sync/types'
import { errorOf } from '../../providerContract'
import { createMockAccount, populateMockAccount, type MockAccount } from '../../testing/mockAccount'
import { PROTOCOLS } from '../index'
import type { SyncContext, SyncProvider } from '../types'
import { itemIdOf, longItemId, parseItemRefs, parseItems, parseSubscriptions } from './map'
import { MOCK_PASSWORD, type RecordedRequest } from './mockGreader'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, '__fixtures__', `${name}.json`), 'utf8'))

const EPOCH = new Date(0)
const disposers: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
})

function harness(
  account: MockAccount,
  options: Parameters<typeof greaderHarness>[1] = {}
): ReturnType<typeof greaderHarness> {
  const h = greaderHarness(account, { pageSize: 10, ...options })
  disposers.push(async () => h.dispose?.())
  return h
}

async function drain(
  provider: SyncProvider,
  ctx: SyncContext,
  cursor: string | null,
  from = EPOCH,
  maxPages = Infinity
): Promise<{ pages: RemoteEntry[][]; ids: string[]; cursor: string | null }> {
  const pages: RemoteEntry[][] = []
  let last = cursor
  for await (const page of provider.entries(ctx, cursor, from)) {
    pages.push(page.entries)
    last = page.cursor
    if (pages.length >= maxPages) break
  }
  return { pages, ids: pages.flat().map((e) => e.remoteId), cursor: last }
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (thrown) {
    return thrown
  }
  throw new Error('expected the call to fail')
}

function thrownBy(fn: () => unknown): unknown {
  try {
    fn()
  } catch (thrown) {
    return thrown
  }
  throw new Error('expected a throw')
}

const sorted = (list: Iterable<string>): string[] => [...list].sort()
const callsOf = (requests: RecordedRequest[]): string[] =>
  requests.map((r) => `${r.method} ${r.path}`)

/** 3 feeds × 10 entries, one an hour. */
function seeded(): MockAccount {
  const account = createMockAccount({ stepMs: 3_600_000 })
  return populateMockAccount(account, { feeds: 3, entriesPerFeed: 10, seed: 11 })
}

describe('greader: registration and capabilities (spec 16)', () => {
  it('is registered under its protocol id with snapshot capabilities', () => {
    const provider = PROTOCOLS.greader()
    expect(provider.protocol).toBe('greader')
    expect(provider.capabilities).toEqual({
      stateMode: 'snapshot',
      multiFolder: true,
      icons: true,
      structureWrite: [],
      maxPushBatch: 250,
      maxFetchByIds: 250
    })
  })
})

describe('greader: FreshRSS shapes (fixtures, spec 18–24)', () => {
  it('reads subscriptions: label categories are folders, only absolute icons, empty titles fall back', () => {
    expect(parseSubscriptions(fixture('subscription-list'))).toEqual([
      {
        remoteId: 'feed/52',
        title: 'Example Org',
        feedUrl: 'https://example.org/feed.xml',
        siteUrl: 'https://example.org/',
        folderNames: ['Tech'],
        iconUrl: 'https://fresh.example.com/f.php?7b2a1c3d'
      },
      {
        remoteId: 'feed/7',
        title: 'https://podcast.example.net/rss',
        feedUrl: 'https://podcast.example.net/rss',
        siteUrl: '',
        folderNames: []
      },
      {
        remoteId: 'feed/9',
        title: 'Two labels',
        feedUrl: 'https://two.example.com/atom',
        siteUrl: 'https://two.example.com/',
        folderNames: ['News', '日本語']
      }
    ])
  })

  it('reads items: long hex ids to decimal, summary.content, seconds to UTC, the audio enclosure', () => {
    const { items, continuation } = parseItems(fixture('stream-contents'))
    expect(continuation).toBe('1764979260000000')
    expect(items.map((i) => i.crawlMs)).toEqual([1764979200123, 1764979260000])
    expect(items.map((i) => i.entry)).toEqual([
      {
        remoteId: '1764979200123456',
        remoteFeedId: 'feed/52',
        title: 'Hello from FreshRSS',
        url: 'https://example.org/hello',
        contentHtml: '<p>Body</p>',
        summary: null,
        author: 'Ada',
        publishedAt: '2025-12-05T23:00:00.000Z'
      },
      {
        remoteId: '18446744073709551615',
        remoteFeedId: 'feed/7',
        title: null,
        url: 'https://podcast.example.net/ep/1',
        contentHtml: null,
        summary: null,
        author: null,
        // No published date: the crawl time stands in.
        publishedAt: '2025-12-06T00:01:00.000Z',
        enclosure: { url: 'https://podcast.example.net/ep/1.mp3', type: 'audio/mpeg' }
      }
    ])
  })

  it('reads the decimal id lists, at 64 bits', () => {
    expect(parseItemRefs(fixture('items-ids'))).toEqual({
      ids: ['1764979200123456', '18446744073709551615'],
      continuation: '18446744073709551615'
    })
  })

  it('converts ids both ways and refuses any other shape', () => {
    expect(itemIdOf('tag:google.com,2005:reader/item/0000000000000001')).toBe('1')
    expect(longItemId('18446744073709551615')).toBe(
      'tag:google.com,2005:reader/item/ffffffffffffffff'
    )
    expect(itemIdOf(longItemId('9007199254740993'))).toBe('9007199254740993')
    for (const bad of [
      'tag:google.com,2005:reader/item/FFFFFFFFFFFFFFFF',
      'tag:google.com,2005:reader/item/123',
      '18446744073709551616',
      '-1',
      '01',
      42
    ]) {
      expect(errorOf(thrownBy(() => itemIdOf(bad))).code).toBe('sync-bad-response')
    }
  })

  it('refuses bodies of the wrong shape', () => {
    for (const body of [[], {}, { items: {} }, { items: [{ id: 'x' }] }, '<html>']) {
      expect(errorOf(thrownBy(() => parseItems(body))).code).toBe('sync-bad-response')
    }
    for (const body of [{}, { itemRefs: [{ id: 1 }] }, { itemRefs: [{ id: 'a' }] }]) {
      expect(errorOf(thrownBy(() => parseItemRefs(body))).code).toBe('sync-bad-response')
    }
    for (const body of [{}, { subscriptions: [{ id: 'feed/1' }] }]) {
      expect(errorOf(thrownBy(() => parseSubscriptions(body))).code).toBe('sync-bad-response')
    }
  })
})

describe('greader: sign-in and verify (spec 14, 17)', () => {
  it('signs in with ClientLogin, then reads the user, with the GoogleLogin header', async () => {
    const h = harness(seeded())
    await h.provider.verify(h.context())
    const [login, info] = h.mock.requests
    expect(callsOf(h.mock.requests)).toEqual([
      'POST /accounts/ClientLogin',
      'GET /reader/api/0/user-info'
    ])
    expect(login.form.get('Email')).toBe('reader')
    expect(login.form.get('Passwd')).toBe(MOCK_PASSWORD)
    expect(info.headers.authorization).toBe(`GoogleLogin auth=${h.mock.sessions[0]}`)
    // The password goes in the sign-in form and nowhere else.
    for (const r of h.mock.requests.slice(1)) {
      expect(JSON.stringify({ ...r, query: String(r.query), form: String(r.form) })).not.toContain(
        MOCK_PASSWORD
      )
    }
  })

  it('a wrong password is sync-auth', async () => {
    const h = harness(seeded(), { password: 'wrong' })
    expect(errorOf(await rejection(h.provider.verify(h.context()))).code).toBe('sync-auth')
  })

  it('an address that isn’t the API is sync-not-found', async () => {
    const h = harness(seeded())
    h.mock.agent
      .get('https://elsewhere.example.test')
      .intercept({ path: () => true, method: () => true })
      .reply(200, '<!doctype html><title>Log in</title>', {
        headers: { 'content-type': 'text/html' }
      })
      .persist()
    const { createSyncTransport } = await import('../../transport')
    const { clientLoginAuth } = await import('../../auth/clientLogin')
    for (const origin of ['https://elsewhere.example.test/api/greader.php']) {
      const signal = new AbortController().signal
      const http = createSyncTransport({
        origin,
        auth: (send) => clientLoginAuth('reader', MOCK_PASSWORD, send),
        dispatcher: h.mock.agent,
        signal
      })
      const thrown = await rejection(h.provider.verify({ http, signal, validators: {} }))
      expect(errorOf(thrown).code).toBe('sync-not-found')
    }
  })
})

describe('greader: the write token (spec 14, 22)', () => {
  it('fetches T only for a write, once a session, and sends it in the edit-tag form', async () => {
    const account = seeded()
    const h = harness(account)
    const ctx = h.context()
    await h.provider.structure(ctx)
    await drain(h.provider, ctx, null)
    await h.provider.state(ctx, null)
    expect(callsOf(h.mock.requests)).not.toContain('GET /reader/api/0/token')
    const [a, b, c] = account.entryList().map((e) => e.remoteId)
    await h.provider.push(ctx, [
      { remoteId: a, field: 'read', value: true },
      { remoteId: b, field: 'read', value: true },
      { remoteId: c, field: 'starred', value: false }
    ])
    await h.provider.push(ctx, [{ remoteId: a, field: 'read', value: false }])
    const tokenCalls = h.mock.requests.filter((r) => r.path === '/reader/api/0/token')
    expect(tokenCalls).toHaveLength(1)
    const writes = h.mock.requests.filter((r) => r.path === '/reader/api/0/edit-tag')
    expect(writes.map((w) => [w.form.getAll('i'), w.form.get('a'), w.form.get('r')])).toEqual([
      [[a, b], 'user/-/state/com.google/read', null],
      [[c], null, 'user/-/state/com.google/starred'],
      [[a], null, 'user/-/state/com.google/read']
    ])
    for (const w of writes) expect(w.form.getAll('T')).toEqual([h.mock.tokens[0]])
    for (const r of h.mock.requests.filter((r) => r.path !== '/reader/api/0/edit-tag')) {
      expect(r.form.has('T')).toBe(false)
    }
  })

  it('an expired session is renewed once: a new sign-in, a new T, and the write goes through', async () => {
    const account = seeded()
    const h = harness(account)
    const ctx = h.context()
    const [a, b] = account.entryList().map((e) => e.remoteId)
    await h.provider.push(ctx, [{ remoteId: a, field: 'starred', value: true }])
    h.mock.expireSessions()
    expect(await h.provider.push(ctx, [{ remoteId: b, field: 'starred', value: true }])).toEqual({
      accepted: [b],
      gone: []
    })
    expect(account.isStarred(b)).toBe(true)
    expect(h.mock.sessions).toHaveLength(2)
    expect(h.mock.tokens).toHaveLength(2)
    const writes = h.mock.requests.filter((r) => r.path === '/reader/api/0/edit-tag')
    expect(writes.map((w) => w.form.get('T'))).toEqual([
      h.mock.tokens[0],
      h.mock.tokens[0],
      h.mock.tokens[1]
    ])
  })

  it('a write that doesn’t answer OK is not the API', async () => {
    const account = seeded()
    const h = harness(account)
    h.inject({ kind: 'malformed' })
    const [a] = account.entryList().map((e) => e.remoteId)
    const thrown = await rejection(
      h.provider.push(h.context(), [{ remoteId: a, field: 'read', value: true }])
    )
    expect(errorOf(thrown).code).toBe('sync-bad-response')
  })
})

describe('greader: entries (spec 19)', () => {
  it('pages by continuation, oldest first, with ot from `from`', async () => {
    const account = seeded()
    const h = harness(account)
    const list = account.entryList()
    const from = new Date(Date.parse(list[10].createdAt) - 500)
    const run = await drain(h.provider, h.context(), null, from)
    expect(run.ids).toEqual(list.slice(10).map((e) => e.remoteId))
    const pages = h.mock.requests.filter((r) => r.path.includes('/stream/contents/'))
    expect(pages.map((p) => [p.query.get('r'), p.query.get('n'), p.query.get('ot')])).toEqual(
      pages.map(() => ['o', '10', String(Math.floor(from.getTime() / 1000))])
    )
    expect(pages.map((p) => p.query.get('c'))).toEqual([null, list[19].remoteId])
  })

  it('drops items crawled before ot that FreshRSS sends because they were read or starred lately', async () => {
    const account = seeded()
    const h = harness(account)
    const ctx = h.context()
    const first = await drain(h.provider, ctx, null)
    const old = account
      .entryList()
      .slice(0, 5)
      .map((e) => e.remoteId)
    account.markRead(old)
    account.star(old)
    const fresh = account.addEntries(account.feedList()[0].remoteId, 2).map((e) => e.remoteId)
    const next = await drain(h.provider, ctx, first.cursor)
    expect(next.ids).toEqual(fresh)
    // The server did send them: the adapter dropped them.
    const lastPage = h.mock.requests.filter((r) => r.path.includes('/stream/contents/')).at(-1)!
    expect(lastPage.query.get('ot')).not.toBe('0')
  })

  it('on a first run, drops old items FreshRSS sends only because they were read or starred lately', async () => {
    const account = seeded()
    const h = harness(account)
    const list = account.entryList()
    const from = new Date(Date.parse(list[10].createdAt) - 500)
    // Old entries touched since they arrived: FreshRSS matches `ot` against their modified date.
    const touched = list.slice(0, 4).map((e) => e.remoteId)
    account.markRead(touched.slice(0, 2))
    account.star(touched.slice(2))
    const run = await drain(h.provider, h.context(), null, from)
    expect(run.ids).toEqual(list.slice(10).map((e) => e.remoteId))
  })

  it('a finished cursor drops what its boundary second repeats, even items crawled together', async () => {
    // Two entries in the same millisecond, as a feed refresh can store them.
    const account = createMockAccount({ stepMs: 0.25 })
    const feed = account.addFeed({ title: 'Burst' })
    account.addEntries(feed.remoteId, 4)
    const h = harness(account)
    const ctx = h.context()
    const run = await drain(h.provider, ctx, null)
    expect(run.ids).toHaveLength(4)
    const again = await drain(h.provider, ctx, run.cursor)
    expect(again.ids).toEqual([])
    const more = account.addEntries(feed.remoteId, 1).map((e) => e.remoteId)
    expect((await drain(h.provider, ctx, run.cursor)).ids).toEqual(more)
  })

  it('refuses a cursor it didn’t make, before any request', async () => {
    const h = harness(seeded())
    const ctx = h.context()
    for (const cursor of [
      '',
      'not base64!',
      Buffer.from('{"ot":-1,"c":null,"seen":null,"newest":null}').toString('base64url'),
      Buffer.from('[1]').toString('base64url')
    ]) {
      const thrown = await rejection(drain(h.provider, ctx, cursor))
      expect(errorOf(thrown).code).toBe('sync-bad-response')
    }
    expect(h.mock.requests).toEqual([])
  })
})

describe('greader: state and fetch by id (spec 20–21)', () => {
  it('reads the unread and starred id lists, paging by continuation', async () => {
    const account = seeded()
    const h = harness(account, { idsPageSize: 4 })
    const state = await h.provider.state(h.context(), null)
    if (state.kind !== 'snapshot') throw new Error('expected a snapshot')
    expect(sorted(state.unread)).toEqual(sorted([...account.unread]))
    expect(sorted(state.starred)).toEqual(sorted([...account.starred]))
    const lists = h.mock.requests.filter((r) => r.path === '/reader/api/0/stream/items/ids')
    expect(lists.length).toBeGreaterThan(2)
    expect(lists[0].query.get('s')).toBe('user/-/state/com.google/reading-list')
    expect(lists[0].query.get('xt')).toBe('user/-/state/com.google/read')
    expect(lists.at(-1)!.query.get('s')).toBe('user/-/state/com.google/starred')
  })

  it('fetches entries by decimal id, leaving out the ones the service no longer has', async () => {
    const account = seeded()
    const h = harness(account)
    const [a, b] = account.entryList().map((e) => e.remoteId)
    account.removeEntries([b])
    const got = await h.provider.entriesByIds(h.context(), [a, b, 'not-an-id'])
    expect(got.map((e) => e.remoteId)).toEqual([a])
    const fetch = h.mock.requests.find((r) => r.path === '/reader/api/0/stream/items/contents')!
    expect(fetch.method).toBe('POST')
    expect(fetch.form.getAll('i')).toEqual([a, b])
  })
})

describe('greader: the request budget (spec 25)', () => {
  it('a sync with nothing new costs five requests, sign-in included, and no write token', async () => {
    const account = seeded()
    const h = harness(account)
    const setup = h.context()
    const first = await drain(h.provider, setup, null)
    // A later sync, on a new session as after a restart.
    const before = h.mock.requests.length
    const ctx = h.context()
    await h.provider.structure(ctx)
    const next = await drain(h.provider, ctx, first.cursor)
    await h.provider.state(ctx, null)
    expect(next.ids).toEqual([])
    expect(callsOf(h.mock.requests.slice(before))).toEqual([
      'POST /accounts/ClientLogin',
      'GET /reader/api/0/subscription/list',
      'GET /reader/api/0/stream/contents/user/-/state/com.google/reading-list',
      'GET /reader/api/0/stream/items/ids',
      'GET /reader/api/0/stream/items/ids'
    ])
  })
})
