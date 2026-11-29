// Feed discovery: from whatever the reader pastes ("vox.com", a page, a feed) to the feeds
// they can subscribe to, each one fetched and parsed so only working feeds are offered.
import type { FetchOptions, FetchResult, MediaKind } from '@shared/types'
import { isPrivateHost, normalizeFeedUrl } from '@shared/url'
import { parseFeed, type ParsedFeed } from './feedparse'

export type Fetcher = (url: string, options?: FetchOptions) => Promise<FetchResult>

export interface DiscoveredFeed {
  url: string
  title: string
  format: ParsedFeed['format']
  kind: MediaKind
  itemCount: number
  lastUpdated?: string
  siteUrl: string
  iconUrl: string
  feed: ParsedFeed
}

export interface DiscoveredSite {
  url: string
  title: string
  iconUrl: string
}

export type DiscoveryResult =
  | { ok: true; site: DiscoveredSite; feeds: DiscoveredFeed[] }
  | { ok: false; error: 'invalid-url' | 'no-feeds' | 'timeout' }
  | { ok: false; error: 'unreachable' | 'refused' | 'site-error'; detail: string }

const FEED_TYPE =
  /^application\/(rss|atom|rdf|feed)\+(xml|json)$|^application\/(x-)?rss(\+xml)?$|^application\/json$|^text\/xml$/i
const COMMON_PATHS = [
  '/feed',
  '/rss',
  '/feed.xml',
  '/rss.xml',
  '/atom.xml',
  '/index.xml',
  '/feed/',
  '/rss/'
]
const MAX_CANDIDATES = 12
const CONCURRENCY = 6
const PAGE_TIMEOUT = 10_000
const FEED_TIMEOUT = 8_000
const DEADLINE = 25_000

function absolute(href: string, base: string): string | null {
  try {
    const url = new URL(href, base)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

async function safeFetch(
  fetchText: Fetcher,
  url: string,
  options: FetchOptions
): Promise<FetchResult> {
  try {
    return await fetchText(url, options)
  } catch (error) {
    return { ok: false, status: 0, url, contentType: '', body: '', error: (error as Error).message }
  }
}

async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

function latest(feed: ParsedFeed): string | undefined {
  const dates = feed.items
    .map((i) => i.publishedAt)
    .filter(Boolean)
    .sort()
  return dates.at(-1)
}

function describe(
  url: string,
  feed: ParsedFeed,
  fallbackTitle: string,
  iconUrl: string
): DiscoveredFeed {
  return {
    url,
    title: feed.title || fallbackTitle,
    format: feed.format,
    kind: feed.kind,
    itemCount: feed.items.length,
    lastUpdated: latest(feed),
    siteUrl: feed.siteUrl,
    iconUrl,
    feed
  }
}

function pageIcon(doc: Document, base: string): string {
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel][href]'))
  const rels = (l: HTMLLinkElement): string[] =>
    (l.getAttribute('rel') ?? '').toLowerCase().split(/\s+/)
  const touch = links.find((l) => rels(l).includes('apple-touch-icon'))
  const icons = links
    .filter((l) => rels(l).includes('icon'))
    .map((l) => ({ l, size: Number(/(\d+)x\d+/.exec(l.getAttribute('sizes') ?? '')?.[1] ?? 0) }))
    .sort((a, b) => b.size - a.size)
  const chosen = touch ?? icons[0]?.l
  return (
    (chosen && absolute(chosen.getAttribute('href')!, base)) ||
    new URL('/favicon.ico', base).toString()
  )
}

function pageTitle(doc: Document): string {
  const og = doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim()
  return og || doc.title.split(/\s[|·–—-]\s/)[0].trim()
}

function advertisedFeeds(doc: Document, base: string): { url: string; title: string }[] {
  const seen = new Set<string>()
  const out: { url: string; title: string }[] = []
  for (const link of Array.from(doc.querySelectorAll('link[href]'))) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/)
    const type = (link.getAttribute('type') ?? '').toLowerCase()
    const isFeed = (rel.includes('alternate') && FEED_TYPE.test(type)) || rel.includes('feed')
    if (!isFeed) continue
    const url = absolute(link.getAttribute('href')!, base)
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push({ url, title: link.getAttribute('title')?.trim() ?? '' })
  }
  return out.slice(0, MAX_CANDIDATES)
}

/** Finds and checks the feeds behind a site or feed address, within an overall deadline. */
export async function discoverFeeds(
  input: string,
  fetchText: Fetcher,
  options: { deadlineMs?: number } = {}
): Promise<DiscoveryResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<DiscoveryResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, error: 'timeout' }),
      options.deadlineMs ?? DEADLINE
    )
  })
  try {
    return await Promise.race([discover(input, fetchText), deadline])
  } finally {
    clearTimeout(timer)
  }
}

async function discover(input: string, fetchText: Fetcher): Promise<DiscoveryResult> {
  const start = normalizeFeedUrl(input)
  if (!start) return { ok: false, error: 'invalid-url' }
  // Local-network hosts are fetched only when the reader typed one (a self-hosted server, say).
  const allowPrivate = isPrivateHost(new URL(start).hostname)
  const allowed = (url: string): boolean => allowPrivate || !isPrivateHost(new URL(url).hostname)

  const page = await safeFetch(fetchText, start, { timeoutMs: PAGE_TIMEOUT, allowPrivate })
  if (!page.ok && page.status === 0) {
    return { ok: false, error: 'unreachable', detail: page.error ?? 'No response' }
  }

  const direct = page.ok ? parseFeed(page.body) : null
  if (direct) {
    const siteUrl = direct.siteUrl || new URL(page.url).origin + '/'
    const iconUrl = new URL('/favicon.ico', absolute(siteUrl, page.url) ?? page.url).toString()
    return {
      ok: true,
      site: { url: siteUrl, title: direct.title || new URL(page.url).hostname, iconUrl },
      feeds: [describe(page.url, direct, new URL(page.url).hostname, iconUrl)]
    }
  }

  // A homepage that turns Raven away (403s are common) often still serves its feeds.
  const doc = new DOMParser().parseFromString(page.ok ? page.body : '', 'text/html')
  const base = page.ok ? page.url : start
  const site: DiscoveredSite = {
    url: base,
    title: (page.ok && pageTitle(doc)) || new URL(base).hostname,
    iconUrl: page.ok ? pageIcon(doc, base) : new URL('/favicon.ico', base).toString()
  }
  let candidates = page.ok ? advertisedFeeds(doc, base).filter((c) => allowed(c.url)) : []
  if (!candidates.length) {
    candidates = COMMON_PATHS.map((path) => ({ url: new URL(path, base).toString(), title: '' }))
  }

  const checked = await mapLimited(candidates, CONCURRENCY, async (candidate) => {
    const res = await safeFetch(fetchText, candidate.url, { timeoutMs: FEED_TIMEOUT, allowPrivate })
    const parsed = res.ok ? parseFeed(res.body) : null
    return parsed
      ? describe(res.url || candidate.url, parsed, candidate.title || site.title, site.iconUrl)
      : null
  })

  const found: { feed: DiscoveredFeed; linkTitle: string }[] = []
  const seen = new Set<string>()
  checked.forEach((feed, index) => {
    if (!feed || seen.has(feed.url)) return
    seen.add(feed.url)
    found.push({ feed, linkTitle: candidates[index].title })
  })
  if (!found.length) {
    return page.ok
      ? { ok: false, error: 'no-feeds' }
      : {
          ok: false,
          error: [401, 403, 429].includes(page.status) ? 'refused' : 'site-error',
          detail: `HTTP ${page.status}`
        }
  }

  // Section feeds often share one channel title ("Vox"); the page's link titles tell them apart.
  const counts = new Map<string, number>()
  for (const { feed } of found) counts.set(feed.title, (counts.get(feed.title) ?? 0) + 1)
  const feeds = found.map(({ feed, linkTitle }) =>
    (counts.get(feed.title) ?? 0) > 1 && linkTitle ? { ...feed, title: linkTitle } : feed
  )
  return { ok: true, site, feeds }
}
