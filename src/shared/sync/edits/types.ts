// The queue of feed and folder changes for a sync account: what the reader wishes, what was sent
// and isn't confirmed yet, and the service's last list. All of it is plain data, stored as JSON,
// so everything read back goes through the parsers here (SPEC-sync-manage-feeds).
import { isErrorCode, type ErrorCode } from '../../errors'

/**
 * Points at a folder: one the service has, by its id or (where folders have none) its name, or
 * one that doesn't exist there yet. A name can be any text, so the two kinds are told apart by a
 * prefix every reference carries. Make them with `listedFolder` and `newFolder`; compare with `===`.
 */
export type FolderRef = `=${string}` | `+${string}`

export const listedFolder = (remote: string): FolderRef => `=${remote}`
export const newFolder = (key: string): FolderRef => `+${key}`
export const isNewFolder = (ref: FolderRef): boolean => ref.startsWith('+')
/** The service's id or name for a folder it has; null for a new one. */
export const remoteFolderOf = (ref: FolderRef): string | null =>
  isNewFolder(ref) ? null : ref.slice(1)

/** The service's feeds and folders as last read and saved. No list is `null`, never an empty one. */
export interface ServiceList {
  feeds: ListedFeed[]
  folders: ListedFolder[]
}

export interface ListedFeed {
  remoteId: string
  title: string
  url: string
  siteUrl: string
  iconUrl?: string
  /** Every folder the feed is in, not only the one Raven shows. */
  folders: FolderRef[]
}

export interface ListedFolder {
  ref: FolderRef
  name: string
}

/** Where a feed should be and what it should be called. A field left out isn't wished for. */
export interface FeedPlace {
  title?: string
  /** `null` is no folder. */
  folder?: FolderRef | null
  /** The name of a new `folder`, kept so the wish still makes sense if that folder is refused. */
  folderName?: string
}

export type FeedWish =
  | ({ kind: 'follow' | 'edit' } & FeedPlace)
  /** `before` is the wish an Undo brings back. */
  | { kind: 'gone'; before?: { kind: 'follow' | 'edit' } & FeedPlace }

export type FolderWish =
  /** Creates a new folder, renames one the service has. */
  | { kind: 'name'; name: string }
  /** `to` is where its feeds go, on a service that would delete them with it. */
  | { kind: 'gone'; to?: FolderRef }

/**
 * What went out and hasn't been seen in a saved list. `sending` read back from storage means Raven
 * stopped in the middle, so it is as good as `unknown`: it may have been done.
 */
export interface Sent<Wish> {
  wish: Wish
  status: 'sending' | 'unknown' | 'accepted'
  /** For a folder that was created by putting a feed in it: that feed's edit. */
  by?: string
}

interface EditOf<Wish> {
  id: string
  /** The latest wish. There is one edit per feed or folder, so a newer wish replaces it. */
  wish: Wish
  /** The wish still has to be sent; false when `sent` already carries it. */
  due: boolean
  sent?: Sent<Wish>
  /** Why the service (or Raven, for it) won't make the change. It waits for the reader. */
  refused?: ErrorCode
  /** The names of folders it is about that have gone, where only an id says which they were. */
  lostNames?: Record<FolderRef, string>
  /** The last try got no answer or a server error; counted in `tries` when a list is saved. */
  lost: boolean
  tries: number
}

export interface FeedEdit extends EditOf<FeedWish> {
  subject: 'feed'
  /** Left out for a feed the service doesn't have yet. */
  remoteId?: string
  url: string
  /** The folders a move may take the feed out of: the reader agreed, or Raven put it there. */
  leaves: FolderRef[]
}

export interface FolderEdit extends EditOf<FolderWish> {
  subject: 'folder'
  ref: FolderRef
  /** The id a service gave a new folder, before a saved list shows it. */
  remoteId?: string
}

/** One row of the queue. The order of the rows is the order the reader made them in. */
export type Edit = FeedEdit | FolderEdit

/** A folder as a request names it. */
export interface RemoteFolder {
  /** Its id, or its name on a service whose folders have none. Left out for a new folder. */
  remote?: string
  name: string
}

/** One change for an adapter to make. */
export type RemoteEdit =
  | { kind: 'subscribe'; url: string; title?: string; folder?: RemoteFolder | null }
  | { kind: 'unsubscribe'; remoteId: string }
  | {
      kind: 'edit-feed'
      remoteId: string
      title?: string
      folder?: RemoteFolder | null
      /** The folder names it may be taken out of; in any other, the change is refused. */
      leaves: string[]
    }
  | { kind: 'create-folder'; name: string }
  | { kind: 'rename-folder'; folder: RemoteFolder; name: string }
  | { kind: 'delete-folder'; folder: RemoteFolder; to?: RemoteFolder }

/** What came of it. A lost answer or a service that can't be reached is thrown, as in every step. */
export type RemoteEditResult =
  /** `remoteId` is the new feed's or new folder's id, when the answer gives one. */
  | { kind: 'done'; remoteId?: string }
  /**
   * The feed or folder to change isn't on the service. Not for a folder a feed was to go in: that
   * is a refusal, as some of the change may be made.
   */
  | { kind: 'gone' }
  /** `partly` when some of the change was made before the refusal. */
  | { kind: 'refused'; code: ErrorCode; partly?: boolean }

/** A folder rename that still has to be looked at on the service, by the folder's two names. */
export interface FolderCheck {
  from: string
  to: string
}

type Fields = Record<string, unknown>

const fieldsOf = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null

const isText = (value: unknown): value is string => typeof value === 'string'
const isOptionalText = (value: unknown): value is string | undefined =>
  value === undefined || isText(value)
const isRef = (value: unknown): value is FolderRef => isText(value) && /^[=+]/.test(value)
const isListedRef = (value: unknown): value is FolderRef => isRef(value) && !isNewFolder(value)

/** Every row parsed, or null when one of them can't be. */
function parseAll<T>(value: unknown, parse: (row: Fields) => T | null): T[] | null {
  if (!Array.isArray(value)) return null
  const out: T[] = []
  for (const item of value) {
    const fields = fieldsOf(item)
    const row = fields && parse(fields)
    if (row === null) return null
    out.push(row)
  }
  return out
}

/**
 * A stored list, or null when any of it is damaged. It is all or nothing: a feed missing from the
 * list is one the service no longer has, and Raven would delete it with its articles.
 */
export function parseList(value: unknown): ServiceList | null {
  const o = fieldsOf(value)
  if (!o) return null
  const feeds = parseAll<ListedFeed>(o.feeds, (f) => {
    const { remoteId, title, url, siteUrl, iconUrl, folders } = f
    if (!isText(remoteId) || !isText(title) || !isText(url) || !isText(siteUrl)) return null
    if (!isOptionalText(iconUrl) || !Array.isArray(folders) || !folders.every(isListedRef))
      return null
    return { remoteId, title, url, siteUrl, ...(iconUrl && { iconUrl }), folders: [...folders] }
  })
  const folders = parseAll<ListedFolder>(o.folders, ({ ref, name }) =>
    isListedRef(ref) && isText(name) ? { ref, name } : null
  )
  return feeds && folders && { feeds, folders }
}

function parsePlace(o: Fields): ({ kind: 'follow' | 'edit' } & FeedPlace) | null {
  const { kind, title, folder, folderName } = o
  if (kind !== 'follow' && kind !== 'edit') return null
  if (!isOptionalText(title) || !isOptionalText(folderName)) return null
  if (folder !== undefined && folder !== null && !isRef(folder)) return null
  return {
    kind,
    ...(title !== undefined && { title }),
    ...(folder !== undefined && { folder }),
    ...(folderName !== undefined && { folderName })
  }
}

function parseFeedWish(value: unknown): FeedWish | null {
  const o = fieldsOf(value)
  if (!o) return null
  if (o.kind !== 'gone') return parsePlace(o)
  if (o.before === undefined) return { kind: 'gone' }
  const fields = fieldsOf(o.before)
  const before = fields && parsePlace(fields)
  return before && { kind: 'gone', before }
}

function parseFolderWish(value: unknown): FolderWish | null {
  const o = fieldsOf(value)
  if (o?.kind === 'name' && isText(o.name)) return { kind: 'name', name: o.name }
  if (o?.kind !== 'gone') return null
  if (o.to === undefined) return { kind: 'gone' }
  return isRef(o.to) ? { kind: 'gone', to: o.to } : null
}

function parseNames(value: unknown): Record<FolderRef, string> | null {
  const o = fieldsOf(value)
  if (!o || !Object.entries(o).every(([ref, name]) => isListedRef(ref) && isText(name))) return null
  return { ...o } as Record<FolderRef, string>
}

function parseEditOf<Wish>(
  o: Fields,
  parseWish: (value: unknown) => Wish | null
): EditOf<Wish> | null {
  const { id, due, refused, lost, tries } = o
  const wish = parseWish(o.wish)
  if (!isText(id) || !wish || typeof due !== 'boolean' || typeof lost !== 'boolean') return null
  if (!Number.isInteger(tries) || (tries as number) < 0) return null
  if (refused !== undefined && !isErrorCode(refused)) return null
  const lostNames = o.lostNames === undefined ? undefined : parseNames(o.lostNames)
  if (lostNames === null) return null
  let sent: Sent<Wish> | undefined
  if (o.sent !== undefined) {
    const s = fieldsOf(o.sent)
    const sentWish = s && parseWish(s.wish)
    if (!s || !sentWish || !isOptionalText(s.by)) return null
    if (s.status !== 'sending' && s.status !== 'unknown' && s.status !== 'accepted') return null
    sent = { wish: sentWish, status: s.status, ...(s.by !== undefined && { by: s.by }) }
  }
  return {
    id,
    wish,
    due,
    ...(sent && { sent }),
    ...(refused && { refused }),
    ...(lostNames && { lostNames }),
    lost,
    tries: tries as number
  }
}

/** One stored row of the queue, rebuilt from known fields; null when it can't be used. */
export function parseEdit(value: unknown): Edit | null {
  const o = fieldsOf(value)
  if (!o || !isOptionalText(o.remoteId)) return null
  const remote = o.remoteId === undefined ? {} : { remoteId: o.remoteId }
  if (o.subject === 'folder') {
    const edit = parseEditOf(o, parseFolderWish)
    return edit && isRef(o.ref) ? { ...edit, subject: 'folder', ref: o.ref, ...remote } : null
  }
  if (o.subject !== 'feed' || !isText(o.url)) return null
  if (!Array.isArray(o.leaves) || !o.leaves.every(isRef)) return null
  const edit = parseEditOf(o, parseFeedWish)
  if (!edit || (edit.wish.kind === 'edit' && o.remoteId === undefined)) return null
  return { ...edit, subject: 'feed', url: o.url, leaves: [...o.leaves], ...remote }
}
