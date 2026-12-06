// A Feedbin API v2 server for tests: undici MockAgent interceptors over a neutral MockAccount,
// read LIVE at request time (the contract suite fills and changes the account after the harness is
// made). It honours what the adapter relies on: `since` (created after), `page` and `per_page`
// (newest first, 404 past the end), `ids`, an ETag per structure resource (from the account's
// `versions`) with `If-None-Match` → 304, the JSON content type on writes (else 415), and id echo
// on writes (ids the account doesn't have are left out). Ids go out as bare JSON numbers of any
// size, as Feedbin's do, and write bodies are read losslessly.
//
// Failures queued with `inject` answer the next requests, counted per HTTP request.
import { MockAgent } from 'undici'
import type { InjectedFailure, ProviderHarness } from '../../providerContract'
import type { MockAccount, MockEntry, MockFeed } from '../../testing/mockAccount'
import { basicAuth } from '../../auth/basic'
import { createSyncTransport } from '../../transport'
import { SERVICES } from '../../../../shared/sync/services'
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
  close(): Promise<void>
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

function subscriptionOf(feed: MockFeed, index: number): Record<string, unknown> {
  return {
    id: idValue(String(index + 1)),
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

  /** A conditional GET of one structure resource. */
  function conditional(req: RecordedRequest, etag: string, body: () => unknown): Reply {
    if (req.headers['if-none-match'] === etag) return empty(304, { etag })
    return json(200, body(), { etag })
  }

  function entries(req: RecordedRequest): Reply {
    const list = account.entryList()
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
    const { versions } = account
    const route = `${req.method} ${req.path}`
    switch (route) {
      case 'GET /v2/authentication.json':
        return empty(200)
      case 'GET /v2/subscriptions.json':
        return conditional(req, `"subscriptions-${versions.feeds}"`, () =>
          account.feedList().map(subscriptionOf)
        )
      case 'GET /v2/taggings.json':
        return conditional(req, `"taggings-${versions.folders}"`, () => {
          let id = 0
          return account.feedList().flatMap((feed) =>
            feed.folderNames.map((name) => ({
              id: ++id,
              feed_id: idValue(feed.remoteId),
              name
            }))
          )
        })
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

  return {
    agent,
    requests,
    inject(failure) {
      failures.push({ failure, left: Math.max(1, failure.times ?? 1) })
    },
    close: () => agent.close()
  }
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
    dispose: () => mock.close()
  }
}
