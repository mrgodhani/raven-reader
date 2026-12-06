// Turns a service's feed list into the library change for one sync account.
// Only items whose `accountId` equals the account are read or written.
import type { Feed, Folder, LibraryMeta, MetaChange } from '../types'
import { colorFor } from '../feedColor'
import { foldName } from '../i18n/format'
import { hostnameOf } from '../url'
import { localFeedId, localFolderId } from './ids'
import type { RemoteFeed } from './types'

/** The first folder name by locale-independent case fold; ties go to the lower raw string. */
function firstFolderName(names: string[]): string | null {
  let best: string | null = null
  for (const n of names) {
    if (best === null) {
      best = n
      continue
    }
    const a = foldName(n)
    const b = foldName(best)
    if (a < b || (a === b && n < best)) best = n
  }
  return best
}

export function structureChange(
  accountId: string,
  current: LibraryMeta,
  remote: RemoteFeed[],
  now: string = new Date().toISOString()
): MetaChange {
  const ownFeeds = new Map(
    current.feeds.filter((f) => f.accountId === accountId).map((f) => [f.id, f])
  )
  const ownFolders = new Map(
    current.folders.filter((f) => f.accountId === accountId).map((f) => [f.id, f])
  )

  const wantedFolders = new Map<string, Folder>()
  const upsertFeeds: Feed[] = []
  const seenFeeds = new Set<string>()

  for (const r of remote) {
    const id = localFeedId(accountId, r.remoteId)
    if (seenFeeds.has(id)) continue
    seenFeeds.add(id)
    const name = firstFolderName(r.folderNames)
    let folderId: string | null = null
    if (name !== null) {
      folderId = localFolderId(accountId, name)
      if (!wantedFolders.has(folderId))
        wantedFolders.set(folderId, { id: folderId, name, accountId })
    }
    const existing = ownFeeds.get(id)
    const next: Feed = existing
      ? { ...existing, title: r.title, url: r.feedUrl, siteUrl: r.siteUrl, folderId, accountId }
      : {
          id,
          title: r.title,
          url: r.feedUrl,
          siteUrl: r.siteUrl,
          folderId,
          color: colorFor(hostnameOf(r.feedUrl)),
          kind: 'article',
          status: 'ok',
          addedAt: now,
          accountId
        }
    if (r.iconUrl) next.iconUrl = r.iconUrl
    const changed =
      !existing ||
      (['title', 'url', 'siteUrl', 'folderId', 'iconUrl'] as const).some(
        (k) => existing[k] !== next[k]
      )
    if (changed) upsertFeeds.push(next)
  }

  const upsertFolders = [...wantedFolders.values()].filter((f) => {
    const old = ownFolders.get(f.id)
    return !old || old.name !== f.name
  })

  return {
    upsertFolders,
    deleteFolderIds: [...ownFolders.keys()].filter((id) => !wantedFolders.has(id)),
    upsertFeeds,
    deleteFeedIds: [...ownFeeds.keys()].filter((id) => !seenFeeds.has(id))
  }
}
