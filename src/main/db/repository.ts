// The SQLite implementation of LibraryBackend. Every call is synchronous underneath
// (better-sqlite3), wrapped in promises so it matches the contract the renderer codes against.
import { eq } from 'drizzle-orm'
import type { LibraryBackend } from '../../shared/types'
import * as articleOps from './articles'
import { deleteAccountDigests } from './digest'
import type { Db } from './index'
import * as libraryOps from './library'
import { feeds, folders } from './schema'

export function createLibraryRepository(db: Db): LibraryBackend {
  return {
    loadMeta: async () => libraryOps.loadMeta(db),
    applyMetaChange: async (change) => libraryOps.applyMetaChange(db, change),
    counts: async (query) => articleOps.counts(db, query),
    page: async (query) => articleOps.page(db, query),
    get: async (id) => articleOps.getArticle(db, id),
    setRead: async (ids, read) => articleOps.setRead(db, ids, read),
    toggleFavourite: async (id) => articleOps.toggleFavourite(db, id),
    setFullContent: async (id, html) => articleOps.setFullContent(db, id, html),
    markAllRead: async (filter) => articleOps.markAllRead(db, filter),
    importItems: async (feedId, items, now) =>
      articleOps.importItems(db, feedId, items, now ? new Date(now) : undefined),
    applyFeedCheck: async (check, now) =>
      articleOps.applyFeedCheck(db, check, now ? new Date(now) : undefined),
    refreshableFeeds: async () => articleOps.refreshableFeeds(db),
    lastRefreshAt: async () => articleOps.lastRefreshAt(db),
    setLastRefreshAt: async (iso) => articleOps.setLastRefreshAt(db, iso),
    removeAccountData: async (accountId) => {
      if (accountId === 'local') return
      db.transaction((tx) => {
        // Articles go with their feeds (cascade); folders are removed explicitly.
        tx.delete(feeds).where(eq(feeds.accountId, accountId)).run()
        tx.delete(folders).where(eq(folders.accountId, accountId)).run()
        deleteAccountDigests(tx, accountId)
      })
    }
  }
}
