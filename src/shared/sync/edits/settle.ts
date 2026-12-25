// What may be sent to the service, what its answer means, and what its next list confirms: rules
// 2 and 4 to 8 of SPEC-sync-manage-feeds, with rule 20 for a follow that was done after all.
import type { ErrorCode } from '../../errors'
import { Draft, type QueueState } from './draft'
import {
  isNewFolder,
  listedFolder,
  remoteFolderOf,
  type Edit,
  type FeedEdit,
  type FolderCheck,
  type FolderEdit,
  type FolderRef,
  type ListedFeed,
  type RemoteEdit,
  type RemoteEditResult,
  type RemoteFolder,
  type Sent,
  type ServiceList
} from './types'

/** Syncs in which a change may lose its answer or meet a server error before it is refused. */
export const TRIES = 3

export type EditAnswer =
  | RemoteEditResult
  /** It went out and no answer came. */
  | { kind: 'lost' }
  /** The service can't take changes now. `partly`: an earlier request of this change was made. */
  | { kind: 'stopped'; cause: 'unavailable' | 'server-error'; partly?: boolean }

export interface NextEdit {
  /** The queue's row for it. */
  id: string
  edit: RemoteEdit
}

/** Raven stopped while a change was being sent, so the change may have been made (rule 6). */
export const resumeEdits = (edits: readonly Edit[]): Edit[] =>
  edits.map((e) =>
    e.sent?.status === 'sending' ? ({ ...e, sent: { ...e.sent, status: 'unknown' } } as Edit) : e
  )

// --- What may be sent

/** Its folder's creation or rename went out and isn't confirmed. */
const isUnconfirmed = (edit: FolderEdit | undefined): boolean =>
  edit?.sent !== undefined && edit.sent.status !== 'accepted' && edit.sent.wish.kind === 'name'

/** A new folder of a service that knows folders by id, before it has one. */
const hasNoId = (draft: Draft, ref: FolderRef): boolean =>
  draft.rules.emptyFolders && isNewFolder(ref) && draft.folderEdit(ref)?.remoteId === undefined

function isFeedHeld(draft: Draft, { wish, sent }: FeedEdit): boolean {
  if (sent) return true
  if (wish.kind === 'gone' || !wish.folder) return false
  const folder = draft.folderEdit(wish.folder)
  if (isUnconfirmed(folder) || hasNoId(draft, wish.folder)) return true
  return folder?.wish.kind === 'gone' && folder.sent !== undefined
}

/** Whether a change that puts feeds in the folder isn't settled yet. */
function isStillFilling(ref: FolderRef, edit: Edit): boolean {
  const { sent, due, refused } = edit
  const waits = due && !refused
  const unanswered = sent !== undefined && sent.status !== 'accepted'
  if (edit.subject === 'folder') {
    return edit.wish.kind === 'gone' && edit.wish.to === ref && (waits || unanswered)
  }
  const puts = (wish: FeedEdit['wish']): boolean => wish.kind !== 'gone' && wish.folder === ref
  return (waits && puts(edit.wish)) || (unanswered && puts(edit.sent!.wish))
}

function isFolderHeld(draft: Draft, edit: FolderEdit): boolean {
  if (edit.sent) return true
  // Where a folder exists only through its feeds, the first feed put in it makes it.
  if (edit.wish.kind === 'name') return isNewFolder(edit.ref) && !draft.rules.emptyFolders
  if (isNewFolder(edit.ref)) return true
  if (draft.edits.some((other) => other !== edit && isStillFilling(edit.ref, other))) return true
  const { to } = edit.wish
  return to !== undefined && (isUnconfirmed(draft.folderEdit(to)) || hasNoId(draft, to))
}

/** Lost in this sync, and nothing newer is wished since: a wish starts counting its tries anew. */
const wasJustLost = (edit: Edit, lost: ReadonlySet<string>): boolean =>
  edit.tries > 0 && lost.has(edit.id)

/** New and renamed folders first, then feeds, then folder deletes; in the reader's order. */
function nextOf(draft: Draft, lost: ReadonlySet<string>): Edit | undefined {
  const ready = draft.edits.filter(
    (e) =>
      e.due &&
      !e.refused &&
      !wasJustLost(e, lost) &&
      !(e.subject === 'feed' ? isFeedHeld(draft, e) : isFolderHeld(draft, e))
  )
  return (
    ready.find((e) => e.subject === 'folder' && e.wish.kind === 'name') ??
    ready.find((e) => e.subject === 'feed') ??
    ready[0]
  )
}

/** A folder as the service knows it now, a rename it has just accepted included. */
function remoteFolder(draft: Draft, ref: FolderRef): RemoteFolder {
  const edit = draft.folderEdit(ref)
  const sentName = edit?.sent?.wish.kind === 'name' ? edit.sent.wish.name : undefined
  const listed = draft.list.folders.find((f) => f.ref === ref)?.name
  if (isNewFolder(ref)) {
    const wished = edit?.wish.kind === 'name' ? edit.wish.name : ''
    const remote = edit?.remoteId
    return { ...(remote !== undefined && { remote }), name: sentName ?? wished }
  }
  const remote = remoteFolderOf(ref) ?? ''
  const renamed = edit?.sent?.status === 'accepted' ? sentName : undefined
  if (draft.rules.emptyFolders) return { remote, name: renamed ?? listed ?? '' }
  return { remote: renamed ?? remote, name: renamed ?? remote }
}

/** The names, as the service may have them now, of the folders a move may take the feed out of. */
function namesToLeave(draft: Draft, leaves: readonly FolderRef[]): string[] {
  const names = leaves.flatMap((ref) => {
    const edit = draft.folderEdit(ref)
    const sent = edit?.sent?.wish
    const now = isNewFolder(ref) && !edit ? [] : [remoteFolder(draft, ref).name]
    return sent?.kind === 'name' ? [...now, remoteFolderOf(ref) ?? '', sent.name] : now
  })
  return [...new Set(names.filter((name) => name !== ''))]
}

function remoteEditOf(draft: Draft, edit: Edit): RemoteEdit {
  if (edit.subject === 'folder') {
    const { ref, wish } = edit
    if (wish.kind === 'gone') {
      const to = wish.to === undefined ? {} : { to: remoteFolder(draft, wish.to) }
      return { kind: 'delete-folder', folder: remoteFolder(draft, ref), ...to }
    }
    if (isNewFolder(ref)) return { kind: 'create-folder', name: wish.name }
    return { kind: 'rename-folder', folder: remoteFolder(draft, ref), name: wish.name }
  }
  const { wish, url, remoteId = '' } = edit
  if (wish.kind === 'gone') return { kind: 'unsubscribe', remoteId }
  const place = {
    ...(wish.title !== undefined && { title: wish.title }),
    ...(wish.folder !== undefined && {
      folder: wish.folder === null ? null : remoteFolder(draft, wish.folder)
    })
  }
  if (wish.kind === 'follow') return { kind: 'subscribe', url, ...place }
  return { kind: 'edit-feed', remoteId, ...place, leaves: namesToLeave(draft, edit.leaves) }
}

/**
 * The next change to send, or null when none can go now. `lost` holds the rows whose change lost
 * its answer in this same sync: they wait for the next one, so that one short outage can't use up
 * their tries (rule 4).
 */
export function nextEdit(
  state: QueueState,
  lost: ReadonlySet<string> = new Set()
): NextEdit | null {
  if (!state.list) return null
  const draft = new Draft(state, state.list)
  const edit = nextOf(draft, lost)
  return edit ? { id: edit.id, edit: remoteEditOf(draft, edit) } : null
}

/** Marks a change as sent. This is saved before its first request goes out. */
export function markSending(state: QueueState, id: string): Edit[] {
  if (!state.list) return [...state.edits]
  const draft = new Draft(state, state.list)
  const edit = draft.edits.find((e) => e.id === id)
  if (!edit) return draft.edits
  send(edit)
  // Putting a feed in a new folder is what makes the folder, where it can't be empty.
  const folder =
    edit.subject === 'feed' && edit.wish.kind !== 'gone' && edit.wish.folder
      ? draft.folderEdit(edit.wish.folder)
      : undefined
  if (folder && !draft.rules.emptyFolders && isNewFolder(folder.ref) && !folder.sent)
    send(folder, edit.id)
  return draft.edits
}

function send(edit: Edit, by?: string): void {
  const sent = { wish: structuredClone(edit.wish), status: 'sending', ...(by && { by }) }
  edit.sent = sent as Sent<never>
  edit.due = false
}

/** The service has added the feed a follow is about, though the follow isn't finished yet. */
export const noteFollowed = (edits: readonly Edit[], id: string, remoteId: string): Edit[] =>
  edits.map((e) =>
    e.id === id && e.subject === 'feed' && e.sent?.wish.kind === 'follow' ? { ...e, remoteId } : e
  )

// --- What an answer means

/** The queue after an answer. An accepted change stays until a list confirms it (rule 7). */
export function settleAnswer(state: QueueState, id: string, answer: EditAnswer): Edit[] {
  if (!state.list) return [...state.edits]
  const draft = new Draft(state, state.list)
  const edit = draft.edits.find((e) => e.id === id)
  if (!edit?.sent) return draft.edits
  const madeFolder = draft.folderEdits.find((e) => e.sent?.by === id)
  const mark = (status: Sent<never>['status']): void => {
    if (edit.sent) edit.sent.status = status
    if (madeFolder?.sent) madeFolder.sent.status = status
  }
  const unsend = (): void => {
    delete edit.sent
    if (!madeFolder) return
    delete madeFolder.sent
    madeFolder.due = true
  }
  /** The reader changed it while it was being sent, and the newer wish is still to go out. */
  const hasNewerWish = edit.due
  /** It may or may not have been made. A newer wish starts counting its tries anew. */
  const countLost = (): void => {
    if (!hasNewerWish) edit.lost = true
  }

  switch (answer.kind) {
    case 'done':
      mark('accepted')
      if (answer.remoteId !== undefined) edit.remoteId = answer.remoteId
      break
    case 'lost':
      mark('unknown')
      countLost()
      break
    case 'stopped':
      if (answer.cause === 'server-error') countLost()
      if (answer.partly || answer.cause === 'server-error') {
        mark('unknown')
        break
      }
      unsend()
      edit.due = true
      dropIfPointless(draft, edit)
      if (madeFolder) dropIfPointless(draft, madeFolder)
      break
    case 'gone':
      // What was to go is gone, and the list confirms it like any other change.
      if (edit.sent.wish.kind === 'gone') {
        mark('accepted')
        break
      }
      // A follow can't meet this before the feed was added, so the list decides about it.
      if (edit.sent.wish.kind === 'follow') {
        mark('unknown')
        countLost()
        break
      }
      unsend()
      // Known by its name, the folder can be made again by the changes that put feeds in it. They
      // go by the name the reader gave it, which another app may have given it already (rule 8).
      if (edit.subject === 'folder' && edit.wish.kind === 'name' && !draft.rules.emptyFolders)
        draft.renameRef(edit.ref, listedFolder(edit.wish.name))
      if (edit.wish.kind === 'edit' || edit.wish.kind === 'name') draft.drop(edit)
      break
    case 'refused':
      if (madeFolder && answer.code === 'sync-folder-name') {
        refuseNewFolder(draft, edit, madeFolder, answer)
        break
      }
      if (answer.partly && edit.subject === 'feed') mark('unknown')
      else unsend()
      if (!hasNewerWish) draft.refuse(edit, answer.code)
      dropIfPointless(draft, edit)
      if (madeFolder) dropIfPointless(draft, madeFolder)
  }
  draft.dropUnusedFolders()
  return draft.edits
}

/**
 * The name can't be used for the folder this feed was to make, so that is what is refused, with
 * all that needs it (rule 5), unless the reader has given it another name meanwhile.
 */
function refuseNewFolder(
  draft: Draft,
  edit: Edit,
  folder: FolderEdit,
  answer: { code: ErrorCode; partly?: boolean }
): void {
  if (answer.partly && edit.sent) edit.sent.status = 'unknown'
  else delete edit.sent
  delete folder.sent
  if (folder.due) edit.due = true
  else draft.refuse(folder, answer.code)
  dropIfPointless(draft, edit)
  dropIfPointless(draft, folder)
}

/** An earlier wish was never made, and the newer one only takes it back. */
function dropIfPointless(draft: Draft, edit: Edit): void {
  if (edit.sent || edit.refused || !draft.has(edit)) return
  if (edit.subject === 'folder') {
    if (edit.wish.kind === 'gone' && isNewFolder(edit.ref))
      draft.giveUpFolder(edit, { deleted: true, to: edit.wish.to })
    const { ref, wish } = edit
    const listed = draft.list.folders.find((f) => f.ref === ref)
    if (wish.kind === 'name' && listed?.name === wish.name) draft.drop(edit)
    return
  }
  const listed = draft.listedFeed(edit)
  if (listed) draft.followed(edit, listed)
  else if (edit.wish.kind === 'gone') draft.drop(edit)
}

// --- What a list confirms

/** What this list showed about folder deletes, which decides about the feeds in them. */
interface Deletes {
  /** The folders whose delete is done. */
  done: Set<FolderRef>
  /** Sent without an answer: feeds may have been moved on from these already. */
  unconfirmed: Set<FolderRef>
}

/**
 * The queue once a new list is read (rules 6, 7 and 8). The caller saves the result and the list
 * in one transaction. Changes that were sent are done, refused, or due again; the rest stay.
 */
export function settleList(state: QueueState, list: ServiceList): Edit[] {
  const draft = new Draft(state, list)
  const deletes: Deletes = { done: new Set(), unconfirmed: new Set() }
  for (const { ref, sent } of draft.folderEdits)
    if (sent?.wish.kind === 'gone' && sent.status !== 'accepted') deletes.unconfirmed.add(ref)

  // Folders first: their references and deletes decide what the feeds' wishes mean.
  for (const edit of draft.folderEdits) {
    if (!draft.has(edit)) continue
    settleFolder(draft, edit, deletes)
    countTry(draft, edit)
  }
  for (const edit of draft.feedEdits) {
    settleFeed(draft, edit, deletes)
    countTry(draft, edit)
  }
  draft.dropUnusedFolders()
  if (draft.rules.emptyFolders) keepLostNames(draft, state.list)
  return draft.edits
}

/** Known by an id only, a folder that has gone has no name but the one the last list gave it. */
function keepLostNames(draft: Draft, before: ServiceList | null): void {
  const gone = (before?.folders ?? []).filter(({ ref }) => !isListed(draft, ref))
  for (const edit of draft.edits)
    for (const { ref, name } of gone)
      if (foldersOf(edit).includes(ref)) edit.lostNames = { ...edit.lostNames, [ref]: name }
}

function foldersOf(edit: Edit): Array<FolderRef | null | undefined> {
  if (edit.subject === 'folder')
    return [edit.ref, edit.wish.kind === 'gone' ? edit.wish.to : undefined]
  return [edit.wish.kind === 'gone' ? edit.wish.before?.folder : edit.wish.folder]
}

/** Refuses a rename that Raven couldn't look at on the service, if it still waits (rule 5). */
export function refuseRename(state: QueueState, { from, to }: FolderCheck): Edit[] {
  if (!state.list) return [...state.edits]
  const draft = new Draft(state, state.list)
  const edit = draft.folderEdits.find(
    ({ ref, wish, due }) =>
      ref === listedFolder(from) && due && wish.kind === 'name' && wish.name === to
  )
  if (edit) draft.refuse(edit, 'sync-server')
  return draft.edits
}

/** A change that keeps failing on a service that can be read is refused in the end (rule 5). */
function countTry(draft: Draft, edit: Edit): void {
  if (!edit.lost || edit.refused || !draft.has(edit)) return
  edit.lost = false
  edit.tries += 1
  if (edit.tries >= TRIES && edit.due) draft.refuse(edit, 'sync-server')
}

const NOT_APPLIED: ErrorCode = 'sync-not-applied'

/** The service accepted it, nothing newer is wished, and the list doesn't show it. */
const wasIgnored = (edit: Edit, sent: Sent<unknown>): boolean =>
  sent.status === 'accepted' && !edit.due

function settleFolder(draft: Draft, edit: FolderEdit, deletes: Deletes): void {
  const { sent } = edit
  delete edit.sent
  if (!sent) settleUnsentFolder(draft, edit, deletes)
  else if (isNewFolder(edit.ref)) settleNewFolder(draft, edit, sent)
  else if (sent.wish.kind === 'name') settleRename(draft, edit, sent, sent.wish.name, deletes)
  else if (!isListed(draft, edit.ref)) deleteDone(draft, edit, deletes)
  else if (wasIgnored(edit, sent)) draft.refuse(edit, NOT_APPLIED)
  else edit.due = true
}

const isListed = (draft: Draft, ref: FolderRef): boolean =>
  draft.list.folders.some((f) => f.ref === ref)

function deleteDone(draft: Draft, edit: FolderEdit, deletes: Deletes): void {
  deletes.done.add(edit.ref)
  draft.folderDeleted(edit)
}

/** Another app may have made, deleted or emptied the folder meanwhile. */
function settleUnsentFolder(draft: Draft, edit: FolderEdit, deletes: Deletes): void {
  const { ref, wish, refused } = edit
  if (refused) return
  if (isNewFolder(ref)) {
    if (draft.rules.emptyFolders || wish.kind === 'gone') return
    const listed = draft.list.folders.find((f) => f.name === wish.name)
    if (!listed) return
    draft.renameRef(ref, listed.ref)
    draft.drop(edit)
  } else if (!isListed(draft, ref)) {
    if (wish.kind === 'gone') deleteDone(draft, edit, deletes)
    else if (draft.rules.emptyFolders) draft.drop(edit)
    else if (isListed(draft, listedFolder(wish.name))) {
      // Known by its name, it has the wished one already: another app renamed it.
      draft.renameRef(ref, listedFolder(wish.name))
      draft.drop(edit)
    }
  }
}

function settleNewFolder(draft: Draft, edit: FolderEdit, sent: Sent<FolderEdit['wish']>): void {
  const sentName = sent.wish.kind === 'name' ? sent.wish.name : undefined
  const made = edit.remoteId === undefined ? undefined : listedFolder(edit.remoteId)
  const listed =
    draft.list.folders.find((f) => f.ref === made) ??
    draft.list.folders.find((f) => f.name === sentName)
  delete edit.remoteId
  if (listed) {
    draft.renameRef(edit.ref, listed.ref)
    edit.ref = listed.ref
    const isNamed = edit.wish.kind === 'name' && edit.wish.name === listed.name
    // Made as wished, whatever another app has called it since.
    if (edit.refused || isNamed || wasIgnored(edit, sent)) draft.drop(edit)
    else edit.due = true
  } else if (edit.wish.kind === 'gone') {
    draft.giveUpFolder(edit, { deleted: true, to: edit.wish.to })
  } else if (draft.rules.emptyFolders && wasIgnored(edit, sent)) {
    draft.refuse(edit, NOT_APPLIED)
  } else {
    edit.due = true
  }
}

function settleRename(
  draft: Draft,
  edit: FolderEdit,
  sent: Sent<FolderEdit['wish']>,
  sentName: string,
  deletes: Deletes
): void {
  const { ref, wish } = edit
  const listed = draft.list.folders.find((f) => f.ref === ref)
  if (draft.rules.emptyFolders) {
    if (!listed) draft.drop(edit)
    else if (wish.kind === 'name' && wish.name === listed.name) draft.drop(edit)
    else if (listed.name !== sentName && wasIgnored(edit, sent)) draft.refuse(edit, NOT_APPLIED)
    else edit.due = true
    return
  }
  // A folder known by its name is another folder after a rename. One that is gone altogether was
  // renamed too, and has been emptied since.
  const isOldName = ref === listedFolder(sentName)
  if (listed && !isOldName) {
    if (wasIgnored(edit, sent)) draft.refuse(edit, NOT_APPLIED)
    else if (wish.kind === 'name' && edit.due && wish.name === listed.name) draft.drop(edit)
    else edit.due = true
    return
  }
  edit.ref = listedFolder(sentName)
  draft.renameRef(ref, edit.ref)
  if (wish.kind === 'name') {
    if (wish.name === sentName) draft.drop(edit)
    else edit.due = true
  } else if (isListed(draft, edit.ref)) {
    edit.due = true
  } else {
    deleteDone(draft, edit, deletes)
  }
}

function settleFeed(draft: Draft, edit: FeedEdit, deletes: Deletes): void {
  const { sent } = edit
  const listed = draft.listedFeed(edit)
  delete edit.sent
  if (edit.refused) {
    if (!listed || edit.wish.kind !== 'follow') return
    if (sent) {
      draft.followed(edit, listed)
      return
    }
    // The follow was done after all, so what is left is putting the feed in its folder (rule 20).
    delete edit.refused
    edit.due = true
    findRefusedFolder(draft, edit)
  }

  if (!listed) {
    delete edit.remoteId
    if (edit.wish.kind !== 'follow') draft.drop(edit)
    else if (sent?.wish.kind === 'follow' && wasIgnored(edit, sent)) draft.refuse(edit, NOT_APPLIED)
    else edit.due = true
    return
  }

  draft.followed(edit, listed)
  if (sent && wasIgnored(edit, sent)) {
    if (edit.wish.kind === 'gone') draft.refuse(edit, NOT_APPLIED)
    else if (isMade(draft, edit, listed, sent, deletes)) draft.drop(edit)
    // Its folder's delete may have moved the feed on, so it can't be told; it goes out again.
    else if (edit.wish.folder && deletes.unconfirmed.has(edit.wish.folder)) edit.due = true
    else draft.refuse(edit, NOT_APPLIED)
    return
  }
  if (edit.wish.kind !== 'gone' && isMade(draft, edit, listed, sent, deletes)) draft.drop(edit)
  else edit.due = true
}

/** A follow that was refused goes in its folder if that exists, a new one it was refused with too. */
function findRefusedFolder(draft: Draft, { wish }: FeedEdit): void {
  if (wish.kind === 'gone' || !wish.folder || isListed(draft, wish.folder)) return
  const folder = draft.folderEdit(wish.folder)
  if (folder && !folder.refused) return
  const { folderName } = wish
  delete wish.folder
  delete wish.folderName
  const listed = draft.list.folders.find((f) => f.name === folderName)
  if (listed) wish.folder = listed.ref
}

/** Whether the list shows the wish, after everything else that was accepted with it. */
function isMade(
  draft: Draft,
  { wish }: FeedEdit,
  listed: ListedFeed,
  sent: Sent<FeedEdit['wish']> | undefined,
  deletes: Deletes
): boolean {
  if (wish.kind === 'gone') return false
  const sentPlace = sent && sent.wish.kind !== 'gone' ? sent.wish : undefined
  const accepted = sent?.status === 'accepted' ? sentPlace : undefined

  // Titles aren't compared once accepted: FreshRSS changes some punctuation in them.
  const titled =
    wish.title === undefined ||
    (sent !== undefined && wish.title === listed.title) ||
    (accepted !== undefined && accepted.title === wish.title)
  if (!titled) return false

  const { folder } = wish
  if (folder === undefined) return true
  if (folder !== null) return listed.folders.length === 1 && listed.folders[0] === folder
  if (draft.rules.unfiled) return listed.folders.length === 0
  // "No folder" is the server's default one, which nothing in the list marks.
  const sentTo = accepted?.folder
  return sentTo === null || (sentTo !== undefined && deletes.done.has(sentTo))
}
