// Pure operations over the reader's folders and feeds. Stores wrap these; tests drive them directly.
// Articles aren't here: they live in the library backend and are read a page at a time.
import type { Feed, LibraryMeta, MediaKind } from '@shared/types'
import { foldName } from '@shared/i18n/format'
import type { MessageKey } from '@shared/i18n/translate'
import { canonicalFeedKey, hostnameOf, isSafeExternalUrl, normalizeFeedUrl } from '@shared/url'

export type LibraryResult<E extends string> =
  { ok: true; state: LibraryMeta; id: string } | { ok: false; error: E }

const FEED_COLORS = [
  '#B4462E',
  '#2F5D8A',
  '#7A6A3A',
  '#3F6E4E',
  '#4A4F7A',
  '#8A3A6A',
  '#2E7D7A',
  '#9A5B2C'
]

export function feedMap(lib: LibraryMeta): Map<string, Feed> {
  return new Map(lib.feeds.map((f) => [f.id, f]))
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

// Duplicates are judged inside one account: Local and a sync account may share a folder name
// or follow the same feed. Additions go to Local; edits stay in the item's own account.
const inAccount =
  (accountId: string) =>
  (item: { accountId?: string }): boolean =>
    (item.accountId ?? 'local') === accountId

function nameTaken(lib: LibraryMeta, name: string, exceptId?: string): boolean {
  const key = foldName(name)
  const account = lib.folders.find((f) => f.id === exceptId)?.accountId ?? 'local'
  return lib.folders
    .filter(inAccount(account))
    .some((f) => f.id !== exceptId && foldName(f.name) === key)
}

export function addFolder(lib: LibraryMeta, rawName: string): LibraryResult<'empty' | 'duplicate'> {
  const name = rawName.trim()
  if (!name) return { ok: false, error: 'empty' }
  if (nameTaken(lib, name)) return { ok: false, error: 'duplicate' }
  const id = newId('folder')
  return { ok: true, id, state: { ...lib, folders: [...lib.folders, { id, name }] } }
}

export function renameFolder(
  lib: LibraryMeta,
  id: string,
  rawName: string
): LibraryResult<'empty' | 'duplicate'> {
  const name = rawName.trim()
  if (!name) return { ok: false, error: 'empty' }
  if (nameTaken(lib, name, id)) return { ok: false, error: 'duplicate' }
  return {
    ok: true,
    id,
    state: { ...lib, folders: lib.folders.map((f) => (f.id === id ? { ...f, name } : f)) }
  }
}

export function deleteFolder(lib: LibraryMeta, id: string): LibraryMeta {
  return {
    ...lib,
    folders: lib.folders.filter((f) => f.id !== id),
    feeds: lib.feeds.map((f) => (f.folderId === id ? { ...f, folderId: null } : f))
  }
}

function urlTaken(lib: LibraryMeta, url: string, exceptId?: string): boolean {
  const account = lib.feeds.find((f) => f.id === exceptId)?.accountId ?? 'local'
  // The same feed over http or https, with or without www or a trailing slash, is one feed.
  const key = canonicalFeedKey(url)
  return lib.feeds
    .filter(inAccount(account))
    .some((f) => f.id !== exceptId && (f.url === url || canonicalFeedKey(f.url) === key))
}

/** The catalog key of the sentence shown when a folder name is refused. */
export const folderNameProblem = (error: 'empty' | 'duplicate'): MessageKey =>
  error === 'empty' ? 'dialogs.folder.emptyName' : 'dialogs.folder.duplicateName'

/** The tile colour a feed gets when it has no favicon; stable per host. */
export function colorFor(seed: string): string {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FEED_COLORS[h % FEED_COLORS.length]
}

export function addFeed(
  lib: LibraryMeta,
  input: {
    url: string
    folderId: string | null
    title?: string
    iconUrl?: string
    siteUrl?: string
    kind?: MediaKind
  }
): LibraryResult<'invalid-url' | 'duplicate'> {
  const url = normalizeFeedUrl(input.url)
  if (!url) return { ok: false, error: 'invalid-url' }
  if (urlTaken(lib, url)) return { ok: false, error: 'duplicate' }
  const host = hostnameOf(url)
  const id = newId('feed')
  const feed: Feed = {
    id,
    title: input.title?.trim() || host,
    url,
    siteUrl:
      input.siteUrl && isSafeExternalUrl(input.siteUrl) ? input.siteUrl : new URL(url).origin,
    folderId: input.folderId,
    color: colorFor(host),
    kind: input.kind ?? (/(^|\.)youtube\.com$/.test(host) ? 'video' : 'article'),
    status: 'ok',
    addedAt: new Date().toISOString(),
    ...(input.iconUrl && isSafeExternalUrl(input.iconUrl) ? { iconUrl: input.iconUrl } : {})
  }
  return { ok: true, id, state: { ...lib, feeds: [...lib.feeds, feed] } }
}

export function updateFeed(
  lib: LibraryMeta,
  id: string,
  patch: { title?: string; url?: string; folderId?: string | null }
): LibraryResult<'empty' | 'invalid-url' | 'duplicate'> {
  const current = lib.feeds.find((f) => f.id === id)
  if (!current) return { ok: false, error: 'empty' }
  const next: Feed = { ...current }
  if (patch.title !== undefined) {
    const title = patch.title.trim()
    if (!title) return { ok: false, error: 'empty' }
    next.title = title
  }
  if (patch.url !== undefined) {
    const url = normalizeFeedUrl(patch.url)
    if (!url) return { ok: false, error: 'invalid-url' }
    if (urlTaken(lib, url, id)) return { ok: false, error: 'duplicate' }
    next.url = url
  }
  if (patch.folderId !== undefined) next.folderId = patch.folderId
  return { ok: true, id, state: { ...lib, feeds: lib.feeds.map((f) => (f.id === id ? next : f)) } }
}

export function moveFeeds(lib: LibraryMeta, ids: string[], folderId: string | null): LibraryMeta {
  const set = new Set(ids)
  return { ...lib, feeds: lib.feeds.map((f) => (set.has(f.id) ? { ...f, folderId } : f)) }
}

export function deleteFeeds(lib: LibraryMeta, ids: string[]): LibraryMeta {
  const set = new Set(ids)
  return { ...lib, feeds: lib.feeds.filter((f) => !set.has(f.id)) }
}
