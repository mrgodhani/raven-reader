// A Google Reader API server for tests, shaped on FreshRSS's greader.php (the plan's T0 notes):
// undici MockAgent interceptors over a neutral MockAccount, read LIVE at request time. It serves,
// under `/api/greader.php`:
// - `POST /accounts/ClientLogin` (form `Email`, `Passwd`): the `SID`, `LSID` and `Auth` lines, or
//   401 with `Google-Bad-Token: true`.
// - Everything under `/reader/api/0/` needs `Authorization: GoogleLogin auth=<session>`, else 401.
// - `GET token` (the write token as text), `GET user-info`, `GET subscription/list`.
// - `GET stream/contents/user/-/state/com.google/reading-list` with `r=o`, `n`, `ot` and `c`. An
//   item is in the `ot` window when it was crawled at or after `ot` (inclusive, as FreshRSS's id
//   comparison is) OR when it was read or starred since it arrived, since FreshRSS also matches
//   `ot` against the modified date. The continuation is the last item's decimal id.
// - `GET stream/items/ids` with `s`, `xt`, `n` and `c`; `POST stream/items/contents` with `i`.
// - `POST edit-tag` with `i`, `a` or `r`, and the write token `T` (else 401); ids the account
//   doesn't have are ignored, and the answer is `OK`.
// - `GET tag/list`: every folder and article label, the default folder included. Empty folders are
//   listed since 1.25.0; before, they only stand in the way of their names.
// - `POST subscription/quickadd`, `subscription/edit`, `rename-tag` and `disable-tag`. They answer
//   as 1.31.1 does, or with `isOld` as 1.24.3 does, which says `OK` to a rename it didn't make.
//
// The default folder holds every feed the account has in none. It is shown under a name in the
// reader's language, whatever name is stored for it, and only the stored one can be changed.
//
// Ids: entries are the account's decimal ids, written in the long hex form in item bodies. Feed
// stream ids are the account's feed ids as they are (FreshRSS's are `feed/<n>`, as in fixtures).
// A crawl time is the entry's `createdAt`.
import { MockAgent } from 'undici'
import type { InjectedFailure, ProviderHarness } from '../../providerContract'
import type { MockAccount, MockEntry, MockFeed } from '../../testing/mockAccount'
import { clientLoginAuth } from '../../auth/clientLogin'
import { createSyncTransport } from '../../transport'
import { MANAGE_RULES, SERVICES } from '../../../../shared/sync/services'
import { createGreaderProvider } from './adapter'
import { longItemId } from './map'

export interface RecordedRequest {
  method: string
  /** The path under the base path, without the query. */
  path: string
  query: URLSearchParams
  /** Lower-cased names. */
  headers: Record<string, string>
  form: URLSearchParams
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

export const GREADER_HOST = 'https://fresh.example.test'
/** The account's server address as the reader saved it: FreshRSS under a sub-path. */
export const GREADER_SERVER = `${GREADER_HOST}/freshrss/p`
export const MOCK_USER = 'reader'
export const MOCK_PASSWORD = 'api-PASSWORD-SECRET-0123'
const descriptor = SERVICES.freshrss.server
const BASE_PATH = descriptor.kind === 'user' ? (descriptor.basePath ?? '') : ''
const API = '/reader/api/0'

const READING_LIST = 'user/-/state/com.google/reading-list'
const READ = 'user/-/state/com.google/read'
const STARRED = 'user/-/state/com.google/starred'

/** The name FreshRSS stores for its default folder, and shows for it in English. */
export const DEFAULT_FOLDER = 'Uncategorized'

export interface GreaderServerOptions {
  /** Answers changes as 1.24.3 does. */
  isOld?: boolean
  /** What the default folder is called in the reader's language. */
  defaultFolder?: string
  /** Its names are the same in any capitals and accents, as on MySQL and MariaDB. */
  isMysql?: boolean
}

export interface MockGreader {
  readonly agent: MockAgent
  readonly requests: RecordedRequest[]
  /** Sessions and write tokens handed out, so a test can expire them. */
  readonly sessions: string[]
  readonly tokens: string[]
  /** Article labels. A folder can't have the name of one. */
  readonly labels: Set<string>
  /** Folders without feeds. Moving a folder's last feed away leaves one. */
  readonly emptyFolders: Set<string>
  /** The stored name of the default folder, which nothing shows. */
  readonly storedDefault: string
  /** Runs before each request under the API; an answer it returns is sent instead of the real one. */
  before: ((req: RecordedRequest) => Reply | void) | null
  /** Forgets every session and token, as a server restart or a password change would. */
  expireSessions(): void
  inject(failure: InjectedFailure): void
  close(): Promise<void>
}

export interface Reply {
  statusCode: number
  data: string
  responseOptions: { headers: Record<string, string> }
}

const json = (value: unknown): Reply => ({
  statusCode: 200,
  data: JSON.stringify(value),
  responseOptions: { headers: { 'content-type': 'application/json; charset=UTF-8' } }
})

export const text = (
  statusCode: number,
  data: string,
  headers: Record<string, string> = {}
): Reply => ({
  statusCode,
  data,
  responseOptions: { headers: { 'content-type': 'text/plain; charset=UTF-8', ...headers } }
})

const unauthorized = (): Reply => text(401, 'Unauthorized!', { 'google-bad-token': 'true' })

function failureReply(failure: InjectedFailure): Reply {
  switch (failure.kind) {
    case 'auth':
      return unauthorized()
    case 'rate-limit':
      return text(
        429,
        '',
        failure.retryAfterSeconds === undefined
          ? {}
          : { 'retry-after': String(failure.retryAfterSeconds) }
      )
    case 'server':
      return text(500, 'Internal Server Error')
    case 'malformed':
      return json({ unexpected: 'shape' })
  }
}

const badRequest = (): Reply => text(400, 'Bad Request!')
const OK = (): Reply => text(200, 'OK')

/** PHP's `trim`. */
const trim = (value: string): string => value.replace(/^[\0\t\n\v\r ]+|[\0\t\n\v\r ]+$/g, '')

const storedBytes = (name: string): number =>
  Buffer.byteLength(
    name
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
  )

/** A name as it is stored: trimmed, and cut to 191 bytes once it is escaped. */
function stored(name: string): string {
  const chars = [...trim(name)]
  while (storedBytes(chars.join('')) > 191) chars.pop()
  return chars.join('')
}

/** `escapeToUnicodeAlternative`: how a feed's title is listed. */
const PUNCTUATION: Record<string, string> = {
  '&': '＆',
  '<': '＜',
  '>': '＞',
  "'": '’',
  '"': '＂',
  '^': '＾',
  '?': '？',
  '\\': '＼',
  '/': '／',
  ',': '，',
  ';': '；'
}
const listedTitle = (title: string): string =>
  title.replace(/[&<>'"^?\\/,;]/g, (c) => PUNCTUATION[c])

const LABEL = 'user/-/label/'

const isSignIn = (path: string): boolean =>
  path === '/accounts/ClientLogin' || path === `${API}/token`

export function createMockGreader(
  account: MockAccount,
  { isOld = false, defaultFolder = DEFAULT_FOLDER, isMysql = false }: GreaderServerOptions = {}
): MockGreader {
  const agent = new MockAgent()
  agent.disableNetConnect()
  const requests: RecordedRequest[] = []
  const failures: Array<{ failure: InjectedFailure; left: number }> = []
  const sessions: string[] = []
  const tokens: string[] = []
  const live = { sessions: new Set<string>(), tokens: new Set<string>() }
  const base = new URL(GREADER_SERVER).pathname + BASE_PATH

  const labels = new Set<string>()
  const emptyFolders = new Set<string>()
  let storedDefault = DEFAULT_FOLDER

  /** The folders but the default one, by their names. */
  const folders = (): Set<string> =>
    new Set([...account.feedList().flatMap((f) => f.folderNames), ...emptyFolders])

  const collator = new Intl.Collator('und', { sensitivity: 'base' })
  /** The name a query for this one finds, or undefined. */
  const find = (names: Iterable<string>, name: string): string | undefined =>
    [...names].find((n) => n === name || (isMysql && collator.compare(n, name) === 0))
  const isStoredDefault = (name: string): boolean => find([storedDefault], name) !== undefined

  /** `searchByName`: '' for the default folder, null for none. */
  function findFolder(name: string): string | null {
    if (isStoredDefault(name) || (!isOld && name === defaultFolder)) return ''
    return find(folders(), name) ?? null
  }

  /** Makes a change that may take a folder's last feed out. The folder stays, empty. */
  function keepingFolders(change: () => void): void {
    const before = folders()
    change()
    const used = new Set(account.feedList().flatMap((f) => f.folderNames))
    for (const name of before) if (!used.has(name)) emptyFolders.add(name)
    for (const name of used) emptyFolders.delete(name)
  }

  function tagList(q: URLSearchParams): Reply {
    if (q.get('output') !== 'json') return text(501, 'Not Implemented!')
    const label = (type: string) => (name: string) => ({ id: LABEL + name, type })
    const listed = isOld
      ? new Set(account.feedList().map((f) => f.folderNames[0] ?? defaultFolder))
      : [defaultFolder, ...folders()]
    return json({
      tags: [{ id: STARRED }, ...[...listed].map(label('folder')), ...[...labels].map(label('tag'))]
    })
  }

  function quickadd(form: URLSearchParams): Reply {
    const url = form.get('quickadd')
    if (url === null) return badRequest()
    // The answer has no content type of its own, so PHP calls it a page.
    const said = (value: unknown): Reply => ({
      statusCode: 200,
      data: JSON.stringify(value),
      responseOptions: { headers: { 'content-type': 'text/html; charset=UTF-8' } }
    })
    const error = (message: string): Reply => said({ numResults: 0, error: message })
    const isUnchecked = !isOld && /(?:\b|_)json(?:\b|_)/i.test(url)
    if (account.unreadable.has(url) && !isUnchecked) return error(`Feed not added! ${url}`)
    const feedUrl = isUnchecked ? url : (account.redirects.get(url) ?? url)
    if (account.feedList().some((f) => f.feedUrl === feedUrl))
      return error(`Already subscribed! ${url}`)
    const feed = account.addFeed({ feedUrl })
    return said({
      numResults: 1,
      query: feedUrl,
      streamId: feed.remoteId,
      streamName: listedTitle(feed.title)
    })
  }

  /** The folder a move goes to, made if need be: '' for the default one, null for no move. */
  function folderToAdd(form: URLSearchParams): string | null {
    const add = form.get('a')
    if (!add?.startsWith('user/')) return form.get('r')?.startsWith(LABEL) ? '' : null
    const name = add.startsWith(LABEL) ? add.slice(LABEL.length) : ''
    if (name === '') return isOld ? null : ''
    if (!isOld && (name === DEFAULT_FOLDER || name === defaultFolder)) return ''
    const found = findFolder(name)
    if (found !== null) return found
    const made = stored(name)
    // A name in use fails, and then it is the default folder.
    if (find([...labels, ...folders()], made) !== undefined || isStoredDefault(made)) return ''
    emptyFolders.add(made)
    return made
  }

  function editSubscription(form: URLSearchParams): Reply {
    const id = form.get('s')
    const action = form.get('ac')
    if (id === null) return badRequest()
    const feed = account.feeds.get(id)
    if (action === 'unsubscribe') {
      if (!feed) return badRequest()
      keepingFolders(() => account.removeFeed(id))
      return OK()
    }
    if (action !== 'edit') return badRequest()
    const folder = folderToAdd(form)
    // A feed that isn't there is no error.
    if (feed && folder !== null)
      keepingFolders(() => account.setFeedFolders(id, folder === '' ? [] : [folder]))
    const title = form.get('t') ?? ''
    if (feed && title !== '') account.renameFeed(id, stored(title))
    return OK()
  }

  function renameTag(form: URLSearchParams): Reply {
    const s = trim(form.get('s') ?? '')
    const dest = trim(form.get('dest') ?? '')
    if (!s.startsWith(LABEL) || !dest.startsWith(LABEL)) return badRequest()
    const from = s.slice(LABEL.length)
    const to = stored(dest.slice(LABEL.length))
    const folder = findFolder(from)
    if (folder !== null) {
      if (!isOld && from === to) return OK()
      const others = [...folders(), ...(folder === '' ? [] : [storedDefault])]
      const isInUse = find([...labels, ...others.filter((n) => n !== folder)], to) !== undefined
      if (isInUse) return isOld ? OK() : badRequest()
      if (folder === '') storedDefault = to
      else {
        account.renameFolder(folder, to)
        if (emptyFolders.delete(folder)) emptyFolders.add(to)
      }
      return OK()
    }
    const found = find(labels, from)
    if (found === undefined) return badRequest()
    if (find([...folders(), storedDefault], to) !== undefined) return isOld ? OK() : badRequest()
    labels.delete(found)
    labels.add(to)
    return OK()
  }

  function disableTag(form: URLSearchParams): Reply {
    const s = form.get('s') ?? ''
    if (!s.startsWith(LABEL)) return badRequest()
    const name = s.slice(LABEL.length)
    const folder = findFolder(name)
    if (folder === null) return labels.delete(find(labels, name) ?? '') ? OK() : badRequest()
    if (folder !== '') {
      account.removeFolder(folder)
      emptyFolders.delete(folder)
    }
    return OK()
  }

  /** Entries read or starred since they arrived: FreshRSS's modified date has moved. */
  function modified(): Set<string> {
    const out = new Set<string>()
    for (const change of account.log) {
      if (change.kind === 'read' || change.kind === 'starred') out.add(change.remoteId)
    }
    return out
  }

  function feedOf(feed: MockFeed): Record<string, unknown> {
    const names = feed.folderNames.length === 0 ? [defaultFolder] : feed.folderNames
    return {
      id: feed.remoteId,
      title: listedTitle(feed.title),
      categories: names.map((name) => ({ id: LABEL + name, label: name })),
      url: feed.feedUrl,
      htmlUrl: feed.siteUrl,
      iconUrl: feed.iconUrl ?? ''
    }
  }

  function itemOf(entry: MockEntry): Record<string, unknown> {
    const feed = account.feeds.get(entry.remoteFeedId)
    const crawl = Date.parse(entry.createdAt)
    const categories = [READING_LIST]
    if (account.isRead(entry.remoteId)) categories.push(READ)
    if (account.isStarred(entry.remoteId)) categories.push(STARRED)
    for (const name of feed?.folderNames ?? []) categories.push(`user/-/label/${name}`)
    const item: Record<string, unknown> = {
      id: longItemId(entry.remoteId),
      crawlTimeMsec: String(crawl),
      timestampUsec: `${crawl}000`,
      published: Math.floor(Date.parse(entry.publishedAt) / 1000),
      title: entry.title ?? '',
      canonical: [{ href: entry.url }],
      alternate: [{ href: entry.url }],
      categories,
      origin: {
        streamId: entry.remoteFeedId,
        htmlUrl: feed?.siteUrl ?? '',
        title: feed?.title ?? ''
      },
      summary: { content: entry.contentHtml ?? '' }
    }
    if (entry.author) item.author = entry.author
    if (entry.enclosure) {
      item.enclosure = [{ href: entry.enclosure.url, type: entry.enclosure.type }]
    }
    return item
  }

  /** Pages a list in creation order (FreshRSS's id order) after the continuation `c`, an item's id. */
  function page<T extends { remoteId: string }>(
    rows: T[],
    q: URLSearchParams
  ): { rows: T[]; continuation?: string } | null {
    const n = Number(q.get('n') ?? '20')
    if (!Number.isInteger(n) || n < 1) return null
    let start = 0
    const c = q.get('c')
    if (c !== null) {
      if (!/^\d+$/.test(c)) return null
      const from = rows.findIndex((r) => BigInt(r.remoteId) >= BigInt(c))
      start = from === -1 ? rows.length : from
      // Its item was sent already. An old server takes the first one for it, whatever it is.
      if (isOld || rows[start]?.remoteId === c) start++
    }
    const slice = rows.slice(start, start + n)
    const more = start + n < rows.length
    return more ? { rows: slice, continuation: slice[slice.length - 1].remoteId } : { rows: slice }
  }

  function contents(q: URLSearchParams): Reply {
    if (q.get('r') !== 'o') return text(400, 'Bad Request')
    const ot = Number(q.get('ot') ?? '0')
    if (!Number.isInteger(ot)) return text(400, 'Bad Request')
    const touched = modified()
    const rows = account
      .entryList()
      .filter((e) => Date.parse(e.createdAt) >= ot * 1000 || touched.has(e.remoteId))
    const answer = page(rows, q)
    if (!answer) return text(400, 'Bad Request')
    const body: Record<string, unknown> = {
      id: READING_LIST,
      updated: Math.floor(Date.now() / 1000),
      items: answer.rows.map(itemOf)
    }
    if (answer.continuation) body.continuation = answer.continuation
    return json(body)
  }

  function itemIds(q: URLSearchParams): Reply {
    const s = q.get('s')
    const xt = q.get('xt')
    let rows = account.entryList()
    if (s === STARRED) rows = rows.filter((e) => account.isStarred(e.remoteId))
    else if (s !== READING_LIST) return text(400, 'Bad Request')
    if (xt === READ) rows = rows.filter((e) => !account.isRead(e.remoteId))
    else if (xt !== null) return text(400, 'Bad Request')
    const answer = page(rows, q)
    if (!answer) return text(400, 'Bad Request')
    const body: Record<string, unknown> = {
      itemRefs: answer.rows.map((e) => ({
        id: e.remoteId,
        directStreamIds: [],
        timestampUsec: `${Date.parse(e.createdAt)}000`
      }))
    }
    if (answer.continuation) body.continuation = answer.continuation
    return json(body)
  }

  function itemContents(form: URLSearchParams): Reply {
    const ids = form.getAll('i')
    if (ids.length === 0) return text(400, 'Bad Request')
    const items = ids
      .map((id) => account.entries.get(id))
      .filter((e): e is MockEntry => e !== undefined)
      .map(itemOf)
    return json({ id: 'user/-/state/com.google/reading-list', items })
  }

  function editTag(form: URLSearchParams): Reply {
    if (!live.tokens.has(form.get('T') ?? '')) return unauthorized()
    const ids = form.getAll('i').filter((id) => account.hasEntry(id))
    const add = form.get('a')
    const remove = form.get('r')
    if ((add === null) === (remove === null)) return text(400, 'Bad Request')
    if (add === READ) account.markRead(ids)
    else if (add === STARRED) account.star(ids)
    else if (remove === READ) account.markUnread(ids)
    else if (remove === STARRED) account.unstar(ids)
    else return text(400, 'Bad Request')
    return text(200, 'OK')
  }

  function route(req: RecordedRequest): Reply {
    // A malformed body is about the data the adapter reads; a malformed sign-in answer means a
    // server that isn't the API, which greader.test.ts covers on its own.
    const head = failures[0]
    if (head && !(head.failure.kind === 'malformed' && isSignIn(req.path))) {
      head.left--
      if (head.left <= 0) failures.shift()
      return failureReply(head.failure)
    }
    if (req.method === 'POST' && req.path === '/accounts/ClientLogin') {
      if (req.form.get('Email') !== MOCK_USER || req.form.get('Passwd') !== MOCK_PASSWORD) {
        return text(401, 'Error=BadAuthentication', { 'google-bad-token': 'true' })
      }
      const session = `${MOCK_USER}/session-${sessions.length + 1}-SECRET`
      sessions.push(session)
      live.sessions.add(session)
      return text(200, `SID=${session}\nLSID=null\nAuth=${session}\n`)
    }
    if (!req.path.startsWith(`${API}/`)) return text(404, 'Not Found')
    const auth = /^GoogleLogin auth=(.+)$/.exec(req.headers.authorization ?? '')
    if (!auth || !live.sessions.has(auth[1])) return unauthorized()
    const instead = mock.before?.(req)
    if (instead) return instead
    const path = req.path.slice(API.length)
    switch (`${req.method} ${path}`) {
      case 'GET /token': {
        const token = `T-${tokens.length + 1}-SECRET-TOKEN-0000000000`
        tokens.push(token)
        live.tokens.add(token)
        return text(200, `${token}\n`)
      }
      case 'GET /user-info':
        return json({ userId: '1', userName: MOCK_USER, userProfileId: '1', userEmail: '' })
      case 'GET /subscription/list':
        return json({ subscriptions: account.feedList().map(feedOf) })
      case `GET /stream/contents/${READING_LIST}`:
        return contents(req.query)
      case 'GET /stream/items/ids':
        return itemIds(req.query)
      case 'POST /stream/items/contents':
        return itemContents(req.form)
      case 'POST /edit-tag':
        return editTag(req.form)
      case 'GET /tag/list':
        return tagList(req.query)
      // These two don't look at the write token.
      case 'POST /subscription/quickadd':
        return quickadd(req.form)
      case 'POST /subscription/edit':
        return editSubscription(req.form)
      case 'POST /rename-tag':
        return live.tokens.has(req.form.get('T') ?? '') ? renameTag(req.form) : unauthorized()
      case 'POST /disable-tag':
        return live.tokens.has(req.form.get('T') ?? '') ? disableTag(req.form) : unauthorized()
      default:
        return text(404, 'Not Found')
    }
  }

  agent
    .get(GREADER_HOST)
    .intercept({ path: () => true, method: () => true })
    .reply((opts) => {
      const url = new URL(opts.path, GREADER_HOST)
      const inside = url.pathname.startsWith(`${base}/`)
      const req: RecordedRequest = {
        method: opts.method,
        path: inside ? url.pathname.slice(base.length) : url.pathname,
        query: url.searchParams,
        headers: headersOf(opts.headers),
        form: new URLSearchParams(typeof opts.body === 'string' ? opts.body : '')
      }
      requests.push(req)
      return inside ? route(req) : text(404, 'Not Found')
    })
    .persist()

  const mock: MockGreader = {
    agent,
    requests,
    sessions,
    tokens,
    labels,
    emptyFolders,
    get storedDefault() {
      return storedDefault
    },
    before: null,
    expireSessions() {
      live.sessions.clear()
      live.tokens.clear()
    },
    inject(failure) {
      failures.push({ failure, left: Math.max(1, failure.times ?? 1) })
    },
    close: () => agent.close()
  }
  return mock
}

/** The adapter over the mock, as a provider contract harness. */
export function greaderHarness(
  account: MockAccount,
  options: {
    pageSize?: number
    idsPageSize?: number
    password?: string
  } & GreaderServerOptions = {}
): ProviderHarness & { mock: MockGreader; validators: Record<string, string> } {
  const mock = createMockGreader(account, options)
  const pageSize = options.pageSize ?? 25
  const provider = createGreaderProvider({ pageSize, idsPageSize: options.idsPageSize ?? 40 })
  const validators: Record<string, string> = {}
  const password = options.password ?? MOCK_PASSWORD
  return {
    provider,
    mock,
    validators,
    context(o = {}) {
      const signal = o.signal ?? new AbortController().signal
      const http = createSyncTransport({
        origin: GREADER_SERVER + BASE_PATH,
        auth: (send) => clientLoginAuth(MOCK_USER, password, send),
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
    defaultFolder: options.defaultFolder ?? DEFAULT_FOLDER,
    manage: MANAGE_RULES.freshrss,
    saysOkForGoneFeeds: true,
    dispose: () => mock.close()
  }
}
