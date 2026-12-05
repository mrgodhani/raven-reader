// Articles: import, paging, search, reading state and counts. List queries select light
// columns only; the body is read by `getArticle` when an article is opened.
import { and, desc, eq, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm'
import { articleId, feedAfterCheck, newArticles, readingMinutes } from '../../shared/articles'
import { foldForIndex, normalizeText } from '../../shared/text'
import type {
  RefreshableFeed,
  Article,
  ArticleFilter,
  ArticleMedia,
  ArticlePage,
  ArticleQuery,
  ArticleSummary,
  Counts,
  CountsQuery,
  Feed,
  FeedCheckResult,
  ParsedItem
} from '../../shared/types'
import type { Db } from './index'
import { chunks, feedFromRow, feedToRow } from './library'
import { articles, feeds, meta } from './schema'

/** What the read and insert helpers need, so a transaction works as well as the database. */
type Executor = Pick<Db, 'select' | 'insert'>

type ArticleRow = typeof articles.$inferSelect

const MAX_PAGE = 200

/** An instant as a UTC ISO string, so ordering is plain string order. Unreadable dates become `fallback`. */
export function normaliseDate(value: string, fallback: string): string {
  const t = Date.parse(value)
  return Number.isNaN(t) ? fallback : new Date(t).toISOString()
}

const parseMedia = (json: string | null): ArticleMedia | undefined =>
  json ? (JSON.parse(json) as ArticleMedia) : undefined

const lightColumns = {
  id: articles.id,
  feedId: articles.feedId,
  title: articles.title,
  url: articles.url,
  publishedAt: articles.publishedAt,
  summary: articles.summary,
  author: articles.author,
  thumbnail: articles.thumbnail,
  thumbnailCredit: articles.thumbnailCredit,
  media: articles.media,
  readingMinutes: articles.readingMinutes,
  isRead: articles.isRead,
  isFavourite: articles.isFavourite
}

type LightRow = Pick<ArticleRow, keyof typeof lightColumns>

function optionalFields(r: {
  author: string | null
  thumbnail: string | null
  thumbnailCredit: string | null
  media: string | null
}): Pick<Article, 'author' | 'thumbnail' | 'thumbnailCredit' | 'media'> {
  const media = parseMedia(r.media)
  return {
    ...(r.author ? { author: r.author } : {}),
    ...(r.thumbnail ? { thumbnail: r.thumbnail } : {}),
    ...(r.thumbnailCredit ? { thumbnailCredit: r.thumbnailCredit } : {}),
    ...(media ? { media } : {})
  }
}

const summaryFromRow = (r: LightRow): ArticleSummary => ({
  id: r.id,
  feedId: r.feedId,
  title: r.title,
  url: r.url,
  publishedAt: r.publishedAt,
  summary: r.summary,
  ...optionalFields(r),
  read: r.isRead,
  favourite: r.isFavourite,
  readingMinutes: r.readingMinutes
})

const articleFromRow = (r: ArticleRow): Article => ({
  id: r.id,
  feedId: r.feedId,
  title: r.title,
  url: r.url,
  publishedAt: r.publishedAt,
  summary: r.summary,
  contentHtml: r.contentHtml,
  ...(r.fullContentHtml ? { fullContentHtml: r.fullContentHtml } : {}),
  ...optionalFields(r)
})

/** The row to store for an article. `read` and `favourite` are its starting flags. */
export function articleToRow(
  a: Article,
  flags: { read?: boolean; favourite?: boolean } = {},
  now = new Date().toISOString()
): ArticleRow {
  return {
    id: a.id,
    feedId: a.feedId,
    title: a.title,
    url: a.url,
    publishedAt: normaliseDate(a.publishedAt, now),
    summary: a.summary,
    contentHtml: a.contentHtml,
    fullContentHtml: a.fullContentHtml ?? null,
    author: a.author ?? null,
    thumbnail: a.thumbnail ?? null,
    thumbnailCredit: a.thumbnailCredit ?? null,
    media: a.media ? JSON.stringify(a.media) : null,
    readingMinutes: readingMinutes(a.fullContentHtml ?? a.contentHtml),
    isRead: flags.read ?? false,
    isFavourite: flags.favourite ?? false
  }
}

// ---- Filtering ----

/** Each word of a search twice: folded for comparing with text and feed names, and as the index stores it. */
const words = (query: string | undefined): { plain: string; indexed: string }[] =>
  (query ?? '')
    .split(/\s+/)
    .map((w) => ({ plain: normalizeText(w), indexed: foldForIndex(w) }))
    .filter((w) => w.plain && w.indexed)

/** Trigram needs three characters to index; shorter words are matched with a scan instead. */
const MIN_TRIGRAM = 3

function searchCondition(db: Executor, query: string | undefined): SQL | undefined {
  const parts = words(query)
  if (parts.length === 0) return undefined
  // Feed names are few, so they are matched here rather than in SQL.
  const feedTitles = db.select({ id: feeds.id, title: feeds.title }).from(feeds).all()
  const conditions: SQL[] = []
  // Words that only appear in article text share one index lookup, so the engine intersects
  // their matches inside the index instead of testing each one per row.
  const indexed: string[] = []
  for (const { plain, indexed: asIndexed } of parts) {
    const feedIds = feedTitles
      .filter((f) => normalizeText(f.title).includes(plain))
      .map((f) => f.id)
    const long = [...asIndexed].length >= MIN_TRIGRAM
    const phrase = `"${asIndexed.replaceAll('"', '""')}"`
    if (long && feedIds.length === 0) {
      indexed.push(phrase)
      continue
    }
    const inFeedName = feedIds.length ? inArray(articles.feedId, feedIds) : undefined
    const inText = long
      ? sql`${articles}.rowid in (select rowid from articles_fts where articles_fts match ${phrase})`
      : sql`instr(raven_fold(${articles.title} || ' ' || ${articles.summary}), ${plain}) > 0`
    conditions.push(or(inText, inFeedName) as SQL)
  }
  if (indexed.length) {
    conditions.push(
      sql`${articles}.rowid in (select rowid from articles_fts where articles_fts match ${indexed.join(' AND ')})`
    )
  }
  return and(...conditions)
}

/** Everything a filter means, as a SQL condition on `articles` joined to `feeds`. */
export function filterCondition(db: Executor, filter: ArticleFilter, useQuery: boolean): SQL {
  const { source, unreadOnly, keepId, today } = filter
  const conditions: (SQL | undefined)[] = [
    filter.account === 'local' ? isNull(feeds.accountId) : eq(feeds.accountId, filter.account)
  ]
  switch (source.kind) {
    case 'today':
      conditions.push(
        today
          ? and(
              sql`${articles.publishedAt} >= ${today.from}`,
              sql`${articles.publishedAt} < ${today.to}`
            )
          : sql`0`
      )
      break
    case 'favourites':
      conditions.push(eq(articles.isFavourite, true))
      break
    case 'feed':
      conditions.push(eq(articles.feedId, source.id))
      break
    case 'folder':
      conditions.push(eq(feeds.folderId, source.id))
      break
  }
  if (unreadOnly) {
    conditions.push(
      keepId ? or(eq(articles.isRead, false), eq(articles.id, keepId)) : eq(articles.isRead, false)
    )
  }
  if (useQuery) conditions.push(searchCondition(db, filter.query))
  return and(...conditions) as SQL
}

// ---- Reads ----

export function page(db: Db, query: ArticleQuery): ArticlePage {
  const limit = Math.min(Math.max(1, Math.floor(query.limit)), MAX_PAGE)
  const where = [filterCondition(db, query, true)]
  if (query.cursor) {
    const { publishedAt, id } = query.cursor
    where.push(sql`(${articles.publishedAt}, ${articles.id}) < (${publishedAt}, ${id})`)
  }
  const rows = db
    .select(lightColumns)
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(and(...where))
    .orderBy(desc(articles.publishedAt), desc(articles.id))
    .limit(limit + 1)
    .all()
  const items = rows.slice(0, limit).map((r) => summaryFromRow(r))
  const last = items[items.length - 1]
  return {
    items,
    next: rows.length > limit && last ? { publishedAt: last.publishedAt, id: last.id } : null
  }
}

export function getArticle(db: Db, id: string): Article | null {
  const row = db.select().from(articles).where(eq(articles.id, id)).get()
  return row ? articleFromRow(row) : null
}

/** Unread counts for the sidebar: per feed, overall, published today, and favourite. */
export function counts(db: Db, { account, today }: CountsQuery): Counts {
  const inAccount = account === 'local' ? isNull(feeds.accountId) : eq(feeds.accountId, account)
  const unread = and(inAccount, eq(articles.isRead, false))
  const countWhere = (extra: SQL): number =>
    db
      .select({ n: sql<number>`count(*)` })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(and(unread, extra))
      .get()?.n ?? 0
  const byFeed: Record<string, number> = {}
  let all = 0
  for (const r of db
    .select({ feedId: articles.feedId, n: sql<number>`count(*)` })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(unread)
    .groupBy(articles.feedId)
    .all()) {
    byFeed[r.feedId] = r.n
    all += r.n
  }
  const todayCount = countWhere(
    and(
      sql`${articles.publishedAt} >= ${today.from}`,
      sql`${articles.publishedAt} < ${today.to}`
    ) as SQL
  )
  const favouriteCount = countWhere(eq(articles.isFavourite, true))
  return { all, today: todayCount, favourites: favouriteCount, byFeed }
}

// ---- Reading state ----

export function setRead(db: Db, ids: string[], read: boolean): void {
  db.transaction((tx) => {
    for (const part of chunks(ids)) {
      tx.update(articles).set({ isRead: read }).where(inArray(articles.id, part)).run()
    }
  })
}

/** Returns the new favourite value; an unknown id changes nothing and reads as not a favourite. */
export function toggleFavourite(db: Db, id: string): boolean {
  const row = db
    .update(articles)
    .set({ isFavourite: sql`not ${articles.isFavourite}` })
    .where(eq(articles.id, id))
    .returning({ favourite: articles.isFavourite })
    .get()
  return row?.favourite ?? false
}

/** Saves the page's full text and its reading time; content_html stays as the feed sent it. */
export function setFullContent(db: Db, id: string, html: string): void {
  db.update(articles)
    .set({ fullContentHtml: html, readingMinutes: readingMinutes(html) })
    .where(eq(articles.id, id))
    .run()
}

/**
 * Marks every unread article the filter's view holds. Like the unread count, search and the open
 * article's exemption don't narrow it. Returns the ids it changed, so Undo is setRead(ids, false).
 */
export function markAllRead(db: Db, filter: ArticleFilter): string[] {
  return db.transaction((tx) => {
    const where = filterCondition(
      tx,
      { ...filter, unreadOnly: true, keepId: null, query: '' },
      false
    )
    const ids = tx
      .select({ id: articles.id })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(where)
      .all()
      .map((r) => r.id)
    for (const part of chunks(ids)) {
      tx.update(articles).set({ isRead: true }).where(inArray(articles.id, part)).run()
    }
    return ids
  })
}

// ---- Import and feed checks ----

function insertNew(db: Executor, feed: Feed, items: ParsedItem[], now: Date): number {
  const candidates = items.map((i) => articleId(feed.id, i))
  const existing = new Set<string>()
  for (const part of chunks(candidates)) {
    for (const r of db
      .select({ id: articles.id })
      .from(articles)
      .where(inArray(articles.id, part))
      .all()) {
      existing.add(r.id)
    }
  }
  const added = newArticles({
    feedId: feed.id,
    siteUrl: feed.siteUrl,
    items,
    existingIds: existing,
    now
  })
  for (const a of added)
    db.insert(articles)
      .values(articleToRow(a, {}, now.toISOString()))
      .onConflictDoNothing()
      .run()
  return added.length
}

/** Adds new articles from fetched items; returns how many were added. */
export function importItems(db: Db, feedId: string, items: ParsedItem[], now = new Date()): number {
  return db.transaction((tx) => {
    const row = tx.select().from(feeds).where(eq(feeds.id, feedId)).get()
    return row ? insertNew(tx, feedFromRow(row), items, now) : 0
  })
}

/** Records a check on its feed, and adds the articles of a good one. One transaction. */
export function applyFeedCheck(
  db: Db,
  check: FeedCheckResult,
  now = new Date()
): { feed: Feed | null; added: number } {
  return db.transaction((tx) => {
    const row = tx.select().from(feeds).where(eq(feeds.id, check.feedId)).get()
    if (!row) return { feed: null, added: 0 }
    const updated = feedAfterCheck(feedFromRow(row), check, now)
    // A failed check keeps the validators of the last good one.
    const validators =
      check.ok && (check.etag !== undefined || check.lastModified !== undefined)
        ? { etag: check.etag ?? null, lastModified: check.lastModified ?? null }
        : check.ok && !('notModified' in check)
          ? { etag: null, lastModified: null }
          : {}
    tx.update(feeds)
      .set({ ...feedToRow(updated), lastCheckedAt: updated.lastCheckedAt ?? null, ...validators })
      .where(eq(feeds.id, updated.id))
      .run()
    const added =
      check.ok && !('notModified' in check) ? insertNew(tx, updated, check.feed.items, now) : 0
    return { feed: updated, added }
  })
}

/** Local feeds a refresh should check: not paused, not a sync account's, with their validators. */
export function refreshableFeeds(db: Db): RefreshableFeed[] {
  return db
    .select()
    .from(feeds)
    .where(and(isNull(feeds.accountId), ne(feeds.status, 'paused')))
    .all()
    .map((r) => ({
      id: r.id,
      url: r.url,
      ...(r.etag ? { etag: r.etag } : {}),
      ...(r.lastModified ? { lastModified: r.lastModified } : {})
    }))
}

export function lastRefreshAt(db: Db): string | null {
  return db.select().from(meta).where(eq(meta.key, 'last_refresh_at')).get()?.value ?? null
}

export function setLastRefreshAt(db: Db, iso: string): void {
  db.insert(meta)
    .values({ key: 'last_refresh_at', value: iso })
    .onConflictDoUpdate({ target: meta.key, set: { value: iso } })
    .run()
}
