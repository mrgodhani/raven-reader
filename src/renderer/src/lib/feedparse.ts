// Reads RSS 2.0, RSS 1.0 (RDF), Atom and JSON Feed documents into one shape.
// Item HTML stays untrusted: it is sanitised at render time, never here.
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
  const flat = (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : max).trimEnd()}…`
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

const AUDIO_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac'
}
const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg'
}

interface MediaCandidate {
  url: string
  type: string
  medium: string
  durationSec: number
}

function extensionOf(url: string): string {
  try {
    return /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1].toLowerCase() ?? ''
  } catch {
    return ''
  }
}

/**
 * The first usable audio or video among the candidates, in priority order. The kind comes
 * from the MIME type, then media:content's medium, then the file extension, so an enclosure
 * with no type or a wrong one still works. Only http(s) addresses are kept.
 */
function mediaFrom(candidates: MediaCandidate[]): ArticleMedia | undefined {
  for (const c of candidates) {
    if (!/^https?:\/\//i.test(c.url)) continue
    const type = c.type.toLowerCase().split(';')[0].trim()
    if (type.startsWith('image/')) continue
    const ext = extensionOf(c.url)
    let kind: 'audio' | 'video' | undefined
    if (type.startsWith('audio/') || c.medium === 'audio') kind = 'audio'
    else if (type.startsWith('video/') || c.medium === 'video') kind = 'video'
    else if (ext in AUDIO_TYPES) kind = 'audio'
    else if (ext in VIDEO_TYPES) kind = 'video'
    if (!kind) continue
    const known = type.startsWith('audio/') || type.startsWith('video/')
    const mime = known ? type : ((kind === 'audio' ? AUDIO_TYPES : VIDEO_TYPES)[ext] ?? `${kind}/*`)
    return kind === 'audio'
      ? { kind, src: c.url, type: mime, durationSec: c.durationSec }
      : { kind, provider: 'file', src: c.url, type: mime, durationSec: c.durationSec }
  }
  return undefined
}

/** media:content elements of an item or entry, in or outside a media:group. */
function mediaContents(el: Element, base: string, fallbackDuration: number): MediaCandidate[] {
  return [...kids(el, 'media:content'), ...kids(kid(el, 'media:group'), 'media:content')].map(
    (m) => ({
      url: resolveUrl(attr(m, 'url'), base),
      type: attr(m, 'type'),
      medium: attr(m, 'medium').toLowerCase(),
      durationSec: seconds(attr(m, 'duration')) || fallbackDuration
    })
  )
}

/** Podcast or video when most of the items that carry media do; a tie goes to podcast only for iTunes feeds. */
function feedKind(items: ParsedItem[], itunes: boolean): MediaKind {
  const audio = items.filter((i) => i.media?.kind === 'audio').length
  const video = items.filter((i) => i.media?.kind === 'video').length
  if (!audio && !video) return 'article'
  if (audio !== video) return audio > video ? 'podcast' : 'video'
  return itunes ? 'podcast' : 'video'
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

function parseXml(input: string): Document | null {
  const parse = (text: string): Document | null => {
    const doc = new DOMParser().parseFromString(text, 'application/xml')
    return doc.getElementsByTagName('parsererror').length ? null : doc
  }
  return parse(input) ?? parse(repairXml(input))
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

  const parsed = items.map((item): ParsedItem => {
    const base = baseOf(item, baseUrl)
    const link = resolveUrl(text(kid(item, 'link')), base)
    const description = text(kid(item, 'description'))
    const encoded = text(kid(item, 'content:encoded'))
    const contentHtml = encoded || description
    const enclosures = kids(item, 'enclosure')
    const duration = seconds(text(kid(item, 'itunes:duration')))
    const media = mediaFrom([
      ...enclosures.map((e) => ({
        url: resolveUrl(attr(e, 'url'), base),
        type: attr(e, 'type'),
        medium: '',
        durationSec: duration
      })),
      ...mediaContents(item, base, duration)
    ])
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
    const media: ArticleMedia | undefined = videoId
      ? { kind: 'video', provider: 'youtube', videoId, durationSec: 0 }
      : mediaFrom([
          ...kids(entry, 'link')
            .filter((l) => attr(l, 'rel') === 'enclosure')
            .map((l) => ({
              url: resolveUrl(attr(l, 'href'), base),
              type: attr(l, 'type'),
              medium: '',
              durationSec: duration
            })),
          ...mediaContents(entry, base, duration)
        ])
    const url = atomLink(entry, baseUrl)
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
        ) || firstImage(contentHtml),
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
