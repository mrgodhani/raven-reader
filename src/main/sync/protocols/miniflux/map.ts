// Miniflux REST API wire data → the port's neutral types (SPEC delta sync-miniflux-greader,
// behaviours 8–12). Every response is shape-checked: the documented field types, extra keys
// ignored, anything else `sync-bad-response`.
//
// Ids are 64-bit integers. The transport parses JSON losslessly, so an id is a number when it
// fits a double exactly and a digit string when it doesn't; both become the same decimal string.
// Timestamps are RFC 3339 with any offset (Miniflux sends the server's local offset) and any
// fraction; they become UTC ISO with milliseconds, and `changed_at` becomes whole Unix seconds.
import type { RemoteEntry, RemoteFeed } from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'

export const badResponse = (): SyncHttpError => new SyncHttpError({ code: 'sync-bad-response' })
export const notFound = (): SyncHttpError => new SyncHttpError({ code: 'sync-not-found' })

type Obj = Record<string, unknown>

const isObject = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const DIGITS = /^(?:0|[1-9]\d*)$/

/** A Miniflux id (a non-negative integer, as a number or as digits) as its decimal string. */
export function idOf(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
  if (typeof value === 'string' && DIGITS.test(value)) return value
  throw badResponse()
}

export const isId = (value: string): boolean => DIGITS.test(value)

/** Orders two decimal ids of any size. */
export function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length
  return a < b ? -1 : a > b ? 1 : 0
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw badResponse()
  return value
}

/** Miniflux writes empty strings, not nulls, for missing text; both become null. */
function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const t = text(value)
  return t === '' ? null : t
}

const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/

/** An RFC 3339 timestamp as epoch milliseconds (fraction cut, not rounded); null when bad. */
export function msOf(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const m = TIMESTAMP.exec(value)
  if (!m) return null
  const ms = Date.parse(`${m[1]}.${(m[2] ?? '').padEnd(3, '0').slice(0, 3)}${m[3]}`)
  return Number.isFinite(ms) ? ms : null
}

function timeOf(value: unknown): number {
  const ms = msOf(value)
  if (ms === null) throw badResponse()
  return ms
}

export interface WireUser {
  id: string
}

/** `GET /v1/me`. Anything that isn't a user is a server that isn't Miniflux. */
export function parseMe(body: unknown): WireUser {
  if (!isObject(body) || typeof body.username !== 'string') throw notFound()
  try {
    return { id: idOf(body.id) }
  } catch {
    throw notFound()
  }
}

/** `GET /v1/feeds`: each feed's folder is its category's title (every feed has one). */
export function parseFeeds(body: unknown): RemoteFeed[] {
  if (!Array.isArray(body)) throw badResponse()
  return body.map((o) => {
    if (!isObject(o)) throw badResponse()
    const feedUrl = text(o.feed_url)
    const category = o.category
    if (category !== null && category !== undefined && !isObject(category)) throw badResponse()
    const folder = category ? textOrNull(category.title) : null
    return {
      remoteId: idOf(o.id),
      title: textOrNull(o.title) ?? feedUrl,
      feedUrl,
      siteUrl: textOrNull(o.site_url) ?? '',
      folderNames: folder === null ? [] : [folder]
    }
  })
}

/** An entry as Miniflux sends it, checked: the port's entry plus what paging needs. */
export interface WireEntry {
  entry: RemoteEntry
  /** The decimal id, for keyset paging. */
  id: string
  createdMs: number
  /** Whole Unix seconds of `changed_at`, on the server's clock. */
  changedSec: number
  read: boolean
  starred: boolean
}

const MEDIA = /^(?:audio|video)\//i

function enclosureOf(value: unknown): RemoteEntry['enclosure'] {
  if (value === null || value === undefined) return undefined
  if (!Array.isArray(value)) throw badResponse()
  for (const item of value) {
    if (!isObject(item)) throw badResponse()
    const url = textOrNull(item.url)
    const type = textOrNull(item.mime_type) ?? ''
    if (url && MEDIA.test(type)) return { url, type }
  }
  return undefined
}

function entryOf(o: unknown): WireEntry {
  if (!isObject(o)) throw badResponse()
  const status = text(o.status)
  if (status !== 'read' && status !== 'unread' && status !== 'removed') throw badResponse()
  if (typeof o.starred !== 'boolean') throw badResponse()
  const createdMs = timeOf(o.created_at)
  // Miniflux writes Go's zero time (year 1) when a feed gave no date: use the creation time.
  const published = msOf(o.published_at)
  const publishedMs = published !== null && published > 0 ? published : createdMs
  const changedMs = msOf(o.changed_at) ?? createdMs
  const id = idOf(o.id)
  const entry: RemoteEntry = {
    remoteId: id,
    remoteFeedId: idOf(o.feed_id),
    title: textOrNull(o.title),
    url: textOrNull(o.url) ?? '',
    contentHtml: textOrNull(o.content),
    // Miniflux has no summary apart from the content; Local's rule derives one.
    summary: null,
    author: textOrNull(o.author),
    publishedAt: new Date(publishedMs).toISOString()
  }
  const enclosure = enclosureOf(o.enclosures)
  if (enclosure) entry.enclosure = enclosure
  // A removed entry is gone from the reader's lists: read, as far as Raven is concerned.
  const read = status !== 'unread'
  entry.state = { read, starred: o.starred }
  return {
    entry,
    id,
    createdMs,
    changedSec: Math.floor(changedMs / 1000),
    read,
    starred: o.starred
  }
}

/** `GET /v1/entries`: `{ total, entries }`. */
export function parseEntryPage(body: unknown): WireEntry[] {
  if (!isObject(body) || typeof body.total !== 'number' || !Array.isArray(body.entries)) {
    throw badResponse()
  }
  return body.entries.map(entryOf)
}
