// @vitest-environment node
// The Miniflux adapter: the shared provider contract over the mock Miniflux server, then what the
// contract can't see: the first run's phases, the delta paging, the write bodies, the request
// budget and the documented response shapes from fixtures.
import { runProviderContract } from '../../providerContract'
import { minifluxHarness } from './mockMiniflux'

runProviderContract('miniflux', (account) => minifluxHarness(account))

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MockAgent } from 'undici'
import { afterEach, describe, expect, it } from 'vitest'
import type { RemoteEntry } from '../../../../shared/sync/types'
import { tokenHeaderAuth } from '../../auth/tokenHeader'
import { errorOf } from '../../providerContract'
import { createMockAccount, populateMockAccount, type MockAccount } from '../../testing/mockAccount'
import { createSyncTransport } from '../../transport'
import { PROTOCOLS } from '../index'
import type { SyncContext, SyncProvider } from '../types'
import { createMinifluxProvider } from './adapter'
import { parseCategories, parseEntryPage, parseFeeds, parseMe, structureOf } from './map'
import {
  CLOCK_START,
  CLOCK_STEP_SEC,
  MINIFLUX_HOST,
  MINIFLUX_SERVER,
  MOCK_TOKEN
} from './mockMiniflux'

// Big ids stay digits, as the transport's lossless parser leaves them (Node passes the source text
// to a reviver; TypeScript's lib doesn't declare that third argument yet).
const keepBigIds = (_key: string, value: unknown, context?: { source?: string }): unknown =>
  typeof value === 'number' && !Number.isSafeInteger(value) && /^\d+$/.test(context?.source ?? '')
    ? context!.source
    : value
const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(join(__dirname, '__fixtures__', `${name}.json`), 'utf8'),
    keepBigIds as (key: string, value: unknown) => unknown
  )

const EPOCH = new Date(0)
const disposers: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
})

function harness(account: MockAccount, pageSize = 10): ReturnType<typeof minifluxHarness> {
  const h = minifluxHarness(account, { pageSize })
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

const sorted = (list: Iterable<string>): string[] => [...list].sort()

/** 4 feeds × 12 entries, one an hour; a `from` halfway. */
function seeded(): { account: MockAccount; from: Date } {
  const account = createMockAccount({ stepMs: 3_600_000 })
  populateMockAccount(account, { feeds: 4, entriesPerFeed: 12, seed: 5, multiFolder: false })
  const list = account.entryList()
  const k = Math.floor(list.length / 2)
  return { account, from: new Date(Date.parse(list[k].createdAt) - 1) }
}

/** What a first run must bring: unread, starred, and everything created since `from`. */
function expectedFirst(account: MockAccount, from: Date): string[] {
  return sorted(
    account
      .entryList()
      .filter(
        (e) =>
          !account.isRead(e.remoteId) ||
          account.isStarred(e.remoteId) ||
          Date.parse(e.createdAt) >= from.getTime()
      )
      .map((e) => e.remoteId)
  )
}

describe('miniflux: registration and capabilities (spec 5–6)', () => {
  it('is registered under its protocol id with delta capabilities', () => {
    const provider = PROTOCOLS.miniflux()
    expect(provider.protocol).toBe('miniflux')
    expect(provider.capabilities).toEqual({
      stateMode: 'delta',
      multiFolder: false,
      icons: false,
      maxPushBatch: 1000,
      maxFetchByIds: 0
    })
  })
})

describe('miniflux: documented shapes (fixtures)', () => {
  it('reads /v1/me, and calls anything else a server that isn’t Miniflux', () => {
    expect(parseMe(fixture('me'))).toEqual({ id: '1' })
    for (const body of ['<html>login</html>', [], {}, { id: 1 }, null]) {
      expect(errorOf(rejectionSync(() => parseMe(body))).code).toBe('sync-not-found')
    }
  })

  it('reads feeds: the category is the folder, big ids stay exact, empty titles fall back', () => {
    expect(parseFeeds(fixture('feeds'))).toEqual([
      {
        remoteId: '42',
        title: 'Example Org',
        feedUrl: 'https://example.org/feed.xml',
        siteUrl: 'https://example.org/',
        category: { id: '3', title: 'Tech' }
      },
      {
        remoteId: '9223372036854775807',
        title: 'https://podcast.example.net/rss',
        feedUrl: 'https://podcast.example.net/rss',
        siteUrl: '',
        category: { id: '1', title: 'All' }
      }
    ])
  })

  it('puts each feed in its category as the list of categories names it', () => {
    const categories = parseCategories(fixture('categories'))
    expect(categories).toEqual([
      { id: '1', title: 'All' },
      { id: '9', title: 'Empty' },
      { id: '3', title: 'Tech' }
    ])
    const { feeds, folders } = structureOf(parseFeeds(fixture('feeds')), categories)
    expect(feeds.map((f) => [f.remoteId, f.folderNames])).toEqual([
      ['42', ['Tech']],
      ['9223372036854775807', ['All']]
    ])
    expect(Object.keys(feeds[0]).sort()).toEqual(
      ['feedUrl', 'folderNames', 'remoteId', 'siteUrl', 'title'].sort()
    )
    expect(folders).toEqual([
      { remoteId: '1', name: 'All' },
      { remoteId: '9', name: 'Empty' },
      { remoteId: '3', name: 'Tech' }
    ])
  })

  it('reads entries: mixed offsets to UTC, empty text to null, audio enclosure, removed is read', () => {
    const [a, b, c] = parseEntryPage(fixture('entries'))
    expect(a.entry).toEqual({
      remoteId: '888',
      remoteFeedId: '42',
      title: 'Miniflux 2.2 released',
      url: 'https://example.org/posts/miniflux-2-2',
      contentHtml: '<p>Release notes.</p>',
      summary: null,
      author: 'Frédéric',
      publishedAt: '2026-11-30T19:02:11.000Z',
      state: { read: false, starred: true }
    })
    expect(b.entry).toMatchObject({
      remoteId: '9223372036854775806',
      remoteFeedId: '9223372036854775807',
      title: null,
      contentHtml: null,
      author: null,
      publishedAt: '2026-11-29T14:30:00.500Z',
      enclosure: { url: 'https://podcast.example.net/ep/12.mp3', type: 'audio/mpeg' },
      state: { read: true, starred: false }
    })
    expect(b.changedSec).toBe(Math.floor(Date.parse('2026-12-01T13:00:01Z') / 1000))
    // Go's zero time means no date: the creation time stands in.
    expect(c.entry.publishedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(c.read).toBe(true)
  })

  it('refuses a page without `total` and `entries`, or an entry of the wrong shape', () => {
    const bad = [
      [],
      { entries: [] },
      { total: 1, entries: [{ id: 1 }] },
      {
        total: 1,
        entries: [{ ...(fixture('entries') as { entries: object[] }).entries[0], status: 'gone' }]
      }
    ]
    for (const body of bad) {
      expect(errorOf(rejectionSync(() => parseEntryPage(body))).code).toBe('sync-bad-response')
    }
  })
})

function rejectionSync(fn: () => unknown): unknown {
  try {
    fn()
  } catch (thrown) {
    return thrown
  }
  throw new Error('expected a throw')
}

describe('miniflux: verify (spec 7)', () => {
  function bare(reply: { status: number; body: string; type?: string }): SyncContext {
    const agent = new MockAgent()
    agent.disableNetConnect()
    agent
      .get(MINIFLUX_HOST)
      .intercept({ path: () => true, method: 'GET' })
      .reply(reply.status, reply.body, {
        headers: { 'content-type': reply.type ?? 'application/json' }
      })
    disposers.push(() => agent.close())
    const signal = new AbortController().signal
    return {
      http: createSyncTransport({
        origin: MINIFLUX_SERVER,
        auth: tokenHeaderAuth('X-Auth-Token', MOCK_TOKEN),
        dispatcher: agent,
        signal
      }),
      signal,
      validators: {}
    }
  }

  it('a 404 or a page that isn’t the API is sync-not-found; 401 is sync-auth', async () => {
    const provider = createMinifluxProvider()
    const cases: Array<[Parameters<typeof bare>[0], string]> = [
      [{ status: 404, body: '{"error_message":"not found"}' }, 'sync-not-found'],
      [
        { status: 200, body: '<html><title>Sign in</title></html>', type: 'text/html' },
        'sync-not-found'
      ],
      [{ status: 200, body: '[]' }, 'sync-not-found'],
      [{ status: 401, body: '{"error_message":"access unauthorized"}' }, 'sync-auth']
    ]
    for (const [reply, code] of cases) {
      expect(errorOf(await rejection(provider.verify(bare(reply)))).code).toBe(code)
    }
  })

  it('sends the API key in X-Auth-Token under the server’s sub-path', async () => {
    const h = harness(createMockAccount())
    await h.provider.verify(h.context())
    expect(h.mock.requests[0]).toMatchObject({ method: 'GET', path: '/miniflux/v1/me' })
    expect(h.mock.requests[0].headers['x-auth-token']).toBe(MOCK_TOKEN)
    expect(h.mock.requests[0].headers.authorization).toBeUndefined()
  })
})

describe('miniflux: the first run (spec 9)', () => {
  it('brings every unread and starred entry and everything since `from`, once each', async () => {
    const { account, from } = seeded()
    const h = harness(account)
    const run = await drain(h.provider, h.context(), null, from)
    expect(run.ids.length).toBe(new Set(run.ids).size)
    expect(sorted(run.ids)).toEqual(expectedFirst(account, from))
    // Older read-and-unstarred entries stay out.
    const old = account
      .entryList()
      .find(
        (e) =>
          Date.parse(e.createdAt) < from.getTime() &&
          account.isRead(e.remoteId) &&
          !account.isStarred(e.remoteId)
      )
    expect(old).toBeDefined()
    expect(run.ids).not.toContain(old!.remoteId)
  })

  it('ends on the largest id seen, a decimal cursor a later run pages from', async () => {
    const { account, from } = seeded()
    const h = harness(account)
    const run = await drain(h.provider, h.context(), null, from)
    const largest = account.entryList().at(-1)!.remoteId
    expect(run.cursor).toBe(largest)
    const before = h.mock.requests.length
    expect((await drain(h.provider, h.context(), run.cursor)).ids).toEqual([])
    expect(h.mock.requests.slice(before)[0].query).toMatchObject({
      after_entry_id: largest,
      order: 'id',
      direction: 'asc'
    })
  })

  it('resumes from a cursor in any phase with the same result as one clean run', async () => {
    const { account, from } = seeded()
    const h = harness(account, 4)
    const whole = await drain(h.provider, h.context(), null, from)
    for (let cut = 1; cut < whole.pages.length; cut++) {
      const head = await drain(h.provider, h.context(), null, from, cut)
      const rest = await drain(h.provider, h.context(), head.cursor, from)
      const all = [...head.ids, ...rest.ids]
      expect(all.length, `cut after page ${cut}`).toBe(new Set(all).size)
      expect(sorted(all), `cut after page ${cut}`).toEqual(expectedFirst(account, from))
    }
  })

  it('an empty account ends at cursor 0', async () => {
    const h = harness(createMockAccount())
    const run = await drain(h.provider, h.context(), null, EPOCH)
    expect(run.ids).toEqual([])
    expect(run.cursor).toBe('0')
  })

  it('refuses a cursor it didn’t make, before any request', async () => {
    const h = harness(createMockAccount())
    for (const cursor of [
      'abc',
      '-1',
      'run:!!',
      `run:${Buffer.from('{"p":"x"}').toString('base64url')}`
    ]) {
      const thrown = await rejection(drain(h.provider, h.context(), cursor))
      expect(errorOf(thrown).code).toBe('sync-bad-response')
    }
    expect(h.mock.requests).toHaveLength(0)
  })
})

describe('miniflux: state (spec 10)', () => {
  it('state(null) is a baseline whose token is the newest changed_at on the server', async () => {
    const { account } = seeded()
    const h = harness(account)
    const state = await h.provider.state(h.context(), null)
    expect(state.kind).toBe('delta')
    if (state.kind !== 'delta') return
    expect(Number(state.token)).toBe(Math.floor(CLOCK_START / 1000) + CLOCK_STEP_SEC * account.seq)
    expect(h.mock.requests[0].query).toMatchObject({
      order: 'changed_at',
      direction: 'desc',
      limit: '1'
    })
  })

  it('reaches 60 s back before its token, and every change carries its entry', async () => {
    const { account } = seeded()
    const h = harness(account)
    const base = await h.provider.state(h.context(), null)
    if (base.kind !== 'delta') throw new Error('delta expected')
    const [first] = account.entryList()
    account.star([first.remoteId])
    const before = h.mock.requests.length
    const next = await h.provider.state(h.context(), base.token)
    if (next.kind !== 'delta') throw new Error('delta expected')
    expect(h.mock.requests[before].query.changed_after).toBe(String(Number(base.token) - 60))
    const change = next.changes.find((c) => c.remoteId === first.remoteId)
    expect(change).toMatchObject({ starred: true })
    expect(change?.entry?.remoteId).toBe(first.remoteId)
    expect(Number(next.token)).toBe(Number(base.token) + CLOCK_STEP_SEC)
  })

  it('pages past a whole page of changes sharing one second by offset, without looping', async () => {
    const agent = new MockAgent()
    agent.disableNetConnect()
    disposers.push(() => agent.close())
    const second = '2026-12-01T00:00:00Z'
    const rows = Array.from({ length: 7 }, (_, i) => ({
      id: 100 + i,
      feed_id: 1,
      status: 'read',
      starred: false,
      title: `t${i}`,
      url: `https://e.test/${i}`,
      content: '',
      author: '',
      published_at: second,
      created_at: second,
      changed_at: i < 6 ? second : '2026-12-01T00:00:05Z',
      enclosures: null
    }))
    const queries: Array<Record<string, string>> = []
    agent
      .get(MINIFLUX_HOST)
      .intercept({ path: () => true, method: 'GET' })
      .reply((opts) => {
        const q = Object.fromEntries(new URL(opts.path, MINIFLUX_HOST).searchParams)
        queries.push(q)
        const after = Number(q.changed_after)
        const matching = rows.filter((r) => Date.parse(r.changed_at) / 1000 > after)
        const offset = Number(q.offset ?? 0)
        const entries = matching.slice(offset, offset + Number(q.limit))
        return {
          statusCode: 200,
          data: JSON.stringify({ total: matching.length, entries }),
          responseOptions: { headers: { 'content-type': 'application/json' } }
        }
      })
      .persist()
    const signal = new AbortController().signal
    const ctx: SyncContext = {
      http: createSyncTransport({
        origin: MINIFLUX_SERVER,
        auth: tokenHeaderAuth('X-Auth-Token', MOCK_TOKEN),
        dispatcher: agent,
        signal
      }),
      signal,
      validators: {}
    }
    const provider = createMinifluxProvider({ pageSize: 3 })
    const token = String(Date.parse(second) / 1000 - 10)
    const state = await provider.state(ctx, token)
    if (state.kind !== 'delta') throw new Error('delta expected')
    expect(sorted(state.changes.map((c) => c.remoteId))).toEqual(
      sorted(rows.map((r) => String(r.id)))
    )
    expect(state.token).toBe(String(Date.parse('2026-12-01T00:00:05Z') / 1000))
    expect(queries.some((q) => q.offset !== undefined)).toBe(true)
    expect(queries.length).toBeLessThan(10)
  })

  it('refuses a token it didn’t make', async () => {
    const h = harness(createMockAccount())
    expect(errorOf(await rejection(h.provider.state(h.context(), 'yesterday'))).code).toBe(
      'sync-bad-response'
    )
  })
})

describe('miniflux: push (spec 11)', () => {
  it('sets values with PUT /v1/entries and never touches the star toggles', async () => {
    const { account } = seeded()
    const h = harness(account)
    const [a, b] = account.entryList()
    account.markUnread([a.remoteId])
    account.unstar([b.remoteId])
    const result = await h.provider.push(h.context(), [
      { remoteId: a.remoteId, field: 'read', value: true },
      { remoteId: b.remoteId, field: 'starred', value: true },
      { remoteId: b.remoteId, field: 'starred', value: true }
    ])
    expect(sorted(result.accepted)).toEqual(sorted([a.remoteId, b.remoteId]))
    expect(account.isRead(a.remoteId)).toBe(true)
    expect(account.isStarred(b.remoteId)).toBe(true)
    const writes = h.mock.requests.filter((r) => r.method !== 'GET')
    expect(writes.map((r) => `${r.method} ${r.path}`)).toEqual([
      'PUT /miniflux/v1/entries',
      'PUT /miniflux/v1/entries'
    ])
    expect(writes.map((r) => r.body)).toEqual([
      `{"entry_ids":[${a.remoteId}],"status":"read"}`,
      `{"entry_ids":[${b.remoteId}],"starred":true}`
    ])
    expect(h.mock.requests.some((r) => /\/(bookmark|star)$/.test(r.path))).toBe(false)
  })

  it('a write that answers with a body is not the Miniflux API', async () => {
    const { account } = seeded()
    const h = harness(account)
    h.inject({ kind: 'malformed' })
    const [a] = account.entryList()
    const thrown = await rejection(
      h.provider.push(h.context(), [{ remoteId: a.remoteId, field: 'read', value: true }])
    )
    expect(errorOf(thrown).code).toBe('sync-bad-response')
  })
})

describe('miniflux: the request budget (spec 13)', () => {
  it('a sync with nothing new costs four requests', async () => {
    const { account } = seeded()
    const h = harness(account)
    const ctx = h.context()
    const first = await drain(h.provider, ctx, null, EPOCH)
    const base = await h.provider.state(ctx, null)
    if (base.kind !== 'delta') throw new Error('delta expected')
    const before = h.mock.requests.length
    await h.provider.structure(ctx)
    await drain(h.provider, ctx, first.cursor)
    await h.provider.state(ctx, base.token)
    expect(h.mock.requests.length - before).toBe(4)
  })
})
