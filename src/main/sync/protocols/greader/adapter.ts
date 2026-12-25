// The Google Reader API adapter, as FreshRSS serves it under `/api/greader.php` (SPEC delta
// sync-miniflux-greader, behaviours 16–25). It speaks only through the bound transport in
// `ctx.http`; the `client-login` strategy signs in and adds the write token `T` to writes marked
// `writeToken`, so the adapter never sees the password, the session or the token.
//
// State is a snapshot: the unread and starred id lists from `stream/items/ids`. Entries page the
// reading list oldest first with `ot` (the oldest crawl time wanted, whole seconds) and the server's
// `continuation`. FreshRSS also matches `ot` against an item's modified date, so items read or
// starred lately come back however old they are; the adapter drops every item crawled before `ot`.
//
// The entries cursor, base64url JSON:
// - `ot`: the request's `ot`, in seconds.
// - `c`: the continuation of the next page, or null once the stream has ended.
// - `seen`: the newest crawl time a finished run read and the ids crawled at that millisecond,
//   so the next run, whose `ot` is that time floored to the second, drops what it already has.
// - `newest`: the same for the run in progress, which becomes `seen` when the stream ends.
// A cursor this adapter didn't make throws `sync-bad-response` before any request.
import type { FolderCheck, RemoteEdit } from '../../../../shared/sync/edits/types'
import type {
  ProviderCapabilities,
  RemoteEntry,
  RemoteFeed,
  RemoteState,
  StateChange
} from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'
import type { CheckContext, EditContext, SyncContext, SyncProvider } from '../types'
import { editGreader, finishGreaderCheck, GreaderTags, readSubscriptions } from './edits'
import {
  badResponse,
  expectOk,
  isItemId,
  notFound,
  parseItemRefs,
  parseItems,
  parseUserInfo,
  type WireItem
} from './map'

const API = '/reader/api/0'
const READING_LIST = 'user/-/state/com.google/reading-list'
const READ = 'user/-/state/com.google/read'
const STARRED = 'user/-/state/com.google/starred'

const MAX_IDS_PER_WRITE = 250
const MAX_IDS_PER_FETCH = 250
/** A guard against a server whose continuation never ends: 1,000 pages of ids or items. */
const MAX_PAGES = 1000

const CAPABILITIES: ProviderCapabilities = Object.freeze({
  stateMode: 'snapshot',
  multiFolder: true,
  icons: true,
  maxPushBatch: MAX_IDS_PER_WRITE,
  maxFetchByIds: MAX_IDS_PER_FETCH
})

const isNotFound = (error: unknown): boolean =>
  error instanceof SyncHttpError && error.error.code === 'http' && error.error.status === 404

// ── Cursor ─────────────────────────────────────────────────────────────────────────────────

interface Edge {
  /** Crawl time, epoch milliseconds. */
  ms: number
  /** The ids crawled at exactly that millisecond. */
  ids: string[]
}

interface Run {
  ot: number
  c: string | null
  seen: Edge | null
  newest: Edge | null
}

const encodeRun = (run: Run): string =>
  Buffer.from(JSON.stringify(run), 'utf8').toString('base64url')

function edgeOf(value: unknown): Edge | null {
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw badResponse()
  const { ms, ids } = value as Record<string, unknown>
  if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) throw badResponse()
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && isItemId(id))) {
    throw badResponse()
  }
  return { ms, ids: ids as string[] }
}

function decodeRun(cursor: string): Run {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw badResponse()
  let o: unknown
  try {
    o = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw badResponse()
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) throw badResponse()
  const { ot, c, seen, newest } = o as Record<string, unknown>
  if (typeof ot !== 'number' || !Number.isSafeInteger(ot) || ot < 0) throw badResponse()
  if (c !== null && (typeof c !== 'string' || c === '')) throw badResponse()
  return { ot, c, seen: edgeOf(seen), newest: edgeOf(newest) }
}

/** Moves an edge forward to include an item. */
function extend(edge: Edge | null, item: WireItem): Edge {
  if (edge === null || item.crawlMs > edge.ms) {
    return { ms: item.crawlMs, ids: [item.entry.remoteId] }
  }
  if (item.crawlMs === edge.ms && !edge.ids.includes(item.entry.remoteId)) {
    return { ms: edge.ms, ids: [...edge.ids, item.entry.remoteId] }
  }
  return edge
}

/** Whether an item was crawled before the run's window or already read by an earlier run. */
function isOld(run: Run, item: WireItem): boolean {
  if (item.crawlMs < run.ot * 1000) return true
  const { seen } = run
  if (seen === null) return false
  return (
    item.crawlMs < seen.ms || (item.crawlMs === seen.ms && seen.ids.includes(item.entry.remoteId))
  )
}

// ── Helpers ────────────────────────────────────────────────────────────────────────────────

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Every id of one `stream/items/ids` list, page by page. */
async function idList(
  ctx: SyncContext,
  query: Record<string, string>,
  n: number
): Promise<Set<string>> {
  const ids = new Set<string>()
  let c: string | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const q: Record<string, string> = { ...query, n: String(n) }
    if (c !== null) q.c = c
    const res = await ctx.http.request({ method: 'GET', path: `${API}/stream/items/ids`, query: q })
    const answer = parseItemRefs(res.body)
    for (const id of answer.ids) ids.add(id)
    if (answer.continuation === null) return ids
    // A continuation that doesn't move would loop.
    if (answer.continuation === c) throw badResponse()
    c = answer.continuation
  }
  throw badResponse()
}

// ── The provider ───────────────────────────────────────────────────────────────────────────

export interface GreaderOptions {
  /** Items per `stream/contents` page (default 250). */
  pageSize?: number
  /** Ids per `stream/items/ids` page (default 10,000). */
  idsPageSize?: number
}

export function createGreaderProvider(options: GreaderOptions = {}): SyncProvider {
  const pageSize = options.pageSize ?? 250
  const idsPageSize = options.idsPageSize ?? 10_000
  const tags = new GreaderTags()

  return Object.freeze({
    protocol: 'greader',
    capabilities: CAPABILITIES,

    async verify(ctx: SyncContext): Promise<void> {
      // Signing in happens on this first request; then the session must read the user.
      let body: unknown
      try {
        ;({ body } = await ctx.http.request({
          method: 'GET',
          path: `${API}/user-info`,
          query: { output: 'json' }
        }))
      } catch (error) {
        if (isNotFound(error)) throw notFound()
        throw error
      }
      parseUserInfo(body)
    },

    async structure(ctx: SyncContext): Promise<{ feeds: RemoteFeed[] }> {
      return { feeds: await readSubscriptions(ctx) }
    },

    async *entries(
      ctx: SyncContext,
      cursor: string | null,
      from: Date
    ): AsyncIterable<{ entries: RemoteEntry[]; cursor: string }> {
      const run: Run =
        cursor === null
          ? {
              ot: Math.max(0, Math.floor(from.getTime() / 1000)),
              c: null,
              seen: null,
              newest: null
            }
          : decodeRun(cursor)
      for (let page = 0; page < MAX_PAGES; page++) {
        const query: Record<string, string> = { r: 'o', n: String(pageSize), ot: String(run.ot) }
        if (run.c !== null) query.c = run.c
        const res = await ctx.http.request({
          method: 'GET',
          path: `${API}/stream/contents/${READING_LIST}`,
          query
        })
        const answer = parseItems(res.body)
        const fresh = answer.items.filter((item) => !isOld(run, item))
        for (const item of fresh) run.newest = extend(run.newest, item)
        const entries = fresh.map((item) => item.entry)
        if (answer.continuation === null) {
          // The stream has ended: the newest item read is where the next run starts.
          const seen = run.newest ?? run.seen
          const finished = encodeRun({
            ot: seen ? Math.floor(seen.ms / 1000) : run.ot,
            c: null,
            seen,
            newest: null
          })
          if (entries.length > 0 || finished !== cursor) yield { entries, cursor: finished }
          return
        }
        if (answer.continuation === run.c) throw badResponse()
        run.c = answer.continuation
        yield { entries, cursor: encodeRun(run) }
      }
      throw badResponse()
    },

    async entriesByIds(ctx: SyncContext, remoteIds: string[]): Promise<RemoteEntry[]> {
      const wanted = [...new Set(remoteIds)].filter(isItemId)
      const left = new Set(wanted)
      const out: RemoteEntry[] = []
      for (const batch of chunks(wanted, MAX_IDS_PER_FETCH)) {
        const res = await ctx.http.request({
          method: 'POST',
          path: `${API}/stream/items/contents`,
          form: { i: batch }
        })
        // Ids the service no longer has are left out of its answer.
        for (const { entry } of parseItems(res.body).items) {
          if (left.delete(entry.remoteId)) out.push(entry)
        }
      }
      return out
    },

    async state(ctx: SyncContext): Promise<RemoteState> {
      const unread = await idList(ctx, { s: READING_LIST, xt: READ }, idsPageSize)
      const starred = await idList(ctx, { s: STARRED }, idsPageSize)
      return { kind: 'snapshot', unread, starred }
    },

    async push(
      ctx: SyncContext,
      changes: StateChange[]
    ): Promise<{ accepted: string[]; gone: string[] }> {
      // Set semantics: the last change per entry and field stands.
      const latest = new Map<string, StateChange>()
      for (const change of changes) latest.set(`${change.field}\u0000${change.remoteId}`, change)
      // One request per tag and direction: add or remove `read`, add or remove `starred`.
      const groups = new Map<string, { op: 'a' | 'r'; tag: string; ids: string[] }>()
      const gone = new Set<string>()
      const sent = new Set<string>()
      for (const change of latest.values()) {
        // An id the service can't have written is one it no longer has.
        if (!isItemId(change.remoteId)) {
          gone.add(change.remoteId)
          continue
        }
        const op = change.value ? 'a' : 'r'
        const tag = change.field === 'read' ? READ : STARRED
        const key = `${op} ${tag}`
        const group = groups.get(key) ?? { op, tag, ids: [] }
        group.ids.push(change.remoteId)
        groups.set(key, group)
        sent.add(change.remoteId)
      }
      for (const { op, tag, ids } of groups.values()) {
        for (const batch of chunks(ids, MAX_IDS_PER_WRITE)) {
          const res = await ctx.http.request({
            method: 'POST',
            path: `${API}/edit-tag`,
            form: { i: batch, [op]: tag },
            writeToken: true
          })
          expectOk(res.body)
        }
      }
      // FreshRSS doesn't check that ids exist, so every id sent is accepted (port change P4).
      return { accepted: [...sent].filter((id) => !gone.has(id)), gone: [...gone] }
    },

    /** The next page starts at an article, and older servers skip one when that article is gone. */
    restartCursor(cursor: string): string {
      try {
        return encodeRun({ ...decodeRun(cursor), c: null, newest: null })
      } catch {
        return cursor // `entries` says what is wrong with it
      }
    },

    edit: (ctx: EditContext, change: RemoteEdit) => editGreader({ ...ctx, tags }, change),

    finishCheck: (ctx: CheckContext, check: FolderCheck) =>
      finishGreaderCheck({ ...ctx, tags }, check)
  })
}
