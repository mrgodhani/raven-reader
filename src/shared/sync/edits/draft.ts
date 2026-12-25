// A working copy of the queue, for one operation on it. The modules around it are pure: they open
// a draft, change it and hand back its edits, and the arguments they were given stay as they were.
import type { ErrorCode } from '../../errors'
import type { ManageRules } from '../services'
import {
  isNewFolder,
  type Edit,
  type FeedEdit,
  type FeedPlace,
  type FolderEdit,
  type FolderRef,
  type ListedFeed,
  type ServiceList
} from './types'
import { feedFinder, viewOf, type QueueView } from './view'

export interface QueueState {
  rules: ManageRules
  list: ServiceList | null
  edits: readonly Edit[]
}

export class Draft {
  readonly rules: ManageRules
  readonly list: ServiceList
  edits: Edit[]

  constructor({ rules, edits }: QueueState, list: ServiceList) {
    this.rules = rules
    this.list = list
    this.edits = structuredClone(edits) as Edit[]
  }

  get feedEdits(): FeedEdit[] {
    return this.edits.filter((e) => e.subject === 'feed')
  }

  get folderEdits(): FolderEdit[] {
    return this.edits.filter((e) => e.subject === 'folder')
  }

  view(): QueueView {
    // Only a missing list has no view, and a draft always has one.
    return viewOf(this.rules, this.list, this.edits) as QueueView
  }

  has(edit: Edit): boolean {
    return this.edits.includes(edit)
  }

  drop(edit: Edit): void {
    this.edits = this.edits.filter((e) => e !== edit)
  }

  /** Built once: it goes through the whole list, and is asked about every change in turn. */
  private find?: ReturnType<typeof feedFinder>

  listedFeed(edit: FeedEdit): ListedFeed | undefined {
    this.find ??= feedFinder(this.list)
    return this.find(edit)
  }

  /** The edit that decides what becomes of a folder. A refused one still does for a new folder. */
  folderEdit(ref: FolderRef): FolderEdit | undefined {
    const all = this.folderEdits.filter((e) => e.ref === ref)
    return all.find((e) => !e.refused) ?? (isNewFolder(ref) ? all[0] : undefined)
  }

  /** Gives an edit a newer wish. What was sent stays beside it. */
  wish<E extends Edit>(edit: E, wish: E['wish']): void {
    edit.wish = wish
    edit.due = true
    edit.lost = false
    edit.tries = 0
    delete edit.refused
  }

  /** A follow of a feed the service turns out to have is a change to that feed. */
  followed(edit: FeedEdit, feed: ListedFeed): void {
    edit.remoteId = feed.remoteId
    const { wish } = edit
    if (wish.kind === 'follow') edit.wish = { ...wish, kind: 'edit' }
    if (wish.kind !== 'gone' || wish.before?.kind !== 'follow') return
    wish.before.kind = 'edit'
    if (isEmptyWish(wish.before)) delete wish.before
  }

  /** Refuses an edit, and with a new folder everything that needs it (rule 5). */
  refuse(edit: Edit, code: ErrorCode): void {
    edit.refused = code
    edit.due = false
    if (edit.subject !== 'folder' || !isNewFolder(edit.ref)) return
    for (const other of this.edits) {
      if (other === edit || other.refused) continue
      if (other.subject === 'folder') {
        if (other.wish.kind === 'gone' && other.wish.to === edit.ref) this.refuse(other, code)
      } else if (other.wish.kind !== 'gone') {
        if (other.wish.folder === edit.ref) this.refuse(other, code)
      } else if (other.wish.before?.folder === edit.ref) {
        leaveOutFolder(other.wish.before)
      }
    }
  }

  /** Where a feed goes when its folder is gone and nothing says where to. */
  private fallbackFolder(): FolderRef | null {
    if (this.rules.deletedFolderFeeds !== 'ask') return null
    const { folders } = this.view()
    return (folders.find(({ ref }) => !isNewFolder(ref)) ?? folders[0])?.ref ?? null
  }

  /** Where a deleted folder's feeds go. */
  private afterDelete(to: FolderRef | undefined): FolderRef | null | undefined {
    return this.rules.deletedFolderFeeds === 'ask' ? to : null
  }

  /**
   * Gives up a new folder that was never sent. Deleted, what was to go in it goes where a done
   * delete would put it. Undone, waiting moves into it are taken back, and so are folder deletes
   * that were to send their feeds there (rules 13 and 14).
   */
  giveUpFolder(
    edit: FolderEdit,
    how: { deleted: true; to?: FolderRef } | { deleted: false }
  ): void {
    this.drop(edit)
    const target = how.deleted ? this.afterDelete(how.to) : undefined
    for (const other of this.folderEdits) {
      if (other.refused || other.wish.kind !== 'gone' || other.wish.to !== edit.ref) continue
      if (target) other.wish.to = target
      else if (other.sent) backToSent(other)
      else this.drop(other)
    }
    this.keepOneFolder()

    const followTarget = target === undefined ? this.fallbackFolder() : target
    for (const other of this.feedEdits) {
      if (other.refused) continue
      if (other.wish.kind === 'gone') {
        const { before } = other.wish
        if (before?.folder !== edit.ref) continue
        const folder = before.kind === 'follow' ? followTarget : target
        if (folder === undefined) leaveOutFolder(before)
        else putIn(before, folder)
        if (isEmptyWish(before)) delete other.wish.before
      } else if (other.wish.folder === edit.ref) {
        if (other.wish.kind === 'follow') putIn(other.wish, followTarget)
        else if (target !== undefined) putIn(other.wish, target)
        else this.takeBackMove(other, other.wish)
      }
    }
  }

  /** Without the new folder, a delete still waiting may be of the last one there is (rule 28). */
  private keepOneFolder(): void {
    if (this.rules.deletedFolderFeeds !== 'ask') return
    while (this.view().folders.length === 0) {
      const last = this.folderEdits.findLast(
        (e) => e.wish.kind === 'gone' && !e.refused && !e.sent && !isNewFolder(e.ref)
      )
      if (!last) return
      this.drop(last)
    }
  }

  private takeBackMove(edit: FeedEdit, wish: FeedPlace & { kind: 'follow' | 'edit' }): void {
    const sent = edit.sent?.wish
    if (sent && sent.kind !== 'gone') {
      if (sent.folder === undefined) leaveOutFolder(wish)
      else putIn(wish, sent.folder)
      edit.due = wish.title !== sent.title
      return
    }
    leaveOutFolder(wish)
    if (isEmptyWish(wish) && !edit.sent) this.drop(edit)
  }

  /** A folder's delete is done: what was left to put a feed in it follows the delete (rule 7). */
  folderDeleted(edit: FolderEdit): void {
    this.drop(edit)
    const to = this.afterDelete(edit.wish.kind === 'gone' ? edit.wish.to : undefined)
    for (const other of this.feedEdits) {
      const place = other.wish.kind === 'gone' ? other.wish.before : other.wish
      if (place?.folder !== edit.ref) continue
      if (other.refused && place.kind !== 'follow') this.drop(other)
      else if (to !== undefined) putIn(place, to)
      else if (place.kind === 'follow') putIn(place, this.fallbackFolder())
      else leaveOutFolder(place)
    }
    for (const { ref, wish } of this.folderEdits)
      if (wish.kind === 'gone' && wish.to === edit.ref && to && to !== ref) wish.to = to
  }

  /** A folder is known by another reference now: a new one that exists, or one renamed. */
  renameRef(from: FolderRef, to: FolderRef): void {
    const inPlace = (place: FeedPlace | undefined): void => {
      if (place?.folder === from) putIn(place, to)
    }
    for (const edit of this.edits) {
      for (const wish of [edit.wish, edit.sent?.wish]) {
        if (!wish) continue
        if (wish.kind === 'gone') {
          if ('to' in wish && wish.to === from) wish.to = to
          if ('before' in wish) inPlace(wish.before)
        } else if (wish.kind !== 'name') inPlace(wish)
      }
      if (edit.subject === 'feed') edit.leaves = edit.leaves.map((ref) => (ref === from ? to : ref))
    }
  }

  /** Where a folder exists only while it holds a feed, a new one nothing goes in isn't waited for. */
  dropUnusedFolders(): void {
    if (this.rules.emptyFolders) return
    const used = new Set<FolderRef | null | undefined>()
    for (const { wish, sent, refused } of this.feedEdits) {
      if (refused) continue
      used.add(wish.kind === 'gone' ? wish.before?.folder : wish.folder)
      if (sent && sent.wish.kind !== 'gone') used.add(sent.wish.folder)
    }
    this.edits = this.edits.filter(
      (e) => e.subject === 'feed' || !isNewFolder(e.ref) || e.sent || e.refused || used.has(e.ref)
    )
  }
}

export const isEmptyWish = (place: FeedPlace & { kind: 'follow' | 'edit' }): boolean =>
  place.kind === 'edit' && place.title === undefined && place.folder === undefined

function putIn(place: FeedPlace, folder: FolderRef | null): void {
  place.folder = folder
  delete place.folderName
}

function leaveOutFolder(place: FeedPlace): void {
  delete place.folder
  delete place.folderName
}

/** Takes back a wish that wasn't sent; the one that was stays (rule 13). */
function backToSent(edit: FolderEdit): void {
  if (!edit.sent) return
  edit.wish = structuredClone(edit.sent.wish)
  edit.due = false
}
