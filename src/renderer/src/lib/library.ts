// Pure operations over the reader's library. Stores wrap these; tests drive them directly.
import type {
  Article,
  ArticleState,
  Feed,
  LibraryState,
  MediaKind,
  SourceView
} from '@shared/types'
import type { ParsedItem } from './feedparse'
import { hostnameOf, isSafeExternalUrl, normalizeFeedUrl } from '@shared/url'
import { matchesQuery } from './search'

export type LibraryResult<E extends string> =
  { ok: true; state: LibraryState; id: string } | { ok: false; error: E }

const FEED_COLORS = [
  '#B4462E',
  '#2F5D8A',
  '#7A6A3A',
  '#3F6E4E',
  '#4A4F7A',
  '#8A3A6A',
  '#2E7D7A',
  '#9A5B2C'
]

export function stateOf(lib: LibraryState, id: string): ArticleState {
  return lib.states[id] ?? { read: false, favourite: false }
}

function isToday(iso: string, now: Date): boolean {
  const d = new Date(iso)
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  )
}

function inView(
  lib: LibraryState,
  a: Article,
  view: SourceView,
  now: Date,
  feeds: Map<string, Feed>
): boolean {
  switch (view.kind) {
    case 'all':
      return true
    case 'today':
      return isToday(a.publishedAt, now)
    case 'favourites':
      return stateOf(lib, a.id).favourite
    case 'feed':
      return a.feedId === view.id
    case 'folder':
      return feeds.get(a.feedId)?.folderId === view.id
  }
}

export function feedMap(lib: LibraryState): Map<string, Feed> {
  return new Map(lib.feeds.map((f) => [f.id, f]))
}

export function selectArticles(
  lib: LibraryState,
  view: SourceView,
  opts: { now?: Date; unreadOnly?: boolean; query?: string; keepId?: string | null } = {}
): Article[] {
  const now = opts.now ?? new Date()
  const feeds = feedMap(lib)
  return lib.articles
    .filter((a) => feeds.has(a.feedId) && inView(lib, a, view, now, feeds))
    .filter((a) => !opts.unreadOnly || !stateOf(lib, a.id).read || a.id === opts.keepId)
    .filter((a) => matchesQuery(a, feeds.get(a.feedId)?.title ?? '', opts.query ?? ''))
    .sort((x, y) => y.publishedAt.localeCompare(x.publishedAt))
}

export function countUnread(lib: LibraryState, view: SourceView, now: Date = new Date()): number {
  return selectArticles(lib, view, { now, unreadOnly: true }).length
}

function withState(lib: LibraryState, id: string, patch: Partial<ArticleState>): LibraryState {
  return { ...lib, states: { ...lib.states, [id]: { ...stateOf(lib, id), ...patch } } }
}

export function setRead(lib: LibraryState, id: string, read: boolean): LibraryState {
  return withState(lib, id, { read })
}

export function toggleFavourite(lib: LibraryState, id: string): LibraryState {
  return withState(lib, id, { favourite: !stateOf(lib, id).favourite })
}

export function markAllRead(
  lib: LibraryState,
  view: SourceView,
  now: Date = new Date()
): LibraryState {
  const states = { ...lib.states }
  for (const a of selectArticles(lib, view, { now, unreadOnly: true })) {
    states[a.id] = { ...stateOf(lib, a.id), read: true }
  }
  return { ...lib, states }
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

// Duplicates are judged inside one account: Local and a sync account may share a folder name
// or follow the same feed. Additions go to Local; edits stay in the item's own account.
const inAccount =
  (accountId: string) =>
  (item: { accountId?: string }): boolean =>
    (item.accountId ?? 'local') === accountId

function nameTaken(lib: LibraryState, name: string, exceptId?: string): boolean {
  const key = name.toLocaleLowerCase()
  const account = lib.folders.find((f) => f.id === exceptId)?.accountId ?? 'local'
  return lib.folders
    .filter(inAccount(account))
    .some((f) => f.id !== exceptId && f.name.toLocaleLowerCase() === key)
}

export function addFolder(
  lib: LibraryState,
  rawName: string
): LibraryResult<'empty' | 'duplicate'> {
  const name = rawName.trim()
  if (!name) return { ok: false, error: 'empty' }
  if (nameTaken(lib, name)) return { ok: false, error: 'duplicate' }
  const id = newId('folder')
  return { ok: true, id, state: { ...lib, folders: [...lib.folders, { id, name }] } }
}

export function renameFolder(
  lib: LibraryState,
  id: string,
  rawName: string
): LibraryResult<'empty' | 'duplicate'> {
  const name = rawName.trim()
  if (!name) return { ok: false, error: 'empty' }
  if (nameTaken(lib, name, id)) return { ok: false, error: 'duplicate' }
  return {
    ok: true,
    id,
    state: { ...lib, folders: lib.folders.map((f) => (f.id === id ? { ...f, name } : f)) }
  }
}

export function deleteFolder(lib: LibraryState, id: string): LibraryState {
  return {
    ...lib,
    folders: lib.folders.filter((f) => f.id !== id),
    feeds: lib.feeds.map((f) => (f.folderId === id ? { ...f, folderId: null } : f))
  }
}

function urlTaken(lib: LibraryState, url: string, exceptId?: string): boolean {
  const account = lib.feeds.find((f) => f.id === exceptId)?.accountId ?? 'local'
  return lib.feeds.filter(inAccount(account)).some((f) => f.id !== exceptId && f.url === url)
}

/** The tile colour a feed gets when it has no favicon; stable per host. */
export function colorFor(seed: string): string {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FEED_COLORS[h % FEED_COLORS.length]
}

export function addFeed(
  lib: LibraryState,
  input: {
    url: string
    folderId: string | null
    title?: string
    iconUrl?: string
    siteUrl?: string
    kind?: MediaKind
  }
): LibraryResult<'invalid-url' | 'duplicate'> {
  const url = normalizeFeedUrl(input.url)
  if (!url) return { ok: false, error: 'invalid-url' }
  if (urlTaken(lib, url)) return { ok: false, error: 'duplicate' }
  const host = hostnameOf(url)
  const id = newId('feed')
  const feed: Feed = {
    id,
    title: input.title?.trim() || host,
    url,
    siteUrl:
      input.siteUrl && isSafeExternalUrl(input.siteUrl) ? input.siteUrl : new URL(url).origin,
    folderId: input.folderId,
    color: colorFor(host),
    kind: input.kind ?? (/(^|\.)youtube\.com$/.test(host) ? 'video' : 'article'),
    status: 'ok',
    addedAt: new Date().toISOString(),
    ...(input.iconUrl && isSafeExternalUrl(input.iconUrl) ? { iconUrl: input.iconUrl } : {})
  }
  return { ok: true, id, state: { ...lib, feeds: [...lib.feeds, feed] } }
}

export function updateFeed(
  lib: LibraryState,
  id: string,
  patch: { title?: string; url?: string; folderId?: string | null }
): LibraryResult<'empty' | 'invalid-url' | 'duplicate'> {
  const current = lib.feeds.find((f) => f.id === id)
  if (!current) return { ok: false, error: 'empty' }
  const next: Feed = { ...current }
  if (patch.title !== undefined) {
    const title = patch.title.trim()
    if (!title) return { ok: false, error: 'empty' }
    next.title = title
  }
  if (patch.url !== undefined) {
    const url = normalizeFeedUrl(patch.url)
    if (!url) return { ok: false, error: 'invalid-url' }
    if (urlTaken(lib, url, id)) return { ok: false, error: 'duplicate' }
    next.url = url
  }
  if (patch.folderId !== undefined) next.folderId = patch.folderId
  return { ok: true, id, state: { ...lib, feeds: lib.feeds.map((f) => (f.id === id ? next : f)) } }
}

export function moveFeeds(lib: LibraryState, ids: string[], folderId: string | null): LibraryState {
  const set = new Set(ids)
  return { ...lib, feeds: lib.feeds.map((f) => (set.has(f.id) ? { ...f, folderId } : f)) }
}

export function deleteFeeds(lib: LibraryState, ids: string[]): LibraryState {
  const set = new Set(ids)
  const articles = lib.articles.filter((a) => !set.has(a.feedId))
  const keep = new Set(articles.map((a) => a.id))
  const states = Object.fromEntries(Object.entries(lib.states).filter(([id]) => keep.has(id)))
  return { ...lib, feeds: lib.feeds.filter((f) => !set.has(f.id)), articles, states }
}

/** Short, stable hash so an item keeps the same article id across imports. */
function hash(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** Adds fetched feed items as articles, skipping any already in the library. */
/** How many articles one check may add per feed, so a long backlog can't swamp the store. */
export const MAX_IMPORTED_PER_FEED = 25

export function importArticles(
  lib: LibraryState,
  feedId: string,
  items: ParsedItem[],
  now: Date = new Date()
): LibraryState {
  const feed = lib.feeds.find((f) => f.id === feedId)
  const existing = new Set(lib.articles.map((a) => a.id))
  const added: Article[] = []
  const stamp = now.toISOString()
  const newestFirst = [...items].sort((a, b) =>
    (b.publishedAt || stamp).localeCompare(a.publishedAt || stamp)
  )
  for (const item of newestFirst) {
    if (added.length >= MAX_IMPORTED_PER_FEED) break
    const id = `${feedId}:${hash(item.guid || item.url || item.title)}`
    if (existing.has(id)) continue
    existing.add(id)
    added.push({
      id,
      feedId,
      title: item.title || 'Untitled',
      url: isSafeExternalUrl(item.url) ? item.url : (feed?.siteUrl ?? ''),
      publishedAt: item.publishedAt || stamp,
      summary: item.summary,
      contentHtml: item.contentHtml,
      ...(item.author ? { author: item.author } : {}),
      ...(item.thumbnail && isSafeExternalUrl(item.thumbnail) ? { thumbnail: item.thumbnail } : {}),
      ...(item.media ? { media: item.media } : {})
    })
  }
  return added.length ? { ...lib, articles: [...lib.articles, ...added] } : lib
}

/** Records the outcome of checking a feed: its kind, favicon and articles, or why it failed. */
export function applyFeedCheck(
  lib: LibraryState,
  check:
    | {
        feedId: string
        ok: true
        url: string
        feed: { siteUrl: string; kind: MediaKind; items: ParsedItem[] }
      }
    | { feedId: string; ok: false; url: string; error: string },
  now: Date = new Date()
): LibraryState {
  const current = lib.feeds.find((f) => f.id === check.feedId)
  if (!current) return lib
  if (!check.ok) {
    return {
      ...lib,
      feeds: lib.feeds.map((f) =>
        f.id === check.feedId ? { ...f, status: 'error', lastError: check.error } : f
      )
    }
  }
  const site = isSafeExternalUrl(check.feed.siteUrl) ? check.feed.siteUrl : current.siteUrl
  const updated: Feed = {
    ...current,
    status: 'ok',
    kind: check.feed.kind,
    siteUrl: site,
    iconUrl: current.iconUrl ?? new URL('/favicon.ico', site).toString()
  }
  delete updated.lastError
  const next = { ...lib, feeds: lib.feeds.map((f) => (f.id === check.feedId ? updated : f)) }
  return importArticles(next, check.feedId, check.feed.items, now)
}
