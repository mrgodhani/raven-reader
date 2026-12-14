// Reads RSS 2.0, RSS 1.0 (RDF), Atom and JSON Feed documents into one shape.
// Item HTML stays untrusted: it is sanitised at render time, never here.
import { feedKind, mediaFrom, vimeoFrom, type MediaCandidate } from '@shared/media'
import { clipText } from '@shared/text'
import type { ArticleMedia, MediaKind, ParsedItem } from '@shared/types'

export type { ParsedItem }

export interface ParsedFeed {
  format: 'rss' | 'atom' | 'json'
  title: string
  siteUrl: string
  kind: MediaKind
  items: ParsedItem[]
}

const NS: Record<string, string> = {
  content: 'http://purl.org/rss/1.0/modules/content/',
  dc: 'http://purl.org/dc/elements/1.1/',
  media: 'http://search.yahoo.com/mrss/',
  itunes: 'http://www.itunes.com/dtds/podcast-1.0.dtd',
  yt: 'http://www.youtube.com/xml/schemas/2015'
}

/** Standard namespaces of prefixes the parser doesn't read, for declaring one a feed forgot. */
const OTHER_NS: Record<string, string> = {
  atom: 'http://www.w3.org/2005/Atom',
  georss: 'http://www.georss.org/georss',
  slash: 'http://purl.org/rss/1.0/modules/slash/',
  wfw: 'http://wellformedweb.org/CommentAPI/',
  sy: 'http://purl.org/rss/1.0/modules/syndication/',
  dcterms: 'http://purl.org/dc/terms/',
  googleplay: 'http://www.google.com/schemas/play-podcasts/1.0',
  podcast: 'https://podcastindex.org/namespace/1.0',
  feedburner: 'http://rssnamespace.org/feedburner/ext/1.0'
}

const SUMMARY_LENGTH = 280

/** Child elements matching any of the names; prefixed names also match by namespace. */
function kids(el: Element | null | undefined, ...names: string[]): Element[] {
  if (!el) return []
  return Array.from(el.children).filter((c) =>
    names.some((name) => {
      if (c.nodeName === name) return true
      const [prefix, local] = name.includes(':') ? name.split(':') : [null, name]
      if (!prefix) return c.localName === local && !c.prefix
      return c.localName === local && c.namespaceURI === NS[prefix]
    })
  )
}

const kid = (el: Element | null | undefined, ...names: string[]): Element | undefined =>
  kids(el, ...names)[0]
const text = (el: Element | undefined): string => el?.textContent?.trim() ?? ''
const attr = (el: Element | undefined, name: string): string => el?.getAttribute(name)?.trim() ?? ''

function isoDate(value: string): string {
  if (!value) return ''
  const time = Date.parse(value)
  return Number.isNaN(time) ? '' : new Date(time).toISOString()
}

/** Plain text from an HTML fragment, collapsed and cut on a word boundary. */
export function plainText(html: string, max = SUMMARY_LENGTH): string {
  if (!html) return ''
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  return clipText(doc.body.textContent ?? '', max)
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

const hasScheme = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(href)

/** An address made absolute against `base`; left as written when there's nothing to resolve against. */
function resolveUrl(href: string, base: string): string {
  if (!href || hasScheme(href)) return href
  try {
    return new URL(href, base).toString()
  } catch {
    return href
  }
}

/** The xml:base in force at an element: its own and its ancestors', outermost first. */
function baseOf(el: Element, fallback: string): string {
  const chain: string[] = []
  for (let node: Element | null = el; node; node = node.parentElement) {
    const value = node.getAttribute('xml:base')
    if (value) chain.unshift(value)
  }
  return chain.reduce((base, value) => resolveUrl(value, base) || base, fallback)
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

const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])

/**
 * Makes sloppy feed XML parseable: drops control characters, escapes bare ampersands and
 * turns HTML entities XML doesn't define (&nbsp; &copy; ...) into numeric references.
 * CDATA sections are left alone.
 */
function repairXml(input: string): string {
  const decoder = document.createElement('textarea')
  const fix = (part: string): string =>
    part.replace(/&(#?[a-zA-Z0-9]+);|&/g, (match: string, name?: string) => {
      if (!name) return '&amp;'
      if (name.startsWith('#')) {
        return /^#(\d+|x[0-9a-f]+)$/i.test(name) ? match : `&amp;${match.slice(1)}`
      }
      if (XML_ENTITIES.has(name)) return match
      decoder.innerHTML = match
      const text = decoder.value
      return text === match
        ? `&amp;${match.slice(1)}`
        : Array.from(text, (c) => `&#${c.codePointAt(0)};`).join('')
    })
  return (
    input
      // eslint-disable-next-line no-control-regex -- stripping them is the point
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
      .map((part) => (part.startsWith('<![CDATA[') ? part : fix(part)))
      .join('')
  )
}

const PREFIX = /^[\p{L}_][\p{L}\p{N}_.-]*$/u
const START_TAG = /<([\p{L}_][^\s/>]*)((?:[^>"'<]|"[^"<]*"|'[^'<]*')*)>/gu
const ATTRIBUTE = /([^\s=/>"']+)\s*=\s*(?:"[^"]*"|'[^']*')/g

/** The namespace an undeclared prefix is bound to: its standard one if known, else a placeholder. */
function namespaceFor(prefix: string): string {
  if (Object.hasOwn(NS, prefix)) return NS[prefix]
  if (Object.hasOwn(OTHER_NS, prefix)) return OTHER_NS[prefix]
  return `urn:raven:undeclared:${prefix}`
}

/**
 * Declares, on the root element, every prefix the document uses on an element or attribute name
 * but never declares anywhere (`media:content` with no `xmlns:media`), or returns null when there
 * is none. A prefix the document declares anywhere is left alone, whatever it's bound to, and
 * `xml` and `xmlns` are never declared. CDATA, comments and processing instructions are skipped.
 */
function declarePrefixes(input: string): string | null {
  const blank = (match: string): string => ' '.repeat(match.length)
  const markup = input.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, blank)
  const declared = new Set<string>()
  const used = new Set<string>()
  let rootEnd = -1
  for (const tag of markup.matchAll(START_TAG)) {
    if (rootEnd < 0) rootEnd = tag.index + 1 + tag[1].length
    const names = [tag[1], ...Array.from(tag[2].matchAll(ATTRIBUTE), (a) => a[1])]
    for (const name of names) {
      const colon = name.indexOf(':')
      if (colon < 0) continue
      const prefix = name.slice(0, colon)
      if (prefix === 'xmlns') declared.add(name.slice(colon + 1))
      else used.add(prefix)
    }
  }
  const missing = [...used].filter(
    (p) => p !== 'xml' && p !== 'xmlns' && !declared.has(p) && PREFIX.test(p)
  )
  if (rootEnd < 0 || !missing.length) return null
  const declarations = missing.map((p) => ` xmlns:${p}="${namespaceFor(p)}"`).join('')
  return input.slice(0, rootEnd) + declarations + input.slice(rootEnd)
}

function parseXml(input: string): Document | null {
  const parse = (text: string | null): Document | null => {
    if (text === null) return null
    const doc = new DOMParser().parseFromString(text, 'application/xml')
    return doc.getElementsByTagName('parsererror').length ? null : doc
  }
  const parsed = parse(input)
  if (parsed) return parsed
  const repaired = repairXml(input)
  return parse(repaired) ?? parse(declarePrefixes(repaired))
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function textToHtml(s: string): string {
  return s
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

function parseRss(root: Element, baseUrl: string): ParsedFeed {
  const channel = kid(root, 'channel')
  const channelBase = baseOf(channel ?? root, baseUrl)
  const items = kids(channel, 'item').length ? kids(channel, 'item') : kids(root, 'item')
  const channelImage =
    resolveUrl(
      attr(kid(channel, 'itunes:image'), 'href') || text(kid(kid(channel, 'image'), 'url')),
      channelBase
    ) || undefined

  const vimeoFeed = onVimeo(resolveUrl(text(kid(channel, 'link')), channelBase)) || onVimeo(baseUrl)

  const parsed = items.map((item): ParsedItem => {
    const base = baseOf(item, baseUrl)
    const link = resolveUrl(text(kid(item, 'link')), base)
    const description = text(kid(item, 'description'))
    const encoded = text(kid(item, 'content:encoded'))
    const contentHtml = encoded || description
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
    return {
      guid: text(kid(item, 'guid')) || link || text(kid(item, 'title')),
      title: plainText(text(kid(item, 'title')), 400),
      url: link,
      publishedAt: isoDate(text(kid(item, 'pubDate')) || text(kid(item, 'dc:date'))),
      summary: plainText(description || encoded),
      contentHtml,
      author: text(kid(item, 'dc:creator')) || text(kid(item, 'author')) || undefined,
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

function atomContent(el: Element | undefined): string {
  if (!el) return ''
  const type = attr(el, 'type')
  if (type === 'xhtml') return el.firstElementChild?.innerHTML ?? el.innerHTML
  if (type === 'html' || type === 'text/html') return text(el)
  return textToHtml(text(el))
}

function atomLink(el: Element | undefined, base: string): string {
  const links = kids(el, 'link')
  const alternate = links.find((l) => !attr(l, 'rel') || attr(l, 'rel') === 'alternate')
  return resolveUrl(attr(alternate, 'href'), el ? baseOf(el, base) : base)
}

function parseAtom(root: Element, baseUrl: string): ParsedFeed {
  const entries = kids(root, 'entry')
  const vimeoFeed = onVimeo(atomLink(root, baseUrl)) || onVimeo(baseUrl)
  const parsed = entries.map((entry): ParsedItem => {
    const base = baseOf(entry, baseUrl)
    const group = kid(entry, 'media:group')
    const videoId = text(kid(entry, 'yt:videoId'))
    const description = text(kid(group, 'media:description'))
    const summaryEl = kid(entry, 'summary')
    const contentHtml =
      atomContent(kid(entry, 'content')) ||
      atomContent(summaryEl) ||
      (description ? textToHtml(description) : '')
    const duration = seconds(text(kid(entry, 'itunes:duration')))
    const url = atomLink(entry, baseUrl)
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
    return {
      guid: text(kid(entry, 'id')) || url,
      title: plainText(text(kid(entry, 'title')), 400),
      url,
      publishedAt: isoDate(
        text(kid(entry, 'published')) ||
          text(kid(entry, 'issued')) ||
          text(kid(entry, 'updated')) ||
          text(kid(entry, 'modified')) ||
          text(kid(entry, 'created'))
      ),
      summary: plainText(text(summaryEl) || description || contentHtml),
      contentHtml,
      author: text(kid(kid(entry, 'author'), 'name')) || undefined,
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
  author?: { name?: string }
  authors?: { name?: string }[]
  attachments?: { url?: string; mime_type?: string; duration_in_seconds?: number }[]
}

function parseJson(raw: string, baseUrl: string): ParsedFeed | null {
  let data: { version?: string; title?: string; home_page_url?: string; items?: JsonFeedItem[] }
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
  const items = data.items.map((item): ParsedItem => {
    const contentHtml =
      item.content_html || (item.content_text ? textToHtml(item.content_text) : '')
    const url = resolveUrl(item.url ?? item.external_url ?? '', baseUrl)
    const media = mediaFrom(
      (item.attachments ?? []).map((a) => ({
        url: resolveUrl(a.url ?? '', baseUrl),
        type: a.mime_type ?? '',
        medium: '',
        durationSec: Number.isFinite(a.duration_in_seconds) ? Math.round(a.duration_in_seconds!) : 0
      }))
    )
    return {
      guid: String(item.id ?? item.url ?? item.title ?? ''),
      title: plainText(item.title ?? '', 400),
      url,
      publishedAt: isoDate(item.date_published ?? item.date_modified ?? ''),
      summary: plainText(item.summary || contentHtml),
      contentHtml,
      author: item.authors?.[0]?.name || item.author?.name || undefined,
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
  if (!input.startsWith('<')) return null
  const doc = parseXml(input)
  if (!doc) return null
  const root = doc.documentElement
  const name = root.localName.toLowerCase()
  if (name === 'rss' || name === 'rdf') return parseRss(root, baseUrl)
  if (name === 'feed') return parseAtom(root, baseUrl)
  return null
}
