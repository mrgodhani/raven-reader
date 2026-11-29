// Reads RSS 2.0, RSS 1.0 (RDF), Atom and JSON Feed documents into one shape.
// Item HTML stays untrusted: it is sanitised at render time, never here.
import type { ArticleMedia, MediaKind } from '@shared/types'

export interface ParsedItem {
  guid: string
  title: string
  url: string
  publishedAt: string
  summary: string
  contentHtml: string
  author?: string
  thumbnail?: string
  media?: ArticleMedia
}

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
  if (/^\d+$/.test(duration)) return Number(duration)
  const parts = duration.split(':').map(Number)
  if (parts.some(Number.isNaN)) return 0
  return parts.reduce((total, n) => total * 60 + n, 0)
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function textToHtml(s: string): string {
  return s
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

function parseRss(root: Element): ParsedFeed {
  const channel = kid(root, 'channel')
  const items = kids(channel, 'item').length ? kids(channel, 'item') : kids(root, 'item')
  const channelImage =
    attr(kid(channel, 'itunes:image'), 'href') ||
    text(kid(kid(channel, 'image'), 'url')) ||
    undefined

  const parsed = items.map((item): ParsedItem => {
    const link = text(kid(item, 'link'))
    const description = text(kid(item, 'description'))
    const encoded = text(kid(item, 'content:encoded'))
    const contentHtml = encoded || description
    const enclosure = kid(item, 'enclosure')
    const enclosureType = attr(enclosure, 'type')
    const media: ArticleMedia | undefined =
      enclosure && enclosureType.startsWith('audio/')
        ? {
            kind: 'audio',
            src: attr(enclosure, 'url'),
            type: enclosureType,
            durationSec: seconds(text(kid(item, 'itunes:duration')))
          }
        : undefined
    const mediaImage = kids(item, 'media:content').find(
      (m) => attr(m, 'medium') === 'image' || attr(m, 'type').startsWith('image/')
    )
    const thumbnail =
      attr(kid(item, 'media:thumbnail'), 'url') ||
      attr(mediaImage, 'url') ||
      (enclosureType.startsWith('image/') ? attr(enclosure, 'url') : '') ||
      attr(kid(item, 'itunes:image'), 'href') ||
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
    siteUrl: text(kid(channel, 'link')),
    kind: parsed.some((i) => i.media?.kind === 'audio') ? 'podcast' : 'article',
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

function atomLink(el: Element | undefined): string {
  const links = kids(el, 'link')
  const alternate = links.find((l) => !attr(l, 'rel') || attr(l, 'rel') === 'alternate')
  return attr(alternate, 'href')
}

function parseAtom(root: Element): ParsedFeed {
  const entries = kids(root, 'entry')
  const parsed = entries.map((entry): ParsedItem => {
    const group = kid(entry, 'media:group')
    const videoId = text(kid(entry, 'yt:videoId'))
    const description = text(kid(group, 'media:description'))
    const summaryEl = kid(entry, 'summary')
    const contentHtml =
      atomContent(kid(entry, 'content')) ||
      atomContent(summaryEl) ||
      (description ? textToHtml(description) : '')
    return {
      guid: text(kid(entry, 'id')) || atomLink(entry),
      title: plainText(text(kid(entry, 'title')), 400),
      url: atomLink(entry),
      publishedAt: isoDate(text(kid(entry, 'published')) || text(kid(entry, 'updated'))),
      summary: plainText(text(summaryEl) || description || contentHtml),
      contentHtml,
      author: text(kid(kid(entry, 'author'), 'name')) || undefined,
      thumbnail:
        attr(kid(group, 'media:thumbnail'), 'url') ||
        attr(kid(entry, 'media:thumbnail'), 'url') ||
        firstImage(contentHtml),
      media: videoId ? { kind: 'video', provider: 'youtube', videoId, durationSec: 0 } : undefined
    }
  })
  return {
    format: 'atom',
    title: text(kid(root, 'title')),
    siteUrl: atomLink(root),
    kind: parsed.some((i) => i.media?.kind === 'video') ? 'video' : 'article',
    items: parsed
  }
}

interface JsonFeedItem {
  id?: string | number
  url?: string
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

function parseJson(raw: string): ParsedFeed | null {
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
    const audio = item.attachments?.find((a) => a.mime_type?.startsWith('audio/') && a.url)
    return {
      guid: String(item.id ?? item.url ?? item.title ?? ''),
      title: plainText(item.title ?? '', 400),
      url: item.url ?? '',
      publishedAt: isoDate(item.date_published ?? item.date_modified ?? ''),
      summary: plainText(item.summary || contentHtml),
      contentHtml,
      author: item.authors?.[0]?.name || item.author?.name || undefined,
      thumbnail: item.image || item.banner_image || firstImage(contentHtml),
      media: audio
        ? {
            kind: 'audio',
            src: audio.url!,
            type: audio.mime_type!,
            durationSec: audio.duration_in_seconds ?? 0
          }
        : undefined
    }
  })
  return {
    format: 'json',
    title: data.title ?? '',
    siteUrl: data.home_page_url ?? '',
    kind: items.some((i) => i.media?.kind === 'audio') ? 'podcast' : 'article',
    items
  }
}

/** Parses a feed document, or returns null when the text isn't a feed (a web page, say). */
export function parseFeed(raw: string): ParsedFeed | null {
  const input = raw.replace(/^\uFEFF/, '').trimStart()
  if (input.startsWith('{')) return parseJson(input)
  if (!input.startsWith('<')) return null
  const doc = new DOMParser().parseFromString(input, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  const root = doc.documentElement
  const name = root.localName.toLowerCase()
  if (name === 'rss' || name === 'rdf') return parseRss(root)
  if (name === 'feed') return parseAtom(root)
  return null
}
