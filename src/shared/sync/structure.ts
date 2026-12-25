// Turns a service's feed list into the library change for one sync account.
// Only items whose `accountId` equals the account are read or written.
import type { Feed, Folder, LibraryMeta, MetaChange } from '../types'
import { colorFor } from '../feedColor'
import { foldName } from '../i18n/format'
import { hostnameOf } from '../url'
import { localFeedId, localFolderId } from './ids'
import type { RemoteFeed } from './types'

/** The one folder Raven shows a feed in: the first name by locale-independent case fold; ties go to the lower raw string. */
export function firstFolderName(names: readonly string[]): string | null {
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

/**
 * The address each listed feed gets, by local id. An account holds an address once, but a service
 * may list it twice (FreshRSS allows it): a stored feed goes before a new one, then the first
 * listed. A new feed that loses is left out; a stored one keeps the address it had.
 */
function addressesOf(
  accountId: string,
  stored: Map<string, Feed>,
  remote: RemoteFeed[]
): Map<string, string> {
  const out = new Map<string, string>()
  const taken = new Set<string>()
  const settle = (id: string, url: string): void => {
    out.set(id, url)
    taken.add(url)
  }
  const added: Array<{ id: string; url: string }> = []
  let moving: Array<{ id: string; url: string; old: string }> = []
  const seen = new Set<string>()
  for (const r of remote) {
    const id = localFeedId(accountId, r.remoteId)
    if (seen.has(id)) continue
    seen.add(id)
    const old = stored.get(id)?.url
    if (old === undefined) added.push({ id, url: r.feedUrl })
    else if (old === r.feedUrl) settle(id, old)
    else moving.push({ id, url: r.feedUrl, old })
  }
  // A feed that can't move holds on to its old address, which may stop another from moving there.
  for (;;) {
    const wanted = new Set(taken)
    const stuck = moving.find((m) => {
      if (wanted.has(m.url)) return true
      wanted.add(m.url)
      return false
    })
    if (!stuck) break
    settle(stuck.id, stuck.old)
    moving = moving.filter((m) => m.id !== stuck.id)
  }
  for (const m of moving) settle(m.id, m.url)
  for (const a of added) if (!taken.has(a.url)) settle(a.id, a.url)
  return out
}

/** `folderNames` are folders to have even when no feed is in them. */
export function structureChange(
  accountId: string,
  current: LibraryMeta,
  remote: RemoteFeed[],
  now: string = new Date().toISOString(),
  folderNames: readonly string[] = []
): MetaChange {
  const ownFeeds = new Map(
    current.feeds.filter((f) => f.accountId === accountId).map((f) => [f.id, f])
  )
  const ownFolders = new Map(
    current.folders.filter((f) => f.accountId === accountId).map((f) => [f.id, f])
  )

  const addresses = addressesOf(accountId, ownFeeds, remote)
  const wantedFolders = new Map<string, Folder>()
  for (const name of folderNames) {
    const id = localFolderId(accountId, name)
    if (!wantedFolders.has(id)) wantedFolders.set(id, { id, name, accountId })
  }
  const upsertFeeds: Feed[] = []
  const seenFeeds = new Set<string>()

  for (const r of remote) {
    const id = localFeedId(accountId, r.remoteId)
    if (seenFeeds.has(id)) continue
    const url = addresses.get(id)
    if (url === undefined) continue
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
      ? { ...existing, title: r.title, url, siteUrl: r.siteUrl, folderId, accountId }
      : {
          id,
          title: r.title,
          url,
          siteUrl: r.siteUrl,
          folderId,
          color: colorFor(hostnameOf(url)),
          kind: 'article',
          status: 'ok',
          addedAt: now,
          accountId
        }
    if (r.iconUrl) next.iconUrl = r.iconUrl
    if (r.hidden) next.hidden = true
    else delete next.hidden
    const changed =
      !existing ||
      (['title', 'url', 'siteUrl', 'folderId', 'iconUrl', 'hidden'] as const).some(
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
