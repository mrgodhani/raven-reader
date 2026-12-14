// Reads RSS 2.0, RSS 1.0 (RDF), Atom and JSON Feed documents into one shape.
// Item HTML stays untrusted: it is sanitised at render time, never here.
import { articleHash } from '@shared/articles'
import { feedKind, mediaFrom, vimeoFrom, type MediaCandidate } from '@shared/media'
import { clipText } from '@shared/text'
import type { ArticleMedia, MediaKind, ParsedItem } from '@shared/types'
import {
  absoluteBody,
  atomBody,
  baseOf,
  bodyBase,
  looseBody,
  mediaDescriptionBody,
  resolveUrl,
  rssBody,
  textToHtml
} from './feedbody'
import { parseFeedDate } from './feeddate'
import { NS, parseXml } from './feedrepair'

export type { ParsedItem }

export interface ParsedFeed {
  format: 'rss' | 'atom' | 'json'
  title: string
  siteUrl: string
  kind: MediaKind
  items: ParsedItem[]
}

const SUMMARY_LENGTH = 280
const TITLE_LENGTH = 400
/** How much of an untitled item's text becomes its title. */
const EXCERPT_TITLE_LENGTH = 80

const ATOM_NS = ['http://www.w3.org/2005/Atom', 'http://purl.org/atom/ns#']
const RSS_11_NS = 'http://purl.org/net/rss1.1#'
const RSS_NS = [
  'http://purl.org/rss/1.0/',
  'http://my.netscape.com/rdf/simple/0.9/',
  RSS_11_NS,
  'http://backend.userland.com/rss2',
  'http://backend.userland.com/rss',
  'http://blogs.law.harvard.edu/tech/rss'
]

const coreCache = new WeakMap<Document, ReadonlySet<string | null>>()

/**
 * The namespaces whose elements are the document's own core elements: no namespace, the root's
 * namespace, and the known namespaces of its format (Atom for a `<feed>`, else RSS). Atom inside
 * RSS (`atom:link`) is an extension there, not the core `link`.
 */
function coreNamespaces(doc: Document): ReadonlySet<string | null> {
  let core = coreCache.get(doc)
  if (!core) {
    const root = doc.documentElement
    const known = root.localName.toLowerCase() === 'feed' ? ATOM_NS : RSS_NS
    core = new Set([null, root.namespaceURI, ...known])
    coreCache.set(doc, core)
  }
  return core
}

/**
 * Child elements matching any of the names. A prefixed name (`dc:creator`) matches by its
 * namespace; an unprefixed one (`title`) matches a core element of the feed whatever its prefix
 * or case (`<atom:title>`, `<rss:title>`, `<TITLE>`), never a look-alike from another namespace
 * (`<media:title>`).
 */
function kids(el: Element | null | undefined, ...names: string[]): Element[] {
  if (!el) return []
  const core = coreNamespaces(el.ownerDocument)
  return Array.from(el.children).filter((c) =>
    names.some((name) => {
      const colon = name.indexOf(':')
      if (colon < 0) {
        return c.localName.toLowerCase() === name.toLowerCase() && core.has(c.namespaceURI)
      }
      if (c.nodeName === name) return true
      return c.localName === name.slice(colon + 1) && c.namespaceURI === NS[name.slice(0, colon)]
    })
  )
}

const kid = (el: Element | null | undefined, ...names: string[]): Element | undefined =>
  kids(el, ...names)[0]
const text = (el: Element | undefined): string => el?.textContent?.trim() ?? ''
const attr = (el: Element | undefined, name: string): string => el?.getAttribute(name)?.trim() ?? ''

const ATOM_URI = 'http://www.w3.org/2005/Atom'

/**
 * Atom elements inside another format, named `atom:<local>` or `a10:<local>` (the .NET prefix):
 * they match the Atom namespace whatever the prefix, including a prefix the feed never declared.
 */
function atomKids(el: Element, name: string): Element[] {
  const colon = name.indexOf(':')
  const local = name.slice(colon + 1)
  const prefix = name.slice(0, colon)
  return Array.from(el.children).filter(
    (c) =>
      c.localName === local &&
      (c.namespaceURI === ATOM_URI ||
        c.namespaceURI === `urn:raven:undeclared:${prefix}` ||
        c.nodeName === name)
  )
}

/**
 * The first date that reads, trying each named element in order, so an unreadable first
 * candidate doesn't hide a valid second. `atom:` and `a10:` names are read with `atomKids`.
 */
function firstDate(el: Element, ...names: string[]): string {
  for (const name of names) {
    const prefix = name.slice(0, Math.max(0, name.indexOf(':')))
    const found = prefix === 'atom' || prefix === 'a10' ? atomKids(el, name) : kids(el, name)
    for (const candidate of found) {
      const date = parseFeedDate(text(candidate))
      if (date) return date
    }
  }
  return ''
}

/** Plain text from an HTML fragment, collapsed and cut on a word boundary. */
export function plainText(html: string, max = SUMMARY_LENGTH): string {
  if (!html) return ''
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  return clipText(doc.body.textContent ?? '', max)
}

/**
 * Tags an RSS title may carry as markup. RSS doesn't say whether a title is text or HTML, so a
 * `<` (after XML decoding) that opens or closes one of these is read as HTML and stripped, as it
 * always was ("<b>Bold</b> text" reads "Bold text"); any other `<` is text, so a title that names
 * a tag ("Using the <dialog> element") keeps it. Entities are still decoded either way.
 */
const INLINE_TAG_START = /<(?!\/?(?:a|b|br|code|em|font|i|img|small|span|strong|sub|sup|u)[\s/>])/gi

function rssTitle(raw: string): string {
  return plainText(raw.replace(INLINE_TAG_START, '&lt;'), TITLE_LENGTH)
}

/** An Atom text construct's text: `html` is HTML, `xhtml` its text content, else plain text. */
function atomTitle(el: Element | undefined): string {
  if (!el) return ''
  const type = attr(el, 'type').toLowerCase()
  if (type === 'html' || type === 'text/html') return plainText(text(el), TITLE_LENGTH)
  return clipText(el.textContent ?? '', TITLE_LENGTH)
}

/** The title, or for an untitled item (a microblog post) the start of its text; '' if it has none. */
const titleOr = (title: string, body: string): string =>
  title || plainText(body, EXCERPT_TITLE_LENGTH)

/**
 * The guid as found, or for an item with no guid, link or title a stable one from a hash of its
 * content, so each refresh gives it the same article id instead of adding it again.
 */
function stableGuid(
  found: string,
  item: { url: string; title: string; summary: string; publishedAt: string; media?: ArticleMedia }
): string {
  if (found || item.url || item.title) return found
  const media = item.media ? ('src' in item.media ? item.media.src : item.media.videoId) : ''
  return `hash:${articleHash([item.summary, item.publishedAt, media].join('\n'))}`
}

/**
 * A person as RSS writes one: `email (Name)` and `Name <email>` give the name; anything else,
 * a bare email included, is kept as written.
 */
function personName(value: string): string {
  return (
    /^\S+@\S+\s*\((.+)\)$/.exec(value)?.[1]?.trim() ||
    /^(.+?)\s*<[^<>\s]+@[^<>\s]+>$/.exec(value)?.[1]?.trim() ||
    value
  )
}

function firstImage(html: string): string | undefined {
  const src = /<img[^>]+src=["']([^"']+)["']/i.exec(html)?.[1]
  return src && /^https?:\/\//i.test(src) ? src : undefined
}

function seconds(duration: string): number {
  if (!duration) return 0
  if (/^\d+(\.\d+)?$/.test(duration)) return Math.round(Number(duration))
  const parts = duration.split(':').map(Number)
  if (parts.some(Number.isNaN)) return 0
  return Math.round(parts.reduce((total, n) => total * 60 + n, 0))
}

/** media:content elements of an item or entry, in or outside a media:group. */
const contentEls = (el: Element): Element[] => [
  ...kids(el, 'media:content'),
  ...kids(kid(el, 'media:group'), 'media:content')
]

/** The media:content elements as media candidates (url, type, medium, duration). */
function mediaContents(el: Element, base: string, fallbackDuration: number): MediaCandidate[] {
  return contentEls(el).map((m) => ({
    url: resolveUrl(attr(m, 'url'), base),
    type: attr(m, 'type'),
    medium: attr(m, 'medium').toLowerCase(),
    durationSec: seconds(attr(m, 'duration')) || fallbackDuration
  }))
}

/** A media:thumbnail nested in a media:content (in or outside a media:group), as Vimeo sends it. */
const nestedThumbnail = (el: Element): string =>
  contentEls(el)
    .map((m) => attr(kid(m, 'media:thumbnail'), 'url'))
    .find(Boolean) ?? ''

/** Whether an address is on vimeo.com itself (not the player host, not a lookalike). */
function onVimeo(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === 'vimeo.com' || host === 'www.vimeo.com'
  } catch {
    return false
  }
}

/**
 * A Vimeo video in an item or entry. The first media:player that is a Vimeo player wins, with its
 * media:content's duration; a media:player straight in the media:group comes after those. Failing
 * that, the item's link counts, but only when the item says it is a media item (it has a
 * media:content or media:group) or the whole feed comes from vimeo.com: a link aggregator whose
 * item happens to link a Vimeo page must stay an article feed.
 */
function vimeoMedia(
  el: Element,
  link: string,
  base: string,
  duration: number,
  vimeoFeed: boolean
): ArticleMedia | undefined {
  const contents = contentEls(el)
  const players = [
    ...contents.map((m) => ({
      player: kid(m, 'media:player'),
      durationSec: seconds(attr(m, 'duration'))
    })),
    { player: kid(kid(el, 'media:group'), 'media:player'), durationSec: 0 }
  ]
  for (const { player, durationSec } of players) {
    const url = attr(player, 'url')
    const found = url
      ? vimeoFrom({ playerUrl: resolveUrl(url, base), durationSec: durationSec || duration })
      : undefined
    if (found) return found
  }
  if (!vimeoFeed && !contents.length && !kid(el, 'media:group')) return undefined
  // A media:content that names another player describes another video, so its duration is not used.
  const ownDuration = contents
    .filter((m) => !kid(m, 'media:player'))
    .map((m) => seconds(attr(m, 'duration')))
    .find((d) => d > 0)
  return vimeoFrom({ link, durationSec: ownDuration ?? duration })
}

const isItunes = (el: Element | null | undefined): boolean =>
  !!el && Array.from(el.children).some((c) => c.namespaceURI === NS.itunes)

/**
 * Where an item or entry with no body of its own takes one from, in order (V11): `itunes:summary`,
 * `itunes:subtitle`, then a `media:description` on the item or in its `media:group`.
 */
function fallbackBody(el: Element): { el?: Element; html: string } {
  for (const name of ['itunes:summary', 'itunes:subtitle']) {
    const found = kid(el, name)
    const html = looseBody(found)
    if (html) return { el: found, html }
  }
  for (const found of [
    kid(el, 'media:description'),
    kid(kid(el, 'media:group'), 'media:description')
  ]) {
    const html = mediaDescriptionBody(found)
    if (html) return { el: found, html }
  }
  return { html: '' }
}

/** Whether an element is RSS 1.1's root, `<Channel xmlns="http://purl.org/net/rss1.1#">`. */
const isRss11 = (el: Element): boolean =>
  el.localName.toLowerCase() === 'channel' && el.namespaceURI === RSS_11_NS

/** RSS items: in the channel (2.0), beside it (1.0), or in the channel's `<items>` (1.1). */
function rssItems(root: Element, channel: Element | undefined): Element[] {
  for (const items of [kids(channel, 'item'), kids(root, 'item')]) if (items.length) return items
  return kids(kid(channel, 'items'), 'item')
}

/** An RSS guid that is also the item's address: `isPermaLink` absent or true, and an http(s) URL. */
function permalink(item: Element, guid: string): string {
  const isPermaLink = attr(kid(item, 'guid'), 'isPermaLink').toLowerCase()
  return (!isPermaLink || isPermaLink === 'true') && /^https?:\/\/\S+$/i.test(guid) ? guid : ''
}

/** An `atom:link rel="alternate"` (or with no rel) in an RSS item, under any prefix. */
function rssAtomLink(item: Element, base: string): string {
  const alternate = atomKids(item, 'atom:link').find(
    (l) => relOf(l) === 'alternate' && attr(l, 'href')
  )
  return resolveUrl(attr(alternate, 'href'), base)
}

function parseRss(root: Element, baseUrl: string): ParsedFeed {
  const channel = isRss11(root) ? root : kid(root, 'channel')
  const channelBase = baseOf(channel ?? root, baseUrl)
  const items = rssItems(root, channel)
  const channelImage =
    resolveUrl(
      attr(kid(channel, 'itunes:image'), 'href') || text(kid(kid(channel, 'image'), 'url')),
      channelBase
    ) || undefined

  const vimeoFeed = onVimeo(resolveUrl(text(kid(channel, 'link')), channelBase)) || onVimeo(baseUrl)
  // Read once: the channel's children include every item.
  const channelAuthor = personName(text(kid(channel, 'itunes:author')))

  const parsed = items.map((item): ParsedItem => {
    const base = baseOf(item, baseUrl)
    const ownLink = resolveUrl(text(kid(item, 'link')).replace(/\s+/g, ''), base)
    const guid = text(kid(item, 'guid'))
    const link = ownLink || permalink(item, guid) || rssAtomLink(item, base)
    const rawTitle = rssTitle(text(kid(item, 'title')))
    const descriptionEl = kid(item, 'description')
    const encodedEl = kid(item, 'content:encoded')
    const description = rssBody(descriptionEl)
    const encoded = rssBody(encodedEl)
    const fallback = description || encoded ? { html: '' } : fallbackBody(item)
    const contentHtml = absoluteBody(
      encoded || description || fallback.html,
      bodyBase(encoded ? encodedEl : description ? descriptionEl : fallback.el, link, baseUrl)
    )
    const enclosures = kids(item, 'enclosure')
    const duration = seconds(text(kid(item, 'itunes:duration')))
    const media =
      mediaFrom([
        ...enclosures.map((e) => ({
          url: resolveUrl(attr(e, 'url'), base),
          type: attr(e, 'type'),
          medium: '',
          durationSec: duration
        })),
        ...mediaContents(item, base, duration)
      ]) ?? vimeoMedia(item, link, base, duration, vimeoFeed)
    const imageEnclosure = enclosures.find((e) => attr(e, 'type').startsWith('image/'))
    const mediaImage = kids(item, 'media:content').find(
      (m) => attr(m, 'medium') === 'image' || attr(m, 'type').startsWith('image/')
    )
    const thumbnail =
      resolveUrl(
        attr(kid(item, 'media:thumbnail'), 'url') ||
          attr(mediaImage, 'url') ||
          attr(imageEnclosure, 'url') ||
          attr(kid(item, 'itunes:image'), 'href'),
        base
      ) ||
      firstImage(contentHtml) ||
      resolveUrl(nestedThumbnail(item), base) ||
      (media ? channelImage : undefined)
    const publishedAt = firstDate(
      item,
      'pubDate',
      'dc:date',
      'atom:published',
      'atom:updated',
      'a10:updated'
    )
    const bodySource = description || encoded || fallback.html
    const summary = plainText(bodySource)
    return {
      // Today's ids are kept: the guid, the item's own <link>, then its title.
      guid: stableGuid(guid || ownLink || text(kid(item, 'title')), {
        url: link,
        title: rawTitle,
        summary,
        publishedAt,
        media
      }),
      title: titleOr(rawTitle, bodySource),
      url: link,
      publishedAt,
      summary,
      contentHtml,
      author:
        [kid(item, 'dc:creator'), kid(item, 'author'), kid(item, 'itunes:author')]
          .map((el) => personName(text(el)))
          .find(Boolean) ||
        channelAuthor ||
        undefined,
      thumbnail: thumbnail || undefined,
      media
    }
  })

  return {
    format: 'rss',
    title: text(kid(channel, 'title')),
    siteUrl: resolveUrl(text(kid(channel, 'link')), channelBase),
    kind: feedKind(parsed, isItunes(channel) || isItunes(root)),
    items: parsed
  }
}

const IANA_REL = 'http://www.iana.org/assignments/relation/'

/** A link's relation, with a full IRI rel shortened to its name and a missing rel read as alternate. */
function relOf(link: Element): string {
  const rel = attr(link, 'rel').toLowerCase()
  return (rel.startsWith(IANA_REL) ? rel.slice(IANA_REL.length) : rel) || 'alternate'
}

/** Relations that never name the page an entry or feed is about. */
const NOT_THE_PAGE = new Set([
  'self',
  'edit',
  'edit-media',
  'enclosure',
  'replies',
  'related',
  'hub',
  'next',
  'previous',
  'prev',
  'first',
  'last'
])

const isPageType = (link: Element): boolean =>
  /^(text\/html|application\/xhtml\+xml)\s*(;|$)/i.test(attr(link, 'type'))

/**
 * The page an Atom entry or feed links to: an alternate in HTML or XHTML, then any alternate,
 * then the first link whose relation could still be the page (not self, edit, enclosure, …).
 */
function atomLink(el: Element | undefined, base: string): string {
  const links = kids(el, 'link').filter((l) => attr(l, 'href'))
  const alternates = links.filter((l) => relOf(l) === 'alternate')
  const chosen =
    alternates.find(isPageType) ?? alternates[0] ?? links.find((l) => !NOT_THE_PAGE.has(relOf(l)))
  return resolveUrl(attr(chosen, 'href'), el ? baseOf(el, base) : base)
}

/** The first named author of a feed, entry or source. */
const atomAuthor = (el: Element | undefined): string =>
  kids(el, 'author')
    .map((a) => text(kid(a, 'name')))
    .find(Boolean) ?? ''

function parseAtom(root: Element, baseUrl: string): ParsedFeed {
  const entries = kids(root, 'entry')
  const vimeoFeed = onVimeo(atomLink(root, baseUrl)) || onVimeo(baseUrl)
  const feedAuthor = atomAuthor(root)
  const parsed = entries.map((entry): ParsedItem => {
    const base = baseOf(entry, baseUrl)
    const group = kid(entry, 'media:group')
    const videoId = text(kid(entry, 'yt:videoId'))
    const contentEl = kid(entry, 'content')
    const summaryEl = kid(entry, 'summary')
    const content = atomBody(contentEl)
    const summaryBody = content ? '' : atomBody(summaryEl)
    const fallback = content || summaryBody ? { html: '' } : fallbackBody(entry)
    const duration = seconds(text(kid(entry, 'itunes:duration')))
    const url = atomLink(entry, baseUrl)
    const contentHtml = absoluteBody(
      content || summaryBody || fallback.html,
      bodyBase(content ? contentEl : summaryBody ? summaryEl : fallback.el, url, baseUrl)
    )
    const rawTitle = atomTitle(kid(entry, 'title'))
    const media: ArticleMedia | undefined = videoId
      ? { kind: 'video', provider: 'youtube', videoId, durationSec: 0 }
      : (mediaFrom([
          ...kids(entry, 'link')
            .filter((l) => attr(l, 'rel') === 'enclosure')
            .map((l) => ({
              url: resolveUrl(attr(l, 'href'), base),
              type: attr(l, 'type'),
              medium: '',
              durationSec: duration
            })),
          ...mediaContents(entry, base, duration)
        ]) ?? vimeoMedia(entry, url, base, duration, vimeoFeed))
    const publishedAt = firstDate(
      entry,
      'published',
      'updated',
      'issued',
      'modified',
      'created',
      'dc:date'
    )
    const bodySource = text(summaryEl) || fallback.html || contentHtml
    const summary = plainText(bodySource)
    return {
      guid: stableGuid(text(kid(entry, 'id')) || url, {
        url,
        title: rawTitle,
        summary,
        publishedAt,
        media
      }),
      title: titleOr(rawTitle, bodySource),
      url,
      publishedAt,
      summary,
      contentHtml,
      // An entry without an author takes its source's, then the feed's (RFC 4287 4.2.1).
      author: atomAuthor(entry) || atomAuthor(kid(entry, 'source')) || feedAuthor || undefined,
      thumbnail:
        resolveUrl(
          attr(kid(group, 'media:thumbnail'), 'url') || attr(kid(entry, 'media:thumbnail'), 'url'),
          base
        ) ||
        firstImage(contentHtml) ||
        resolveUrl(nestedThumbnail(entry), base),
      media
    }
  })
  return {
    format: 'atom',
    title: text(kid(root, 'title')),
    siteUrl: atomLink(root, baseUrl),
    kind: feedKind(parsed, isItunes(root)),
    items: parsed
  }
}

interface JsonAuthor {
  name?: unknown
}

/** The first named author of a JSON Feed item or feed: `authors` (1.1), then `author` (1.0). */
function jsonAuthor(from: { author?: JsonAuthor; authors?: JsonAuthor[] }): string {
  const people = [...(Array.isArray(from.authors) ? from.authors : []), from.author]
  const name = people.map((p) => p?.name).find((n) => typeof n === 'string' && n.trim())
  return typeof name === 'string' ? name.trim() : ''
}

interface JsonFeedItem {
  id?: string | number
  url?: string
  external_url?: string
  title?: string
  content_html?: string
  content_text?: string
  summary?: string
  image?: string
  banner_image?: string
  date_published?: string
  date_modified?: string
  author?: JsonAuthor
  authors?: JsonAuthor[]
  attachments?: { url?: string; mime_type?: string; duration_in_seconds?: number }[]
}

function jsonDate(item: {
  date_published?: unknown
  date_modified?: unknown
  date?: unknown
}): string {
  for (const value of [item.date_published, item.date_modified, item.date]) {
    const date = typeof value === 'string' ? parseFeedDate(value) : ''
    if (date) return date
  }
  return ''
}

function parseJson(raw: string, baseUrl: string): ParsedFeed | null {
  let data: {
    version?: string
    title?: string
    home_page_url?: string
    author?: JsonAuthor
    authors?: JsonAuthor[]
    items?: JsonFeedItem[]
  }
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (
    !data ||
    typeof data.version !== 'string' ||
    !data.version.includes('jsonfeed.org') ||
    !Array.isArray(data.items)
  ) {
    return null
  }
  const feedAuthor = jsonAuthor(data)
  const items = data.items.map((item): ParsedItem => {
    const url = resolveUrl(item.url ?? item.external_url ?? '', baseUrl)
    const contentHtml = absoluteBody(
      item.content_html ||
        (item.content_text ? textToHtml(item.content_text) : '') ||
        (typeof item.summary === 'string' ? textToHtml(item.summary) : ''),
      bodyBase(undefined, url, baseUrl)
    )
    const media = mediaFrom(
      (item.attachments ?? []).map((a) => ({
        url: resolveUrl(a.url ?? '', baseUrl),
        type: a.mime_type ?? '',
        medium: '',
        durationSec: Number.isFinite(a.duration_in_seconds) ? Math.round(a.duration_in_seconds!) : 0
      }))
    )
    const title = plainText(item.title ?? '', TITLE_LENGTH)
    const publishedAt = jsonDate(item)
    const summary = plainText(item.summary || contentHtml)
    return {
      guid: stableGuid(String(item.id ?? item.url ?? item.title ?? ''), {
        url,
        title,
        summary,
        publishedAt,
        media
      }),
      title: titleOr(title, item.summary || contentHtml),
      url,
      publishedAt,
      summary,
      contentHtml,
      author: jsonAuthor(item) || feedAuthor || undefined,
      thumbnail:
        resolveUrl(item.image || item.banner_image || '', baseUrl) || firstImage(contentHtml),
      media
    }
  })
  return {
    format: 'json',
    title: data.title ?? '',
    siteUrl: resolveUrl(data.home_page_url ?? '', baseUrl),
    kind: feedKind(items, false),
    items
  }
}

/**
 * Parses a feed document, or returns null when the text isn't a feed (a web page, say).
 * `baseUrl` is the address the document came from, so relative links can be resolved.
 */
export function parseFeed(raw: string, baseUrl = ''): ParsedFeed | null {
  const input = raw.replace(/^\uFEFF/, '').trimStart()
  if (input.startsWith('{')) return parseJson(input, baseUrl)
  const doc = parseXml(input)
  if (!doc) return null
  const root = doc.documentElement
  const name = root.localName.toLowerCase()
  if (name === 'rss' || name === 'rdf' || isRss11(root)) return parseRss(root, baseUrl)
  if (name === 'feed') return parseAtom(root, baseUrl)
  return null
}
