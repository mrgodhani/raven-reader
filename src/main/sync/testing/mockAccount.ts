// A neutral, protocol-free model of one account on a sync service, for tests. Every protocol's
// mock server (undici MockAgent interceptors) and the in-memory fake provider serve one of these,
// so the shared provider contract suite (`../providerContract.ts`) can describe "the account" in
// one vocabulary whatever the wire looks like (SPEC-service-sync, "Adding a provider").
//
// - Feeds carry folder names (a feed may sit in several), and an optional icon.
// - Entries carry a creation order (`created`) and a creation time (`createdAt`), both strictly
//   increasing, so "entries new since a cursor" is well defined whichever of the two a protocol
//   pages by.
// - `unread` and `starred` are the state sets. Every change bumps one account-wide sequence and
//   is logged, so a delta token can mean "changes since sequence N" (`changesSince`).
// - `versions` bumps per structure part (feeds, folders, icons), for ETags and `not-modified`.
//
// Mutations happen in place: a mock server must read the account live, at request time, because
// tests change it between calls. Pure TypeScript, no I/O, no clock: time comes from `start`.
import type { RemoteEntry, RemoteFeed } from '../../../shared/sync/types'

export type MockFeed = RemoteFeed

/** An entry as the service holds it: the port's fields minus inline state, plus creation order. */
export interface MockEntry extends Omit<RemoteEntry, 'state'> {
  /** The account sequence number at creation: strictly increasing, unique across the account. */
  created: number
  /** Creation time, UTC ISO with milliseconds: strictly increasing with `created`. */
  createdAt: string
}

/** One logged change. `seq` is the account sequence it was given. */
export type MockChange =
  | { seq: number; kind: 'added' | 'removed'; remoteId: string }
  | { seq: number; kind: 'read' | 'starred'; remoteId: string; value: boolean }

/** A field-level state change, as a delta token's answer carries it (current values). */
export interface MockStateDelta {
  remoteId: string
  read?: boolean
  starred?: boolean
}

/** A folder by the id a service with folders of its own gives it. */
export interface MockFolder {
  remoteId: string
  name: string
}

export interface NewFeed {
  remoteId?: string
  title?: string
  feedUrl?: string
  siteUrl?: string
  folderNames?: string[]
  iconUrl?: string
}

export interface NewEntry {
  remoteId?: string
  title?: string | null
  url?: string
  contentHtml?: string | null
  summary?: string | null
  author?: string | null
  publishedAt?: string
  enclosure?: { url: string; type: string; durationSec?: number }
  /** Defaults to true: new entries arrive unread. */
  unread?: boolean
  /** Defaults to false. */
  starred?: boolean
}

export interface MockAccountOptions {
  /** Creation time of the first entry (default 2026-11-01T00:00:00.000Z). */
  start?: Date | string
  /** Time between two entries' creation (default one minute). */
  stepMs?: number
  /** Auto-assigned ids start here (default 1000). Pass a bigint for ids above 2^53. */
  firstId?: number | bigint
}

export interface MockAccount {
  readonly feeds: ReadonlyMap<string, MockFeed>
  /** In creation order. */
  readonly entries: ReadonlyMap<string, MockEntry>
  readonly unread: ReadonlySet<string>
  readonly starred: ReadonlySet<string>
  readonly log: readonly MockChange[]
  /** The last sequence number given out (0 for a new account). A delta token can hold it. */
  readonly seq: number
  /** Bumped when that part of the structure changes; for ETags. */
  readonly versions: Readonly<{ feeds: number; folders: number; icons: number }>

  feedList(): MockFeed[]
  /** Every entry, in creation order. */
  entryList(): MockEntry[]
  hasEntry(remoteId: string): boolean
  isRead(remoteId: string): boolean
  isStarred(remoteId: string): boolean
  /** A folder outlives its last feed. False by default: then it is only a name its feeds carry. */
  keepsFolders: boolean
  /** Addresses the service can't read a feed from. */
  readonly unreadable: Set<string>
  /** Addresses that redirect, and the one the service stores for each. */
  readonly redirects: Map<string, string>
  /** Every folder there is. A folder keeps its id when it is renamed. */
  folderList(): MockFolder[]
  /** One string that changes whenever any part of the structure changes. */
  structureTag(): string
  /** A fresh, unused id (decimal string). */
  nextId(): string

  addFeed(feed?: NewFeed): MockFeed
  /** Removes the feed, its entries and their state. False when there was no such feed. */
  removeFeed(remoteId: string): boolean
  renameFeed(remoteId: string, title: string): void
  setFeedFolders(remoteId: string, folderNames: string[]): void
  /** The folder with this name, made if need be. It stays only when `keepsFolders`. */
  addFolder(name: string): MockFolder
  /** Renames a folder on every feed in it (merging into `to` if a feed already has it). */
  renameFolder(from: string, to: string): void
  /** Deletes a folder. Its feeds stay, in the other folders they are in. */
  removeFolder(name: string): void
  setIcon(remoteId: string, iconUrl: string | undefined): void

  /** Adds entries to a feed, each later than every entry before it. A number adds that many. */
  addEntries(remoteFeedId: string, entries: NewEntry[] | number): MockEntry[]
  /** Removes entries (the service forgot them). Returns the ids that existed. */
  removeEntries(remoteIds: string[]): string[]

  /** Each returns the ids the account has (changed or already so), in order; others are ignored. */
  markRead(remoteIds: string[]): string[]
  markUnread(remoteIds: string[]): string[]
  star(remoteIds: string[]): string[]
  unstar(remoteIds: string[]): string[]

  /**
   * State changes after sequence `seq`, coalesced per entry, with each touched field's current
   * value. An entry added after `seq` carries both fields. Entries since removed are left out.
   */
  changesSince(seq: number): MockStateDelta[]
}

const DEFAULT_START = '2026-11-01T00:00:00.000Z'

export function createMockAccount(options: MockAccountOptions = {}): MockAccount {
  const feeds = new Map<string, MockFeed>()
  const entries = new Map<string, MockEntry>()
  const unread = new Set<string>()
  const starred = new Set<string>()
  const log: MockChange[] = []
  const versions = { feeds: 0, folders: 0, icons: 0 }
  const folderIds = new Map<string, string>()
  let folderCount = 0
  const start = new Date(options.start ?? DEFAULT_START).getTime()
  if (!Number.isFinite(start)) throw new Error('mock account: bad start time')
  const stepMs = options.stepMs ?? 60_000
  let seq = 0
  let entryCount = 0
  let idCounter = BigInt(options.firstId ?? 1000)

  const nextId = (): string => {
    let id: string
    do {
      id = idCounter.toString()
      idCounter += 1n
    } while (feeds.has(id) || entries.has(id))
    return id
  }

  const feedOf = (remoteId: string): MockFeed => {
    const feed = feeds.get(remoteId)
    if (!feed) throw new Error(`mock account: no feed ${remoteId}`)
    return feed
  }

  const uniqueNames = (names: string[]): string[] => [...new Set(names)]

  function folderNamed(name: string): MockFolder {
    const remoteId = folderIds.get(name) ?? String(++folderCount)
    folderIds.set(name, remoteId)
    return { remoteId, name }
  }

  /** Gives every folder in use an id, before a change that could empty it. */
  function noteFolders(): void {
    for (const feed of feeds.values()) feed.folderNames.forEach(folderNamed)
  }

  function setState(
    ids: string[],
    kind: 'read' | 'starred',
    value: boolean,
    set: Set<string>,
    present: boolean
  ): string[] {
    const known: string[] = []
    for (const id of ids) {
      if (!entries.has(id)) continue
      known.push(id)
      if (set.has(id) === present) continue
      if (present) set.add(id)
      else set.delete(id)
      log.push({ seq: ++seq, kind, remoteId: id, value })
    }
    return known
  }

  const account: MockAccount = {
    feeds,
    entries,
    unread,
    starred,
    log,
    get seq() {
      return seq
    },
    versions,

    feedList: () => [...feeds.values()],
    entryList: () => [...entries.values()],
    hasEntry: (id) => entries.has(id),
    isRead: (id) => entries.has(id) && !unread.has(id),
    isStarred: (id) => starred.has(id),
    keepsFolders: false,
    unreadable: new Set(),
    redirects: new Map(),
    folderList() {
      noteFolders()
      const used = new Set([...feeds.values()].flatMap((f) => f.folderNames))
      return [...folderIds]
        .filter(([name]) => account.keepsFolders || used.has(name))
        .map(([name, remoteId]) => ({ remoteId, name }))
    },
    structureTag: () => `${versions.feeds}.${versions.folders}.${versions.icons}`,
    nextId,

    addFeed(input = {}) {
      const remoteId = input.remoteId ?? nextId()
      if (feeds.has(remoteId)) throw new Error(`mock account: feed ${remoteId} exists`)
      const slug = `feed-${feeds.size + 1}`
      const feed: MockFeed = {
        remoteId,
        title: input.title ?? `Feed ${feeds.size + 1}`,
        feedUrl: input.feedUrl ?? `https://${slug}.example.test/feed.xml`,
        siteUrl: input.siteUrl ?? `https://${slug}.example.test/`,
        folderNames: uniqueNames(input.folderNames ?? [])
      }
      if (input.iconUrl !== undefined) feed.iconUrl = input.iconUrl
      feeds.set(remoteId, feed)
      versions.feeds++
      if (feed.folderNames.length > 0) versions.folders++
      if (feed.iconUrl !== undefined) versions.icons++
      return feed
    },

    removeFeed(remoteId) {
      const feed = feeds.get(remoteId)
      if (!feed) return false
      noteFolders()
      const owned = [...entries.values()].filter((e) => e.remoteFeedId === remoteId)
      account.removeEntries(owned.map((e) => e.remoteId))
      feeds.delete(remoteId)
      versions.feeds++
      if (feed.folderNames.length > 0) versions.folders++
      if (feed.iconUrl !== undefined) versions.icons++
      return true
    },

    renameFeed(remoteId, title) {
      feedOf(remoteId).title = title
      versions.feeds++
    },

    setFeedFolders(remoteId, folderNames) {
      noteFolders()
      feedOf(remoteId).folderNames = uniqueNames(folderNames)
      versions.folders++
    },

    addFolder(name) {
      versions.folders++
      return folderNamed(name)
    },

    removeFolder(name) {
      for (const feed of feeds.values())
        feed.folderNames = feed.folderNames.filter((n) => n !== name)
      folderIds.delete(name)
      versions.folders++
    },

    renameFolder(from, to) {
      noteFolders()
      const id = folderIds.get(from)
      let changed = id !== undefined && account.keepsFolders
      if (id !== undefined && from !== to) {
        folderIds.delete(from)
        if (!folderIds.has(to)) folderIds.set(to, id)
      }
      for (const feed of feeds.values()) {
        if (!feed.folderNames.includes(from)) continue
        feed.folderNames = uniqueNames(feed.folderNames.map((n) => (n === from ? to : n)))
        changed = true
      }
      if (changed) versions.folders++
    },

    setIcon(remoteId, iconUrl) {
      const feed = feedOf(remoteId)
      if (iconUrl === undefined) delete feed.iconUrl
      else feed.iconUrl = iconUrl
      versions.icons++
    },

    addEntries(remoteFeedId, input) {
      const feed = feedOf(remoteFeedId)
      const list: NewEntry[] =
        typeof input === 'number' ? Array.from({ length: input }, () => ({})) : input
      const added: MockEntry[] = []
      for (const item of list) {
        const remoteId = item.remoteId ?? nextId()
        if (entries.has(remoteId)) throw new Error(`mock account: entry ${remoteId} exists`)
        const createdMs = start + entryCount * stepMs
        entryCount++
        const n = entryCount
        const entry: MockEntry = {
          remoteId,
          remoteFeedId,
          title: item.title === undefined ? `${feed.title}: entry ${n}` : item.title,
          url: item.url ?? `${feed.siteUrl.replace(/\/+$/, '')}/entries/${n}`,
          contentHtml: item.contentHtml === undefined ? `<p>Entry ${n}.</p>` : item.contentHtml,
          summary: item.summary === undefined ? `Entry ${n}.` : item.summary,
          author: item.author === undefined ? null : item.author,
          publishedAt: item.publishedAt ?? new Date(createdMs).toISOString(),
          created: ++seq,
          createdAt: new Date(createdMs).toISOString()
        }
        if (item.enclosure) entry.enclosure = { ...item.enclosure }
        entries.set(remoteId, entry)
        log.push({ seq: entry.created, kind: 'added', remoteId })
        if (item.unread ?? true) unread.add(remoteId)
        if (item.starred ?? false) starred.add(remoteId)
        added.push(entry)
      }
      return added
    },

    removeEntries(remoteIds) {
      const removed: string[] = []
      for (const id of remoteIds) {
        if (!entries.delete(id)) continue
        unread.delete(id)
        starred.delete(id)
        log.push({ seq: ++seq, kind: 'removed', remoteId: id })
        removed.push(id)
      }
      return removed
    },

    markRead: (ids) => setState(ids, 'read', true, unread, false),
    markUnread: (ids) => setState(ids, 'read', false, unread, true),
    star: (ids) => setState(ids, 'starred', true, starred, true),
    unstar: (ids) => setState(ids, 'starred', false, starred, false),

    changesSince(since) {
      const touched = new Map<string, { read: boolean; starred: boolean }>()
      for (const change of log) {
        if (change.seq <= since) continue
        const t = touched.get(change.remoteId) ?? { read: false, starred: false }
        if (change.kind === 'added') {
          t.read = true
          t.starred = true
        } else if (change.kind === 'read') t.read = true
        else if (change.kind === 'starred') t.starred = true
        touched.set(change.remoteId, t)
      }
      const out: MockStateDelta[] = []
      for (const [remoteId, t] of touched) {
        if (!entries.has(remoteId)) continue
        const delta: MockStateDelta = { remoteId }
        if (t.read) delta.read = !unread.has(remoteId)
        if (t.starred) delta.starred = starred.has(remoteId)
        out.push(delta)
      }
      return out
    }
  }
  return account
}

export interface SeedOptions extends MockAccountOptions {
  feeds: number
  entriesPerFeed: number
  seed: number
  /** Feed and entry ids above 2^53, as decimal strings. */
  bigIds?: boolean
  /** Some feed and entry ids that aren't numbers and contain ':' (Google Reader style). */
  opaqueIds?: boolean
  /** Feeds in several folders (default true); false keeps each feed in at most one. */
  multiFolder?: boolean
}

/** 2^53 + 1: the first integer a double can't hold. */
export const ABOVE_SAFE_INTEGER = 2n ** 53n + 1n

const FOLDERS = ['Tech', 'News', 'Podcasts: weekly', 'Ελληνικά', '日本語']

/** A small, seeded PRNG (mulberry32), so a seed always gives the same account. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Fills `account` with a deterministic library: feeds with zero, one or two folders, some with
 * icons, every third a podcast with enclosures; entries in interleaved creation order across
 * feeds, some read, some starred, some with a null title or an author. Returns the account.
 */
export function populateMockAccount(account: MockAccount, options: SeedOptions): MockAccount {
  const random = prng(options.seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]
  const multiFolder = options.multiFolder ?? true
  let opaqueCounter = 0
  const id = (kind: 'feed' | 'item'): string | undefined => {
    if (options.opaqueIds && random() < 0.4) {
      opaqueCounter++
      const hex = Math.floor(random() * 0xffffff)
        .toString(16)
        .padStart(6, '0')
      return kind === 'feed'
        ? `feed/https://opaque-${opaqueCounter}.example.test/feed:${hex}`
        : `tag:raven.test,2026:reader/item/${hex}${opaqueCounter.toString(16)}`
    }
    return undefined // the account's own counter (big when the account was made with bigIds)
  }

  const feedIds: string[] = []
  for (let i = 0; i < options.feeds; i++) {
    const shape = i % 4
    let folderNames: string[] = []
    if (shape === 1 || shape === 3) folderNames = [pick(FOLDERS)]
    else if (shape === 2) {
      const first = pick(FOLDERS)
      const second = FOLDERS[(FOLDERS.indexOf(first) + 1) % FOLDERS.length]
      folderNames = multiFolder ? [first, second] : [first]
    }
    const n = feedIds.length + 1
    const feed = account.addFeed({
      remoteId: id('feed'),
      title: `Seeded feed ${n}`,
      feedUrl: `https://seed-${n}.example.test/feed.xml`,
      siteUrl: `https://seed-${n}.example.test/`,
      folderNames,
      iconUrl: random() < 0.5 ? `https://seed-${n}.example.test/favicon.png` : undefined
    })
    feedIds.push(feed.remoteId)
  }

  // Round-robin, so creation order interleaves feeds (as a real account's does).
  for (let k = 0; k < options.entriesPerFeed; k++) {
    feedIds.forEach((feedId, f) => {
      const podcast = f % 3 === 2
      const n = k + 1
      const entry: NewEntry = {
        remoteId: id('item'),
        title: random() < 0.1 ? null : `Seeded entry ${n} of feed ${f + 1}`,
        contentHtml: `<p>Seeded entry ${n} of feed ${f + 1}.</p>`,
        summary: `Seeded entry ${n}.`,
        author: random() < 0.3 ? `Author ${Math.floor(random() * 5) + 1}` : null,
        unread: random() < 0.6,
        starred: random() < 0.15
      }
      if (podcast) {
        entry.enclosure = {
          url: `https://seed-${f + 1}.example.test/audio/${n}.mp3`,
          type: 'audio/mpeg',
          durationSec: 60 + Math.floor(random() * 3600)
        }
      }
      account.addEntries(feedId, [entry])
    })
  }
  return account
}

/** A new account filled by `populateMockAccount`. */
export function seedMockAccount(options: SeedOptions): MockAccount {
  const account = createMockAccount({
    start: options.start,
    stepMs: options.stepMs,
    firstId: options.firstId ?? (options.bigIds ? ABOVE_SAFE_INTEGER : undefined)
  })
  return populateMockAccount(account, options)
}
