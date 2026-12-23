// Feed discovery: from whatever the reader pastes ("vox.com", a page, a feed) to the feeds
// they can subscribe to, each one fetched and parsed so only working feeds are offered.
import type { CodedError } from '@shared/errors'
import type { FetchOptions, FetchResult, MediaKind } from '@shared/types'
import { canonicalFeedKey, isPrivateHost, schemeVariants } from '@shared/url'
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
  | { ok: false; error: 'unreachable'; cause: CodedError }
  | { ok: false; error: 'refused' | 'site-error'; detail: string }
  | { ok: false; error: 'unreadable'; url: string }

const FEED_TYPE =
  /^application\/(rss|atom|rdf|feed)\+(xml|json)$|^application\/(x-)?rss(\+xml)?$|^application\/json$|^(text|application)\/xml$/i
// An anchor is a feed candidate when its address or its words say so.
const FEED_HREF = /\.(rss|atom|rdf)$|\.xml$|\/(feed|rss|atom)(\.(xml|json))?\/?$/i
const FEED_WORDS = /^\s*(rss|atom|feed|rss feed|atom feed|subscribe)\s*$/i
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com'])
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com'])
/** First path segments on vimeo.com that are site sections, not user names. */
const VIMEO_RESERVED = new Set([
  'channels',
  'groups',
  'showcase',
  'ondemand',
  'album',
  'categories',
  'watch',
  'search',
  'features',
  'upload',
  'settings',
  'log_in',
  'join'
])
/** A conservative Vimeo name; never placed in a URL unless it matches. */
const VIMEO_NAME = /^[A-Za-z0-9_-]{1,64}$/
const GITHUB_HOSTS = new Set(['github.com', 'www.github.com'])
/** First path segments on github.com that are site sections, not owners. */
const GITHUB_RESERVED = new Set([
  'orgs',
  'settings',
  'marketplace',
  'topics',
  'explore',
  'features',
  'about',
  'login',
  'join',
  'sponsors',
  'notifications',
  'pulls',
  'issues',
  'search',
  'trending',
  'collections',
  'events',
  'enterprise',
  'pricing',
  'apps',
  'new',
  'codespaces',
  'copilot',
  'security',
  'site',
  'customer-stories',
  'readme'
])
const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const GITHUB_REPO = /^[A-Za-z0-9._-]{1,100}$/
const MEDIUM_HOSTS = new Set(['medium.com', 'www.medium.com'])
/** First path segments on medium.com that are site sections, not publications. */
const MEDIUM_RESERVED = new Set([
  'm',
  'me',
  'plans',
  'about',
  'membership',
  'search',
  'topics',
  'creators',
  'policy',
  'jobs-at-medium',
  'new-story',
  'settings',
  'signin',
  'login',
  'feed',
  'p',
  '_'
])
const MEDIUM_SUBDOMAIN = /^[A-Za-z0-9_-]{1,100}$/
const MEDIUM_NAME = /^[A-Za-z0-9._-]{1,100}$/
const POLITICO_HOSTS = new Set(['politico.com', 'www.politico.com'])
/**
 * POLITICO's pages sit behind a bot check, but its feeds are on an open host of their own. Kept
 * short: that host answers 429 to a burst of requests.
 */
const POLITICO_FEEDS = ['politics-news', 'congress', 'healthcare', 'defense', 'energy'].map(
  (section) => `https://rss.politico.com/${section}.xml`
)
/** A content type that names a feed outright; plain `application/xml` and `application/json` don't. */
const FEED_ONLY_TYPE =
  /^application\/(rss|atom|rdf|feed)\+(xml|json)$|^application\/(x-)?rss(\+xml)?$/i
/** A document root that makes XML a feed (not an oEmbed or sitemap), or a JSON Feed's own marker. */
const FEED_ROOT = /^<(?:\?xml[^>]*\?>\s*(?:<!--[\s\S]*?-->\s*)*)?<(?:rss|feed|rdf:RDF)[\s>]/i
const JSON_FEED_START = /^\{[\s\S]{0,2048}jsonfeed\.org/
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
const MAX_PATH_TRIES = 16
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
    // Fetching reports failures as data, so a throw means the check itself broke.
    console.warn('Couldn’t check an address for feeds', error)
    return { ok: false, status: 0, url, contentType: '', body: '', error: { code: 'check-failed' } }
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

/**
 * A successful response that is a feed in all but being readable: a feed-only content type, or a
 * body that opens with a feed's root. A bare `<?xml` or `application/xml` isn't enough, because
 * oEmbed answers and sitemaps look the same, and "has a feed" would then be untrue.
 */
function looksLikeFeed(res: FetchResult): boolean {
  if (FEED_ONLY_TYPE.test(res.contentType.split(';')[0].trim())) return true
  const head = res.body.slice(0, 4096).replace(/^[\uFEFF\s]+/, '')
  return FEED_ROOT.test(head) || JSON_FEED_START.test(head)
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

function linkedFeeds(doc: Document, base: string): { url: string; title: string }[] {
  const out: { url: string; title: string }[] = []
  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    const url = absolute(a.getAttribute('href')!, base)
    if (!url) continue
    const path = new URL(url).pathname
    if (FEED_HREF.test(path) || FEED_WORDS.test(a.textContent ?? '')) {
      out.push({ url, title: '' })
    }
  }
  return out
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

/** Feeds found by a site rule: the addresses are known, so no page is loaded. Lists each that parses, in the given order. */
async function viaRule(
  fetchText: Fetcher,
  feedUrls: string | string[],
  site: DiscoveredSite
): Promise<DiscoveryResult | null> {
  const addresses = Array.isArray(feedUrls) ? feedUrls : [feedUrls]
  const checked = await mapLimited(addresses, CONCURRENCY, async (feedUrl) => {
    const res = await safeFetch(fetchText, feedUrl, { timeoutMs: FEED_TIMEOUT })
    const parsed = res.ok ? parseFeed(res.body, res.url || feedUrl) : null
    return parsed ? { url: res.url || feedUrl, parsed } : null
  })
  const seen = new Set<string>()
  const found = checked.filter((entry): entry is NonNullable<typeof entry> => {
    if (!entry) return false
    const key = canonicalFeedKey(entry.url) || entry.url
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (found.length === 0) return null
  return {
    ok: true,
    site: { ...site, title: found[0].parsed.title || site.title },
    feeds: found.map((e) => describe(e.url, e.parsed, site.title, site.iconUrl))
  }
}

/** The page and feed addresses for a Vimeo channel, group or user, or null when the path names none. */
function vimeoRule(pathname: string): { site: string; feed: string } | null {
  const parts = pathname.split('/').filter(Boolean)
  const [first, name, rest] = parts
  if (!first) return null
  const lower = first.toLowerCase()
  if (lower === 'channels' || lower === 'groups') {
    if (!name || !VIMEO_NAME.test(name)) return null
    if (parts.length > 3 || (rest !== undefined && rest !== 'videos')) return null
    const site = `https://vimeo.com/${lower}/${name}`
    return { site, feed: `${site}/videos/rss` }
  }
  if (VIMEO_RESERVED.has(lower) || !VIMEO_NAME.test(first) || /^\d+$/.test(first)) return null
  if (parts.length > 2 || (name !== undefined && name !== 'videos')) return null
  const site = `https://vimeo.com/${first}`
  return { site, feed: `${site}/videos/rss` }
}

/** The page and feed addresses for a GitHub repository or user, or null when the path names none. */
function githubRule(pathname: string): { site: string; feeds: string[] } | null {
  const parts = pathname.split('/').filter(Boolean)
  const [owner, repoPart] = parts
  if (!owner || GITHUB_RESERVED.has(owner.toLowerCase()) || !GITHUB_OWNER.test(owner)) return null
  if (repoPart === undefined) {
    return { site: `https://github.com/${owner}`, feeds: [`https://github.com/${owner}.atom`] }
  }
  const repo = repoPart.endsWith('.git') ? repoPart.slice(0, -4) : repoPart
  if (repo === '.' || repo === '..' || !GITHUB_REPO.test(repo)) return null
  const site = `https://github.com/${owner}/${repo}`
  return { site, feeds: [`${site}/releases.atom`, `${site}/commits.atom`] }
}

/** The page and feed addresses on medium.com or one of its subdomains, or null when the address names none. */
function mediumRule(hostname: string, pathname: string): { site: string; feed: string } | null {
  if (!MEDIUM_HOSTS.has(hostname) && hostname.endsWith('.medium.com')) {
    const name = hostname.slice(0, -'.medium.com'.length)
    if (!MEDIUM_SUBDOMAIN.test(name)) return null
    return { site: `https://${name}.medium.com`, feed: `https://${name}.medium.com/feed` }
  }
  if (!MEDIUM_HOSTS.has(hostname)) return null
  const [first, second] = pathname.split('/').filter(Boolean)
  if (!first) return null
  if (first.startsWith('@')) {
    if (!MEDIUM_NAME.test(first.slice(1))) return null
    return { site: `https://medium.com/${first}`, feed: `https://medium.com/feed/${first}` }
  }
  if (first === 'tag') {
    if (!second || !MEDIUM_NAME.test(second)) return null
    return {
      site: `https://medium.com/tag/${second}`,
      feed: `https://medium.com/feed/tag/${second}`
    }
  }
  if (MEDIUM_RESERVED.has(first) || !MEDIUM_NAME.test(first)) return null
  return { site: `https://medium.com/${first}`, feed: `https://medium.com/feed/${first}` }
}

/** Addresses whose feeds are known, or can be looked up, without loading the page. */
async function bySiteRule(start: string, fetchText: Fetcher): Promise<DiscoveryResult | null> {
  const url = new URL(start)
  const channel = /^\/channel\/(UC[\w-]{22})(?:\/|$)/.exec(url.pathname)?.[1]
  if (YOUTUBE_HOSTS.has(url.hostname) && channel) {
    return viaRule(fetchText, `https://www.youtube.com/feeds/videos.xml?channel_id=${channel}`, {
      url: `https://www.youtube.com/channel/${channel}`,
      title: 'YouTube',
      iconUrl: 'https://www.youtube.com/favicon.ico'
    })
  }
  if (VIMEO_HOSTS.has(url.hostname)) {
    const rule = vimeoRule(url.pathname)
    if (rule) {
      return viaRule(fetchText, rule.feed, {
        url: rule.site,
        title: 'Vimeo',
        iconUrl: 'https://vimeo.com/favicon.ico'
      })
    }
  }
  if (GITHUB_HOSTS.has(url.hostname)) {
    const rule = githubRule(url.pathname)
    if (rule) {
      return viaRule(fetchText, rule.feeds, {
        url: rule.site,
        title: 'GitHub',
        iconUrl: 'https://github.com/favicon.ico'
      })
    }
  }
  if (POLITICO_HOSTS.has(url.hostname)) {
    return viaRule(fetchText, POLITICO_FEEDS, {
      url: 'https://www.politico.com/',
      title: 'POLITICO',
      iconUrl: 'https://www.politico.com/favicon.ico'
    })
  }
  const medium = mediumRule(url.hostname, url.pathname)
  if (medium) {
    return viaRule(fetchText, medium.feed, {
      url: medium.site,
      title: 'Medium',
      iconUrl: 'https://medium.com/favicon.ico'
    })
  }
  const show = /\/id(\d+)(?:[/?#]|$)/.exec(url.pathname)?.[1]
  if (url.hostname === 'podcasts.apple.com' && show) {
    const res = await safeFetch(
      fetchText,
      `https://itunes.apple.com/lookup?id=${show}&entity=podcast`,
      {
        timeoutMs: FEED_TIMEOUT
      }
    )
    let info: { feedUrl?: unknown; artworkUrl100?: unknown } | undefined
    try {
      info = res.ok ? JSON.parse(res.body)?.results?.[0] : undefined
    } catch {
      info = undefined
    }
    const feedUrl = typeof info?.feedUrl === 'string' ? absolute(info.feedUrl, start) : null
    if (!feedUrl) return null
    const art = typeof info?.artworkUrl100 === 'string' ? absolute(info.artworkUrl100, start) : null
    return viaRule(fetchText, feedUrl, {
      url: start,
      title: url.hostname,
      iconUrl: art ?? 'https://podcasts.apple.com/favicon.ico'
    })
  }
  return null
}

/** The first address that connects. An HTTP error status counts as connecting; only a failure to connect tries the next. */
async function fetchWithFallback(
  fetchText: Fetcher,
  addresses: string[],
  options: FetchOptions
): Promise<FetchResult> {
  let last!: FetchResult
  for (const address of addresses) {
    last = await safeFetch(fetchText, address, options)
    if (last.status !== 0) return last
  }
  return last
}

async function discover(input: string, fetchText: Fetcher): Promise<DiscoveryResult> {
  const addresses = schemeVariants(input)
  if (!addresses.length) return { ok: false, error: 'invalid-url' }
  const start = addresses[0]
  // Local-network hosts are fetched only when the reader typed one (a self-hosted server, say).
  const allowPrivate = isPrivateHost(new URL(start).hostname)
  const allowed = (url: string): boolean => allowPrivate || !isPrivateHost(new URL(url).hostname)

  const ruled = await bySiteRule(start, fetchText)
  if (ruled) return ruled

  const page = await fetchWithFallback(fetchText, addresses, {
    timeoutMs: PAGE_TIMEOUT,
    allowPrivate,
    expect: 'page'
  })
  if (!page.ok && page.status === 0) {
    return { ok: false, error: 'unreachable', cause: page.error ?? { code: 'network' } }
  }

  const direct = page.ok ? parseFeed(page.body, page.url) : null
  if (page.ok && !direct && looksLikeFeed(page)) {
    return { ok: false, error: 'unreadable', url: page.url }
  }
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
  let candidates: { url: string; title: string }[] = []
  if (page.ok) {
    const advertised = advertisedFeeds(doc, base)
    const known = new Set(advertised.map((c) => c.url))
    candidates = [...advertised, ...linkedFeeds(doc, base).filter((c) => !known.has(c.url))]
      .filter((c) => allowed(c.url))
      .slice(0, MAX_CANDIDATES)
  }
  // The usual paths go under the address's own directory first (letterboxd.com/dave/feed), then
  // at the root. A trailing file name is dropped; the query and fragment are ignored.
  const commonPaths = (): { url: string; title: string }[] => {
    const origin = new URL(base).origin
    const segments = new URL(base).pathname.split('/')
    const last = segments.pop() ?? ''
    if (last && !last.includes('.')) segments.push(last)
    const dir = segments.join('/') + '/'
    // Vimeo has its own rules; its section names are not directories that hold feeds.
    const dirs = dir === '/' || VIMEO_HOSTS.has(new URL(base).hostname) ? ['/'] : [dir, '/']
    const seenUrls = new Set<string>()
    const out: { url: string; title: string }[] = []
    for (const d of dirs) {
      for (const path of COMMON_PATHS) {
        const url = new URL(path.slice(1), origin + d).toString()
        if (seenUrls.has(url)) continue
        seenUrls.add(url)
        out.push({ url, title: '' })
      }
    }
    return out.slice(0, MAX_PATH_TRIES)
  }
  const usedCommonPaths = !candidates.length
  if (usedCommonPaths) candidates = commonPaths()

  let unreadableUrl: string | undefined
  const check = async (
    list: { url: string; title: string }[]
  ): Promise<{ feed: DiscoveredFeed; linkTitle: string }[]> => {
    const checked = await mapLimited(list, CONCURRENCY, async (candidate) => {
      const res = await safeFetch(fetchText, candidate.url, {
        timeoutMs: FEED_TIMEOUT,
        allowPrivate
      })
      const parsed = res.ok ? parseFeed(res.body, res.url || candidate.url) : null
      if (parsed) {
        return {
          feed: describe(
            res.url || candidate.url,
            parsed,
            candidate.title || site.title,
            site.iconUrl
          ),
          unreadable: undefined
        }
      }
      return {
        feed: null,
        unreadable: res.ok && looksLikeFeed(res) ? res.url || candidate.url : undefined
      }
    })
    unreadableUrl ??= checked.find((c) => c.unreadable)?.unreadable
    return checked.flatMap(({ feed }, index) =>
      feed ? [{ feed, linkTitle: list[index].title }] : []
    )
  }

  let checkedFeeds = await check(candidates)
  // A page's links can be wrong (a newsletter "Subscribe" link, a dead feed link): when none of
  // them is a feed, the usual paths are still worth a try.
  if (!checkedFeeds.length && !usedCommonPaths) {
    const tried = new Set(candidates.map((c) => canonicalFeedKey(c.url)))
    checkedFeeds = await check(commonPaths().filter((c) => !tried.has(canonicalFeedKey(c.url))))
  }

  const found: { feed: DiscoveredFeed; linkTitle: string }[] = []
  const seen = new Map<string, number>()
  for (const entry of checkedFeeds) {
    const key = canonicalFeedKey(entry.feed.url) || entry.feed.url
    const at = seen.get(key)
    if (at === undefined) {
      seen.set(key, found.push(entry) - 1)
    } else if (found[at].feed.url.startsWith('http:') && entry.feed.url.startsWith('https:')) {
      found[at] = entry // the same feed over https beats its http twin
    }
  }
  if (!found.length) {
    if (page.ok && unreadableUrl) return { ok: false, error: 'unreadable', url: unreadableUrl }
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
