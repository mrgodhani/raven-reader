// The Miniflux REST API adapter (SPEC delta sync-miniflux-greader, behaviours 5–13). It speaks
// only through the bound transport in `ctx.http` (the reader's server, the API token applied by
// the auth strategy), so it never sees the account's key.
//
// Entries. Miniflux ids only grow, so a later run pages `after_entry_id=<cursor>` by id ascending,
// and each page's last id is a finished cursor already. A first run (cursor null) has three
// phases, so it brings everything Decision 2 asks for without fetching by id (Miniflux can't):
// - `u`: every unread entry, by id ascending;
// - `s`: every starred entry that isn't unread (those came in `u`), by id ascending;
// - `r`: entries created since `from` that are neither (those came already), by id descending,
//   stopping at the first one created before `from`.
// Between pages of a first run the cursor is `run:` + base64url JSON `{ p, after, before, max }`;
// once it ends, the finished cursor is the largest id seen (`0` for an empty account). An entry
// whose state changed between phases may be missed here; its `changed_at` moved, so the state
// baseline (below) carries it in with its entry.
//
// State (delta). The token is Unix seconds on the server's clock: the newest `changed_at` seen.
// `state(token)` pages entries with `changed_after = token − 60` (Miniflux compares whole seconds,
// strictly) by `changed_at` ascending, moving the bound to one second before the last page's last
// `changed_at`, or by offset while a whole page shares one second. Every entry comes back as a
// change with its entry, so one Raven lacks can come in. Replays are harmless: values, not toggles.
// `state(null)` is a baseline: the newest `changed_at` on the server, then the changes from 15
// minutes before it, which covers what changed while the first run's pages were being read.
//
// Writes set values (`PUT /v1/entries` with `status` or `starred`); the star toggles are never
// used. Miniflux ignores ids that aren't the reader's and answers 204, so every id sent is
// accepted, and one that isn't a Miniflux id at all is gone.
import type {
  ProviderCapabilities,
  RemoteEntry,
  RemoteFeed,
  RemoteState,
  StateChange
} from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'
import type { SyncContext, SyncProvider, SyncResponse } from '../types'
import {
  badResponse,
  compareIds,
  isId,
  notFound,
  parseEntryPage,
  parseFeeds,
  parseMe,
  type WireEntry
} from './map'

export interface MinifluxOptions {
  /** Entries per page (Miniflux allows up to 1,000; 250 keeps a page well under the body cap). */
  pageSize?: number
}

const DEFAULT_PAGE_SIZE = 250
const MAX_IDS_PER_WRITE = 1000
/** Seconds `state(token)` reaches back before its token, for ties on a whole second. */
const OVERLAP_SEC = 60
/** Seconds the baseline reaches back before the newest change. */
const BASELINE_SEC = 15 * 60
/** A guard against a server that never ends a listing. */
const MAX_PAGES = 100_000

const CAPABILITIES: ProviderCapabilities = Object.freeze({
  stateMode: 'delta',
  multiFolder: false,
  icons: false,
  structureWrite: Object.freeze([]),
  maxPushBatch: MAX_IDS_PER_WRITE,
  maxFetchByIds: 0
})

const ENTRIES = '/v1/entries'

// ── Cursor ─────────────────────────────────────────────────────────────────────────────────

interface Run {
  p: 'u' | 's' | 'r'
  /** `u` and `s`: the last id read in this phase. */
  after: string | null
  /** `r`: the smallest id read in this phase. */
  before: string | null
  /** The largest id seen in the run. */
  max: string | null
}

const RUN_PREFIX = 'run:'

const encodeRun = (run: Run): string =>
  RUN_PREFIX + Buffer.from(JSON.stringify(run), 'utf8').toString('base64url')

const idOrNull = (v: unknown): v is string | null =>
  v === null || (typeof v === 'string' && isId(v))

function decodeCursor(cursor: string): Run | string {
  if (isId(cursor)) return cursor
  if (cursor.startsWith(RUN_PREFIX)) {
    const body = cursor.slice(RUN_PREFIX.length)
    if (/^[A-Za-z0-9_-]+$/.test(body)) {
      try {
        const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
          string,
          unknown
        >
        if (
          (o.p === 'u' || o.p === 's' || o.p === 'r') &&
          idOrNull(o.after) &&
          idOrNull(o.before) &&
          idOrNull(o.max)
        ) {
          return { p: o.p, after: o.after, before: o.before, max: o.max }
        }
      } catch {
        // falls through
      }
    }
  }
  throw badResponse()
}

const maxId = (a: string | null, b: string): string => (a === null || compareIds(b, a) > 0 ? b : a)

// ── Requests ───────────────────────────────────────────────────────────────────────────────

async function page(ctx: SyncContext, query: Record<string, string>): Promise<WireEntry[]> {
  const res = await ctx.http.request({ method: 'GET', path: ENTRIES, query })
  return parseEntryPage(res.body)
}

/** Set semantics: the last change per entry and field stands. */
function latestChanges(changes: StateChange[]): StateChange[] {
  const latest = new Map<string, StateChange>()
  for (const change of changes) latest.set(`${change.field}\u0000${change.remoteId}`, change)
  return [...latest.values()]
}

type RawJson = (text: string) => unknown
const rawJSON = (JSON as unknown as { rawJSON?: RawJson }).rawJSON

/** An id as a bare JSON number, exact at any size. */
function jsonId(id: string): unknown {
  const n = Number(id)
  if (Number.isSafeInteger(n)) return n
  if (typeof rawJSON !== 'function') throw new SyncHttpError({ code: 'check-failed' })
  return rawJSON(id)
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** A write answers 204 with no body; anything else is not the Miniflux API. */
function expectNoContent(res: SyncResponse): void {
  if (res.body !== null && !(typeof res.body === 'string' && res.body.trim() === '')) {
    throw badResponse()
  }
}

// ── The provider ───────────────────────────────────────────────────────────────────────────

export function createMinifluxProvider(options: MinifluxOptions = {}): SyncProvider {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const limit = String(pageSize)

  /** Every change after `afterSec`, coalesced per entry, and the newest `changed_at` seen. */
  async function changesAfter(
    ctx: SyncContext,
    afterSec: number
  ): Promise<{ changes: Map<string, WireEntry>; newest: number | null }> {
    const changes = new Map<string, WireEntry>()
    let newest: number | null = null
    let bound = afterSec
    let offset = 0
    for (let n = 0; n < MAX_PAGES; n++) {
      const query: Record<string, string> = {
        changed_after: String(Math.max(0, bound)),
        order: 'changed_at',
        direction: 'asc',
        limit
      }
      if (offset > 0) query.offset = String(offset)
      const list = await page(ctx, query)
      for (const w of list) {
        changes.set(w.id, w)
        if (newest === null || w.changedSec > newest) newest = w.changedSec
      }
      if (list.length < pageSize) return { changes, newest }
      const last = list[list.length - 1].changedSec
      if (last - 1 > bound) {
        bound = last - 1
        offset = 0
      } else offset += list.length
    }
    throw badResponse()
  }

  function delta(changes: Map<string, WireEntry>, token: number): RemoteState {
    return {
      kind: 'delta',
      changes: [...changes.values()].map((w) => ({
        remoteId: w.id,
        read: w.read,
        starred: w.starred,
        entry: w.entry
      })),
      token: String(token)
    }
  }

  return Object.freeze({
    protocol: 'miniflux',
    capabilities: CAPABILITIES,

    async verify(ctx: SyncContext): Promise<void> {
      let res: SyncResponse
      try {
        res = await ctx.http.request({ method: 'GET', path: '/v1/me' })
      } catch (error) {
        if (error instanceof SyncHttpError && error.error.code === 'http') {
          if (error.error.status === 404) throw notFound()
        }
        throw error
      }
      parseMe(res.body)
    },

    async structure(ctx: SyncContext): Promise<{ feeds: RemoteFeed[] }> {
      const res = await ctx.http.request({ method: 'GET', path: '/v1/feeds' })
      return { feeds: parseFeeds(res.body) }
    },

    async *entries(
      ctx: SyncContext,
      cursor: string | null,
      from: Date
    ): AsyncIterable<{ entries: RemoteEntry[]; cursor: string }> {
      const decoded = cursor === null ? null : decodeCursor(cursor)

      // A later run: by id ascending from the cursor; every page's last id is a finished cursor.
      if (typeof decoded === 'string') {
        let after = decoded
        for (let n = 0; n < MAX_PAGES; n++) {
          const list = await page(ctx, {
            after_entry_id: after,
            order: 'id',
            direction: 'asc',
            limit
          })
          if (list.length === 0) return
          for (const w of list) after = maxId(after, w.id)
          yield { entries: list.map((w) => w.entry), cursor: after }
          if (list.length < pageSize) return
        }
        throw badResponse()
      }

      // A first run, in three phases.
      const run: Run = decoded ?? { p: 'u', after: null, before: null, max: null }
      const fromMs = from.getTime()
      for (let n = 0; n < MAX_PAGES; n++) {
        const query: Record<string, string> = { order: 'id', limit }
        if (run.p === 'u') query.status = 'unread'
        if (run.p === 's') query.starred = 'true'
        if (run.p === 'r') {
          query.direction = 'desc'
          if (run.before !== null) query.before_entry_id = run.before
        } else {
          query.direction = 'asc'
          if (run.after !== null) query.after_entry_id = run.after
        }
        const list = await page(ctx, query)
        let ended = list.length < pageSize
        let keep = list
        if (run.p === 's') keep = list.filter((w) => w.read)
        if (run.p === 'r') {
          const recent = list.filter((w) => w.createdMs >= fromMs)
          if (recent.length < list.length) ended = true
          keep = recent.filter((w) => w.read && !w.starred)
        }
        for (const w of list) {
          if (run.p === 'r') {
            if (run.before === null || compareIds(w.id, run.before) < 0) run.before = w.id
          } else if (run.after === null || compareIds(w.id, run.after) > 0) run.after = w.id
        }
        for (const w of keep) run.max = maxId(run.max, w.id)
        if (run.p === 'u' || run.p === 's') for (const w of list) run.max = maxId(run.max, w.id)

        if (ended) {
          if (run.p === 'u') {
            Object.assign(run, { p: 's', after: null })
          } else if (run.p === 's') {
            Object.assign(run, { p: 'r', after: null, before: null })
          } else {
            yield { entries: keep.map((w) => w.entry), cursor: run.max ?? '0' }
            return
          }
        }
        if (keep.length > 0 || ended)
          yield { entries: keep.map((w) => w.entry), cursor: encodeRun(run) }
      }
      throw badResponse()
    },

    async entriesByIds(): Promise<RemoteEntry[]> {
      // Delta mode: the engine never asks.
      return []
    },

    async state(ctx: SyncContext, token: string | null): Promise<RemoteState> {
      if (token !== null) {
        if (!/^\d{1,15}$/.test(token)) throw badResponse()
        const since = Number(token)
        const { changes, newest } = await changesAfter(ctx, since - OVERLAP_SEC)
        return delta(changes, Math.max(since, newest ?? since))
      }
      const newestList = await page(ctx, { order: 'changed_at', direction: 'desc', limit: '1' })
      const top = newestList[0]?.changedSec ?? 0
      const { changes, newest } = await changesAfter(ctx, top - BASELINE_SEC)
      return delta(changes, Math.max(top, newest ?? top))
    },

    async push(
      ctx: SyncContext,
      changes: StateChange[]
    ): Promise<{ accepted: string[]; gone: string[] }> {
      const groups = new Map<string, { body: Record<string, unknown>; ids: string[] }>([
        ['read', { body: { status: 'read' }, ids: [] }],
        ['unread', { body: { status: 'unread' }, ids: [] }],
        ['star', { body: { starred: true }, ids: [] }],
        ['unstar', { body: { starred: false }, ids: [] }]
      ])
      const accepted = new Set<string>()
      const gone = new Set<string>()
      for (const change of latestChanges(changes)) {
        if (!isId(change.remoteId)) {
          gone.add(change.remoteId)
          continue
        }
        const key =
          change.field === 'read'
            ? change.value
              ? 'read'
              : 'unread'
            : change.value
              ? 'star'
              : 'unstar'
        groups.get(key)?.ids.push(change.remoteId)
      }
      for (const { body, ids } of groups.values()) {
        for (const batch of chunks(ids, MAX_IDS_PER_WRITE)) {
          const res = await ctx.http.request({
            method: 'PUT',
            path: ENTRIES,
            json: { entry_ids: batch.map(jsonId), ...body }
          })
          expectNoContent(res)
          for (const id of batch) accepted.add(id)
        }
      }
      for (const id of accepted) gone.delete(id)
      return { accepted: [...accepted], gone: [...gone] }
    }
  })
}
