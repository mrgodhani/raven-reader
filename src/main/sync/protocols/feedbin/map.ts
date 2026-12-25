// Feedbin API v2 wire data → the port's neutral types (SPEC-service-sync, Feedbin points 25–29).
// Every response is shape-checked here: arrays of objects with the documented field types, extra
// keys ignored. Anything else throws `sync-bad-response`, so a changed or broken answer never
// reaches the engine half-read.
//
// Ids: the transport parses JSON losslessly, so an id is a number when it fits a double exactly
// and a digit string when it doesn't. Both become the same decimal string here.
import type { RemoteEntry, RemoteFeed } from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'

export interface WireSubscription {
  /** The id of this row, which only changes to it need; everything else goes by the feed's. */
  id: string
  feedId: string
  title: string | null
  feedUrl: string
  siteUrl: string | null
}

export interface WireTagging {
  id: string
  feedId: string
  name: string
}

export interface WireIcon {
  host: string
  url: string
}

/** An entry as Feedbin sends it, checked, with `createdAt` kept as the exact server string. */
export interface WireEntry {
  entry: RemoteEntry
  createdAt: string
}

export const badResponse = (): SyncHttpError => new SyncHttpError({ code: 'sync-bad-response' })

type Obj = Record<string, unknown>

const isObject = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function list(body: unknown): Obj[] {
  if (!Array.isArray(body)) throw badResponse()
  for (const item of body) if (!isObject(item)) throw badResponse()
  return body as Obj[]
}

const DIGITS = /^\d+$/

/** A Feedbin id (a non-negative integer, as a number or as digits) as its decimal string. */
export function idOf(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
  if (typeof value === 'string' && DIGITS.test(value)) return value
  throw badResponse()
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw badResponse()
  return value
}

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return text(value)
}

/** `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)`: Feedbin sends microseconds. */
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/

/** True for a timestamp in Feedbin's form that names a real instant. */
export function isTimestamp(value: string): boolean {
  return secondsOf(value) !== null
}

/** The whole seconds since the epoch and the fraction (nine digits) of a timestamp; null if bad. */
function secondsOf(value: string): { seconds: number; fraction: string } | null {
  const m = TIMESTAMP.exec(value)
  if (!m) return null
  const ms = Date.parse(`${m[1]}${m[3]}`)
  if (!Number.isFinite(ms)) return null
  // Date.parse rolls over impossible fields (Feb 30), so check the date part round-trips.
  const offsetFree = m[3] === 'Z' ? new Date(ms).toISOString().slice(0, 19) : null
  if (offsetFree !== null && offsetFree !== m[1]) return null
  return { seconds: Math.floor(ms / 1000), fraction: (m[2] ?? '').padEnd(9, '0') }
}

/** Orders two valid timestamps at full precision (microseconds included). */
export function compareTimes(a: string, b: string): number {
  const x = secondsOf(a)
  const y = secondsOf(b)
  if (!x || !y) throw badResponse()
  if (x.seconds !== y.seconds) return x.seconds - y.seconds
  return x.fraction < y.fraction ? -1 : x.fraction > y.fraction ? 1 : 0
}

/** A Feedbin timestamp as UTC ISO with milliseconds (the fraction cut, not rounded); null if bad. */
export function normalizeTime(value: string): string | null {
  const m = TIMESTAMP.exec(value)
  if (!m) return null
  const ms = Date.parse(`${m[1]}.${(m[2] ?? '').padEnd(3, '0').slice(0, 3)}${m[3]}`)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/** `from` in Feedbin's own form, `YYYY-MM-DDTHH:MM:SS.ffffffZ`, for a first run's `since`. */
export function formatSince(from: Date): string {
  return from.toISOString().replace(/\.(\d{3})Z$/, '.$1000Z')
}

/** An itunes duration (`HH:MM:SS`, `MM:SS` or seconds) as whole seconds; undefined if unreadable. */
export function parseDuration(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  if (/^\d+(?:\.\d+)?$/.test(v)) return Math.floor(Number(v))
  const parts = /^(?:(\d+):)?(\d+):(\d{1,2})$/.exec(v)
  if (!parts) return undefined
  const hours = parts[1] === undefined ? 0 : Number(parts[1])
  const minutes = Number(parts[2])
  const seconds = Number(parts[3])
  if (seconds >= 60 || (parts[1] !== undefined && minutes >= 60)) return undefined
  const total = hours * 3600 + minutes * 60 + seconds
  return Number.isSafeInteger(total) ? total : undefined
}

export function parseSubscription(body: unknown): WireSubscription {
  if (!isObject(body)) throw badResponse()
  return {
    id: idOf(body.id),
    feedId: idOf(body.feed_id),
    title: textOrNull(body.title),
    feedUrl: text(body.feed_url),
    siteUrl: textOrNull(body.site_url)
  }
}

export function parseTagging(body: unknown): WireTagging {
  if (!isObject(body)) throw badResponse()
  return { id: idOf(body.id), feedId: idOf(body.feed_id), name: text(body.name) }
}

export const parseSubscriptions = (body: unknown): WireSubscription[] =>
  list(body).map(parseSubscription)

export const parseTaggings = (body: unknown): WireTagging[] => list(body).map(parseTagging)

/** Some writes answer 204 with no body; anything else there is not the Feedbin API. */
export function expectNoContent(body: unknown): void {
  if (body !== null && !(typeof body === 'string' && body.trim() === '')) throw badResponse()
}

/** True when an error is Feedbin's own, which repeats its status in the body. */
export const isErrorAnswer = ({ status, body }: { status: number; body: unknown }): boolean =>
  isObject(body) && body.status === status

type RawJson = (text: string) => unknown
const rawJSON = (JSON as unknown as { rawJSON?: RawJson }).rawJSON

/** An id as a bare JSON number, exact at any size. */
export function jsonId(id: string): unknown {
  const n = Number(id)
  if (Number.isSafeInteger(n)) return n
  if (typeof rawJSON !== 'function') throw new SyncHttpError({ code: 'check-failed' })
  return rawJSON(id)
}

export function parseIcons(body: unknown): WireIcon[] {
  return list(body).map((o) => ({ host: text(o.host), url: text(o.url) }))
}

/** A list of entry ids (unread or starred, or a write's answer) as decimal strings. */
export function parseIdList(body: unknown): string[] {
  if (!Array.isArray(body)) throw badResponse()
  return body.map(idOf)
}

function enclosureOf(value: unknown): RemoteEntry['enclosure'] {
  if (value === null || value === undefined) return undefined
  if (!isObject(value)) throw badResponse()
  const url = textOrNull(value.enclosure_url)
  const type = textOrNull(value.enclosure_type)
  if (!url) return undefined
  const enclosure: NonNullable<RemoteEntry['enclosure']> = { url, type: type ?? '' }
  const duration = parseDuration(value.itunes_duration)
  if (duration !== undefined) enclosure.durationSec = duration
  return enclosure
}

export function parseEntries(body: unknown): WireEntry[] {
  return list(body).map((o) => {
    const createdAt = text(o.created_at)
    if (!isTimestamp(createdAt)) throw badResponse()
    const published = textOrNull(o.published)
    const content = textOrNull(o.content)
    const summary = textOrNull(o.summary)
    const entry: RemoteEntry = {
      remoteId: idOf(o.id),
      remoteFeedId: idOf(o.feed_id),
      title: textOrNull(o.title),
      url: textOrNull(o.url) ?? '',
      // Feedbin's content may be null; its summary stands in (spec 29).
      contentHtml: content ?? summary,
      summary,
      author: textOrNull(o.author),
      publishedAt:
        (published === null ? null : normalizeTime(published)) ??
        (normalizeTime(createdAt) as string)
    }
    const enclosure = enclosureOf(o.enclosure)
    if (enclosure) entry.enclosure = enclosure
    return { entry, createdAt }
  })
}

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === '' ? null : host
  } catch {
    return null
  }
}

/**
 * Feeds from the three structure answers. A feed is keyed by its `feed_id` (entries name it, not
 * the subscription); its folders are all its taggings' names, in order (the engine picks one);
 * its icon is the one for its site's host, else for its feed address's host.
 */
export function buildFeeds(
  subscriptions: WireSubscription[],
  taggings: WireTagging[],
  icons: WireIcon[]
): RemoteFeed[] {
  const folders = new Map<string, string[]>()
  for (const tagging of taggings) {
    const names = folders.get(tagging.feedId) ?? []
    if (!names.includes(tagging.name)) names.push(tagging.name)
    folders.set(tagging.feedId, names)
  }
  const iconByHost = new Map<string, string>()
  for (const icon of icons) {
    const host = icon.host.trim().toLowerCase()
    if (host !== '' && !iconByHost.has(host)) iconByHost.set(host, icon.url)
  }
  const iconFor = (host: string | null): string | undefined => {
    if (host === null) return undefined
    return iconByHost.get(host) ?? iconByHost.get(host.replace(/^www\./, ''))
  }

  const feeds = new Map<string, RemoteFeed>()
  for (const sub of subscriptions) {
    if (feeds.has(sub.feedId)) continue
    const feed: RemoteFeed = {
      remoteId: sub.feedId,
      title: sub.title ?? sub.feedUrl,
      feedUrl: sub.feedUrl,
      siteUrl: sub.siteUrl ?? '',
      folderNames: [...(folders.get(sub.feedId) ?? [])]
    }
    const iconUrl = iconFor(hostOf(sub.siteUrl)) ?? iconFor(hostOf(sub.feedUrl))
    if (iconUrl !== undefined) feed.iconUrl = iconUrl
    feeds.set(sub.feedId, feed)
  }
  return [...feeds.values()]
}
