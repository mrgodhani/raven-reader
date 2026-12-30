// The library as the renderer may call it. Every argument arrives from a sandboxed page, so each
// one is checked here and rebuilt from known fields before it reaches the database. Kept free of
// Electron imports so it can be tested in plain Node; ipc.ts registers these on ipcMain.
import { ERROR_CODES, isHttpStatus, type CodedError } from '../shared/errors'
import { parseRule, type Rule } from '../shared/rules'
import { remoteIdOf } from '../shared/sync/ids'
import { VIMEO_HASH, VIMEO_ID } from '../shared/media'
import { isSafeExternalUrl } from '../shared/url'
import type { ParsedFeedData } from '../shared/refreshRun'
import type {
  ArticleFilter,
  ArticleMedia,
  ArticleQuery,
  Cursor,
  Feed,
  FeedCheckResult,
  Folder,
  LibraryBackend,
  MetaChange,
  ParsedItem,
  SourceView
} from '../shared/types'

type Handler = (...args: unknown[]) => Promise<unknown>
export type LibraryHandlers = Record<keyof LibraryBackend, Handler>

const MAX_ID = 512
const MAX_IDS = 100_000
const MAX_ROWS = 10_000
/** Most items kept from one feed, newest first by date (see `items`). */
const MAX_ITEMS = 1_000
/** Most items one call may carry before it is refused outright. */
const MAX_ITEMS_RECEIVED = 20_000
/** Characters across all items of one call, so many large items can't add up to gigabytes. */
const MAX_ITEMS_TOTAL = 20 * 1024 * 1024
const MAX_QUERY = 500
const MAX_TEXT = 4_096
const MAX_SUMMARY = 200_000
const MAX_BODY = 2 * 1024 * 1024

const fail = (what: string): never => {
  throw new Error(`Invalid ${what}`)
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function object(v: unknown, what: string): Record<string, unknown> {
  return isObject(v) ? v : fail(what)
}

function text(v: unknown, what: string, max = MAX_TEXT): string {
  return typeof v === 'string' && v.length <= max ? v : fail(what)
}

/** A string, cut to `max` characters: a long title is shortened rather than failing the request. */
function clip(v: unknown, what: string, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : fail(what)
}

function optionalText(v: unknown, what: string, max = MAX_TEXT): string | undefined {
  return v === undefined ? undefined : text(v, what, max)
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

function id(v: unknown, what = 'id'): string {
  const s = text(v, what, MAX_ID)
  return s === '' || CONTROL.test(s) ? fail(what) : s
}

/** A web address, or empty where the library has a fallback (no link, no icon yet). */
function webUrl(v: unknown, what: string): string {
  const s = text(v, what)
  return s === '' || isSafeExternalUrl(s) ? s : fail(what)
}

/**
 * Feed documents are untrusted and sometimes sloppy, so a bad link or date in one item is
 * blanked rather than failing the whole check: the library already falls back to the site's
 * address and to the time of the check.
 */
const cleanUrl = (v: unknown, what: string): string => {
  const s = clip(v, what, 1_000_000)
  return s.length <= MAX_TEXT && isSafeExternalUrl(s) ? s : ''
}

const cleanInstant = (v: unknown, what: string): string => {
  const s = clip(v, what, 100)
  return Number.isNaN(Date.parse(s)) ? '' : s
}

function boolean(v: unknown, what: string): boolean {
  return typeof v === 'boolean' ? v : fail(what)
}

function list(v: unknown, what: string, max: number): unknown[] {
  return Array.isArray(v) && v.length <= max ? v : fail(what)
}

function instant(v: unknown, what: string): string {
  const s = text(v, what, 40)
  return Number.isNaN(Date.parse(s)) ? fail(what) : s
}

function source(v: unknown): SourceView {
  const o = object(v, 'source')
  switch (o.kind) {
    case 'all':
    case 'today':
    case 'favourites':
      return { kind: o.kind }
    case 'folder':
    case 'feed':
      return { kind: o.kind, id: id(o.id, 'source') }
    case 'hidden':
      return { kind: 'hidden', ruleId: id(o.ruleId, 'source') }
  }
  return fail('source')
}

const rule = (v: unknown): Rule => parseRule(v) ?? fail('rule')

function today(v: unknown): { from: string; to: string } {
  const o = object(v, 'today')
  return { from: instant(o.from, 'today'), to: instant(o.to, 'today') }
}

function cursor(v: unknown): Cursor {
  const o = object(v, 'cursor')
  return { publishedAt: text(o.publishedAt, 'cursor', 40), id: id(o.id, 'cursor') }
}

function filter(v: unknown): ArticleFilter {
  const o = object(v, 'filter')
  const out: ArticleFilter = {
    account: id(o.account, 'account'),
    source: source(o.source),
    unreadOnly: boolean(o.unreadOnly, 'unreadOnly')
  }
  if (o.query !== undefined) out.query = clip(o.query, 'query', MAX_QUERY)
  if (o.keepId !== undefined) out.keepId = o.keepId === null ? null : id(o.keepId, 'keepId')
  if (o.today !== undefined) out.today = today(o.today)
  return out
}

function query(v: unknown): ArticleQuery {
  const o = object(v, 'query')
  if (typeof o.limit !== 'number' || !Number.isFinite(o.limit)) fail('limit')
  const out: ArticleQuery = {
    ...filter(o),
    limit: Math.min(200, Math.max(1, Math.floor(o.limit as number)))
  }
  if (o.cursor !== undefined) out.cursor = o.cursor === null ? null : cursor(o.cursor)
  return out
}

function ids(v: unknown): string[] {
  return list(v, 'ids', MAX_IDS).map((x) => id(x))
}

function folder(v: unknown): Folder {
  const o = object(v, 'folder')
  const out: Folder = { id: id(o.id, 'folder'), name: clip(o.name, 'folder', 500) }
  const account = optionalText(o.accountId, 'folder', MAX_ID)
  if (account) out.accountId = account
  return out
}

const KINDS = ['article', 'podcast', 'video'] as const
const STATUSES = ['ok', 'error', 'paused'] as const

function oneOf<T extends string>(v: unknown, options: readonly T[], what: string): T {
  return options.find((o) => o === v) ?? fail(what)
}

function feed(v: unknown): Feed {
  const o = object(v, 'feed')
  const out: Feed = {
    id: id(o.id, 'feed'),
    title: clip(o.title, 'feed', 1_000),
    url: webUrl(o.url, 'feed'),
    siteUrl: webUrl(o.siteUrl, 'feed'),
    folderId: o.folderId === null ? null : id(o.folderId, 'feed'),
    color: text(o.color, 'feed', 64),
    kind: oneOf(o.kind, KINDS, 'feed'),
    status: oneOf(o.status, STATUSES, 'feed')
  }
  const iconUrl = o.iconUrl === undefined ? undefined : webUrl(o.iconUrl, 'feed')
  const lastError = optionalText(o.lastError, 'feed', 2_000)
  const addedAt = optionalText(o.addedAt, 'feed', 40)
  const accountId = optionalText(o.accountId, 'feed', MAX_ID)
  if (iconUrl) out.iconUrl = iconUrl
  if (lastError) out.lastError = lastError
  if (addedAt) out.addedAt = addedAt
  if (accountId) out.accountId = accountId
  return out
}

function metaChange(v: unknown): MetaChange {
  const o = object(v, 'change')
  return {
    upsertFolders: list(o.upsertFolders, 'change', MAX_ROWS).map(folder),
    deleteFolderIds: list(o.deleteFolderIds, 'change', MAX_ROWS).map((x) => id(x)),
    upsertFeeds: list(o.upsertFeeds, 'change', MAX_ROWS).map(feed),
    deleteFeedIds: list(o.deleteFeedIds, 'change', MAX_ROWS).map((x) => id(x))
  }
}

function media(v: unknown): ArticleMedia | undefined {
  const o = object(v, 'media')
  // A feed that gives no usable length is still playable, so a bad duration becomes 0.
  const durationSec =
    typeof o.durationSec === 'number' && Number.isFinite(o.durationSec) ? o.durationSec : 0
  if (o.kind === 'audio') {
    const src = cleanUrl(o.src, 'media')
    if (!src) return undefined
    return {
      kind: 'audio',
      src,
      type: clip(o.type, 'media', 200),
      durationSec
    }
  }
  if (o.kind === 'video' && o.provider === 'file') {
    const src = cleanUrl(o.src, 'media')
    if (!src) return undefined
    return { kind: 'video', provider: 'file', src, type: clip(o.type, 'media', 200), durationSec }
  }
  if (o.kind === 'video' && o.provider === 'youtube') {
    return {
      kind: 'video',
      provider: 'youtube',
      videoId: text(o.videoId, 'media', 100),
      durationSec
    }
  }
  if (o.kind === 'video' && o.provider === 'vimeo') {
    if (typeof o.videoId !== 'string' || !VIMEO_ID.test(o.videoId)) return fail('media')
    if (o.hash === undefined) {
      return { kind: 'video', provider: 'vimeo', videoId: o.videoId, durationSec }
    }
    if (typeof o.hash !== 'string' || !VIMEO_HASH.test(o.hash)) return fail('media')
    return { kind: 'video', provider: 'vimeo', videoId: o.videoId, hash: o.hash, durationSec }
  }
  return fail('media')
}

function item(v: unknown): ParsedItem {
  const o = object(v, 'item')
  const out: ParsedItem = {
    guid: clip(o.guid, 'item', MAX_TEXT),
    title: clip(o.title, 'item', MAX_TEXT),
    url: cleanUrl(o.url, 'item'),
    publishedAt: cleanInstant(o.publishedAt, 'item'),
    summary: clip(o.summary, 'item', MAX_SUMMARY),
    // Cut-off HTML could be broken, so a body over the limit is left out (the summary remains).
    contentHtml:
      typeof o.contentHtml === 'string' && o.contentHtml.length <= MAX_BODY ? o.contentHtml : ''
  }
  if (typeof o.contentHtml !== 'string') fail('item')
  const author = o.author === undefined ? undefined : clip(o.author, 'item', 1_000)
  const thumbnail = o.thumbnail === undefined ? undefined : cleanUrl(o.thumbnail, 'item')
  if (author) out.author = author
  if (thumbnail) out.thumbnail = thumbnail
  const mediaOut = o.media === undefined ? undefined : media(o.media)
  if (mediaOut) out.media = mediaOut
  return out
}

/**
 * A feed can be longer than one call allows. Keep its newest items, within the size budget,
 * rather than refusing the whole feed. This goes by the feed's own dates, and doesn't know which
 * items are stored: in a feed longer than this, a new item with an old date, or one among many with
 * no date, can be left out.
 */
function items(v: unknown): ParsedItem[] {
  const parsed = list(v, 'items', MAX_ITEMS_RECEIVED).map(item)
  // An item with no date counts as new: the library dates it when it is checked.
  const time = (i: ParsedItem): number => (i.publishedAt ? Date.parse(i.publishedAt) : Infinity)
  const newestFirst = [...parsed].sort((a, b) => time(b) - time(a)).slice(0, MAX_ITEMS)
  const kept: ParsedItem[] = []
  let size = 0
  for (const i of newestFirst) {
    size += i.contentHtml.length + i.summary.length
    if (size > MAX_ITEMS_TOTAL) break
    kept.push(i)
  }
  return kept
}

/** A code from the closed list; a status with `http` and only with `http`. */
function codedError(v: unknown): CodedError {
  const o = object(v, 'error')
  const code = oneOf(o.code, ERROR_CODES, 'error')
  if (code === 'http') return isHttpStatus(o.status) ? { code, status: o.status } : fail('error')
  return o.status === undefined ? { code } : fail('error')
}

/** The server's ETag and Last-Modified: short plain strings, or left out. */
function validators(o: Record<string, unknown>): { etag?: string; lastModified?: string } {
  const ok = (v: unknown): v is string =>
    // eslint-disable-next-line no-control-regex
    typeof v === 'string' && v.length > 0 && v.length < 512 && !/[\u0000-\u001f\u007f]/.test(v)
  return {
    ...(ok(o.etag) ? { etag: o.etag } : {}),
    ...(ok(o.lastModified) ? { lastModified: o.lastModified } : {})
  }
}

function isoTime(v: unknown): string {
  if (typeof v !== 'string' || v.length > 40 || Number.isNaN(Date.parse(v))) return fail('time')
  return new Date(v).toISOString()
}

/**
 * A parsed feed, rebuilt from known fields. Both the bridge's feed checks and the refresh
 * worker's answers come through here: the worker parses untrusted XML, so it is trusted no more
 * than a renderer.
 */
export function parsedFeed(v: unknown): ParsedFeedData {
  const f = object(v, 'check')
  return {
    siteUrl: cleanUrl(f.siteUrl, 'check'),
    kind: oneOf(f.kind, KINDS, 'check'),
    items: items(f.items)
  }
}

function feedCheck(v: unknown): FeedCheckResult {
  const o = object(v, 'check')
  const feedId = id(o.feedId, 'check')
  const url = webUrl(o.url, 'check')
  if (o.ok === true && o.notModified === true) {
    return {
      feedId,
      ok: true,
      notModified: true,
      url,
      ...validators(o)
    }
  }
  if (o.ok === true) {
    return {
      feedId,
      ok: true,
      url,
      feed: parsedFeed(o.feed),
      ...validators(o)
    }
  }
  if (o.ok === false) return { feedId, ok: false, url, error: codedError(o.error) }
  return fail('check')
}

export interface LibraryHandlerOptions {
  /**
   * True for an account whose service syncs: its feeds and folders come from the service, so the
   * renderer may not create, change, move or delete them. Default: none.
   */
  isSyncedAccount?: (accountId: string) => boolean
}

/**
 * Drops the rows of a change that touch a synced account's structure. A row is that account's when
 * the change names it (`accountId`), when the stored row is its (an upsert can't move a row out of
 * its account), or when its id is a sync id (`<account>:f|d:…`), which covers a row the sync is
 * writing at this moment. Deletions carry ids only, so the stored rows are read once, and only
 * when the change has rows at all.
 */
const rowCount = (c: MetaChange): number =>
  c.upsertFolders.length + c.deleteFolderIds.length + c.upsertFeeds.length + c.deleteFeedIds.length

async function withoutSyncedRows(
  library: LibraryBackend,
  change: MetaChange,
  isSynced: (accountId: string) => boolean
): Promise<MetaChange> {
  if (rowCount(change) === 0) return change
  const meta = await library.loadMeta()
  const folderAccount = new Map(meta.folders.map((f) => [f.id, f.accountId]))
  const feedAccount = new Map(meta.feeds.map((f) => [f.id, f.accountId]))
  const synced = (
    rowId: string,
    stored: Map<string, string | undefined>,
    named?: string
  ): boolean => {
    const bySyncId = remoteIdOf(rowId)?.accountId
    return [named, stored.get(rowId), bySyncId].some((a) => a !== undefined && isSynced(a))
  }
  return {
    upsertFolders: change.upsertFolders.filter((f) => !synced(f.id, folderAccount, f.accountId)),
    deleteFolderIds: change.deleteFolderIds.filter((id) => !synced(id, folderAccount)),
    upsertFeeds: change.upsertFeeds.filter((f) => !synced(f.id, feedAccount, f.accountId)),
    deleteFeedIds: change.deleteFeedIds.filter((id) => !synced(id, feedAccount))
  }
}

/**
 * One handler per LibraryBackend method. The clock is never taken from the renderer: the
 * optional `now` of importItems and applyFeedCheck is for tests, so it is dropped here.
 */
export function createLibraryHandlers(
  library: LibraryBackend,
  { isSyncedAccount }: LibraryHandlerOptions = {}
): LibraryHandlers {
  return {
    loadMeta: () => library.loadMeta(),
    applyMetaChange: async (raw) => {
      const change = metaChange(raw)
      if (!isSyncedAccount) return library.applyMetaChange(change)
      const kept = await withoutSyncedRows(library, change, isSyncedAccount)
      if (rowCount(kept) === rowCount(change)) return library.applyMetaChange(change)
      // The log names no ids, titles or addresses.
      console.warn('[library] Ignored changes to a synced account’s feeds or folders')
      if (rowCount(kept) > 0) await library.applyMetaChange(kept)
    },
    counts: async (q) => {
      const o = object(q, 'counts')
      return library.counts({ account: id(o.account, 'account'), today: today(o.today) })
    },
    page: async (q) => library.page(query(q)),
    get: async (articleId) => library.get(id(articleId)),
    setRead: async (articleIds, read) => library.setRead(ids(articleIds), boolean(read, 'read')),
    toggleFavourite: async (articleId) => library.toggleFavourite(id(articleId)),
    setFullContent: async (articleId, html) =>
      library.setFullContent(id(articleId), text(html, 'content', MAX_BODY)),
    markAllRead: async (f) => library.markAllRead(filter(f)),
    importItems: async (feedId, parsed) => library.importItems(id(feedId), items(parsed)),
    applyFeedCheck: async (check) => library.applyFeedCheck(feedCheck(check)),
    refreshableFeeds: async () => library.refreshableFeeds(),
    lastRefreshAt: async () => library.lastRefreshAt(),
    setLastRefreshAt: async (iso) => library.setLastRefreshAt(isoTime(iso)),
    removeAccountData: async (accountId) => library.removeAccountData(id(accountId, 'account')),
    rules: async () => library.rules(),
    saveRule: async (r) => library.saveRule(rule(r)),
    deleteRule: async (ruleId) => library.deleteRule(id(ruleId, 'rule')),
    previewRule: async (r, since) => library.previewRule(rule(r), isoTime(since))
  }
}
