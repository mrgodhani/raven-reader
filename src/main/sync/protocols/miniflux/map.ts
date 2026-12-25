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
import type { RemoteStructure } from '../types'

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

type RawJson = (text: string) => unknown
const rawJSON = (JSON as unknown as { rawJSON?: RawJson }).rawJSON

/** An id as a bare JSON number, exact at any size. */
export function jsonId(id: string): unknown {
  const n = Number(id)
  if (Number.isSafeInteger(n)) return n
  if (typeof rawJSON !== 'function') throw new SyncHttpError({ code: 'check-failed' })
  return rawJSON(id)
}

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

/** A folder: Miniflux calls them categories. */
export interface WireCategory {
  id: string
  title: string
}

export interface WireFeed extends Omit<RemoteFeed, 'folderNames'> {
  category: WireCategory | null
}

/** One category, as a list holds it and as creating one answers. */
export function parseCategory(body: unknown): WireCategory {
  if (!isObject(body)) throw badResponse()
  return { id: idOf(body.id), title: text(body.title) }
}

/** `GET /v1/categories`: every category, the empty ones too, by title. */
export function parseCategories(body: unknown): WireCategory[] {
  if (!Array.isArray(body)) throw badResponse()
  return body.map(parseCategory)
}

/** `GET /v1/feeds`, and `GET /v1/categories/{id}/feeds` for those in one category. */
export function parseFeeds(body: unknown): WireFeed[] {
  if (!Array.isArray(body)) throw badResponse()
  return body.map((o) => {
    if (!isObject(o)) throw badResponse()
    const feedUrl = text(o.feed_url)
    return {
      remoteId: idOf(o.id),
      title: textOrNull(o.title) ?? feedUrl,
      feedUrl,
      siteUrl: textOrNull(o.site_url) ?? '',
      category: o.category ? parseCategory(o.category) : null
    }
  })
}

/**
 * The feeds in their folders. The two lists are read one after the other, so a feed's category is
 * looked up by its id: another app may have renamed it in between. One that isn't in the list any
 * more is added as the feed has it, because the structure must name every folder a feed is in.
 */
export function structureOf(feeds: WireFeed[], categories: WireCategory[]): RemoteStructure {
  const titles = new Map(categories.map((c) => [c.id, c.title]))
  for (const { category } of feeds) {
    if (category && !titles.has(category.id)) titles.set(category.id, category.title)
  }
  return {
    feeds: feeds.map(({ category, ...feed }) => {
      const title = category && titles.get(category.id)
      return { ...feed, folderNames: title ? [title] : [] }
    }),
    folders: [...titles]
      .filter(([, title]) => title !== '')
      .map(([remoteId, name]) => ({ remoteId, name }))
  }
}

/** `POST /v1/feeds`: the new feed's id. */
export function parseCreatedFeed(body: unknown): string {
  if (!isObject(body)) throw badResponse()
  return idOf(body.feed_id)
}

/** Some writes answer 204 with no body; anything else there is not the Miniflux API. */
export function expectNoContent(body: unknown): void {
  if (body !== null && !(typeof body === 'string' && body.trim() === '')) throw badResponse()
}

/** Other writes answer with the feed or category as it is now. */
export function expectId(body: unknown, id: string): void {
  if (!isObject(body) || idOf(body.id) !== id) throw badResponse()
}

/**
 * True when a refusal is Miniflux's own, which always carries a message. The message is in the
 * server's words and can name an address, so it isn't read any further.
 */
export const isErrorAnswer = (body: unknown): boolean =>
  isObject(body) && typeof body.error_message === 'string'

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
