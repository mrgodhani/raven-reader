import type { Feed, Folder, LibraryMeta, MetaChange } from '@shared/types'

/** Stable text for comparing two records, whatever order their keys were written in. */
function fingerprint(value: object): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v
  )
}

function diffById<T extends { id: string }>(
  before: T[],
  after: T[]
): { upserts: T[]; deletes: string[] } {
  const old = new Map(before.map((item) => [item.id, fingerprint(item)]))
  const upserts = after.filter((item) => old.get(item.id) !== fingerprint(item))
  const kept = new Set(after.map((item) => item.id))
  return { upserts, deletes: before.filter((item) => !kept.has(item.id)).map((i) => i.id) }
}

/** What to tell the backend so it matches `after`: one change for any number of edits. */
export function diffMeta(before: LibraryMeta, after: LibraryMeta): MetaChange {
  const folders = diffById<Folder>(before.folders, after.folders)
  const feeds = diffById<Feed>(before.feeds, after.feeds)
  return {
    upsertFolders: folders.upserts,
    deleteFolderIds: folders.deletes,
    upsertFeeds: feeds.upserts,
    deleteFeedIds: feeds.deletes
  }
}

export function isEmptyChange(change: MetaChange): boolean {
  return (
    !change.upsertFolders.length &&
    !change.deleteFolderIds.length &&
    !change.upsertFeeds.length &&
    !change.deleteFeedIds.length
  )
}
