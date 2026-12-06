// Pure article rules shared by the main process (SQLite) and the renderer's in-memory backend,
// so both import, id and check feeds in exactly the same way.
import { encodeError } from './errors'
import type { Article, Feed, FeedCheckResult, ParsedItem } from './types'
import { isSafeExternalUrl } from './url'

/** How many articles one check may add per feed, so a long backlog can't swamp the store. */
export const MAX_IMPORTED_PER_FEED = 25

/** Short, stable hash so an item keeps the same article id across imports. */
export function articleHash(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function articleId(
  feedId: string,
  item: Pick<ParsedItem, 'guid' | 'url' | 'title'>
): string {
  return `${feedId}:${articleHash(item.guid || item.url || item.title)}`
}

/** Estimated reading time at 230 words per minute, never below one minute. */
export function readingMinutes(html: string): number {
  const text = html.replace(/<[^>]*>/g, ' ')
  const words = text.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.ceil(words / 230))
}

/**
 * The articles a feed check should add: items not already stored, newest first, at most
 * MAX_IMPORTED_PER_FEED. Unsafe links fall back to the feed's site or are dropped.
 */
export function newArticles(input: {
  feedId: string
  siteUrl: string
  items: ParsedItem[]
  existingIds: ReadonlySet<string>
  now: Date
}): Article[] {
  const { feedId, siteUrl, items, now } = input
  const seen = new Set(input.existingIds)
  const stamp = now.toISOString()
  const newestFirst = [...items].sort((a, b) =>
    (b.publishedAt || stamp).localeCompare(a.publishedAt || stamp)
  )
  const added: Article[] = []
  for (const item of newestFirst) {
    if (added.length >= MAX_IMPORTED_PER_FEED) break
    const id = articleId(feedId, item)
    if (seen.has(id)) continue
    seen.add(id)
    added.push(articleFromItem({ id, feedId, siteUrl, item, stamp }))
  }
  return added
}

/**
 * One parsed item as an article, by the rules every source shares: a missing title reads
 * "Untitled", an unsafe link falls back to the feed's site, a missing date is `stamp`, and an
 * unsafe thumbnail is dropped. Used by Local's checks and by the sync engine.
 */
export function articleFromItem(input: {
  id: string
  feedId: string
  siteUrl: string
  item: ParsedItem
  stamp: string
}): Article {
  const { id, feedId, siteUrl, item, stamp } = input
  return {
    id,
    feedId,
    title: item.title || 'Untitled',
    url: isSafeExternalUrl(item.url) ? item.url : siteUrl,
    publishedAt: item.publishedAt || stamp,
    summary: item.summary,
    contentHtml: item.contentHtml,
    ...(item.author ? { author: item.author } : {}),
    ...(item.thumbnail && isSafeExternalUrl(item.thumbnail) ? { thumbnail: item.thumbnail } : {}),
    ...(item.media ? { media: item.media } : {})
  }
}

/**
 * The feed as it should be stored after a check: its kind, site and favicon, or why it failed.
 * A 304 (`notModified`) is a good check that changes nothing but the time.
 */
export function feedAfterCheck(current: Feed, check: FeedCheckResult, now = new Date()): Feed {
  const lastCheckedAt = now.toISOString()
  if (!check.ok)
    return { ...current, status: 'error', lastError: encodeError(check.error), lastCheckedAt }
  if ('notModified' in check) {
    const unchanged: Feed = { ...current, status: 'ok', lastCheckedAt }
    delete unchanged.lastError
    return unchanged
  }
  const site = isSafeExternalUrl(check.feed.siteUrl) ? check.feed.siteUrl : current.siteUrl
  const updated: Feed = { ...current, status: 'ok', kind: check.feed.kind, siteUrl: site }
  updated.lastCheckedAt = lastCheckedAt
  const icon = current.iconUrl ?? faviconFor(site)
  if (icon) updated.iconUrl = icon
  delete updated.lastError
  return updated
}

/** The conventional favicon address, or undefined when the site address isn't usable. */
function faviconFor(site: string): string | undefined {
  try {
    return new URL('/favicon.ico', site).toString()
  } catch {
    return undefined
  }
}
