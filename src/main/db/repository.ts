// The SQLite implementation of LibraryBackend. Every call is synchronous underneath
// (better-sqlite3), wrapped in promises so it matches the contract the renderer codes against.
import { eq } from 'drizzle-orm'
import type { LibraryBackend } from '../../shared/types'
import * as articleOps from './articles'
import { deleteAccountDigests } from './digest'
import type { Db } from './index'
import * as libraryOps from './library'
import { dropFeedsFromRules } from './ruleRows'
import * as ruleOps from './rules'
import { feeds, folders, syncEdits, syncOutbox, syncState } from './schema'

export interface LibraryRepositoryOptions {
  /**
   * Called after a reading-state change commits, with the sync accounts whose outbox it changed
   * (never empty, never inside the transaction), so their changes can be pushed soon.
   */
  onQueued?: (accountIds: string[]) => void
}

export function createLibraryRepository(
  db: Db,
  { onQueued }: LibraryRepositoryOptions = {}
): LibraryBackend {
  /** Runs a write that may queue sync changes, then reports the accounts once it has committed. */
  const queuing = <T>(write: (queued: Set<string>) => T): T => {
    const queued = new Set<string>()
    const result = write(queued)
    if (queued.size > 0 && onQueued) {
      try {
        onQueued([...queued])
      } catch (err) {
        // The change is saved and stays queued; the next sync pushes it.
        console.error('[library] onQueued failed', err)
      }
    }
    return result
  }

  return {
    loadMeta: async () => libraryOps.loadMeta(db),
    applyMetaChange: async (change) => libraryOps.applyMetaChange(db, change),
    counts: async (query) => articleOps.counts(db, query),
    page: async (query) => articleOps.page(db, query),
    get: async (id) => articleOps.getArticle(db, id),
    setRead: async (ids, read) => queuing((q) => articleOps.setRead(db, ids, read, q)),
    toggleFavourite: async (id) => queuing((q) => articleOps.toggleFavourite(db, id, q)),
    setFullContent: async (id, html) => articleOps.setFullContent(db, id, html),
    markAllRead: async (filter) => queuing((q) => articleOps.markAllRead(db, filter, q)),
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
        const gone = tx
          .select({ id: feeds.id })
          .from(feeds)
          .where(eq(feeds.accountId, accountId))
          .all()
        dropFeedsFromRules(
          tx,
          gone.map((f) => f.id)
        )
        // Articles go with their feeds (cascade); folders are removed explicitly.
        tx.delete(feeds).where(eq(feeds.accountId, accountId)).run()
        tx.delete(folders).where(eq(folders.accountId, accountId)).run()
        deleteAccountDigests(tx, accountId)
        tx.delete(syncState).where(eq(syncState.accountId, accountId)).run()
        tx.delete(syncOutbox).where(eq(syncOutbox.accountId, accountId)).run()
        tx.delete(syncEdits).where(eq(syncEdits.accountId, accountId)).run()
      })
    },
    rules: async () => ruleOps.listRules(db),
    saveRule: async (rule) => ruleOps.saveRule(db, rule),
    deleteRule: async (id) => ruleOps.deleteRule(db, id),
    previewRule: async (rule, since) => ruleOps.previewRule(db, rule, since)
  }
}
