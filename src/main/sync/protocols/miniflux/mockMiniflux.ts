// A Miniflux REST API server for tests: undici MockAgent interceptors over a neutral MockAccount,
// read LIVE at request time. It honours what the adapter relies on, from the API reference:
// `X-Auth-Token` (else 401), `GET /v1/me`, `GET /v1/feeds` (every feed in a category; a feed the
// account holds outside any folder is in "All", as on a new Miniflux account), and
// `GET /v1/entries` with `status`, `starred`, `after_entry_id`, `before_entry_id`,
// `changed_after` (strictly after, whole seconds), `order` (`id` or `changed_at`), `direction`,
// `limit` (at most 1,000, else 400) and `offset`, answering `{ total, entries }`; and
// `PUT /v1/entries` with `entry_ids` and `status` or `starred`, answering 204 and ignoring ids the
// account doesn't have. The server sits under a sub-path, as one behind a reverse proxy may.
//
// Feeds and categories can be changed, with the statuses and checks of Miniflux 2.3.7's source:
// `400` for a request it won't take, a taken name in any capitals included, `404` for an id it
// doesn't have, and `500` with a message for a feed it can't fetch or finds it has once it has
// followed a redirect. Deleting a category deletes its feeds and their articles. Raven must never
// let that happen, so `close()` throws when it did, which fails the test whatever it asserts.
// Messages carry `MESSAGE_MARK`, to show that none of the server's own words are kept.
//
// The clock: an entry's `changed_at` is `CLOCK_START` plus a minute per account sequence number of
// the change that last touched it, so changes land on Miniflux's whole seconds a minute apart. Timestamps go out with
// a non-UTC offset and microseconds, as Miniflux writes them.
import { MockAgent } from 'undici'
import type { InjectedFailure, ProviderHarness } from '../../providerContract'
import type { MockAccount, MockEntry, MockFeed, MockFolder } from '../../testing/mockAccount'
import { tokenHeaderAuth } from '../../auth/tokenHeader'
import { createSyncTransport } from '../../transport'
import { MANAGE_RULES, SERVICES } from '../../../../shared/sync/services'
import { createMinifluxProvider, type MinifluxOptions } from './adapter'

export interface RecordedRequest {
  method: string
  /** The path without the query. */
  path: string
  rawQuery: string
  query: Record<string, string>
  /** Lower-cased names. */
  headers: Record<string, string>
  body: string | null
}

function headersOf(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 2) out[String(raw[i]).toLowerCase()] = String(raw[i + 1])
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k.toLowerCase()] = String(v)
    }
  }
  return out
}

export const MINIFLUX_HOST = 'https://reader.example.test'
/** The account's server address as the reader saved it: under a sub-path. */
export const MINIFLUX_SERVER = `${MINIFLUX_HOST}/miniflux`
export const MOCK_TOKEN = 'mf-api-token-SECRET-0123456789'
export const DEFAULT_FOLDER = 'All'
/** Second 0 of the mock clock; `changed_at` is this plus `CLOCK_STEP_SEC` per sequence number. */
export const CLOCK_START = Date.parse('2026-11-01T00:00:00.000Z')
export const CLOCK_STEP_SEC = 60

const auth = SERVICES.miniflux.auth
const TOKEN_HEADER = auth.kind === 'token-header' ? auth.header : 'X-Auth-Token'

/** In every message the server writes about a change. */
export const MESSAGE_MARK = 'words-of-the-server'

/** An answer that isn't the server's own, such as a reverse proxy's error page. */
export interface RawAnswer {
  status: number
  body?: string
  type?: string
}

export interface MockMiniflux {
  readonly agent: MockAgent
  readonly requests: RecordedRequest[]
  inject(failure: InjectedFailure): void
  /**
   * Runs before the server sees each request, so a test can be another app that changes the
   * account just then. What it returns is answered instead.
   */
  before: ((req: RecordedRequest) => RawAnswer | void) | null
  close(): Promise<void>
}

interface Reply {
  statusCode: number
  data: string
  responseOptions: { headers: Record<string, string> }
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }
const MAX_LIMIT = 1000

type RawJson = (text: string) => unknown
const rawJSON = (JSON as unknown as { rawJSON: RawJson }).rawJSON
const idValue = (id: string): unknown => rawJSON(id)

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
      return json(401, { error_message: 'access unauthorized' })
    case 'rate-limit':
      return empty(
        429,
        failure.retryAfterSeconds === undefined
          ? {}
          : { 'retry-after': String(failure.retryAfterSeconds) }
      )
    case 'server':
      return json(500, { error_message: 'internal error' })
    case 'malformed':
      return json(200, { unexpected: 'shape' })
  }
}

/** `2026-11-01T00:00:00.000Z` → `2026-10-31T19:00:00.000000-05:00`, Miniflux's local form. */
export function minifluxTime(ms: number): string {
  const local = new Date(ms - 5 * 3_600_000).toISOString()
  return local.replace(/\.(\d{3})Z$/, '.$1000-05:00')
}

const compareIds = (a: string, b: string): number =>
  a.length !== b.length ? a.length - b.length : a < b ? -1 : a > b ? 1 : 0

/** A JSON integer of any size, as its exact digits. */
class WireInteger {
  constructor(readonly digits: string) {}
}

function parseLossless(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' && context?.source !== undefined && /^\d+$/.test(context.source)
      ? new WireInteger(context.source)
      : value
  ) as unknown
}

export function createMockMiniflux(account: MockAccount): MockMiniflux {
  const agent = new MockAgent()
  agent.disableNetConnect()
  const requests: RecordedRequest[] = []
  const failures: Array<{ failure: InjectedFailure; left: number }> = []
  const base = new URL(MINIFLUX_SERVER).pathname
  /** Feeds that were deleted with their category. */
  const lostFeeds: string[] = []
  account.keepsFolders = true
  account.addFolder(DEFAULT_FOLDER)

  const folderNameOf = (feed: MockFeed): string => feed.folderNames[0] ?? DEFAULT_FOLDER
  const categoryById = (id: string): MockFolder | undefined =>
    account.folderList().find((f) => f.remoteId === id)
  const wireCategory = ({ remoteId, name }: MockFolder): Record<string, unknown> => ({
    id: idValue(remoteId),
    title: name,
    user_id: 1,
    hide_globally: false
  })
  const inCategory = ({ name }: MockFolder): MockFeed[] =>
    account.feedList().filter((f) => folderNameOf(f) === name)
  /** Postgres compares `lower(title)`. */
  const isTaken = (title: string, except?: string): boolean =>
    account
      .folderList()
      .some((f) => f.remoteId !== except && f.name.toLowerCase() === title.toLowerCase())

  /** The account sequence that last touched each entry. */
  function lastTouched(): Map<string, number> {
    const out = new Map<string, number>()
    for (const change of account.log) out.set(change.remoteId, change.seq)
    return out
  }

  const changedSecOf = (touched: Map<string, number>, entry: MockEntry): number =>
    Math.floor(CLOCK_START / 1000) + CLOCK_STEP_SEC * (touched.get(entry.remoteId) ?? entry.created)

  function feedOf(feed: MockFeed): Record<string, unknown> {
    return {
      id: idValue(feed.remoteId),
      user_id: 1,
      feed_url: feed.feedUrl,
      site_url: feed.siteUrl,
      title: feed.title,
      // The source has these too, and Raven must never let them out.
      username: 'feed-user',
      password: 'feed-password-SECRET',
      category: wireCategory(account.addFolder(folderNameOf(feed)))
    }
  }

  function entryOf(entry: MockEntry, touched: Map<string, number>): Record<string, unknown> {
    return {
      id: idValue(entry.remoteId),
      user_id: 1,
      feed_id: idValue(entry.remoteFeedId),
      status: account.isRead(entry.remoteId) ? 'read' : 'unread',
      hash: `h${entry.remoteId}`,
      title: entry.title ?? '',
      url: entry.url,
      comments_url: '',
      published_at: minifluxTime(Date.parse(entry.publishedAt)),
      created_at: minifluxTime(Date.parse(entry.createdAt)),
      changed_at: new Date(changedSecOf(touched, entry) * 1000).toISOString(),
      content: entry.contentHtml ?? '',
      author: entry.author ?? '',
      share_code: '',
      starred: account.isStarred(entry.remoteId),
      reading_time: 1,
      enclosures: entry.enclosure
        ? [{ id: 1, url: entry.enclosure.url, mime_type: entry.enclosure.type, size: 0 }]
        : null,
      tags: []
    }
  }

  function list(req: RecordedRequest): Reply {
    const q = req.query
    const limit = q.limit === undefined ? 100 : Number(q.limit)
    if (!Number.isInteger(limit) || limit < 0 || limit > MAX_LIMIT) return json(400, {})
    const offset = q.offset === undefined ? 0 : Number(q.offset)
    if (!Number.isInteger(offset) || offset < 0) return json(400, {})
    const touched = lastTouched()
    let rows = account.entryList()
    if (q.status !== undefined) {
      rows = rows.filter((e) => (q.status === 'unread') === !account.isRead(e.remoteId))
    }
    if (q.starred === 'true') rows = rows.filter((e) => account.isStarred(e.remoteId))
    if (q.after_entry_id !== undefined) {
      rows = rows.filter((e) => compareIds(e.remoteId, q.after_entry_id) > 0)
    }
    if (q.before_entry_id !== undefined) {
      rows = rows.filter((e) => compareIds(e.remoteId, q.before_entry_id) < 0)
    }
    if (q.changed_after !== undefined) {
      const after = Number(q.changed_after)
      if (!Number.isInteger(after)) return json(400, {})
      rows = rows.filter((e) => changedSecOf(touched, e) > after)
    }
    const desc = q.direction === 'desc'
    const order = q.order ?? 'published_at'
    rows = [...rows].sort((a, b) => {
      let c: number
      if (order === 'changed_at') {
        c = changedSecOf(touched, a) - changedSecOf(touched, b)
        if (c === 0) c = compareIds(a.remoteId, b.remoteId)
      } else c = compareIds(a.remoteId, b.remoteId)
      return desc ? -c : c
    })
    const total = rows.length
    const pageRows = rows.slice(offset, offset + (limit === 0 ? MAX_LIMIT : limit))
    return json(200, { total, entries: pageRows.map((e) => entryOf(e, touched)) })
  }

  function update(req: RecordedRequest): Reply {
    let parsed: unknown
    try {
      parsed = parseLossless(req.body ?? '')
    } catch {
      return json(400, { error_message: 'bad json' })
    }
    const o = parsed as Record<string, unknown> | null
    const ids = o?.entry_ids
    if (!Array.isArray(ids) || ids.length === 0) return json(400, {})
    if (!ids.every((id) => id instanceof WireInteger)) return json(400, {})
    const list = ids.map((id: WireInteger) => id.digits)
    if (o?.status === undefined && o?.starred === undefined) return json(400, {})
    if (o.status === 'read') account.markRead(list)
    else if (o.status === 'unread') account.markUnread(list)
    else if (o.status !== undefined) return json(400, {})
    if (o.starred === true) account.star(list)
    else if (o.starred === false) account.unstar(list)
    else if (o.starred !== undefined) return json(400, {})
    return empty(204)
  }

  const said = (statusCode: number, message: string): Reply =>
    json(statusCode, { error_message: `${message} (${MESSAGE_MARK})` })
  const notThere = (): Reply => said(404, 'resource not found')

  function createFeed(body: Record<string, unknown>): Reply {
    const url = body.feed_url
    if (typeof url !== 'string' || !/^https?:/i.test(url)) return said(400, 'invalid feed url')
    const has = (address: string): boolean => account.feedList().some((f) => f.feedUrl === address)
    if (has(url)) return said(400, `${url} already exists`)
    const id = body.category_id
    const category = id instanceof WireInteger ? categoryById(id.digits) : undefined
    if (!category) return said(400, 'this category does not exist')
    const feedUrl = account.redirects.get(url) ?? url
    if (account.unreadable.has(url)) return said(500, `unable to fetch ${url}`)
    if (has(feedUrl)) return said(500, 'this feed already exists')
    const { remoteId } = account.addFeed({ feedUrl, folderNames: [category.name] })
    return json(201, { feed_id: idValue(remoteId) })
  }

  function updateFeed(feed: MockFeed, body: Record<string, unknown>): Reply {
    const { title, category_id: id } = body
    if (title !== undefined && (typeof title !== 'string' || title === ''))
      return said(400, 'the title cannot be empty')
    const category = id instanceof WireInteger ? categoryById(id.digits) : undefined
    if (id !== undefined && !category) return said(400, 'this category does not exist')
    if (category) account.setFeedFolders(feed.remoteId, [category.name])
    if (typeof title === 'string') account.renameFeed(feed.remoteId, title)
    return json(201, feedOf(feed))
  }

  function nameCategory(body: Record<string, unknown>, category?: MockFolder): Reply {
    const { title } = body
    if (typeof title !== 'string' || title === '') return said(400, 'the title is mandatory')
    if (isTaken(title, category?.remoteId)) return said(400, `${title} already exists`)
    if (!category) return json(201, wireCategory(account.addFolder(title)))
    for (const feed of inCategory(category)) account.setFeedFolders(feed.remoteId, [category.name])
    account.renameFolder(category.name, title)
    return json(201, wireCategory({ ...category, name: title }))
  }

  function removeCategory(category: MockFolder): Reply {
    for (const { remoteId } of inCategory(category)) {
      lostFeeds.push(remoteId)
      account.removeFeed(remoteId)
    }
    account.removeFolder(category.name)
    return empty(204)
  }

  /** `/v1/feeds…` and `/v1/categories…`, apart from the list of all feeds. */
  function manage(req: RecordedRequest, path: string): Reply {
    const [, , kind, id, rest] = path.split('/')
    let body: Record<string, unknown> = {}
    if (req.body !== null) {
      if (!req.headers['content-type']?.startsWith('application/json')) return said(415, 'no json')
      body = parseLossless(req.body) as Record<string, unknown>
    }
    if (kind === 'feeds') {
      if (id === undefined) return req.method === 'POST' ? createFeed(body) : notThere()
      const feed = account.feeds.get(id)
      if (!feed || rest !== undefined) return notThere()
      if (req.method === 'PUT') return updateFeed(feed, body)
      if (req.method !== 'DELETE') return notThere()
      account.removeFeed(id)
      return empty(204)
    }
    if (kind !== 'categories') return notThere()
    if (id === undefined) {
      if (req.method === 'POST') return nameCategory(body)
      const list = account.folderList().sort((a, b) => (a.name < b.name ? -1 : 1))
      return json(200, list.map(wireCategory))
    }
    const category = categoryById(id)
    if (!category) return notThere()
    if (rest === 'feeds' && req.method === 'GET') return json(200, inCategory(category).map(feedOf))
    if (rest !== undefined) return notThere()
    if (req.method === 'PUT') return nameCategory(body, category)
    return req.method === 'DELETE' ? removeCategory(category) : notThere()
  }

  function route(req: RecordedRequest): Reply {
    const head = failures[0]
    if (head) {
      head.left--
      if (head.left <= 0) failures.shift()
      return failureReply(head.failure)
    }
    if (req.headers[TOKEN_HEADER.toLowerCase()] !== MOCK_TOKEN) {
      return json(401, { error_message: 'access unauthorized' })
    }
    if (!req.path.startsWith(`${base}/`)) return json(404, { error_message: 'not found' })
    const path = req.path.slice(base.length)
    switch (`${req.method} ${path}`) {
      case 'GET /v1/me':
        return json(200, { id: 1, username: 'reader', is_admin: false })
      case 'GET /v1/feeds':
        return json(200, account.feedList().map(feedOf))
      case 'GET /v1/entries':
        return list(req)
      case 'PUT /v1/entries':
        return update(req)
      default:
        return manage(req, path)
    }
  }

  const mock: MockMiniflux = {
    agent,
    requests,
    before: null,
    inject(failure) {
      failures.push({ failure, left: Math.max(1, failure.times ?? 1) })
    },
    async close() {
      await agent.close()
      if (lostFeeds.length > 0)
        throw new Error(`mock miniflux: a category was deleted with ${lostFeeds.length} feeds`)
    }
  }

  agent
    .get(MINIFLUX_HOST)
    .intercept({ path: () => true, method: () => true })
    .reply((opts) => {
      const url = new URL(opts.path, MINIFLUX_HOST)
      const req: RecordedRequest = {
        method: opts.method,
        path: url.pathname,
        rawQuery: url.search.replace(/^\?/, ''),
        query: Object.fromEntries(url.searchParams),
        headers: headersOf(opts.headers),
        body: opts.body === undefined || opts.body === null ? null : String(opts.body)
      }
      requests.push(req)
      const raw = mock.before?.(req)
      if (!raw) return route(req)
      const headers = { 'content-type': raw.type ?? 'text/plain' }
      return { statusCode: raw.status, data: raw.body ?? '', responseOptions: { headers } }
    })
    .persist()

  return mock
}

/** The adapter over the mock, as a provider contract harness. */
export function minifluxHarness(
  account: MockAccount,
  options: Pick<MinifluxOptions, 'pageSize' | 'pause'> = {}
): ProviderHarness & { mock: MockMiniflux; validators: Record<string, string> } {
  const mock = createMockMiniflux(account)
  const pageSize = options.pageSize ?? 25
  const provider = createMinifluxProvider({ pageSize, pause: options.pause ?? (async () => {}) })
  const validators: Record<string, string> = {}
  return {
    provider,
    mock,
    validators,
    context(o = {}) {
      const signal = o.signal ?? new AbortController().signal
      const http = createSyncTransport({
        origin: MINIFLUX_SERVER,
        auth: tokenHeaderAuth(TOKEN_HEADER, MOCK_TOKEN),
        dispatcher: mock.agent,
        signal
      })
      return { http, signal, validators }
    },
    inject: (failure) => mock.inject(failure),
    requestLog: () => mock.requests,
    supportsNotModified: false,
    ids: 'numeric',
    pageSize,
    carries: { summary: false, duration: false },
    defaultFolder: DEFAULT_FOLDER,
    manage: MANAGE_RULES.miniflux,
    dispose: () => mock.close()
  }
}
