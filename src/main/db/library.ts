// Folders and feeds: loading them, applying a MetaChange, and the row mapping both repositories share.
import { eq, inArray, sql } from 'drizzle-orm'
import { CHECK_OWNED } from '../../shared/feedOwnership'
import type { Feed, Folder, LibraryMeta, MetaChange } from '../../shared/types'
import type { Db } from './index'
import { dropFeedsFromRules } from './ruleRows'
import { feeds, folders } from './schema'

/**
 * Leaves out feeds waiting to be unsubscribed, in any query that joins `feeds`. Hardly any feed is
 * hidden, which `likely` tells SQLite: without it, it picks a plan that counts unread articles
 * three times slower.
 */
export const isShown = sql`likely(${feeds.hidden} = 0)`

type FolderRow = typeof folders.$inferSelect
type FeedRow = typeof feeds.$inferSelect

export const folderFromRow = (r: FolderRow): Folder => ({
  id: r.id,
  name: r.name,
  ...(r.accountId ? { accountId: r.accountId } : {})
})

export const feedFromRow = (r: FeedRow): Feed => ({
  id: r.id,
  title: r.title,
  url: r.url,
  siteUrl: r.siteUrl,
  folderId: r.folderId,
  color: r.color,
  kind: r.kind,
  status: r.status,
  ...(r.iconUrl ? { iconUrl: r.iconUrl } : {}),
  ...(r.lastError ? { lastError: r.lastError } : {}),
  ...(r.addedAt ? { addedAt: r.addedAt } : {}),
  ...(r.accountId ? { accountId: r.accountId } : {}),
  ...(r.hidden ? { hidden: true } : {}),
  ...(r.lastCheckedAt ? { lastCheckedAt: r.lastCheckedAt } : {})
})

export const folderToRow = (f: Folder): FolderRow => ({
  id: f.id,
  name: f.name,
  accountId: f.accountId ?? null
})

// etag, last-modified and last-checked are left out: only `applyFeedCheck` writes those columns.
export const feedToRow = (f: Feed): typeof feeds.$inferInsert => ({
  id: f.id,
  title: f.title,
  url: f.url,
  siteUrl: f.siteUrl,
  folderId: f.folderId,
  color: f.color,
  kind: f.kind,
  status: f.status,
  iconUrl: f.iconUrl ?? null,
  lastError: f.lastError ?? null,
  addedAt: f.addedAt ?? null,
  accountId: f.accountId ?? null,
  hidden: f.hidden ?? false
})

/** SQLite allows a limited number of bound values per statement; stay well under it. */
export function chunks<T>(list: T[], size = 500): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export function loadMeta(db: Db): LibraryMeta {
  return {
    folders: db.select().from(folders).all().map(folderFromRow),
    feeds: db.select().from(feeds).all().map(feedFromRow)
  }
}

type NewFeedRow = ReturnType<typeof feedToRow>

/** What an edit may change on a stored feed: not what a check found, nor a waiting unsubscribe. */
function editedColumns(row: NewFeedRow): Partial<NewFeedRow> {
  const set: Partial<NewFeedRow> = { ...row }
  for (const field of [...CHECK_OWNED, 'hidden'] as const) delete set[field]
  return set
}

/**
 * Applies the reader's MetaChange in one transaction: if any row is refused (a duplicate feed
 * address in one account, say) nothing changes. A feed already stored keeps what a check found
 * (`CHECK_OWNED`), because the edit may come from an older copy. Deleting a feed deletes its
 * articles; deleting a folder leaves its feeds unfiled. Both come from the schema's foreign keys.
 */
export function applyMetaChange(db: Db, change: MetaChange): void {
  writeMeta(db, change, editedColumns)
}

/**
 * Applies a sync service's structure the same way, but writes every field: no check runs on a
 * synced feed, so its service is what says its site and icon.
 */
export function applyServiceChange(db: Db, change: MetaChange): void {
  writeMeta(db, change, (row) => row)
}

function writeMeta(
  db: Db,
  change: MetaChange,
  toUpdate: (row: NewFeedRow) => Partial<NewFeedRow>
): void {
  db.transaction((tx) => {
    dropFeedsFromRules(tx, change.deleteFeedIds)
    // An address is unique in an account and SQLite checks it row by row, so addresses are freed
    // first: a feed followed again has the address of the one it replaces, and two may trade.
    for (const ids of chunks(change.deleteFeedIds))
      tx.delete(feeds).where(inArray(feeds.id, ids)).run()
    for (const ids of chunks(change.upsertFeeds.map((f) => f.id)))
      tx.update(feeds)
        .set({ url: sql`'moving:' || ${feeds.id}` })
        .where(inArray(feeds.id, ids))
        .run()
    for (const f of change.upsertFolders) {
      const row = folderToRow(f)
      tx.insert(folders).values(row).onConflictDoUpdate({ target: folders.id, set: row }).run()
    }
    for (const f of change.upsertFeeds) {
      const row = feedToRow(f)
      tx.insert(feeds)
        .values(row)
        .onConflictDoUpdate({ target: feeds.id, set: toUpdate(row) })
        .run()
    }
    for (const ids of chunks(change.deleteFolderIds))
      tx.delete(folders).where(inArray(folders.id, ids)).run()
  })
}

export function getFeed(db: Db, id: string): Feed | null {
  const row = db.select().from(feeds).where(eq(feeds.id, id)).get()
  return row ? feedFromRow(row) : null
}
