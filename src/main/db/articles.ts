// Articles: import, paging, search, reading state and counts. List queries select light
// columns only; the body is read by `getArticle` when an article is opened.
import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type SQL
} from 'drizzle-orm'
import { articleId, feedAfterCheck, newArticles, readingMinutes } from '../../shared/articles'
import { compileRules, type CompiledRules } from '../../shared/rules'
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
import { chunks, feedFromRow, feedToRow, isShown } from './library'
import { hideArrival, readRules } from './ruleRows'
import { articles, feeds, hiddenArticles, meta, syncOutbox } from './schema'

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

/** The row to store for an article, with its starting flags. */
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

/** The feeds an account shows: all of its own but those waiting to be unsubscribed. */
const shownIn = (account: string): SQL =>
  and(account === 'local' ? isNull(feeds.accountId) : eq(feeds.accountId, account), isShown) as SQL

/** What a rule hides is in no list or count, except a favourite, which is never hidden. */
const isVisible = sql`(${articles.isFavourite} = 1 or not exists (
  select 1 from ${hiddenArticles} where ${hiddenArticles.articleRowid} = ${articles}.rowid))`

/** Everything a filter means, as a SQL condition on `articles` joined to `feeds`. */
export function filterCondition(db: Executor, filter: ArticleFilter, useQuery: boolean): SQL {
  const { source, unreadOnly, keepId, today } = filter
  const conditions: (SQL | undefined)[] = [shownIn(filter.account)]
  if (source.kind !== 'hidden') conditions.push(isVisible)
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
    case 'hidden':
      conditions.push(
        sql`${articles}.rowid in (select ${hiddenArticles.articleRowid} from ${hiddenArticles} where ${hiddenArticles.ruleId} = ${source.ruleId})`,
        eq(articles.isFavourite, false)
      )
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
  const row = db
    .select(getTableColumns(articles))
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(and(eq(articles.id, id), isShown))
    .get()
  return row ? articleFromRow(row) : null
}

/** Unread counts for the sidebar: per feed, overall, published today, and favourite. */
export function counts(db: Db, { account, today }: CountsQuery): Counts {
  // Written out, not bound: SQLite uses a partial index only when it can see the value.
  const unread = and(shownIn(account), sql`${articles.isRead} = 0`, isVisible)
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

/** An open transaction: reading-state writes and their outbox entries always share one. */
type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>

const outboxKey = (accountId: string, articleId: string): string => `${accountId}\u0000${articleId}`

type OutboxField = (typeof syncOutbox.$inferSelect)['field']

/**
 * Queues the changed articles of sync feeds, in the caller's transaction. A queued row exists
 * only while the value differs from what the service last confirmed, so a change to an article
 * that already has one cancels it; otherwise the new target value is queued. Local articles
 * (no `account_id`) queue nothing. Adds each account whose outbox changed to `queued`.
 */
function queueChanges(
  tx: Tx,
  changedIds: string[],
  field: OutboxField,
  value: boolean,
  queued: Set<string> | undefined
): void {
  const queuedAt = new Date().toISOString()
  for (const part of chunks(changedIds)) {
    const targets = tx
      .select({ articleId: articles.id, accountId: feeds.accountId })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(and(inArray(articles.id, part), isNotNull(feeds.accountId)))
      .all() as { articleId: string; accountId: string }[]
    if (targets.length === 0) continue
    const existing = new Set(
      tx
        .select({ accountId: syncOutbox.accountId, articleId: syncOutbox.articleId })
        .from(syncOutbox)
        .where(
          and(
            eq(syncOutbox.field, field),
            inArray(
              syncOutbox.articleId,
              targets.map((t) => t.articleId)
            )
          )
        )
        .all()
        .map((r) => outboxKey(r.accountId, r.articleId))
    )
    const cancelled = new Map<string, string[]>()
    const added: (typeof syncOutbox.$inferInsert)[] = []
    for (const t of targets) {
      queued?.add(t.accountId)
      if (existing.has(outboxKey(t.accountId, t.articleId))) {
        const ids = cancelled.get(t.accountId) ?? []
        ids.push(t.articleId)
        cancelled.set(t.accountId, ids)
      } else {
        added.push({ accountId: t.accountId, articleId: t.articleId, field, value, queuedAt })
      }
    }
    for (const [accountId, ids] of cancelled) {
      tx.delete(syncOutbox)
        .where(
          and(
            eq(syncOutbox.accountId, accountId),
            eq(syncOutbox.field, field),
            inArray(syncOutbox.articleId, ids)
          )
        )
        .run()
    }
    // Five columns per row: a chunk of 500 stays well under SQLite's bound-value limit.
    if (added.length) tx.insert(syncOutbox).values(added).run()
  }
}

/** Sets `is_read` on the rows whose value really changes, queues them, and returns their ids. */
function writeRead(
  tx: Tx,
  ids: string[],
  read: boolean,
  queued: Set<string> | undefined
): string[] {
  const changed: string[] = []
  for (const part of chunks(ids)) {
    for (const r of tx
      .update(articles)
      .set({ isRead: read })
      .where(and(inArray(articles.id, part), ne(articles.isRead, read)))
      .returning({ id: articles.id })
      .all()) {
      changed.push(r.id)
    }
  }
  queueChanges(tx, changed, 'read', read, queued)
  return changed
}

/**
 * Marks articles read or unread. Changes of sync articles are queued in the same transaction;
 * the accounts whose outbox changed are added to `queued`, for a push after commit.
 */
export function setRead(db: Db, ids: string[], read: boolean, queued?: Set<string>): void {
  db.transaction((tx) => {
    writeRead(tx, ids, read, queued)
  })
}

/**
 * Returns the new favourite value; an unknown id changes nothing and reads as not a favourite.
 * A sync article's change is queued in the same transaction, its account added to `queued`.
 */
export function toggleFavourite(db: Db, id: string, queued?: Set<string>): boolean {
  return db.transaction((tx) => {
    const row = tx
      .update(articles)
      .set({ isFavourite: sql`not ${articles.isFavourite}` })
      .where(eq(articles.id, id))
      .returning({ favourite: articles.isFavourite })
      .get()
    if (!row) return false
    queueChanges(tx, [id], 'favourite', row.favourite, queued)
    return row.favourite
  })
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
 * Sync articles are queued in the same transaction, their accounts added to `queued`.
 */
export function markAllRead(db: Db, filter: ArticleFilter, queued?: Set<string>): string[] {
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
    // All of them are unread inside this transaction, so every one changes and is queued.
    writeRead(tx, ids, true, queued)
    return ids
  })
}

/**
 * What the reader's rules do to a synced article that has just been stored: read and favourite
 * changes go out to the service like any other. Call it in the transaction that stored the row.
 */
export function actOnSyncedArrival(
  tx: Tx,
  id: string,
  has: { read: boolean; favourite: boolean },
  wanted: ReturnType<CompiledRules['arrival']>
): boolean {
  const read = wanted.read && !has.read
  const favourite = wanted.favourite && !has.favourite
  if (read) writeRead(tx, [id], true, undefined)
  if (favourite) {
    tx.update(articles).set({ isFavourite: true }).where(eq(articles.id, id)).run()
    queueChanges(tx, [id], 'favourite', true, undefined)
  }
  return read || favourite
}

// ---- Import and feed checks ----

/** Whether the feed holds any article, so what comes next isn't its first import. */
const hasArticles = (db: Executor, feedId: string): boolean =>
  db
    .select({ id: articles.id })
    .from(articles)
    .where(eq(articles.feedId, feedId))
    .limit(1)
    .get() !== undefined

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
  if (added.length === 0) return 0
  const rules = compileRules(readRules(db))
  // Hiding can be undone; the other actions can't, so they skip a feed's first import.
  const acts = !feed.accountId && hasArticles(db, feed.id)
  for (const a of added) {
    const { changes, lastInsertRowid } = db
      .insert(articles)
      .values(articleToRow(a, acts ? rules.arrival(a) : {}, now.toISOString()))
      .onConflictDoNothing()
      .run()
    if (changes > 0) hideArrival(db, lastInsertRowid, rules.hiddenBy(a))
  }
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
