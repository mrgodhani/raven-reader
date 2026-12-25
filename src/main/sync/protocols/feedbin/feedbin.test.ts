// @vitest-environment node
// The Feedbin adapter: the shared provider contract over the mock Feedbin server, then what the
// contract can't see: the wire itself (exact `since` strings, the JSON content type, conditional
// requests), the documented response shapes from fixtures, and the request budget of a sync.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MockAgent } from 'undici'
import { afterEach, describe, expect, it } from 'vitest'
import type { RemoteEntry } from '../../../../shared/sync/types'
import { basicAuth } from '../../auth/basic'
import { errorOf, runProviderContract } from '../../providerContract'
import {
  ABOVE_SAFE_INTEGER,
  createMockAccount,
  populateMockAccount,
  type MockAccount
} from '../../testing/mockAccount'
import { createSyncTransport } from '../../transport'
import { PROTOCOLS } from '../index'
import type { SyncContext, SyncProvider } from '../types'
import { createFeedbinProvider } from './adapter'
import { formatSince, normalizeTime, parseDuration } from './map'
import {
  FEEDBIN_ORIGIN,
  feedbinHarness,
  headersOf,
  MOCK_PASSWORD,
  MOCK_USER,
  type RecordedRequest
} from './mockFeedbin'

runProviderContract('feedbin', (account) => feedbinHarness(account))

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', `${name}.json`), 'utf8')

const EPOCH = new Date(0)
const disposers: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
})

function harness(account: MockAccount): ReturnType<typeof feedbinHarness> {
  const h = feedbinHarness(account)
  disposers.push(async () => h.dispose?.())
  return h
}

function seeded(entriesPerFeed: number, feeds = 3): MockAccount {
  const account = createMockAccount()
  populateMockAccount(account, { feeds, entriesPerFeed, seed: 11 })
  return account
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

// ── A server of fixed answers, for fixtures and malformed bodies ──────────────────────────────

interface Answer {
  status: number
  body?: string
  headers?: Record<string, string>
}
type Routes = Record<string, Answer | ((req: RecordedRequest) => Answer)>

function fixedServer(routes: Routes): {
  ctx: (validators?: Record<string, string>) => SyncContext
  requests: RecordedRequest[]
} {
  const agent = new MockAgent()
  agent.disableNetConnect()
  disposers.push(() => agent.close())
  const requests: RecordedRequest[] = []
  agent
    .get(FEEDBIN_ORIGIN)
    .intercept({ path: () => true, method: () => true })
    .reply((opts) => {
      const url = new URL(opts.path, FEEDBIN_ORIGIN)
      const headers = headersOf(opts.headers)
      const req: RecordedRequest = {
        method: opts.method,
        path: url.pathname,
        rawQuery: url.search.replace(/^\?/, ''),
        query: Object.fromEntries(url.searchParams),
        headers,
        body: opts.body == null ? null : String(opts.body)
      }
      requests.push(req)
      const route = routes[`${req.method} ${req.path}`]
      const answer = typeof route === 'function' ? route(req) : route
      if (!answer) return { statusCode: 404, data: '' }
      return {
        statusCode: answer.status,
        data: answer.body ?? '',
        responseOptions: {
          headers: {
            ...(answer.body === undefined ? {} : { 'content-type': 'application/json' }),
            ...answer.headers
          }
        }
      }
    })
    .persist()
  const signal = new AbortController().signal
  const http = createSyncTransport({
    origin: FEEDBIN_ORIGIN,
    auth: basicAuth(MOCK_USER, MOCK_PASSWORD),
    dispatcher: agent,
    signal
  })
  return { ctx: (validators = {}) => ({ http, signal, validators }), requests }
}

const ok = (body: string, headers?: Record<string, string>): Answer => ({
  status: 200,
  body,
  headers
})

describe('feedbin: registry and capabilities', () => {
  it('is registered in PROTOCOLS with the capabilities of spec 23', () => {
    const provider = PROTOCOLS.feedbin()
    expect(provider.protocol).toBe('feedbin')
    expect(provider.capabilities).toEqual({
      stateMode: 'snapshot',
      multiFolder: true,
      icons: true,
      maxPushBatch: 1000,
      maxFetchByIds: 100
    })
  })

  it('verify asks the authentication endpoint with basic credentials', async () => {
    const h = harness(createMockAccount())
    await h.provider.verify(h.context())
    expect(h.mock.requests).toHaveLength(1)
    expect(h.mock.requests[0]).toMatchObject({ method: 'GET', path: '/v2/authentication.json' })
    expect(h.mock.requests[0].headers.authorization).toMatch(/^Basic /)
  })
})

describe('feedbin: mapping the documented responses', () => {
  const structureRoutes = (): Routes => ({
    'GET /v2/subscriptions.json': ok(fixture('subscriptions')),
    'GET /v2/taggings.json': ok(fixture('taggings')),
    'GET /v2/icons.json': ok(fixture('icons'))
  })

  it('builds feeds keyed by feed_id, with every tagging as a folder and icons by host', async () => {
    const server = fixedServer(structureRoutes())
    const result = await createFeedbinProvider().structure(server.ctx())
    expect(result).toEqual({
      feeds: [
        {
          remoteId: '47',
          title: 'Daring Fireball',
          feedUrl: 'http://daringfireball.net/index.xml',
          siteUrl: 'http://daringfireball.net/',
          folderNames: ['Tech', 'Apple'],
          iconUrl:
            'https://favicons.feedbinusercontent.com/2c2/2c2a8ad8b4a5f0c0e1b5b3b1e4b6f0a9.png'
        },
        {
          remoteId: '135',
          title: 'Michael Tsai',
          feedUrl: 'https://mjtsai.com/blog/feed/',
          siteUrl: 'https://mjtsai.com/blog',
          folderNames: []
        },
        {
          remoteId: '2201',
          title: 'Accidental Tech Podcast',
          feedUrl: 'https://atp.fm/rss',
          siteUrl: 'https://atp.fm/',
          folderNames: ['Podcasts'],
          iconUrl:
            'https://favicons.feedbinusercontent.com/7d1/7d1c8f9a2b3e4d5f6a7b8c9d0e1f2a3b.png'
        }
      ]
    })
    expect(server.requests.map((r) => `${r.path}?${r.rawQuery}`)).toEqual([
      '/v2/subscriptions.json?mode=extended',
      '/v2/taggings.json?',
      '/v2/icons.json?'
    ])
  })

  it('matches an icon by the feed address’s host when the site’s host has none', async () => {
    const routes = structureRoutes()
    routes['GET /v2/subscriptions.json'] = ok(
      JSON.stringify([
        {
          id: 1,
          created_at: '2020-01-01T00:00:00.000000Z',
          feed_id: 9,
          title: 'Elsewhere',
          feed_url: 'https://atp.fm/other.xml',
          site_url: null
        }
      ])
    )
    const result = await createFeedbinProvider().structure(fixedServer(routes).ctx())
    expect(result).not.toBe('not-modified')
    if (result === 'not-modified') return
    expect(result.feeds[0]).toMatchObject({ remoteId: '9', siteUrl: '' })
    expect(result.feeds[0].iconUrl).toContain('7d1c8f9a')
  })

  it('maps entries: null title, content and summary; content falls back to summary; microseconds; enclosures', async () => {
    const server = fixedServer({ 'GET /v2/entries.json': ok(fixture('entries')) })
    const run = await drain(createFeedbinProvider(), server.ctx(), null)
    const byId = new Map(run.pages.flat().map((e) => [e.remoteId, e]))
    expect(byId.get('2077')).toEqual({
      remoteId: '2077',
      remoteFeedId: '135',
      title: 'Objective-C Runtime Releases',
      url: 'http://mjtsai.com/blog/2013/02/02/objective-c-runtime-releases/',
      contentHtml: expect.stringContaining('Bavarious'),
      summary: expect.stringContaining('Bavarious created'),
      author: 'Michael Tsai',
      publishedAt: '2013-02-03T01:00:19.123Z'
    })
    expect(byId.get('2078')).toMatchObject({
      title: null,
      author: null,
      contentHtml: 'A linked item with no title and no content, only a summary.',
      summary: 'A linked item with no title and no content, only a summary.'
    })
    expect(byId.get('2079')).toMatchObject({ contentHtml: null, summary: null })
    expect(byId.get('2080')?.enclosure).toEqual({
      url: 'https://traffic.libsyn.com/atpfm/atp1.mp3',
      type: 'audio/mpeg',
      durationSec: 3665
    })
    expect(byId.get('2077')).not.toHaveProperty('enclosure')
    expect(byId.get('2077')).not.toHaveProperty('state')
  })

  it('parses itunes durations as HH:MM:SS, MM:SS or seconds', () => {
    expect(parseDuration('1:01:05')).toBe(3665)
    expect(parseDuration('54:35')).toBe(3275)
    expect(parseDuration('3600')).toBe(3600)
    expect(parseDuration(' 125 ')).toBe(125)
    expect(parseDuration('12.5')).toBe(12)
    for (const bad of ['', 'abc', '1:75', '-5', '1:2:3:4', null, undefined, 42]) {
      expect(parseDuration(bad)).toBeUndefined()
    }
  })

  it('normalises timestamps to UTC ISO with milliseconds, and formats since with microseconds', () => {
    expect(normalizeTime('2013-02-03T01:00:19.123456Z')).toBe('2013-02-03T01:00:19.123Z')
    expect(normalizeTime('2013-02-03T01:00:19Z')).toBe('2013-02-03T01:00:19.000Z')
    expect(normalizeTime('2013-02-03T03:00:19.5+02:00')).toBe('2013-02-03T01:00:19.500Z')
    expect(normalizeTime('yesterday')).toBeNull()
    expect(formatSince(new Date('2026-11-05T10:20:30.456Z'))).toBe('2026-11-05T10:20:30.456000Z')
  })
})

describe('feedbin: entries and the cursor', () => {
  it('a first run sends `from` as since with microseconds, and asks for enclosures, 100 a page', async () => {
    const h = harness(seeded(2))
    await drain(h.provider, h.context(), null, new Date('2026-10-06T07:08:09.010Z'))
    expect(h.mock.requests[0]).toMatchObject({
      path: '/v2/entries.json',
      query: {
        since: '2026-10-06T07:08:09.010000Z',
        include_enclosure: 'true',
        per_page: '100'
      }
    })
  })

  it('sends the newest created_at string exactly as received, never rounded', async () => {
    const newest = '2013-02-04T04:00:00.999999Z'
    let calls = 0
    const server = fixedServer({
      'GET /v2/entries.json': () => (++calls === 1 ? ok(fixture('entries')) : ok('[]'))
    })
    const provider = createFeedbinProvider()
    const first = await drain(provider, server.ctx(), null)
    expect(first.cursor).toBe(newest)
    await drain(provider, server.ctx(), first.cursor)
    expect(server.requests[1].query.since).toBe(newest)
    expect(server.requests[1].rawQuery).toContain(`since=${encodeURIComponent(newest)}`)
  })

  it('keeps the run’s since while paging, and only moves it when the run ends', async () => {
    const account = seeded(84) // 252 entries: pages of 100, 100, 52
    const h = harness(account)
    const run = await drain(h.provider, h.context(), null)
    expect(run.pages.map((p) => p.length)).toEqual([100, 100, 52])
    const sinces = h.mock.requests.map((r) => r.query.since)
    expect(new Set(sinces)).toEqual(new Set(['1970-01-01T00:00:00.000000Z']))
    expect(h.mock.requests.map((r) => r.query.page ?? '1')).toEqual(['1', '2', '3'])
    const newest = account.entryList().at(-1)?.createdAt as string
    expect(run.cursor).toBe(newest.replace(/Z$/, '000Z'))
  })

  it('an interrupted run resumes at its page, so older pages are never skipped', async () => {
    const account = seeded(84)
    const h = harness(account)
    const first = await drain(h.provider, h.context(), null, EPOCH, 1)
    expect(first.ids).toHaveLength(100)
    // New entries arrive while the run is interrupted: they shift the pages down.
    const [feed] = account.feedList()
    const fresh = account.addEntries(feed.remoteId, 10).map((e) => e.remoteId)
    const rest = await drain(h.provider, h.context(), first.cursor)
    expect(h.mock.requests.at(-2)?.query.page).toBe('2')
    const seen = new Set([...first.ids, ...rest.ids])
    const old = [...account.entries.keys()].filter((id) => !fresh.includes(id))
    for (const id of old) expect(seen.has(id), `entry ${id} was fetched`).toBe(true)
    // The entries that arrived meanwhile come with the next run, from the finished cursor.
    const next = await drain(h.provider, h.context(), rest.cursor)
    expect(new Set([...seen, ...next.ids])).toEqual(new Set(account.entries.keys()))
    for (const id of fresh) expect(next.ids).toContain(id)
  })

  it('a run that ends on a 404 page still hands back its finished cursor', async () => {
    const account = seeded(50, 2) // exactly 100 entries: one full page, then 404
    const h = harness(account)
    const run = await drain(h.provider, h.context(), null)
    expect(run.pages.map((p) => p.length)).toEqual([100, 0])
    expect(h.mock.requests.map((r) => r.query.page ?? '1')).toEqual(['1', '2'])
    const again = await drain(h.provider, h.context(), run.cursor)
    expect(again.ids).toEqual([])
    expect(h.mock.requests.at(-1)?.query.page ?? '1').toBe('1')
  })

  // A crash inside Feedbin's API comes out as a 404 page in HTML. Taken for the end of the listing,
  // it would make the older articles be skipped for good.
  it.for([1, 2])('isn’t ended by an error page in place of page %i', async (at) => {
    const account = seeded(100)
    const h = harness(account)
    h.mock.before = ({ query }) =>
      (query.page ?? '1') === String(at)
        ? { status: 404, body: '<h1>Not found</h1>', type: 'text/html' }
        : undefined
    const seen: string[] = []
    let cursor: string | null = null
    const read = async (): Promise<void> => {
      for await (const page of h.provider.entries(h.context(), cursor, EPOCH)) {
        seen.push(...page.entries.map((e) => e.remoteId))
        cursor = page.cursor
      }
    }
    expect(errorOf(await rejection(read())).code).toBe('http')
    h.mock.before = null
    await read()
    expect(new Set(seen).size).toBe(300)
  })

  it('refuses a cursor it didn’t make with sync-bad-response', async () => {
    const h = harness(seeded(2))
    for (const bad of ['not-a-cursor', 'page:e30', 'page:!!!', '2026-13-45T99:00:00Z']) {
      const thrown = await rejection(drain(h.provider, h.context(), bad))
      expect(errorOf(thrown).code).toBe('sync-bad-response')
    }
    expect(h.mock.requests).toHaveLength(0)
  })

  it('fetches by ids in batches of 100 and skips ids that can’t be Feedbin’s', async () => {
    const account = seeded(70) // 210 entries
    const h = harness(account)
    const wanted = [...account.entries.keys()].slice(0, 150)
    const got = await h.provider.entriesByIds(h.context(), [...wanted, 'not-numeric', wanted[0]])
    expect(got.map((e) => e.remoteId).sort()).toEqual([...wanted].sort())
    expect(h.mock.requests).toHaveLength(2)
    expect(h.mock.requests[0].query.ids.split(',')).toHaveLength(100)
    expect(h.mock.requests[0].query.include_enclosure).toBe('true')
  })
})

describe('feedbin: writes', () => {
  it('sends each change to its endpoint with the JSON content type, and reports gone ids', async () => {
    const account = seeded(4)
    const h = harness(account)
    const [a, b, c, d, vanished] = [...account.entries.keys()]
    account.removeEntries([vanished])
    const result = await h.provider.push(h.context(), [
      { remoteId: a, field: 'read', value: true },
      { remoteId: b, field: 'read', value: false },
      { remoteId: c, field: 'starred', value: true },
      { remoteId: d, field: 'starred', value: false },
      { remoteId: vanished, field: 'read', value: true },
      { remoteId: 'tag:not-feedbin', field: 'read', value: true }
    ])
    expect(new Set(result.accepted)).toEqual(new Set([a, b, c, d]))
    expect(new Set(result.gone)).toEqual(new Set([vanished, 'tag:not-feedbin']))
    const writes = h.mock.requests.map((r) => ({
      call: `${r.method} ${r.path}`,
      type: r.headers['content-type'],
      body: JSON.parse(r.body ?? 'null') as unknown
    }))
    expect(writes).toEqual(
      expect.arrayContaining([
        {
          call: 'DELETE /v2/unread_entries.json',
          type: 'application/json; charset=utf-8',
          body: { unread_entries: [Number(a), Number(vanished)] }
        },
        {
          call: 'POST /v2/unread_entries.json',
          type: 'application/json; charset=utf-8',
          body: { unread_entries: [Number(b)] }
        },
        {
          call: 'POST /v2/starred_entries.json',
          type: 'application/json; charset=utf-8',
          body: { starred_entries: [Number(c)] }
        },
        {
          call: 'DELETE /v2/starred_entries.json',
          type: 'application/json; charset=utf-8',
          body: { starred_entries: [Number(d)] }
        }
      ])
    )
    expect(writes).toHaveLength(4)
    expect(account.isRead(a) && !account.isRead(b)).toBe(true)
    expect(account.isStarred(c) && !account.isStarred(d)).toBe(true)
  })

  it('writes ids above 2^53 as bare JSON numbers, digit for digit', async () => {
    const account = createMockAccount({ firstId: ABOVE_SAFE_INTEGER })
    const feed = account.addFeed()
    const [entry] = account.addEntries(feed.remoteId, 1)
    const h = harness(account)
    const result = await h.provider.push(h.context(), [
      { remoteId: entry.remoteId, field: 'starred', value: true }
    ])
    expect(result).toEqual({ accepted: [entry.remoteId], gone: [] })
    expect(h.mock.requests[0].body).toBe(`{"starred_entries":[${entry.remoteId}]}`)
  })

  it('splits more than 1,000 ids of one kind into requests of at most 1,000', async () => {
    const account = createMockAccount()
    const feed = account.addFeed()
    const entries = account.addEntries(feed.remoteId, 1500)
    const h = harness(account)
    const result = await h.provider.push(
      h.context(),
      entries.map((e) => ({ remoteId: e.remoteId, field: 'read' as const, value: true }))
    )
    expect(result.accepted).toHaveLength(1500)
    expect(
      h.mock.requests.map((r) => (JSON.parse(r.body ?? '{}').unread_entries ?? []).length)
    ).toEqual([1000, 500])
  })
})

describe('feedbin: structure and conditional requests', () => {
  it('is not-modified only when all three answer 304', async () => {
    const h = harness(seeded(1, 4))
    const ctx = h.context()
    expect(await h.provider.structure(ctx)).not.toBe('not-modified')
    expect(Object.keys(h.validators).length).toBeGreaterThanOrEqual(3)
    const before = h.mock.requests.length
    expect(await h.provider.structure(ctx)).toBe('not-modified')
    const sent = h.mock.requests.slice(before)
    expect(sent).toHaveLength(3)
    for (const req of sent) expect(req.headers['if-none-match']).toMatch(/^"/)
  })

  it('re-fetches the 304 parts without validators when only some changed, then stores all three', async () => {
    const account = seeded(1, 4)
    const h = harness(account)
    await h.provider.structure(h.context())
    const inFolder = account.feedList().find((f) => f.folderNames.length > 0)
    account.renameFolder(inFolder?.folderNames[0] as string, 'Renamed')
    const before = h.mock.requests.length
    const result = await h.provider.structure(h.context())
    expect(result).not.toBe('not-modified')
    if (result === 'not-modified') return
    expect(result.feeds).toHaveLength(4)
    expect(result.feeds.flatMap((f) => f.folderNames)).toContain('Renamed')
    const sent = h.mock.requests.slice(before).map((r) => ({
      path: r.path,
      conditional: r.headers['if-none-match'] !== undefined
    }))
    expect(sent).toEqual([
      { path: '/v2/subscriptions.json', conditional: true },
      { path: '/v2/taggings.json', conditional: true },
      { path: '/v2/icons.json', conditional: true },
      { path: '/v2/subscriptions.json', conditional: false },
      { path: '/v2/icons.json', conditional: false }
    ])
    expect(await h.provider.structure(h.context())).toBe('not-modified')
  })

  it('sends If-Modified-Since when the service gave Last-Modified', async () => {
    const lastModified = 'Tue, 03 Feb 2026 10:00:00 GMT'
    const server = fixedServer({
      'GET /v2/subscriptions.json': (req) =>
        req.headers['if-modified-since'] === lastModified
          ? { status: 304 }
          : ok(fixture('subscriptions'), { 'last-modified': lastModified }),
      'GET /v2/taggings.json': (req) =>
        req.headers['if-none-match'] === '"t"' ? { status: 304 } : ok('[]', { etag: '"t"' }),
      'GET /v2/icons.json': (req) =>
        req.headers['if-none-match'] === '"i"' ? { status: 304 } : ok('[]', { etag: '"i"' })
    })
    const validators: Record<string, string> = {}
    const provider = createFeedbinProvider()
    expect(await provider.structure(server.ctx(validators))).not.toBe('not-modified')
    expect(await provider.structure(server.ctx(validators))).toBe('not-modified')
    expect(server.requests[3].headers['if-modified-since']).toBe(lastModified)
  })

  it('keeps the old validators when a structure call fails part-way', async () => {
    const server = fixedServer({
      'GET /v2/subscriptions.json': ok(fixture('subscriptions'), { etag: '"s2"' }),
      'GET /v2/taggings.json': ok(fixture('taggings'), { etag: '"t2"' }),
      'GET /v2/icons.json': { status: 500 }
    })
    const validators = { untouched: 'yes' }
    const thrown = await rejection(createFeedbinProvider().structure(server.ctx(validators)))
    expect(errorOf(thrown).code).toBe('sync-server')
    expect(validators).toEqual({ untouched: 'yes' })
  })
})

describe('feedbin: shape validation', () => {
  const sub = {
    id: 1,
    created_at: '2020-01-01T00:00:00.000000Z',
    feed_id: 2,
    title: 'T',
    feed_url: 'https://x.example.test/feed',
    site_url: 'https://x.example.test/'
  }
  const entry = {
    id: 1,
    feed_id: 2,
    title: 't',
    url: 'https://x.example.test/1',
    author: null,
    content: null,
    summary: null,
    published: '2020-01-01T00:00:00.000000Z',
    created_at: '2020-01-01T00:00:00.000000Z'
  }
  const structure = (over: Partial<Record<'subs' | 'tags' | 'icons', unknown>>): Routes => ({
    'GET /v2/subscriptions.json': ok(JSON.stringify(over.subs ?? [sub])),
    'GET /v2/taggings.json': ok(JSON.stringify(over.tags ?? [])),
    'GET /v2/icons.json': ok(JSON.stringify(over.icons ?? []))
  })

  it.each([
    ['subscriptions not an array', structure({ subs: { subscriptions: [] } })],
    ['a subscription without feed_id', structure({ subs: [{ ...sub, feed_id: undefined }] })],
    ['a non-integer feed_id', structure({ subs: [{ ...sub, feed_id: 2.5 }] })],
    ['a feed_id that isn’t digits', structure({ subs: [{ ...sub, feed_id: 'abc' }] })],
    ['a feed_url that isn’t text', structure({ subs: [{ ...sub, feed_url: 5 }] })],
    ['a tagging name that isn’t text', structure({ tags: [{ id: 1, feed_id: 2, name: 3 }] })],
    ['a tagging that isn’t an object', structure({ tags: ['Tech'] })],
    ['icons not an array', structure({ icons: { host: 'x', url: 'y' } })],
    ['an icon without a url', structure({ icons: [{ host: 'x.example.test' }] })]
  ])('structure: %s → sync-bad-response', async (_name, routes) => {
    const thrown = await rejection(createFeedbinProvider().structure(fixedServer(routes).ctx()))
    expect(errorOf(thrown).code).toBe('sync-bad-response')
  })

  it.each([
    ['an object instead of a list', { entries: [] }],
    ['an entry without an id', [{ ...entry, id: undefined }]],
    ['a negative id', [{ ...entry, id: -1 }]],
    ['a title that is a number', [{ ...entry, title: 7 }]],
    ['content that is an object', [{ ...entry, content: {} }]],
    ['a missing created_at', [{ ...entry, created_at: undefined }]],
    ['an unreadable created_at', [{ ...entry, created_at: 'last tuesday' }]],
    ['an enclosure that isn’t an object', [{ ...entry, enclosure: 'x' }]]
  ])('entries: %s → sync-bad-response', async (_name, body) => {
    const server = fixedServer({ 'GET /v2/entries.json': ok(JSON.stringify(body)) })
    const thrown = await rejection(drain(createFeedbinProvider(), server.ctx(), null))
    expect(errorOf(thrown).code).toBe('sync-bad-response')
  })

  it.each([
    ['an object', '{"ids":[1]}'],
    ['a float', '[1, 2.5]'],
    ['a word', '[1, "two"]'],
    ['an empty body', '']
  ])('state: an id list that is %s → sync-bad-response', async (_name, body) => {
    const server = fixedServer({
      'GET /v2/unread_entries.json': ok(body === '' ? '' : body),
      'GET /v2/starred_entries.json': ok('[]')
    })
    const thrown = await rejection(createFeedbinProvider().state(server.ctx(), null))
    expect(errorOf(thrown).code).toBe('sync-bad-response')
  })

  it('push: a write answer that isn’t an id list → sync-bad-response', async () => {
    const server = fixedServer({ 'DELETE /v2/unread_entries.json': ok('{"ok":true}') })
    const thrown = await rejection(
      createFeedbinProvider().push(server.ctx(), [{ remoteId: '1', field: 'read', value: true }])
    )
    expect(errorOf(thrown).code).toBe('sync-bad-response')
  })

  it('ignores unknown extra keys and reads ids given as digit strings', async () => {
    const server = fixedServer({
      'GET /v2/unread_entries.json': ok('[1, "9007199254740993", 18446744073709551615]'),
      'GET /v2/starred_entries.json': ok('[]'),
      'GET /v2/entries.json': ok(JSON.stringify([{ ...entry, brand_new_field: { x: 1 } }]))
    })
    const provider = createFeedbinProvider()
    const state = await provider.state(server.ctx(), null)
    expect(state).toEqual({
      kind: 'snapshot',
      unread: new Set(['1', '9007199254740993', '18446744073709551615']),
      starred: new Set()
    })
    const run = await drain(provider, server.ctx(), null)
    expect(run.ids).toEqual(['1'])
  })
})

describe('feedbin: request budget', () => {
  it('a sync with nothing new makes six requests: three 304s, one empty page, two id lists', async () => {
    const account = seeded(10)
    const h = harness(account)
    const ctx = h.context()
    await h.provider.structure(ctx)
    const first = await drain(h.provider, ctx, null)
    await h.provider.state(ctx, null)

    const before = h.mock.requests.length
    expect(await h.provider.structure(ctx)).toBe('not-modified')
    const again = await drain(h.provider, ctx, first.cursor)
    expect(again.ids).toEqual([])
    await h.provider.state(ctx, null)
    const sent = h.mock.requests.slice(before).map((r) => `${r.method} ${r.path}`)
    expect(sent).toEqual([
      'GET /v2/subscriptions.json',
      'GET /v2/taggings.json',
      'GET /v2/icons.json',
      'GET /v2/entries.json',
      'GET /v2/unread_entries.json',
      'GET /v2/starred_entries.json'
    ])
  })
})
