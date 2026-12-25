// Three in-memory sync services with the quirks real ones have (SPEC-sync-manage-feeds, "What the
// services do"), and an adapter for each that turns one RemoteEdit into its requests. Test-only.
// The services know nothing of Raven; they note what must never happen to them.
import type { SyncService } from '../../../types'
import {
  listedFolder,
  type ListedFeed,
  type RemoteEdit,
  type RemoteEditResult,
  type RemoteFolder,
  type ServiceList
} from '../types'

interface Answer {
  status: number
}

/** Where a service stores a feed: a `moved` address redirects. */
export const storedAddress = (url: string): string =>
  url.startsWith('moved') ? `${url}/new-home` : url
/** An address no service can read a feed from. */
export const isBroken = (url: string): boolean => url.startsWith('broken')

const succeeded = ({ status }: Answer): boolean => status < 300

export abstract class SimulatedService {
  abstract readonly id: SyncService
  /** What must never happen, in the order it did. */
  readonly violations: string[] = []
  /** The address of every feed that was unsubscribed. */
  readonly unsubscribed: string[] = []
  private readonly deletedNames = new Set<string>()

  abstract list(): ServiceList

  /** The reader asked for a folder with this name, so it may exist (again). */
  allowFolder(name: string): void {
    this.deletedNames.delete(name)
  }

  /** Names it may refuse although Raven could offer them, because its list doesn't show them all. */
  unofferedNames(): string[] {
    return []
  }

  /** Something wrong that its list doesn't show, or null. */
  hiddenDamage(): string | null {
    return null
  }

  protected folderAppeared(name: string): void {
    if (this.deletedNames.has(name)) this.violations.push(`deleted folder came back: ${name}`)
  }

  protected folderDeleted(name: string): void {
    this.deletedNames.add(name)
  }
}

interface Tagging {
  id: number
  name: string
}

interface TaggedFeed {
  remoteId: string
  url: string
  title: string
  links: Tagging[]
}

/** Folders are tags: a feed has any number of them, and one exists only while a feed has it. */
export class SimulatedFeedbin extends SimulatedService {
  readonly id = 'feedbin'
  private readonly feeds = new Map<string, TaggedFeed>()
  /** A feed keeps its id for good, also when it is unsubscribed and followed again. */
  private readonly feedIds = new Map<string, string>()
  private nextTagging = 1

  constructor() {
    super()
    this.addFeed('feed-0', ['A'])
    this.addFeed('feed-1', ['A', 'B'])
    this.addFeed('feed-2', [])
    this.addFeed('feed-3', ['B'])
  }

  private addFeed(url: string, tags: string[]): void {
    const links = tags.map((name) => ({ id: this.nextTagging++, name }))
    const remoteId = this.feedId(url)
    this.feeds.set(remoteId, { remoteId, url, title: url, links })
  }

  private feedId(url: string): string {
    const known = this.feedIds.get(url) ?? `feed#${this.feedIds.size + 1}`
    this.feedIds.set(url, known)
    return known
  }

  private tagNames(): Set<string> {
    return new Set([...this.feeds.values()].flatMap((f) => f.links.map((t) => t.name)))
  }

  list(): ServiceList {
    return {
      feeds: [...this.feeds.values()].map(({ remoteId, url, title, links }) =>
        listedFeed(
          { remoteId, url, title },
          links.map((t) => t.name)
        )
      ),
      folders: [...this.tagNames()].map((name) => ({ ref: listedFolder(name), name }))
    }
  }

  links(): Map<string, Tagging[]> {
    return new Map([...this.feeds].map(([id, f]) => [id, f.links.map((t) => ({ ...t }))]))
  }

  subscribe(url: string): Answer & { remoteId?: string } {
    if (isBroken(url)) return { status: 404 }
    const address = storedAddress(url)
    const remoteId = this.feedId(address)
    if (this.feeds.has(remoteId)) return { status: 302, remoteId }
    this.addFeed(address, [])
    return { status: 201, remoteId }
  }

  unsubscribe(remoteId: string): Answer {
    const feed = this.feeds.get(remoteId)
    if (!feed) return { status: 404 }
    this.feeds.delete(remoteId)
    this.unsubscribed.push(feed.url)
    return { status: 204 }
  }

  renameFeed(remoteId: string, title: string): Answer {
    const feed = this.feeds.get(remoteId)
    if (!feed) return { status: 404 }
    feed.title = title
    return { status: 200 }
  }

  tag(remoteId: string, name: string): Answer & { taggingId?: number } {
    const feed = this.feeds.get(remoteId)
    if (!feed) return { status: 403 }
    const existing = feed.links.find((t) => t.name === name)
    if (existing) return { status: 302, taggingId: existing.id }
    if (!this.tagNames().has(name)) this.folderAppeared(name)
    const tagging = { id: this.nextTagging++, name }
    feed.links.push(tagging)
    return { status: 201, taggingId: tagging.id }
  }

  /** A tagging that is already gone answers 403, which has nothing to do with signing in. */
  untag(remoteId: string, taggingId: number): Answer {
    const feed = this.feeds.get(remoteId)
    if (!feed?.links.some((t) => t.id === taggingId)) return { status: 403 }
    feed.links = feed.links.filter((t) => t.id !== taggingId)
    return { status: 204 }
  }

  /** Merges into a folder that has the name already, and says 200 even when it did nothing. */
  renameFolder(from: string, to: string): Answer {
    const names = this.tagNames()
    if (from === to || !names.has(from)) return { status: 200 }
    if (!names.has(to)) this.folderAppeared(to)
    for (const feed of this.feeds.values()) {
      if (!feed.links.some((t) => t.name === from)) continue
      feed.links = feed.links
        .filter((t) => t.name !== to)
        .map((t) => (t.name === from ? { ...t, name: to } : t))
    }
    return { status: 200 }
  }

  deleteFolder(name: string): Answer {
    for (const feed of this.feeds.values()) {
      feed.links = feed.links.filter((t) => t.name !== name)
    }
    this.folderDeleted(name)
    return { status: 200 }
  }
}

interface FiledFeed {
  remoteId: string
  url: string
  title: string
  folderId: number
}

/** Each feed is in exactly one category, and deleting a category deletes its feeds. */
export class SimulatedMiniflux extends SimulatedService {
  readonly id = 'miniflux'
  private readonly folders = new Map([
    [1, 'A'],
    [2, 'B'],
    [3, 'C']
  ])
  private readonly feeds = new Map<string, FiledFeed>()
  private nextId = 100

  constructor() {
    super()
    this.addFeed('feed-0', 1)
    this.addFeed('feed-1', 1)
    this.addFeed('feed-2', 2)
    this.addFeed('feed-3', 2)
  }

  private addFeed(url: string, folderId: number): string {
    const remoteId = String(this.nextId++)
    this.feeds.set(remoteId, { remoteId, url, title: url, folderId })
    return remoteId
  }

  list(): ServiceList {
    return {
      feeds: [...this.feeds.values()].map((f) => listedFeed(f, [String(f.folderId)])),
      folders: [...this.folders].map(([id, name]) => ({ ref: listedFolder(String(id)), name }))
    }
  }

  /** 400 for a feed it has, but 500 when that is only found out after a redirect. */
  subscribe(url: string, folderId: string): Answer & { remoteId?: string } {
    if (!this.folders.has(Number(folderId))) return { status: 400 }
    if (isBroken(url)) return { status: 500 }
    const address = storedAddress(url)
    if ([...this.feeds.values()].some((f) => f.url === address)) {
      return { status: address === url ? 400 : 500 }
    }
    return { status: 201, remoteId: this.addFeed(address, Number(folderId)) }
  }

  unsubscribe(remoteId: string): Answer {
    const feed = this.feeds.get(remoteId)
    if (!feed) return { status: 404 }
    this.feeds.delete(remoteId)
    this.unsubscribed.push(feed.url)
    return { status: 204 }
  }

  editFeed(remoteId: string, change: { title?: string; folderId?: string }): Answer {
    const feed = this.feeds.get(remoteId)
    if (!feed) return { status: 404 }
    if (change.folderId !== undefined) {
      if (!this.folders.has(Number(change.folderId))) return { status: 400 }
      feed.folderId = Number(change.folderId)
    }
    if (change.title !== undefined) feed.title = change.title
    return { status: 201 }
  }

  feedsIn(folderId: string): Answer & { remoteIds: string[] } {
    if (!this.folders.has(Number(folderId))) return { status: 404, remoteIds: [] }
    const inside = [...this.feeds.values()].filter((f) => f.folderId === Number(folderId))
    return { status: 200, remoteIds: inside.map((f) => f.remoteId) }
  }

  createFolder(name: string): Answer & { remoteId?: string } {
    if ([...this.folders.values()].includes(name)) return { status: 400 }
    this.folderAppeared(name)
    const id = this.nextId++
    this.folders.set(id, name)
    return { status: 201, remoteId: String(id) }
  }

  renameFolder(folderId: string, name: string): Answer {
    const id = Number(folderId)
    if (!this.folders.has(id)) return { status: 404 }
    if ([...this.folders].some(([other, used]) => used === name && other !== id)) {
      return { status: 400 }
    }
    if (this.folders.get(id) !== name) this.folderAppeared(name)
    this.folders.set(id, name)
    return { status: 201 }
  }

  deleteFolder(folderId: string): Answer {
    const name = this.folders.get(Number(folderId))
    if (name === undefined) return { status: 404 }
    const { remoteIds } = this.feedsIn(folderId)
    if (remoteIds.length > 0) this.violations.push(`folder deleted while it holds a feed: ${name}`)
    for (const id of remoteIds) this.feeds.delete(id)
    this.folders.delete(Number(folderId))
    this.folderDeleted(name)
    return { status: 204 }
  }
}

/**
 * - `current`: 1.31.1, which refuses a name that is taken.
 * - `old`: says OK to such a rename and does nothing, and finds the default folder only by the
 *   name stored for it, not by the one it shows.
 * - `old-translated`: says OK too, and stores another name for the default folder from the start.
 */
export type FreshRssVersion = 'current' | 'old' | 'old-translated'

export const DEFAULT_FOLDER = 'Uncategorized'
const TRANSLATED_DEFAULT = 'Sans catégorie'
const DEFAULT_ID = 1

/** Each feed is in one folder. The list shows only folders with feeds in them, and known by name. */
export class SimulatedFreshRss extends SimulatedService {
  readonly id = 'freshrss'
  /** The names as stored. The default folder's is never shown. */
  private readonly folders: Map<number, string>
  private readonly feeds = new Map<string, FiledFeed>()
  private nextId = 100

  constructor(private readonly version: FreshRssVersion = 'current') {
    super()
    this.folders = new Map([
      [DEFAULT_ID, version === 'old-translated' ? TRANSLATED_DEFAULT : DEFAULT_FOLDER],
      [2, 'A'],
      [3, 'B'],
      [4, 'Empty']
    ])
    this.addFeed('feed-0', 2)
    this.addFeed('feed-1', 2)
    this.addFeed('feed-2', 3)
    this.addFeed('feed-3', DEFAULT_ID)
  }

  private addFeed(url: string, folderId: number): string {
    const remoteId = `feed/${this.nextId++}`
    this.feeds.set(remoteId, { remoteId, url, title: url, folderId })
    return remoteId
  }

  private shownName(folderId: number): string {
    return folderId === DEFAULT_ID ? DEFAULT_FOLDER : (this.folders.get(folderId) ?? '')
  }

  private find(name: string): number | null {
    if (name === DEFAULT_FOLDER && this.version !== 'old') return DEFAULT_ID
    return [...this.folders].find(([, stored]) => stored === name)?.[0] ?? null
  }

  list(): ServiceList {
    const feeds = [...this.feeds.values()].map((f) => listedFeed(f, [this.shownName(f.folderId)]))
    const names = new Set([...this.feeds.values()].map((f) => this.shownName(f.folderId)))
    return { feeds, folders: [...names].map((name) => ({ ref: listedFolder(name), name })) }
  }

  /** Every folder, the empty ones too. */
  tagList(): Answer & { names: string[] } {
    return { status: 200, names: [...this.folders.keys()].map((id) => this.shownName(id)) }
  }

  override unofferedNames(): string[] {
    return this.tagList().names
  }

  override hiddenDamage(): string | null {
    const stored = this.folders.get(DEFAULT_ID)
    if (stored === DEFAULT_FOLDER || stored === TRANSLATED_DEFAULT) return null
    return `the default folder is left with the hidden name ${stored}`
  }

  /** Says 200 whatever happened; a feed it didn't add has a message in place of an id. */
  subscribe(url: string): Answer & { remoteId?: string } {
    const unchecked = url.includes('json')
    if (isBroken(url) && !unchecked) return { status: 200 }
    const address = unchecked ? url : storedAddress(url)
    if ([...this.feeds.values()].some((f) => f.url === address)) return { status: 200 }
    return { status: 200, remoteId: this.addFeed(address, DEFAULT_ID) }
  }

  unsubscribe(remoteId: string): Answer {
    const feed = this.feeds.get(remoteId)
    if (!feed) return { status: 400 }
    this.feeds.delete(remoteId)
    this.unsubscribed.push(feed.url)
    return { status: 200 }
  }

  /** A folder that doesn't exist is made. `null` is the default one. */
  editFeed(remoteId: string, change: { title?: string; folder?: string | null }): Answer {
    const feed = this.feeds.get(remoteId)
    if (!feed) return { status: 400 }
    if (change.folder !== undefined) feed.folderId = this.fileUnder(change.folder)
    if (change.title !== undefined) feed.title = change.title
    return { status: 200 }
  }

  private fileUnder(name: string | null): number {
    if (name === null || name === DEFAULT_FOLDER) return DEFAULT_ID
    const found = this.find(name)
    if (found === null) {
      this.folderAppeared(name)
      const id = this.nextId++
      this.folders.set(id, name)
      return id
    }
    if (this.shownName(found) !== name) {
      this.violations.push(`feed misfiled by a hidden folder name: ${name}`)
    }
    return found
  }

  renameFolder(from: string, to: string): Answer {
    const id = this.find(from)
    if (id === null) return { status: 400 }
    if (from === to) return { status: 200 }
    if ([...this.folders].some(([other, stored]) => stored === to && other !== id)) {
      return { status: this.version === 'current' ? 400 : 200 }
    }
    if (id !== DEFAULT_ID) this.folderAppeared(to)
    this.folders.set(id, to)
    return { status: 200 }
  }

  /** The feeds go to the default folder, which itself stays, whatever the answer says. */
  deleteFolder(name: string): Answer {
    const id = this.find(name)
    if (id === null) return { status: 400 }
    if (id === DEFAULT_ID) return { status: 200 }
    for (const feed of this.feeds.values()) if (feed.folderId === id) feed.folderId = DEFAULT_ID
    this.folders.delete(id)
    this.folderDeleted(name)
    return { status: 200 }
  }
}

function listedFeed(
  { remoteId, url, title }: { remoteId: string; url: string; title: string },
  folders: string[]
): ListedFeed {
  return { remoteId, title, url, siteUrl: '', folders: folders.map(listedFolder) }
}

export type RequestName =
  | 'list'
  | 'read links'
  | 'read tag list'
  | 'read folder'
  | 'subscribe'
  | 'unsubscribe'
  | 'edit feed'
  | 'tag'
  | 'untag'
  | 'create folder'
  | 'rename folder'
  | 'delete folder'

export interface Request {
  name: RequestName
  /** The address or folder name it is about, where that decides how the service behaves. */
  about?: string
}

/**
 * Carries one request to the service and its answer back. It throws `LostAnswer` or `Unavailable`
 * instead, or whatever the runner uses to stop Raven, which an adapter lets through.
 */
export type Send = <T extends Answer>(request: Request, run: () => T) => T

/** The request went out and no answer came: it may have been done. */
export class LostAnswer extends Error {
  constructor() {
    super('the answer was lost')
  }
}

export type StopCause = 'rate-limit' | 'offline' | 'server-error'

/** The service can't take changes now. `partly`: an earlier request of the same edit was done. */
export class Unavailable extends Error {
  constructor(
    readonly why: StopCause,
    readonly partly = false
  ) {
    super(`the service is unavailable: ${why}`)
  }
}

export interface ServiceAdapter {
  /** Once per sending step, before its first edit: reads the ids the edits need. */
  prepare(send: Send): void
  /**
   * Finishes a check that an earlier step was stopped in (rule 29). Called first in every step and
   * before each edit. What it has to remember outlives a restart, as Raven will store it.
   */
  finishCheck(send: Send): void
  edit(edit: RemoteEdit, send: Send): RemoteEditResult
}

/** The requests of one edit, remembering whether any of them changed the service. */
class Attempt {
  changed = false

  constructor(private readonly send: Send) {}

  read<T extends Answer>(name: RequestName, run: () => T): T {
    return this.carry({ name }, run)
  }

  write<T extends Answer>(request: Request, run: () => T): T {
    const answer = this.carry(request, run)
    // A 302 says it is there already, perhaps from a try whose answer was lost.
    if (succeeded(answer) || answer.status === 302) this.changed = true
    return answer
  }

  refused(code: Extract<RemoteEditResult, { kind: 'refused' }>['code']): RemoteEditResult {
    return { kind: 'refused', code, ...(this.changed && { partly: true }) }
  }

  private carry<T extends Answer>(request: Request, run: () => T): T {
    try {
      return this.send(request, run)
    } catch (error) {
      if (error instanceof Unavailable) throw new Unavailable(error.why, this.changed)
      throw error
    }
  }
}

const DONE: RemoteEditResult = { kind: 'done' }
const GONE: RemoteEditResult = { kind: 'gone' }

/** What a service that knows folders by name calls this one. */
const nameOf = (folder: RemoteFolder): string => folder.remote ?? folder.name

/** Miniflux knows folders by id, so an edit that names one without it can't be sent. */
function idOf(folder: RemoteFolder | null | undefined): string {
  if (folder?.remote === undefined) throw new Error('a folder was sent to Miniflux without its id')
  return folder.remote
}

class FeedbinAdapter implements ServiceAdapter {
  private links = new Map<string, Tagging[]>()

  constructor(private readonly service: SimulatedFeedbin) {}

  prepare(send: Send): void {
    const read = send({ name: 'read links' }, () => ({
      status: 200,
      links: this.service.links()
    }))
    this.links = read.links
  }

  finishCheck(): void {
    // Only FreshRSS has something to check.
  }

  edit(edit: RemoteEdit, send: Send): RemoteEditResult {
    const attempt = new Attempt(send)
    switch (edit.kind) {
      case 'subscribe': {
        const { remoteId } = attempt.write({ name: 'subscribe', about: edit.url }, () =>
          this.service.subscribe(edit.url)
        )
        if (remoteId === undefined) return attempt.refused('sync-feed-refused')
        const placed = this.editFeed({ ...edit, remoteId, leaves: [] }, attempt)
        return placed.kind === 'done' ? { kind: 'done', remoteId } : placed
      }
      case 'unsubscribe':
        attempt.write({ name: 'unsubscribe' }, () => this.service.unsubscribe(edit.remoteId))
        this.links.delete(edit.remoteId)
        return DONE
      case 'edit-feed':
        return this.editFeed(edit, attempt)
      case 'create-folder':
        throw new Error('Feedbin makes a folder with its first feed')
      case 'rename-folder':
        return this.renameFolder(nameOf(edit.folder), edit.name, attempt)
      case 'delete-folder': {
        const name = nameOf(edit.folder)
        attempt.write({ name: 'delete folder' }, () => this.service.deleteFolder(name))
        this.updateTaggings((all) => all.filter((t) => t.name !== name))
        return DONE
      }
    }
  }

  private editFeed(
    edit: Pick<
      Extract<RemoteEdit, { kind: 'edit-feed' }>,
      'remoteId' | 'title' | 'folder' | 'leaves'
    >,
    attempt: Attempt
  ): RemoteEditResult {
    const { remoteId, title, folder, leaves } = edit
    if (title !== undefined) {
      const renamed = attempt.write({ name: 'edit feed' }, () =>
        this.service.renameFeed(remoteId, title)
      )
      if (!succeeded(renamed)) return GONE
    }
    if (folder === undefined) return DONE

    const current = this.links.get(remoteId) ?? []
    const target = folder === null ? null : nameOf(folder)
    const others = current.filter((t) => t.name !== target)
    if (others.some((t) => !leaves.includes(t.name))) return attempt.refused('sync-folders-changed')

    // The new tagging comes first, so a stop in between never leaves the feed in no folder.
    if (target !== null && !current.some((t) => t.name === target)) {
      const { taggingId } = attempt.write({ name: 'tag' }, () => this.service.tag(remoteId, target))
      if (taggingId === undefined) return GONE
      this.links.set(remoteId, [...current, { id: taggingId, name: target }])
    }
    for (const other of others) {
      attempt.write({ name: 'untag' }, () => this.service.untag(remoteId, other.id))
      const left = this.links.get(remoteId) ?? []
      this.links.set(
        remoteId,
        left.filter((t) => t.id !== other.id)
      )
    }
    return DONE
  }

  private renameFolder(from: string, to: string, attempt: Attempt): RemoteEditResult {
    // Feedbin would merge the two folders without a word.
    const used = [...this.links.values()].flat().some((t) => t.name === to)
    if (used && from !== to) return attempt.refused('sync-folder-exists')
    attempt.write({ name: 'rename folder' }, () => this.service.renameFolder(from, to))
    this.updateTaggings((all) => all.map((t) => (t.name === from ? { ...t, name: to } : t)))
    return DONE
  }

  private updateTaggings(change: (links: Tagging[]) => Tagging[]): void {
    this.links = new Map([...this.links].map(([id, all]) => [id, change(all)]))
  }
}

class MinifluxAdapter implements ServiceAdapter {
  constructor(private readonly service: SimulatedMiniflux) {}

  prepare(): void {
    // An edit names every id it needs.
  }
  finishCheck(): void {
    // Only FreshRSS has something to check.
  }

  edit(edit: RemoteEdit, send: Send): RemoteEditResult {
    const attempt = new Attempt(send)
    switch (edit.kind) {
      case 'subscribe': {
        const folderId = idOf(edit.folder)
        const { remoteId } = attempt.write({ name: 'subscribe', about: edit.url }, () =>
          this.service.subscribe(edit.url, folderId)
        )
        if (remoteId === undefined) return attempt.refused('sync-feed-refused')
        if (edit.title !== undefined) this.editFeed(remoteId, { title: edit.title }, attempt)
        return { kind: 'done', remoteId }
      }
      case 'unsubscribe':
        attempt.write({ name: 'unsubscribe' }, () => this.service.unsubscribe(edit.remoteId))
        return DONE
      case 'edit-feed': {
        const folderId = edit.folder === undefined ? undefined : idOf(edit.folder)
        const { status } = this.editFeed(edit.remoteId, { title: edit.title, folderId }, attempt)
        if (status === 404) return GONE
        return status < 300 ? DONE : attempt.refused('sync-folder-kept')
      }
      case 'create-folder': {
        const { remoteId } = attempt.write({ name: 'create folder', about: edit.name }, () =>
          this.service.createFolder(edit.name)
        )
        if (remoteId === undefined) return attempt.refused('sync-folder-exists')
        return { kind: 'done', remoteId }
      }
      case 'rename-folder': {
        const folderId = idOf(edit.folder)
        const { status } = attempt.write({ name: 'rename folder' }, () =>
          this.service.renameFolder(folderId, edit.name)
        )
        if (status === 404) return GONE
        return status < 300 ? DONE : attempt.refused('sync-folder-exists')
      }
      case 'delete-folder':
        return this.deleteFolder(idOf(edit.folder), edit.to, attempt)
    }
  }

  private editFeed(
    remoteId: string,
    change: { title?: string; folderId?: string },
    attempt: Attempt
  ): Answer {
    return attempt.write({ name: 'edit feed' }, () => this.service.editFeed(remoteId, change))
  }

  /** Miniflux deletes a folder's feeds with it, so they are moved and the folder is read again. */
  private deleteFolder(
    folderId: string,
    to: RemoteFolder | undefined,
    attempt: Attempt
  ): RemoteEditResult {
    const read = (): Answer & { remoteIds: string[] } =>
      attempt.read('read folder', () => this.service.feedsIn(folderId))

    const inside = read()
    if (inside.status === 404) return DONE
    if (inside.remoteIds.length > 0) {
      if (!to) return attempt.refused('sync-folder-kept')
      const target = idOf(to)
      for (const id of inside.remoteIds) {
        const moved = this.editFeed(id, { folderId: target }, attempt)
        if (!succeeded(moved)) return attempt.refused('sync-folder-kept')
      }
      if (read().remoteIds.length > 0) return attempt.refused('sync-folder-kept')
    }
    attempt.write({ name: 'delete folder' }, () => this.service.deleteFolder(folderId))
    return DONE
  }
}

class FreshRssAdapter implements ServiceAdapter {
  private unfinished: { from: string; to: string } | null = null

  constructor(private readonly service: SimulatedFreshRss) {}

  prepare(): void {
    // An edit names every id it needs.
  }

  finishCheck(send: Send): void {
    if (!this.unfinished) return
    this.renameBackIfHidden(this.unfinished, new Attempt(send))
  }

  edit(edit: RemoteEdit, send: Send): RemoteEditResult {
    const attempt = new Attempt(send)
    switch (edit.kind) {
      case 'subscribe': {
        const { remoteId } = attempt.write({ name: 'subscribe', about: edit.url }, () =>
          this.service.subscribe(edit.url)
        )
        // The answer is a 200 either way, so nothing was changed.
        if (remoteId === undefined) return { kind: 'refused', code: 'sync-feed-refused' }
        const placed = this.editFeed(
          { ...edit, remoteId, folder: edit.folder ?? undefined },
          attempt
        )
        return placed.kind === 'done' ? { kind: 'done', remoteId } : placed
      }
      case 'unsubscribe':
        attempt.write({ name: 'unsubscribe' }, () => this.service.unsubscribe(edit.remoteId))
        return DONE
      case 'edit-feed':
        return this.editFeed(edit, attempt)
      case 'create-folder':
        throw new Error('FreshRSS makes a folder with its first feed')
      case 'rename-folder':
        return this.renameFolder(nameOf(edit.folder), edit.name, attempt)
      case 'delete-folder': {
        const name = nameOf(edit.folder)
        attempt.write({ name: 'delete folder' }, () => this.service.deleteFolder(name))
        return DONE
      }
    }
  }

  private editFeed(
    edit: { remoteId: string; title?: string; folder?: RemoteFolder | null },
    attempt: Attempt
  ): RemoteEditResult {
    const { remoteId, title } = edit
    const folder = edit.folder ? nameOf(edit.folder) : edit.folder
    if (title === undefined && folder === undefined) return DONE
    const answer = attempt.write({ name: 'edit feed' }, () =>
      this.service.editFeed(remoteId, { title, folder })
    )
    return succeeded(answer) ? DONE : GONE
  }

  private renameFolder(from: string, to: string, attempt: Attempt): RemoteEditResult {
    // Older servers say OK to a name that is taken and do nothing.
    if (this.folderNames(attempt).includes(to)) return attempt.refused('sync-folder-exists')
    this.unfinished = { from, to }
    const renamed = attempt.write({ name: 'rename folder' }, () =>
      this.service.renameFolder(from, to)
    )
    if (!succeeded(renamed)) {
      this.unfinished = null
      const stillThere = this.folderNames(attempt).includes(from)
      return stillThere ? attempt.refused('sync-folder-exists') : DONE
    }
    const hidden = this.renameBackIfHidden(this.unfinished, attempt)
    return hidden ? { kind: 'refused', code: 'sync-folder-kept' } : DONE
  }

  /** The default folder takes a new name but goes on showing the old one. */
  private renameBackIfHidden(names: { from: string; to: string }, attempt: Attempt): boolean {
    const hidden = this.folderNames(attempt).includes(names.from)
    if (hidden) {
      attempt.write({ name: 'rename folder' }, () =>
        this.service.renameFolder(names.to, names.from)
      )
    }
    this.unfinished = null
    return hidden
  }

  private folderNames(attempt: Attempt): string[] {
    return attempt.read('read tag list', () => this.service.tagList()).names
  }
}

export type ServiceSetup =
  | { service: 'feedbin' }
  | { service: 'miniflux' }
  | { service: 'freshrss'; version?: FreshRssVersion }

/** A fresh service with its four feeds, and the adapter that talks to it. */
export function startService(setup: ServiceSetup): {
  service: SimulatedService
  adapter: ServiceAdapter
} {
  switch (setup.service) {
    case 'feedbin': {
      const service = new SimulatedFeedbin()
      return { service, adapter: new FeedbinAdapter(service) }
    }
    case 'miniflux': {
      const service = new SimulatedMiniflux()
      return { service, adapter: new MinifluxAdapter(service) }
    }
    case 'freshrss': {
      const service = new SimulatedFreshRss(setup.version)
      return { service, adapter: new FreshRssAdapter(service) }
    }
  }
}
