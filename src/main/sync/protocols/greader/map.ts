// Google Reader API wire data (as FreshRSS's greader.php sends it) → the port's neutral types
// (SPEC delta sync-miniflux-greader, behaviours 18–24, and the plan's T0 notes). Every response
// is shape-checked: the documented field types, extra keys ignored, anything else
// `sync-bad-response`.
//
// Item ids. `stream/items/ids` lists decimal ids; `stream/contents` writes the long form
// `tag:google.com,2005:reader/item/<16 lower-case hex digits>`, the same 64-bit number. The port
// uses the decimal form, so a long id is converted with BigInt as an unsigned 64-bit value.
// Stream ids (feeds, labels) are opaque strings and pass through as sent.
import type { RemoteEntry, RemoteFeed } from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'

export const badResponse = (): SyncHttpError => new SyncHttpError({ code: 'sync-bad-response' })
export const notFound = (): SyncHttpError => new SyncHttpError({ code: 'sync-not-found' })

type Obj = Record<string, unknown>

const isObject = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const DIGITS = /^(?:0|[1-9]\d*)$/
const MAX_ID = 2n ** 64n - 1n
const LONG_ID = /^tag:google\.com,2005:reader\/item\/([0-9a-f]{16})$/

/** A decimal item id that fits 64 bits unsigned. */
export function isItemId(value: string): boolean {
  return DIGITS.test(value) && value.length <= 20 && BigInt(value) <= MAX_ID
}

/** The long form of a decimal item id, as `stream/contents` writes it. */
export function longItemId(decimal: string): string {
  return `tag:google.com,2005:reader/item/${BigInt(decimal).toString(16).padStart(16, '0')}`
}

/** An item id in either form → its decimal string. */
export function itemIdOf(value: unknown): string {
  if (typeof value === 'string') {
    const long = LONG_ID.exec(value)
    if (long) return BigInt(`0x${long[1]}`).toString()
    if (isItemId(value)) return value
  }
  throw badResponse()
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw badResponse()
  return value
}

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const t = text(value)
  return t === '' ? null : t
}

/** `GET /reader/api/0/user-info`: anything that isn't a user is a server that isn't the API. */
export function parseUserInfo(body: unknown): void {
  if (!isObject(body) || typeof body.userName !== 'string') throw notFound()
}

const LABEL = /^user\/[^/]+\/label\/(.+)$/
const WEB_ADDRESS = /^https?:\/\/[^\s]+$/i

/** `GET /reader/api/0/subscription/list?output=json`. */
export function parseSubscriptions(body: unknown): RemoteFeed[] {
  if (!isObject(body) || !Array.isArray(body.subscriptions)) throw badResponse()
  return body.subscriptions.map((o) => {
    if (!isObject(o)) throw badResponse()
    const feedUrl = text(o.url)
    const categories = o.categories ?? []
    if (!Array.isArray(categories)) throw badResponse()
    const folderNames: string[] = []
    for (const c of categories) {
      if (!isObject(c)) throw badResponse()
      const label = LABEL.exec(text(c.id))
      if (!label) continue // a state stream, not a folder
      const name = textOrNull(c.label) ?? label[1]
      if (!folderNames.includes(name)) folderNames.push(name)
    }
    const feed: RemoteFeed = {
      remoteId: text(o.id),
      title: textOrNull(o.title) ?? feedUrl,
      feedUrl,
      siteUrl: textOrNull(o.htmlUrl) ?? '',
      folderNames
    }
    if (feed.remoteId === '') throw badResponse()
    // Only an absolute web address is an icon Raven can load.
    const icon = textOrNull(o.iconUrl)
    if (icon && WEB_ADDRESS.test(icon)) feed.iconUrl = icon
    return feed
  })
}

/** An item as checked: the port's entry plus its crawl time, for paging. */
export interface WireItem {
  entry: RemoteEntry
  /** Epoch milliseconds when the service first stored the item. */
  crawlMs: number
}

const MEDIA = /^(?:audio|video)\//i

function hrefOf(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (!Array.isArray(value)) throw badResponse()
  for (const link of value) {
    if (!isObject(link)) throw badResponse()
    const href = textOrNull(link.href)
    if (href) return href
  }
  return null
}

function contentOf(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (!isObject(value)) throw badResponse()
  return textOrNull(value.content)
}

/** The first audio or video enclosure (FreshRSS also lists images, and may send no type). */
function enclosureOf(value: unknown): RemoteEntry['enclosure'] {
  if (value === null || value === undefined) return undefined
  if (!Array.isArray(value)) throw badResponse()
  for (const item of value) {
    if (!isObject(item)) throw badResponse()
    const url = textOrNull(item.href)
    const type = textOrNull(item.type) ?? ''
    if (url && MEDIA.test(type)) return { url, type }
  }
  return undefined
}

function crawlMsOf(value: unknown): number {
  const digits = typeof value === 'number' ? String(value) : value
  if (typeof digits !== 'string' || !DIGITS.test(digits)) throw badResponse()
  const ms = Number(digits)
  if (!Number.isSafeInteger(ms)) throw badResponse()
  return ms
}

function itemOf(o: unknown): WireItem {
  if (!isObject(o)) throw badResponse()
  const remoteId = itemIdOf(o.id)
  const crawlMs = crawlMsOf(o.crawlTimeMsec)
  if (!isObject(o.origin)) throw badResponse()
  const remoteFeedId = text(o.origin.streamId)
  if (remoteFeedId === '') throw badResponse()
  // `published` is whole seconds; an item without one dates from its crawl.
  const published =
    typeof o.published === 'number' && Number.isSafeInteger(o.published) && o.published > 0
      ? o.published * 1000
      : crawlMs
  const entry: RemoteEntry = {
    remoteId,
    remoteFeedId,
    title: textOrNull(o.title),
    url: hrefOf(o.alternate) ?? hrefOf(o.canonical) ?? '',
    // FreshRSS's compatible output puts the content in `summary`; Google's used `content`.
    contentHtml: contentOf(o.summary) ?? contentOf(o.content),
    // The protocol has no summary apart from the content; Local's rule derives one.
    summary: null,
    author: textOrNull(o.author),
    publishedAt: new Date(published).toISOString()
  }
  const enclosure = enclosureOf(o.enclosure)
  if (enclosure) entry.enclosure = enclosure
  // State is not read from `categories`: the snapshot from `items/ids` is authoritative.
  return { entry, crawlMs }
}

function continuationOf(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  if (typeof value === 'string' && !/[\s]/.test(value)) return value
  throw badResponse()
}

/** `stream/contents/…` and `stream/items/contents`: `{ items, continuation? }`. */
export function parseItems(body: unknown): { items: WireItem[]; continuation: string | null } {
  if (!isObject(body) || !Array.isArray(body.items)) throw badResponse()
  return { items: body.items.map(itemOf), continuation: continuationOf(body.continuation) }
}

/** `stream/items/ids`: `{ itemRefs: [{ id }], continuation? }`, decimal ids. */
export function parseItemRefs(body: unknown): { ids: string[]; continuation: string | null } {
  if (!isObject(body) || !Array.isArray(body.itemRefs)) throw badResponse()
  const ids = body.itemRefs.map((ref) => {
    if (!isObject(ref) || typeof ref.id !== 'string' || !isItemId(ref.id)) throw badResponse()
    return ref.id
  })
  return { ids, continuation: continuationOf(body.continuation) }
}

/** The names in use, as the server spells them. */
export interface WireTags {
  folders: Set<string>
  labels: Set<string>
}

/** `GET /reader/api/0/tag/list?output=json`: states, folders and article labels. */
export function parseTags(body: unknown): WireTags {
  if (!isObject(body) || !Array.isArray(body.tags)) throw badResponse()
  const tags: WireTags = { folders: new Set(), labels: new Set() }
  for (const tag of body.tags) {
    if (!isObject(tag)) throw badResponse()
    const label = LABEL.exec(text(tag.id))
    if (!label) continue // a state stream
    if (tag.type === 'folder') tags.folders.add(label[1])
    else if (tag.type === 'tag') tags.labels.add(label[1])
    // Deleting a label for a folder would take it off its articles.
    else throw badResponse()
  }
  return tags
}

/**
 * `subscription/quickadd`: the id of the feed it added, or null when it says it added none. The
 * JSON comes without its content type, so it arrives as text.
 */
export function parseAdded(body: unknown): string | null {
  let answer = body
  if (typeof body === 'string') {
    try {
      answer = JSON.parse(body)
    } catch {
      throw badResponse()
    }
  }
  if (!isObject(answer)) throw badResponse()
  if (answer.numResults === 0) return null
  const id = text(answer.streamId)
  if (id === '') throw badResponse()
  return id
}

/** A change answers the text `OK`. */
export function expectOk(body: unknown): void {
  if (typeof body !== 'string' || body.trim() !== 'OK') throw badResponse()
}
