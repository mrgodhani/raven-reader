// A Feedbin API v2 server for tests: undici MockAgent interceptors over a neutral MockAccount,
// read LIVE at request time (the contract suite fills and changes the account after the harness is
// made). It honours what the adapter relies on: `since` (created after), `page` and `per_page`
// (newest first, 404 past the end), `ids`, an ETag per structure resource (made of its
// rows' ids) with `If-None-Match` → 304, the JSON content type on writes (else 415), and id echo
// on writes (ids the account doesn't have are left out). Ids go out as bare JSON numbers of any
// size, as Feedbin's do, and write bodies are read losslessly.
//
// Changes to feeds and folders follow Feedbin's source (a95c645e), its traps included: a comma in
// a tagging's name makes two folders, a rename onto a name in use merges the two without a word,
// one it can't use answers 200 and changes nothing, so does a new title for a feed of its own, and
// a tag nobody has ever used is a crash, which on this host comes out as a 404 page in HTML. An
// ETag of the structure knows only the rows' ids, so a rename leaves it as it was.
//
// Failures queued with `inject` answer the next requests, counted per HTTP request.
import { MockAgent } from 'undici'
import type { InjectedFailure, ProviderHarness } from '../../providerContract'
import type { MockAccount, MockEntry, MockFeed } from '../../testing/mockAccount'
import { basicAuth } from '../../auth/basic'
import { createSyncTransport } from '../../transport'
import { MANAGE_RULES, SERVICES } from '../../../../shared/sync/services'
import { createFeedbinProvider } from './adapter'

export interface RecordedRequest {
  method: string
  /** The path without the query. */
  path: string
  /** The raw query string, without the `?`. */
  rawQuery: string
  query: Record<string, string>
  /** Lower-cased names. */
  headers: Record<string, string>
  body: string | null
}

export interface MockFeedbin {
  readonly agent: MockAgent
  /** Every request, in order, including those answered with an injected failure. */
  readonly requests: RecordedRequest[]
  inject(failure: InjectedFailure): void
  /**
   * Runs before the server sees each request, so a test can be another app that changes the
   * account just then. What it returns is answered instead.
   */
  before: ((req: RecordedRequest) => RawAnswer | void) | null
  /** Feeds Feedbin made itself, such as Pages. It says yes to a new title, and keeps the old. */
  readonly generated: Set<string>
  /** Gives every folder a feed is in now its row, and forgets the rows of those it has left. */
  taggings(): unknown[]
  close(): Promise<void>
}

/** An answer in place of the server's own. JSON unless `type` says otherwise. */
export interface RawAnswer {
  status: number
  body?: string
  type?: string
}

interface Reply {
  statusCode: number
  data: string
  responseOptions: { headers: Record<string, string> }
}

const server = SERVICES.feedbin.server
/** Feedbin's fixed origin, from its service descriptor. */
export const FEEDBIN_ORIGIN = server.kind === 'fixed' ? server.origin : 'https://api.feedbin.com'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }
const WRITE_TYPE = 'application/json; charset=utf-8'
const MAX_PER_PAGE = 100
const MAX_IDS = 100
const MAX_WRITE_IDS = 1000

type RawJson = (text: string) => unknown
const rawJSON = (JSON as unknown as { rawJSON: RawJson }).rawJSON

/** A decimal id as a bare JSON number of any size; any other id as a string. */
const idValue = (id: string): unknown => (/^\d+$/.test(id) ? rawJSON(id) : id)

/** `2026-11-01T00:00:00.123Z` → `2026-11-01T00:00:00.123000Z`, Feedbin's microsecond form. */
const micro = (iso: string): string => iso.replace(/\.(\d{3})Z$/, '.$1000Z')

/** Feedbin timestamps (any fraction length) to ms; NaN when unreadable. */
function msOf(text: string): number {
  const m = /^(.+T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/.exec(text)
  if (!m) return NaN
  const frac = (m[2] ?? '').padEnd(3, '0').slice(0, 3)
  return Date.parse(`${m[1]}.${frac}${m[3]}`)
}

export function headersOf(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 2) out[String(raw[i]).toLowerCase()] = String(raw[i + 1])
  } else if (raw && typeof raw === 'object') {
    const pairs =
      typeof (raw as Headers).forEach === 'function' && typeof (raw as Headers).get === 'function'
        ? [...(raw as Headers).entries()]
        : Object.entries(raw as Record<string, unknown>)
    for (const [k, v] of pairs) out[k.toLowerCase()] = String(v)
  }
  return out
}

const json = (statusCode: number, value: unknown, headers: Record<string, string> = {}): Reply => ({
  statusCode,
  data: JSON.stringify(value),
  responseOptions: { headers: { ...JSON_HEADERS, ...headers } }
})

const empty = (statusCode: number, headers: Record<string, string> = {}): Reply => ({
  statusCode,
  data: '',
  responseOptions: { headers }
})

function failureReply(failure: InjectedFailure): Reply {
  switch (failure.kind) {
    case 'auth':
      return empty(401, { 'www-authenticate': 'Basic realm="Feedbin"' })
    case 'rate-limit':
      return empty(
        429,
        failure.retryAfterSeconds === undefined
          ? {}
          : { 'retry-after': String(failure.retryAfterSeconds) }
      )
    case 'server':
      return empty(500)
    case 'malformed':
      return json(200, { unexpected: 'shape' })
  }
}

/** A JSON integer of any size, as its exact digits (Feedbin's write bodies hold only these). */
class WireInteger {
  constructor(readonly digits: string) {}
}

type WireBody = Record<string, unknown>

/** Ruby's `strip`, which leaves a non-breaking space where it is. */
const strip = (name: string): string => name.replace(/^[\0\t-\r ]+|[\0\t-\r ]+$/g, '')

/** JSON.parse that keeps integers of any size exact, and tells them apart from strings. */
function parseLossless(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' && context?.source !== undefined && /^\d+$/.test(context.source)
      ? new WireInteger(context.source)
      : value
  ) as unknown
}

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

function subscriptionOf(feed: MockFeed, id: string): Record<string, unknown> {
  return {
    id: idValue(id),
    created_at: '2026-10-01T00:00:00.000000Z',
    feed_id: idValue(feed.remoteId),
    title: feed.title,
    feed_url: feed.feedUrl,
    site_url: feed.siteUrl
  }
}

function entryOf(entry: MockEntry): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: idValue(entry.remoteId),
    feed_id: idValue(entry.remoteFeedId),
    title: entry.title,
    url: entry.url,
    author: entry.author,
    content: entry.contentHtml,
    summary: entry.summary,
    published: micro(new Date(entry.publishedAt).toISOString()),
    created_at: micro(entry.createdAt)
  }
  if (entry.enclosure) {
    out.enclosure = {
      enclosure_url: entry.enclosure.url,
      enclosure_type: entry.enclosure.type,
      enclosure_length: '0',
      itunes_duration:
        entry.enclosure.durationSec === undefined ? null : String(entry.enclosure.durationSec)
    }
  }
  return out
}

export function createMockFeedbin(account: MockAccount): MockFeedbin {
  const agent = new MockAgent()
  agent.disableNetConnect()
  const requests: RecordedRequest[] = []
  const failures: Array<{ failure: InjectedFailure; left: number }> = []

  // Following a feed is a row with an id of its own, and so is each folder a feed is in. A feed
  // followed again is another object in the account, so it gets another row.
  let lastRow = 7_000_000
  const subscriptionIds = new WeakMap<MockFeed, string>()
  const taggingIds = new WeakMap<MockFeed, Map<string, string>>()
  const newRow = (): string => String(++lastRow)
  /** Tags are shared by all of Feedbin's readers, and stay when nobody uses them. */
  const knownTags = new Set<string>()
  const generated = new Set<string>()

  function subscriptionId(feed: MockFeed): string {
    const id = subscriptionIds.get(feed) ?? newRow()
    subscriptionIds.set(feed, id)
    return id
  }

  interface Tagging {
    id: string
    feed: MockFeed
    name: string
  }

  function taggings(): Tagging[] {
    return account.feedList().flatMap((feed) => {
      const before = taggingIds.get(feed)
      const now = new Map(feed.folderNames.map((name) => [name, before?.get(name) ?? newRow()]))
      taggingIds.set(feed, now)
      return [...now].map(([name, id]) => {
        knownTags.add(name)
        return { id, feed, name }
      })
    })
  }

  const taggingOf = ({ id, feed, name }: Tagging): Record<string, unknown> => ({
    id: idValue(id),
    feed_id: idValue(feed.remoteId),
    name
  })

  /** A conditional GET of one structure resource. */
  function conditional(req: RecordedRequest, etag: string, body: () => unknown): Reply {
    if (req.headers['if-none-match'] === etag) return empty(304, { etag })
    return json(200, body(), { etag })
  }

  const crashed = (): Reply => ({
    statusCode: 404,
    data: '<h1>Not found</h1>',
    responseOptions: { headers: { 'content-type': 'text/html' } }
  })
  const said = (status: number): Reply => json(status, { status, message: null, errors: [] })

  /** Asked to follow an address. Anything it can't make a feed of is a 404, whatever the cause. */
  function subscribe(url: unknown): Reply {
    if (typeof url !== 'string') return said(400)
    if (account.unreadable.has(url)) return said(404)
    const feedUrl = account.redirects.get(url) ?? url
    const followed = account.feedList().find((f) => f.feedUrl === feedUrl)
    const feed = followed ?? account.addFeed({ feedUrl })
    const id = subscriptionId(feed)
    const location = `${FEEDBIN_ORIGIN}/v2/subscriptions/${id}.json`
    return json(followed ? 302 : 201, subscriptionOf(feed, id), { location })
  }

  function onSubscription(req: RecordedRequest, id: string, body: () => WireBody): Reply {
    const feed = account.feedList().find((f) => subscriptionId(f) === id)
    // The documentation says 403; the source looks the row up in a way that answers 404.
    if (!feed) return said(req.method === 'GET' ? 403 : 404)
    if (req.method === 'GET') return json(200, subscriptionOf(feed, id))
    if (req.method === 'DELETE' && generated.has(feed.remoteId)) {
      account.setFeedFolders(feed.remoteId, [])
      return empty(204)
    }
    if (req.method === 'DELETE') {
      account.removeFeed(feed.remoteId)
      return empty(204)
    }
    const { title } = body()
    if (typeof title !== 'string') return said(400)
    if (generated.has(feed.remoteId)) return json(200, { ...subscriptionOf(feed, id), title })
    account.renameFeed(feed.remoteId, title)
    return json(200, subscriptionOf(feed, id))
  }

  function addTagging({ feed_id: feedId, name }: WireBody): Reply {
    if (!(feedId instanceof WireInteger) || typeof name !== 'string' || name.trim() === '')
      return said(400)
    const feed = account.feeds.get(feedId.digits)
    if (!feed) return said(403)
    const names = name
      .split(',')
      .map(strip)
      .filter((part) => part !== '')
    const isThere = feed.folderNames.includes(strip(name))
    if (!isThere) account.setFeedFolders(feed.remoteId, [...feed.folderNames, ...names])
    const made = taggings().find((t) => t.feed === feed && t.name === names[0])
    return made ? json(isThere ? 302 : 201, taggingOf(made)) : said(400)
  }

  function removeTagging(id: string): Reply {
    const tagging = taggings().find((t) => t.id === id)
    if (!tagging) return said(403)
    const { feed, name } = tagging
    account.setFeedFolders(
      feed.remoteId,
      feed.folderNames.filter((n) => n !== name)
    )
    return empty(204)
  }

  function renameTag({ old_name: from, new_name: to }: WireBody): Reply {
    taggings()
    if (typeof from !== 'string' || !knownTags.has(from)) return crashed()
    const name = strip(String(to)).replaceAll(',', '')
    if (name !== '' && [...name].length <= 255) {
      for (const feed of account.feedList()) {
        const ids = taggingIds.get(feed)
        const id = ids?.get(from)
        if (id !== undefined) ids?.set(name, id)
      }
      account.renameFolder(from, name)
    }
    return json(200, taggings().map(taggingOf))
  }

  function removeTag({ name }: WireBody): Reply {
    taggings()
    if (typeof name !== 'string' || !knownTags.has(name)) return crashed()
    account.removeFolder(name)
    return json(200, taggings().map(taggingOf))
  }

  /** The changes to feeds and folders; undefined for any other request. */
  function change(req: RecordedRequest): Reply | undefined {
    const body = (): WireBody => parseLossless(req.body ?? '{}') as WireBody
    const [, kind, id] =
      /^\/v2\/(subscriptions|taggings|tags)(?:\/(\d+))?\.json$/.exec(req.path) ?? []
    if (!kind) return undefined
    if (req.method === 'GET')
      return kind === 'subscriptions' && id !== undefined
        ? onSubscription(req, id, body)
        : undefined
    const hasBody = !(req.method === 'DELETE' && id !== undefined)
    if (hasBody && req.headers['content-type'] !== WRITE_TYPE) return said(415)
    switch (`${req.method} ${kind}${id === undefined ? '' : '/id'}`) {
      case 'POST subscriptions':
        return subscribe(body().feed_url)
      case 'PATCH subscriptions/id':
      case 'DELETE subscriptions/id':
        return onSubscription(req, id, body)
      case 'POST taggings':
        return addTagging(body())
      case 'DELETE taggings/id':
        return removeTagging(id)
      case 'POST tags':
        return renameTag(body())
      case 'DELETE tags':
        return removeTag(body())
      default:
        return undefined
    }
  }

  function entries(req: RecordedRequest, list = account.entryList()): Reply {
    if (req.query.ids !== undefined) {
      const wanted = req.query.ids.split(',')
      if (wanted.length > MAX_IDS || wanted.some((id) => !/^\d+$/.test(id))) return empty(400)
      const set = new Set(wanted)
      return json(
        200,
        list
          .filter((e) => set.has(e.remoteId))
          .reverse()
          .map(entryOf)
      )
    }
    const perPage = Number(req.query.per_page ?? '100')
    const page = Number(req.query.page ?? '1')
    if (!Number.isInteger(perPage) || perPage < 1 || perPage > MAX_PER_PAGE) return empty(400)
    if (!Number.isInteger(page) || page < 1) return empty(400)
    let matching = list
    if (req.query.since !== undefined) {
      const since = msOf(req.query.since)
      if (!Number.isFinite(since)) return empty(400)
      matching = list.filter((e) => Date.parse(e.createdAt) > since)
    }
    const newestFirst = [...matching].reverse()
    const start = (page - 1) * perPage
    if (page > 1 && start >= newestFirst.length) return json(404, { status: 404 })
    return json(200, newestFirst.slice(start, start + perPage).map(entryOf))
  }

  function write(req: RecordedRequest, key: 'unread_entries' | 'starred_entries'): Reply {
    if (req.headers['content-type'] !== WRITE_TYPE) return empty(415)
    let parsed: unknown
    try {
      parsed = parseLossless(req.body ?? '')
    } catch {
      return empty(400)
    }
    const ids = (parsed as Record<string, unknown> | null)?.[key]
    // Feedbin's ids are integers: a quoted id is refused.
    if (!Array.isArray(ids) || ids.length > MAX_WRITE_IDS) return empty(400)
    if (!ids.every((id) => id instanceof WireInteger)) return empty(400)
    const list = ids.map((id: WireInteger) => id.digits)
    let known: string[]
    if (key === 'unread_entries') {
      known = req.method === 'DELETE' ? account.markRead(list) : account.markUnread(list)
    } else {
      known = req.method === 'POST' ? account.star(list) : account.unstar(list)
    }
    return json(200, known.map(idValue))
  }

  function route(req: RecordedRequest): Reply {
    const head = failures[0]
    if (head) {
      head.left--
      if (head.left <= 0) failures.shift()
      return failureReply(head.failure)
    }
    const raw = mock.before?.(req)
    if (raw)
      return {
        statusCode: raw.status,
        data: raw.body ?? '',
        responseOptions: { headers: { 'content-type': raw.type ?? 'application/json' } }
      }
    const changed = change(req)
    if (changed) return changed
    const ofFeed = /^\/v2\/feeds\/(\d+)\/entries\.json$/.exec(req.path)?.[1]
    if (req.method === 'GET' && ofFeed !== undefined) {
      if (!account.feeds.has(ofFeed)) return said(404)
      return entries(
        req,
        account.entryList().filter((e) => e.remoteFeedId === ofFeed)
      )
    }
    const { versions } = account
    const route = `${req.method} ${req.path}`
    switch (route) {
      case 'GET /v2/authentication.json':
        return empty(200)
      case 'GET /v2/subscriptions.json':
        return conditional(req, `"subscriptions-${account.feedList().map(subscriptionId)}"`, () =>
          account.feedList().map((feed) => subscriptionOf(feed, subscriptionId(feed)))
        )
      case 'GET /v2/taggings.json':
        return conditional(req, `"taggings-${taggings().map((t) => t.id)}"`, () =>
          taggings().map(taggingOf)
        )
      case 'GET /v2/icons.json':
        return conditional(req, `"icons-${versions.icons}"`, () => {
          const seen = new Set<string>()
          const icons: Array<{ host: string; url: string }> = []
          for (const feed of account.feedList()) {
            const host = hostOf(feed.siteUrl)
            if (feed.iconUrl === undefined || host === null || seen.has(host)) continue
            seen.add(host)
            icons.push({ host, url: feed.iconUrl })
          }
          return icons
        })
      case 'GET /v2/entries.json':
        return entries(req)
      case 'GET /v2/unread_entries.json':
        return json(200, [...account.unread].map(idValue))
      case 'GET /v2/starred_entries.json':
        return json(200, [...account.starred].map(idValue))
      case 'POST /v2/unread_entries.json':
      case 'DELETE /v2/unread_entries.json':
        return write(req, 'unread_entries')
      case 'POST /v2/starred_entries.json':
      case 'DELETE /v2/starred_entries.json':
        return write(req, 'starred_entries')
      default:
        return json(404, { status: 404 })
    }
  }

  agent
    .get(FEEDBIN_ORIGIN)
    .intercept({ path: () => true, method: () => true })
    .reply((opts) => {
      const url = new URL(opts.path, FEEDBIN_ORIGIN)
      const req: RecordedRequest = {
        method: opts.method,
        path: url.pathname,
        rawQuery: url.search.replace(/^\?/, ''),
        query: Object.fromEntries(url.searchParams),
        headers: headersOf(opts.headers),
        body: opts.body === undefined || opts.body === null ? null : String(opts.body)
      }
      requests.push(req)
      return route(req)
    })
    .persist()

  const mock: MockFeedbin = {
    agent,
    requests,
    inject(failure) {
      failures.push({ failure, left: Math.max(1, failure.times ?? 1) })
    },
    before: null,
    generated,
    taggings,
    close: () => agent.close()
  }
  return mock
}

export const MOCK_USER = 'reader@example.com'
export const MOCK_PASSWORD = 'correct horse battery staple'

/** The adapter over the mock, as a provider contract harness. */
export function feedbinHarness(
  account: MockAccount
): ProviderHarness & { mock: MockFeedbin; validators: Record<string, string> } {
  const mock = createMockFeedbin(account)
  const provider = createFeedbinProvider()
  const validators: Record<string, string> = {}
  return {
    provider,
    mock,
    validators,
    context(options = {}) {
      const signal = options.signal ?? new AbortController().signal
      const http = createSyncTransport({
        origin: FEEDBIN_ORIGIN,
        auth: basicAuth(MOCK_USER, MOCK_PASSWORD),
        dispatcher: mock.agent,
        signal
      })
      return { http, signal, validators }
    },
    inject: (failure) => mock.inject(failure),
    requestLog: () => mock.requests,
    supportsNotModified: true,
    ids: 'numeric',
    pageSize: 100,
    manage: MANAGE_RULES.feedbin,
    dispose: () => mock.close()
  }
}
