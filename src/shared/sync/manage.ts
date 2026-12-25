// What crosses the bridge when the reader manages a sync account's feeds and folders
// (SPEC-sync-manage-feeds). Feeds and folders go by Raven's own ids; main finds what they are on the
// service. Main checks and rebuilds each of these (src/main/sync/editInput.ts).
import type { ErrorCode } from '../errors'
import type { WishProblem } from './edits/wishes'

/** A folder the account shows, a new one by its name, or none. */
export type FolderChoice = { id: string } | { name: string } | null

/**
 * The most changes one call may hold. Main plans them in one go, and nothing else runs there until
 * it has, so a larger selection is sent in parts.
 */
export const MAX_CHANGES = 500

export type ManageChange =
  /** `folder` left out is the service's own choice, where it has one. */
  | { kind: 'follow'; url: string; title?: string; folder?: FolderChoice }
  | { kind: 'unsubscribe'; feedId: string }
  /** `leaves` names the folders the reader agreed to take the feed out of, once asked. */
  | {
      kind: 'edit-feed'
      feedId: string
      title?: string
      folder?: FolderChoice
      leaves?: string[]
    }
  /** Only where a folder can be empty; elsewhere a feed's change names its new folder. */
  | { kind: 'new-folder'; name: string }
  | { kind: 'rename-folder'; folderId: string; name: string }
  | { kind: 'delete-folder'; folderId: string; to?: FolderChoice }

/** Another answer for a refused change, where the same one can't work again. */
export interface ManageAnswer {
  name?: string
  folder?: FolderChoice
  to?: FolderChoice
  leaves?: string[]
}

/** What became of one change. `id` is the change's own, for `undoEdit`, `retryEdit`, `discardEdit`. */
export type ManageResult =
  /** `feedId` is the followed feed, once the account's list has it. */
  | { state: 'done'; feedId?: string }
  | { state: 'waiting' | 'not-confirmed'; id: string }
  | { state: 'refused'; id: string; code: ErrorCode }
  /** The reader took it back before it was sent. */
  | { state: 'undone' }
  /** The account no longer has the feed that was to be renamed or moved, or the folder renamed. */
  | { state: 'gone' }

/** Why nothing was saved. */
export type ManageProblem = WishProblem | 'save-failed' | 'needs-desktop'

export type ManageReply =
  /** One result per change, in the order they were asked for. */
  | { kind: 'made'; results: ManageResult[] }
  /**
   * Nothing was saved: these feeds are in more folders than the one Raven shows, and the move takes
   * them out of those. Ask again with `leaves` once the reader agrees.
   */
  | { kind: 'ask-folders'; feeds: Array<{ feedId: string; folders: string[] }> }
  | { kind: 'failed'; why: ManageProblem }

export type TakeBackReply = { ok: true } | { ok: false; why: ManageProblem }

/** A folder as a change names it; without an id when the account doesn't show it. */
export interface NamedFolder {
  id?: string
  name: string
}

/** A change to a feed: what it is about, and what it is to do. */
export interface ManagedFeed {
  subject: 'feed'
  change: 'follow' | 'edit' | 'unsubscribe'
  /** Left out while the service doesn't have the feed. */
  feedId?: string
  url: string
  /** The feed's name on the service, or what the reader called a new one. */
  title: string
  newTitle?: string
  folder?: NamedFolder | null
}

export interface ManagedFolder {
  subject: 'folder'
  change: 'create' | 'rename' | 'delete'
  /** Left out while the account doesn't show the folder. */
  folderId?: string
  name: string
  newName?: string
  to?: NamedFolder
}

/** A change that waits, wasn't confirmed or was refused, as Settings lists it. */
export type ManagedEdit = {
  id: string
  state: 'waiting' | 'sending' | 'not-confirmed' | 'refused'
  /** Why it was refused. */
  code?: ErrorCode
  canUndo: boolean
  /** How many other changes an undo takes back or sends elsewhere. */
  undoAffects: number
} & (ManagedFeed | ManagedFolder)
