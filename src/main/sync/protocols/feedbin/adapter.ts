// The Feedbin API v2 adapter (SPEC-service-sync, "New behaviour: the Feedbin adapter", 22–30).
// It speaks only through the bound transport in `ctx.http` (origin https://api.feedbin.com, HTTP
// Basic applied by the auth strategy), so it never sees the account's secret.
//
// The entries cursor. Feedbin pages `entries.json?since=` newest first, so the newest `created_at`
// seen can only become the cursor once a run has read every page: moving it earlier would make an
// interrupted sync skip the older pages. So the cursor has two forms:
// - finished: the exact `created_at` string of the newest entry, as Feedbin sent it (never
//   rounded; Feedbin warns that rounding causes duplicates), e.g. `2013-02-04T01:00:19.127893Z`.
//   A run that found nothing new keeps the `since` it started from.
// - mid-run: `page:` + base64url(JSON `{ since, page, newest }`): the run's `since`, the next page
//   to read and the newest `created_at` seen so far. Each full page hands one back; resuming reads
//   that page with that `since`. Entries created meanwhile only push older ones down a page, so a
//   resumed run may repeat some entries (the engine dedupes by id) but never skips one.
// A run ends on a short page or a 404 (a page past the end). Its last page always carries the
// finished cursor; when the run ends on an empty page after full ones, it yields one empty page
// for that cursor alone.
// A cursor in neither form (one this adapter didn't make) throws `SyncHttpError` with
// `sync-bad-response` before any request: the engine surfaces it like any coded failure.
//
// Ids are decimal strings at the port. Written ids go out as bare JSON numbers: a Number when it
// is a safe integer, else `JSON.rawJSON(digits)`, which JSON.stringify writes digit for digit.
import type { RemoteEdit } from '../../../../shared/sync/edits/types'
import type {
  ProviderCapabilities,
  RemoteEntry,
  RemoteFeed,
  RemoteState,
  StateChange
} from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'
import type { EditContext, SyncContext, SyncProvider, SyncRequest, SyncResponse } from '../types'
import { editFeedbin, FeedbinRows } from './edits'
import {
  badResponse,
  buildFeeds,
  compareTimes,
  formatSince,
  isErrorAnswer,
  isTimestamp,
  jsonId,
  parseEntries,
  parseIcons,
  parseIdList,
  parseSubscriptions,
  parseTaggings,
  type WireEntry
} from './map'

const PAGE_SIZE = 100
const MAX_IDS_PER_FETCH = 100
const MAX_IDS_PER_WRITE = 1000

const CAPABILITIES: ProviderCapabilities = Object.freeze({
  stateMode: 'snapshot',
  multiFolder: true,
  icons: true,
  maxPushBatch: MAX_IDS_PER_WRITE,
  maxFetchByIds: MAX_IDS_PER_FETCH
})

/** A Feedbin entry id as the API writes it: no sign, no leading zeros. */
const FEEDBIN_ID = /^(?:0|[1-9]\d*)$/

// ── Structure ──────────────────────────────────────────────────────────────────────────────

interface Part {
  name: 'subscriptions' | 'taggings' | 'icons'
  path: string
  query?: Record<string, string>
}

const PARTS: readonly Part[] = [
  { name: 'subscriptions', path: '/v2/subscriptions.json', query: { mode: 'extended' } },
  { name: 'taggings', path: '/v2/taggings.json' },
  { name: 'icons', path: '/v2/icons.json' }
]

const etagKey = (part: Part): string => `feedbin:${part.name}:etag`
const modifiedKey = (part: Part): string => `feedbin:${part.name}:last-modified`

function getPart(ctx: SyncContext, part: Part, conditional: boolean): Promise<SyncResponse> {
  const headers: Record<string, string> = {}
  if (conditional) {
    const etag = ctx.validators[etagKey(part)]
    const modified = ctx.validators[modifiedKey(part)]
    if (etag) headers['if-none-match'] = etag
    if (modified) headers['if-modified-since'] = modified
  }
  const req: SyncRequest = { method: 'GET', path: part.path, headers }
  if (part.query) req.query = part.query
  return ctx.http.request(req)
}

// ── Cursor ─────────────────────────────────────────────────────────────────────────────────

interface Run {
  since: string
  /** The next page to read (1-based). */
  page: number
  /** The newest `created_at` seen in this run, exactly as sent. */
  newest: string | null
}

const RUN_PREFIX = 'page:'

function encodeRun(run: Run): string {
  const json = JSON.stringify({ since: run.since, page: run.page, newest: run.newest })
  return RUN_PREFIX + Buffer.from(json, 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): Run {
  if (isTimestamp(cursor)) return { since: cursor, page: 1, newest: null }
  if (cursor.startsWith(RUN_PREFIX)) {
    const body = cursor.slice(RUN_PREFIX.length)
    if (/^[A-Za-z0-9_-]+$/.test(body)) {
      try {
        const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown
        if (typeof o === 'object' && o !== null) {
          const { since, page, newest } = o as Record<string, unknown>
          if (
            typeof since === 'string' &&
            isTimestamp(since) &&
            typeof page === 'number' &&
            Number.isSafeInteger(page) &&
            page >= 2 &&
            typeof newest === 'string' &&
            isTimestamp(newest)
          ) {
            return { since, page, newest }
          }
        }
      } catch {
        // not JSON: falls through
      }
    }
  }
  throw badResponse()
}

/** The listing's query from `since`, newest first. */
function pageQuery(since: string, page: number): Record<string, string> {
  return {
    since,
    per_page: String(PAGE_SIZE),
    include_enclosure: 'true',
    ...(page > 1 && { page: String(page) })
  }
}

/**
 * One page of a listing. Past the last one Feedbin answers 404, and so it does for a feed it no
 * longer has. A crash inside Feedbin is a 404 as well, but a page in HTML: taken for the end, it
 * would leave the older articles unread for good.
 */
async function readPage(
  ctx: SyncContext,
  path: string,
  query: Record<string, string>,
  answers: readonly number[] = []
): Promise<WireEntry[]> {
  const req: SyncRequest = { method: 'GET', path, query, answers: [404, ...answers] }
  const res = await ctx.http.request(req)
  if (res.status < 400) return parseEntries(res.body)
  if (res.status === 404 && isErrorAnswer(res)) return []
  throw new SyncHttpError({ code: 'http', status: res.status })
}

// ── Writes ─────────────────────────────────────────────────────────────────────────────────

interface Endpoint {
  method: 'POST' | 'DELETE'
  path: string
  key: 'unread_entries' | 'starred_entries'
}

const MARK_READ: Endpoint = {
  method: 'DELETE',
  path: '/v2/unread_entries.json',
  key: 'unread_entries'
}
const MARK_UNREAD: Endpoint = {
  method: 'POST',
  path: '/v2/unread_entries.json',
  key: 'unread_entries'
}
const STAR: Endpoint = { method: 'POST', path: '/v2/starred_entries.json', key: 'starred_entries' }
const UNSTAR: Endpoint = {
  method: 'DELETE',
  path: '/v2/starred_entries.json',
  key: 'starred_entries'
}

const endpointFor = (change: StateChange): Endpoint =>
  change.field === 'read' ? (change.value ? MARK_READ : MARK_UNREAD) : change.value ? STAR : UNSTAR

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

// ── The provider ───────────────────────────────────────────────────────────────────────────

export function createFeedbinProvider(): SyncProvider {
  const rows = new FeedbinRows()
  return Object.freeze({
    protocol: 'feedbin',
    capabilities: CAPABILITIES,

    async verify(ctx: SyncContext): Promise<void> {
      await ctx.http.request({ method: 'GET', path: '/v2/authentication.json' })
    },

    async structure(ctx: SyncContext): Promise<{ feeds: RemoteFeed[] } | 'not-modified'> {
      const answers: SyncResponse[] = []
      for (const part of PARTS) answers.push(await getPart(ctx, part, true))
      if (answers.every((a) => a.notModified)) return 'not-modified'
      // Bodies aren't kept between syncs, so a part that answered 304 is fetched again whole.
      for (let i = 0; i < PARTS.length; i++) {
        if (!answers[i].notModified) continue
        answers[i] = await getPart(ctx, PARTS[i], false)
        if (answers[i].notModified) throw badResponse()
      }
      const subscriptions = parseSubscriptions(answers[0].body)
      const taggings = parseTaggings(answers[1].body)
      const feeds = buildFeeds(subscriptions, taggings, parseIcons(answers[2].body))
      rows.listed(subscriptions, taggings)
      // Only a complete answer moves the validators.
      PARTS.forEach((part, i) => {
        const { etag, 'last-modified': modified } = answers[i].headers
        if (etag) ctx.validators[etagKey(part)] = etag
        else delete ctx.validators[etagKey(part)]
        if (modified) ctx.validators[modifiedKey(part)] = modified
        else delete ctx.validators[modifiedKey(part)]
      })
      return { feeds }
    },

    async *entries(
      ctx: SyncContext,
      cursor: string | null,
      from: Date
    ): AsyncIterable<{ entries: RemoteEntry[]; cursor: string }> {
      const run: Run =
        cursor === null ? { since: formatSince(from), page: 1, newest: null } : decodeCursor(cursor)
      for (;;) {
        const query = pageQuery(run.since, run.page)
        const page = await readPage(ctx, '/v2/entries.json', query)
        for (const { createdAt } of page) {
          if (run.newest === null || compareTimes(createdAt, run.newest) > 0) run.newest = createdAt
        }
        const entries = page.map((w) => w.entry)
        if (page.length < PAGE_SIZE) {
          const finished = run.newest ?? run.since
          if (entries.length > 0 || finished !== cursor) yield { entries, cursor: finished }
          return
        }
        run.page++
        yield { entries, cursor: encodeRun(run) }
      }
    },

    async entriesByIds(ctx: SyncContext, remoteIds: string[]): Promise<RemoteEntry[]> {
      const wanted = [...new Set(remoteIds)].filter((id) => FEEDBIN_ID.test(id))
      const set = new Set(wanted)
      const out: RemoteEntry[] = []
      for (const batch of chunks(wanted, MAX_IDS_PER_FETCH)) {
        const res = await ctx.http.request({
          method: 'GET',
          path: '/v2/entries.json',
          query: { ids: batch.join(','), include_enclosure: 'true' }
        })
        for (const { entry } of parseEntries(res.body)) {
          if (set.delete(entry.remoteId)) out.push(entry)
        }
      }
      return out
    },

    async state(ctx: SyncContext): Promise<RemoteState> {
      const unread = await ctx.http.request({ method: 'GET', path: '/v2/unread_entries.json' })
      const unreadIds = parseIdList(unread.body)
      const starred = await ctx.http.request({ method: 'GET', path: '/v2/starred_entries.json' })
      return {
        kind: 'snapshot',
        unread: new Set(unreadIds),
        starred: new Set(parseIdList(starred.body))
      }
    },

    async push(
      ctx: SyncContext,
      changes: StateChange[]
    ): Promise<{ accepted: string[]; gone: string[] }> {
      // Set semantics: the last change per entry and field stands.
      const latest = new Map<string, StateChange>()
      for (const change of changes) latest.set(`${change.field}\u0000${change.remoteId}`, change)
      const groups = new Map<Endpoint, string[]>([
        [MARK_READ, []],
        [MARK_UNREAD, []],
        [STAR, []],
        [UNSTAR, []]
      ])
      const sent = new Set<string>()
      const gone = new Set<string>()
      for (const change of latest.values()) {
        // An id Feedbin can't have written is one it no longer has.
        if (!FEEDBIN_ID.test(change.remoteId)) gone.add(change.remoteId)
        else {
          groups.get(endpointFor(change))?.push(change.remoteId)
          sent.add(change.remoteId)
        }
      }
      const accepted = new Set<string>()
      for (const [endpoint, ids] of groups) {
        for (const batch of chunks(ids, MAX_IDS_PER_WRITE)) {
          const res = await ctx.http.request({
            method: endpoint.method,
            path: endpoint.path,
            json: { [endpoint.key]: batch.map(jsonId) }
          })
          for (const id of parseIdList(res.body)) if (sent.has(id)) accepted.add(id)
        }
      }
      for (const id of sent) if (!accepted.has(id)) gone.add(id)
      return { accepted: [...accepted], gone: [...gone] }
    },

    edit: (ctx: EditContext, change: RemoteEdit) => editFeedbin({ ...ctx, rows }, change),

    /** Back to the run's `since`; the newest entry is on the first page, and is seen again. */
    restartCursor(cursor: string): string {
      try {
        return decodeCursor(cursor).since
      } catch {
        return cursor // `entries` says what is wrong with it
      }
    },

    /**
     * Feedbin counts an entry from when it first saw it, whoever followed the feed then. A 403 is
     * for a feed that isn't followed and for a suspended account alike, so it is thrown without
     * being a sign-in problem: the need to read the entries stays until a list says which it was.
     */
    async *feedEntries(
      ctx: SyncContext,
      remoteFeedId: string,
      from: Date
    ): AsyncIterable<RemoteEntry[]> {
      const path = `/v2/feeds/${remoteFeedId}/entries.json`
      for (let page = 1; ; page++) {
        const read = await readPage(ctx, path, pageQuery(formatSince(from), page), [403])
        const entries = read.map((w) => w.entry)
        yield entries
        if (entries.length < PAGE_SIZE) return
      }
    }
  })
}
