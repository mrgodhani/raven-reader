// The Catch-up digest's database side: the unread articles a briefing is built from, and the
// saved briefings. Titles and ids come from here, never from the model.
import { and, asc, desc, eq, inArray, notInArray, sql, type SQL } from 'drizzle-orm'
import {
  MAX_SAVED_DIGESTS,
  digestKey,
  parseDigestMeta,
  type DigestRecord,
  type DigestRequest,
  type DigestSource,
  type SavedDigest
} from '../../shared/ai/digest'
import type { ArticleFilter } from '../../shared/types'
import { filterCondition } from './articles'
import type { Db } from './index'
import { chunks, isShown } from './library'
import { aiDigests, articles, feeds } from './schema'

/** Any database or open transaction. */
type Tx = Pick<Db, 'select' | 'insert' | 'delete'>

/** The same filter `markAllRead` uses: unread only, with neither the list's search nor `keepId`. */
function unreadCondition(db: Tx, request: DigestRequest): SQL {
  const filter: ArticleFilter = {
    account: request.account,
    source: request.source,
    today: request.today,
    unreadOnly: true,
    keepId: null,
    query: ''
  }
  return filterCondition(db as Db, filter, false)
}

/** The newest `limit` unread articles of the request's source, and how many are unread in all. */
export function unreadForDigest(
  db: Db,
  request: DigestRequest,
  limit: number
): { items: DigestSource[]; total: number } {
  const where = unreadCondition(db, request)
  const items = db
    .select({
      id: articles.id,
      feedId: articles.feedId,
      title: articles.title,
      publishedAt: articles.publishedAt,
      summary: articles.summary,
      feedTitle: feeds.title
    })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(where)
    .orderBy(desc(articles.publishedAt), desc(articles.id))
    .limit(Math.max(0, Math.floor(limit)))
    .all()
  const total =
    db
      .select({ n: sql<number>`count(*)` })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(where)
      .get()?.n ?? 0
  return { items, total }
}

/** Upserts the briefing under `key`, then keeps only the newest `MAX_SAVED_DIGESTS`. */
export function saveDigest(db: Db, key: string, row: SavedDigest): void {
  db.transaction((tx) => {
    const values = {
      accountId: row.accountId,
      text: row.text,
      itemsJson: JSON.stringify(row.items),
      model: row.model,
      provider: row.provider,
      language: row.language,
      sent: row.sent,
      total: row.total,
      truncated: row.truncated,
      createdAt: row.createdAt
    }
    tx.insert(aiDigests)
      .values({ key, ...values })
      .onConflictDoUpdate({ target: aiDigests.key, set: values })
      .run()
    // Newest first; equal times fall back to the key so the cut is deterministic.
    const keep = tx
      .select({ key: aiDigests.key })
      .from(aiDigests)
      .orderBy(desc(aiDigests.createdAt), asc(aiDigests.key))
      .limit(MAX_SAVED_DIGESTS)
      .all()
      .map((r) => r.key)
    tx.delete(aiDigests).where(notInArray(aiDigests.key, keep)).run()
  })
}

/** The saved briefing for the request with each item's current state, or null when absent or unusable. */
export function latestDigest(db: Db, request: DigestRequest): DigestRecord | null {
  const row = db
    .select()
    .from(aiDigests)
    .where(eq(aiDigests.key, digestKey(request)))
    .get()
  if (!row) return null
  let items: unknown
  try {
    items = JSON.parse(row.itemsJson)
  } catch {
    return null
  }
  const meta = parseDigestMeta({
    items,
    sent: row.sent,
    total: row.total,
    language: row.language,
    provider: row.provider,
    model: row.model
  })
  if (meta === null) return null

  const state = new Map<string, { read: boolean; favourite: boolean }>()
  for (const part of chunks(meta.items.map((i) => i.id))) {
    for (const r of db
      .select({ id: articles.id, isRead: articles.isRead, isFavourite: articles.isFavourite })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(and(inArray(articles.id, part), isShown))
      .all()) {
      state.set(r.id, { read: r.isRead, favourite: r.isFavourite })
    }
  }

  const newest = meta.items.find((i) => i.n === 1)
  let newer = 0
  if (newest) {
    newer =
      db
        .select({ n: sql<number>`count(*)` })
        .from(articles)
        .innerJoin(feeds, eq(articles.feedId, feeds.id))
        .where(
          and(
            unreadCondition(db, request),
            sql`(${articles.publishedAt}, ${articles.id}) > (${newest.publishedAt}, ${newest.id})`
          )
        )
        .get()?.n ?? 0
  }

  return {
    ...meta,
    items: meta.items.map((i) => ({
      ...i,
      read: state.get(i.id)?.read ?? false,
      favourite: state.get(i.id)?.favourite ?? false,
      missing: !state.has(i.id)
    })),
    text: row.text,
    newer,
    truncated: row.truncated,
    createdAt: row.createdAt
  }
}

/** Removes a signed-out account's briefings. */
export function deleteAccountDigests(tx: Tx, accountId: string): void {
  tx.delete(aiDigests).where(eq(aiDigests.accountId, accountId)).run()
}
