// What the reader does to a sync account's feeds and folders, as changes to the queue: rules 1, 13,
// 14, 25, 30 and 31 of SPEC-sync-manage-feeds. Nothing here is sent; see settle.ts for that.
import { foldName } from '../../i18n/format'
import type { ManageRules } from '../services'
import { Draft, isEmptyWish, type QueueState } from './draft'
import {
  isNewFolder,
  newFolder,
  remoteFolderOf,
  type Edit,
  type FeedEdit,
  type FeedPlace,
  type FeedWish,
  type FolderEdit,
  type FolderRef,
  type FolderWish,
  type ListedFeed,
  type ListedFolder
} from './types'
import { namesInUse, viewOf, type QueueView, type ViewFeed } from './view'

export type { QueueState } from './draft'

/**
 * The feed a change is about. A service may list two with one address, so the id of the one the
 * reader sees comes first; a feed still waiting to be added has no id.
 */
export interface FeedTarget {
  url: string
  remoteId?: string
}

export type ReaderChange =
  /** `folder` left out is the service's own choice, where it has one. */
  | { kind: 'follow'; url: string; title?: string; folder?: FolderRef | null }
  | ({ kind: 'unsubscribe' } & FeedTarget)
  | ({ kind: 'edit-feed'; title?: string; folder?: FolderRef | null } & FeedTarget)
  /** Where folders can't be empty, the change that puts a feed in it comes straight after. */
  | { kind: 'new-folder'; name: string }
  | { kind: 'rename-folder'; ref: FolderRef; name: string }
  | { kind: 'delete-folder'; ref: FolderRef; to?: FolderRef }

export type NameProblem =
  | 'name-empty'
  | 'name-comma'
  | 'name-too-long'
  | 'name-taken'
  /** Only the service still has it; it is free once the waiting changes are sent. */
  | 'name-taken-until-sent'

export type WishProblem =
  | NameProblem
  /** The account's list was never read, so there is nothing to change. */
  | 'no-list'
  | 'not-found'
  | 'last-folder'
  /** The service needs a folder for the feed, or for the feeds of a deleted folder. */
  | 'needs-folder'
  /** It is being sent, or was sent and isn't confirmed. */
  | 'busy'
  /** The same change can't work again: the dialog has to be opened for another answer. */
  | 'needs-answer'

export type WishResult =
  /** `folder` is the reference of a folder just made. */
  { ok: true; edits: Edit[]; folder?: FolderRef } | { ok: false; why: WishProblem }

export interface RetryAnswer {
  name?: string
  to?: FolderRef
  folder?: FolderRef | null
}

const failed = (why: WishProblem): WishResult => ({ ok: false, why })

function finish(draft: Draft): WishResult {
  draft.dropUnusedFolders()
  return { ok: true, edits: draft.edits }
}

const union = (...lists: Array<readonly FolderRef[]>): FolderRef[] => [...new Set(lists.flat())]

const escapedBytes = (name: string): number =>
  new TextEncoder().encode(
    name.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? '&quot;')
  ).length

/** What is wrong with a name for a folder, or null. `except` is the folder it is for, if any. */
export function folderNameProblem(
  { rules, list, edits }: QueueState,
  name: string,
  except?: FolderRef
): NameProblem | 'no-list' | null {
  if (!list) return 'no-list'
  if (name.trim() === '') return 'name-empty'
  if (isTooLong(rules, name.trim())) return 'name-too-long'
  if (rules.folderName && !rules.folderName.commas && name.includes(',')) return 'name-comma'
  const { shown, listed } = namesInUse(rules, list, edits, except)
  const isIn = (names: Set<string>): boolean =>
    [...names].some((used) => foldName(used) === foldName(name.trim()))
  if (isIn(shown)) return 'name-taken'
  return isIn(listed) ? 'name-taken-until-sent' : null
}

function isTooLong({ folderName }: ManageRules, name: string): boolean {
  if (!folderName) return false
  const length = folderName.unit === 'characters' ? [...name].length : escapedBytes(name)
  return length > folderName.max
}

/**
 * The folders a move would take a feed out of without the reader knowing: Raven shows one folder
 * per feed. `known` are those it shows and those the reader agreed to leave before. The reader is
 * asked about the rest before the move is saved (rule 25). The service's list counts as well as
 * what Raven shows, because a waiting move or folder delete hides the folders the feed is still in.
 */
export function unshownFolders(
  { rules, list, edits }: QueueState,
  of: FeedTarget,
  target: FolderRef | null,
  known: readonly FolderRef[]
): ListedFolder[] {
  const view = viewOf(rules, list, edits)
  const feed = view && shownFeed(view, of)
  if (!rules.severalFolders || !list || !feed) return []
  const listed = list.feeds.find((f) => f.remoteId === feed.remoteId)
  const isIn = new Set([...(listed?.folders ?? []), ...feed.folders])
  const names = new Map([...list.folders, ...view.folders].map(({ ref, name }) => [ref, name]))
  return [...isIn]
    .filter((ref) => ref !== target && !known.includes(ref))
    .map((ref) => ({ ref, name: names.get(ref) ?? remoteFolderOf(ref) ?? '' }))
}

export function applyWish(state: QueueState, change: ReaderChange, id: string): WishResult {
  if (!state.list) return failed('no-list')
  const draft = new Draft(state, state.list)
  switch (change.kind) {
    case 'follow':
      return follow(draft, change, id)
    case 'unsubscribe':
      return unsubscribe(draft, change, id)
    case 'edit-feed':
      return editFeed(draft, change, id)
    case 'new-folder':
      return makeFolder(draft, change.name, id)
    case 'rename-folder':
      return renameFolder(draft, change.ref, change.name, id)
    case 'delete-folder':
      return deleteFolder(draft, change.ref, change.to, id)
  }
}

const listedAt = (draft: Draft, { url, remoteId }: FeedTarget): ListedFeed | undefined =>
  draft.list.feeds.find((f) => (remoteId === undefined ? f.url === url : f.remoteId === remoteId))

/** The feed the reader sees. One with an id is never taken for another at the same address. */
function shownFeed(view: QueueView, { url, remoteId }: FeedTarget): ViewFeed | undefined {
  const isKnown = remoteId !== undefined && view.feeds.some((f) => f.remoteId === remoteId)
  return view.feeds.find(
    (f) => f.state !== 'hidden' && (isKnown ? f.remoteId === remoteId : f.url === url)
  )
}

/**
 * The feed's edit for a new change to go in. A refused one makes way for it, unless some of it was
 * sent: that is still to be seen in a list, so only its wish goes.
 */
function openFeedEdit(draft: Draft, target: FeedTarget): FeedEdit | undefined {
  const listed = listedAt(draft, target)
  const isOfFeed = (e: FeedEdit): boolean => {
    const its = listed && draft.listedFeed(e)
    return its ? its === listed : e.url === target.url
  }
  for (const edit of draft.feedEdits.filter((e) => isOfFeed(e) && e.refused)) {
    if (!edit.sent) draft.drop(edit)
    else draft.wish(edit, { kind: edit.remoteId === undefined ? 'follow' : 'edit' })
  }
  return draft.feedEdits.find(isOfFeed)
}

function wishForFeed(draft: Draft, target: FeedTarget, wish: FeedWish, id: string): FeedEdit {
  const existing = openFeedEdit(draft, target)
  if (existing) {
    draft.wish(existing, wish)
    return existing
  }
  const remoteId = listedAt(draft, target)?.remoteId
  const edit: FeedEdit = {
    id,
    subject: 'feed',
    url: target.url,
    ...(remoteId !== undefined && { remoteId }),
    wish,
    due: true,
    leaves: [],
    lost: false,
    tries: 0
  }
  draft.edits.push(edit)
  return edit
}

/** Raven put the feed there, or the reader sees it there or was asked: a move may take it out. */
function agreeToLeave(draft: Draft, edit: FeedEdit): void {
  const sent = edit.sent?.wish
  const put = sent && sent.kind !== 'gone' && sent.folder ? [sent.folder] : []
  edit.leaves = union(edit.leaves, draft.listedFeed(edit)?.folders ?? [], put)
}

/** Whether a feed can be put in a folder: it is shown or listed, and not about to be deleted. */
function canHoldFeeds(draft: Draft, ref: FolderRef): boolean {
  const edit = draft.folderEdit(ref)
  if (edit) return edit.wish.kind === 'name' && !edit.refused
  return (
    draft.list.folders.some((f) => f.ref === ref) || draft.view().folders.some((f) => f.ref === ref)
  )
}

/** The folder part of a wish, or what is wrong with it. */
function placeIn(draft: Draft, folder: FolderRef | null): FeedPlace | 'not-found' {
  if (folder === null) return { folder }
  if (!canHoldFeeds(draft, folder)) return 'not-found'
  const made = isNewFolder(folder) ? draft.folderEdit(folder)?.wish : undefined
  return { folder, ...(made?.kind === 'name' && { folderName: made.name }) }
}

function follow(
  draft: Draft,
  { url, title, folder }: Extract<ReaderChange, { kind: 'follow' }>,
  id: string
): WishResult {
  const current = draft.feedEdits.find((e) => e.url === url && !e.refused)
  if (current?.wish.kind === 'gone' && !current.sent) {
    takeBack(draft, current)
    return finish(draft)
  }
  // Already followed, and nothing says otherwise.
  if (current?.wish.kind !== 'gone' && listedAt(draft, { url })) return finish(draft)
  // Where a feed must be in a folder, "none" leaves it to the service, which may have no default.
  const wanted = folder === null && !draft.rules.unfiled ? undefined : folder
  if (wanted === undefined && draft.rules.deletedFolderFeeds === 'ask')
    return failed('needs-folder')
  const place = wanted === undefined ? {} : placeIn(draft, wanted)
  if (place === 'not-found') return failed('not-found')
  const wish: FeedWish = { kind: 'follow', ...(title !== undefined && { title }), ...place }
  agreeToLeave(draft, wishForFeed(draft, { url }, wish, id))
  return finish(draft)
}

function unsubscribe(draft: Draft, target: FeedTarget, id: string): WishResult {
  const feed = shownFeed(draft.view(), target)
  if (!feed) return failed('not-found')
  const existing = openFeedEdit(draft, feed)
  if (existing?.wish.kind === 'follow' && !existing.sent) {
    draft.drop(existing)
    return finish(draft)
  }
  const before = existing && existing.wish.kind !== 'gone' ? existing.wish : undefined
  const wish: FeedWish = { kind: 'gone', ...(before && !isEmptyWish(before) && { before }) }
  wishForFeed(draft, feed, wish, id)
  return finish(draft)
}

function editFeed(
  draft: Draft,
  { title, folder, ...target }: Extract<ReaderChange, { kind: 'edit-feed' }>,
  id: string
): WishResult {
  const feed = shownFeed(draft.view(), target)
  if (!feed) return failed('not-found')
  if (folder === null && !draft.rules.unfiled) return failed('needs-folder')
  const place = folder === undefined ? {} : placeIn(draft, folder)
  if (place === 'not-found') return failed('not-found')

  const current = openFeedEdit(draft, feed)?.wish
  const wish: FeedWish = current && current.kind !== 'gone' ? { ...current } : { kind: 'edit' }
  if (folder !== undefined) delete wish.folderName
  Object.assign(wish, title !== undefined && { title }, place)
  const edit = wishForFeed(draft, feed, wish, id)
  if (folder !== undefined) agreeToLeave(draft, edit)
  return finish(draft)
}

function addFolderEdit(draft: Draft, ref: FolderRef, wish: FolderWish, id: string): FolderEdit {
  const edit: FolderEdit = { id, subject: 'folder', ref, wish, due: true, lost: false, tries: 0 }
  draft.edits.push(edit)
  return edit
}

function makeFolder(draft: Draft, name: string, id: string): WishResult {
  const problem = folderNameProblem(draft, name)
  if (problem) return failed(problem)
  const folder = newFolder(id)
  addFolderEdit(draft, folder, { kind: 'name', name: name.trim() }, id)
  // Not `finish`: nothing is in it yet, and the change that puts a feed in it comes next.
  return { ok: true, edits: draft.edits, folder }
}

/** As for a feed: a refused edit makes way for the new change. */
function openFolderEdit(draft: Draft, ref: FolderRef): FolderEdit | undefined {
  for (const edit of draft.folderEdits) {
    if (edit.ref !== ref || !edit.refused || isNewFolder(ref)) continue
    if (edit.sent) delete edit.refused
    else draft.drop(edit)
  }
  return draft.folderEdit(ref)
}

const isShownFolder = (draft: Draft, ref: FolderRef): boolean =>
  draft.view().folders.some((f) => f.ref === ref)

function renameFolder(draft: Draft, ref: FolderRef, name: string, id: string): WishResult {
  if (!isShownFolder(draft, ref)) return failed('not-found')
  const problem = folderNameProblem(draft, name, ref)
  if (problem) return failed(problem)
  const wish: FolderWish = { kind: 'name', name: name.trim() }
  const existing = openFolderEdit(draft, ref)
  const listed = draft.list.folders.find((f) => f.ref === ref)
  if (listed?.name === wish.name && !existing?.sent) {
    if (existing) draft.drop(existing)
    return finish(draft)
  }
  if (existing) draft.wish(existing, wish)
  else addFolderEdit(draft, ref, wish, id)
  nameFolderInWishes(draft, ref, wish.name)
  return finish(draft)
}

/** Wishes for a new folder carry its name, which they need if it is refused. */
function nameFolderInWishes(draft: Draft, ref: FolderRef, name: string): void {
  if (!isNewFolder(ref)) return
  for (const { wish } of draft.feedEdits) {
    const place = wish.kind === 'gone' ? wish.before : wish
    if (place?.folder === ref) place.folderName = name
  }
}

/** What stands in the way of deleting a folder with its feeds going to `to`, or null. */
function deleteProblem(
  draft: Draft,
  ref: FolderRef,
  to: FolderRef | undefined
): WishProblem | null {
  if (draft.rules.deletedFolderFeeds !== 'ask') return null
  if (!draft.view().folders.some((f) => f.ref !== ref)) return 'last-folder'
  if (to !== undefined) return to !== ref && canHoldFeeds(draft, to) ? null : 'not-found'
  // The list counts too: a feed waiting to leave the folder is still in it.
  const holds = [...draft.view().feeds, ...draft.list.feeds].some((f) => f.folders.includes(ref))
  return holds ? 'needs-folder' : null
}

function deleteFolder(
  draft: Draft,
  ref: FolderRef,
  to: FolderRef | undefined,
  id: string
): WishResult {
  if (!isShownFolder(draft, ref)) return failed('not-found')
  const problem = deleteProblem(draft, ref, to)
  if (problem) return failed(problem)
  const wish: FolderWish = { kind: 'gone', ...(to !== undefined && { to }) }
  const existing = openFolderEdit(draft, ref)
  if (!existing) addFolderEdit(draft, ref, wish, id)
  else if (isNewFolder(ref) && !existing.sent) draft.giveUpFolder(existing, { deleted: true, to })
  else draft.wish(existing, wish)
  return finish(draft)
}

/** Off once the change is being sent, was sent, or was refused (rule 13). */
export const canUndo = (edit: Edit): boolean => !edit.sent && !edit.refused

function takeBack(draft: Draft, edit: Edit): void {
  if (edit.subject === 'folder') {
    if (isNewFolder(edit.ref)) draft.giveUpFolder(edit, { deleted: false })
    else draft.drop(edit)
  } else if (edit.wish.kind === 'gone' && edit.wish.before) {
    draft.wish(edit, edit.wish.before)
  } else {
    draft.drop(edit)
  }
}

/** Takes back the latest kind of wish for a feed or folder (rule 13). */
export function undoWish(state: QueueState, id: string): WishResult {
  if (!state.list) return failed('no-list')
  const draft = new Draft(state, state.list)
  const edit = draft.edits.find((e) => e.id === id)
  if (!edit) return failed('not-found')
  if (!canUndo(edit)) return failed('busy')
  takeBack(draft, edit)
  return finish(draft)
}

/** How many other changes an undo takes back or sends elsewhere, for the reader to know first. */
export function undoAffects(state: QueueState, id: string): number {
  const edit = state.edits.find((e) => e.id === id)
  if (edit?.subject !== 'folder' || !isNewFolder(edit.ref)) return 0
  const result = undoWish(state, id)
  if (!result.ok) return 0
  const left = new Map(result.edits.map((e) => [e.id, JSON.stringify(e)]))
  return state.edits.filter((e) => e.id !== id && left.get(e.id) !== JSON.stringify(e)).length
}

/** Forgets a refused change: Raven shows what the service has already. */
export function discardWish(state: QueueState, id: string): WishResult {
  if (!state.list) return failed('no-list')
  const draft = new Draft(state, state.list)
  const edit = draft.edits.find((e) => e.id === id)
  if (!edit) return failed('not-found')
  if (!edit.refused || edit.sent) return failed('busy')
  draft.drop(edit)
  return finish(draft)
}

/** Sends a refused change again, with another answer where the same one can't succeed (rule 31). */
export function retryWish(state: QueueState, id: string, answer: RetryAnswer = {}): WishResult {
  if (!state.list) return failed('no-list')
  const draft = new Draft(state, state.list)
  const edit = draft.edits.find((e) => e.id === id)
  if (!edit) return failed('not-found')
  if (!edit.refused || edit.sent) return failed('busy')
  const problem =
    edit.subject === 'feed' ? retryFeed(draft, edit, answer) : retryFolder(draft, edit, answer)
  return problem ? failed(problem) : finish(draft)
}

function retryFolder(draft: Draft, edit: FolderEdit, answer: RetryAnswer): WishProblem | null {
  const { ref, wish, refused } = edit
  if (!isNewFolder(ref) && !draft.list.folders.some((f) => f.ref === ref)) {
    draft.drop(edit)
    return null
  }
  if (wish.kind === 'gone') {
    const problem = deleteProblem(draft, ref, answer.to)
    if (problem) return problem === 'needs-folder' ? 'needs-answer' : problem
    draft.wish(edit, { kind: 'gone', ...(answer.to !== undefined && { to: answer.to }) })
    return null
  }
  const name = answer.name ?? wish.name
  const problem = folderNameProblem(draft, name, ref)
  const sameNameFails = refused === 'sync-folder-exists' || refused === 'sync-folder-name'
  if (answer.name === undefined && (sameNameFails || problem)) return 'needs-answer'
  if (problem) return problem
  draft.wish(edit, { kind: 'name', name: name.trim() })
  nameFolderInWishes(draft, ref, name.trim())
  if (isNewFolder(ref)) retryRefusedWith(draft, ref, refused)
  return null
}

/** What was refused only because its new folder was goes again with it. */
function retryRefusedWith(draft: Draft, ref: FolderRef, code: Edit['refused']): void {
  for (const edit of draft.edits) {
    if (edit.refused !== code) continue
    const { wish } = edit
    const goesTo =
      wish.kind === 'gone' ? 'to' in wish && wish.to : wish.kind !== 'name' && wish.folder
    if (goesTo !== ref) continue
    const listed = edit.subject === 'feed' ? draft.listedFeed(edit) : undefined
    if (edit.subject === 'feed' && listed) draft.followed(edit, listed)
    draft.wish(edit, edit.wish)
  }
}

function retryFeed(draft: Draft, edit: FeedEdit, answer: RetryAnswer): WishProblem | null {
  const listed = draft.listedFeed(edit)
  if (!listed && edit.wish.kind !== 'follow') {
    draft.drop(edit)
    return null
  }
  if (edit.wish.kind === 'gone') {
    forgetLostFolder(draft, edit.wish)
    draft.wish(edit, edit.wish)
    return null
  }
  // Being asked about the feed's folders again is the point of this refusal (rule 25).
  if (edit.refused === 'sync-folders-changed' && answer.folder === undefined) return 'needs-answer'
  if (listed) draft.followed(edit, listed)
  const wish = { ...edit.wish }
  const isNewToReader = (ref: FolderRef): boolean =>
    ref !== wish.folder && !edit.leaves.includes(ref)
  const mayAsk = answer.folder === undefined && wish.folder !== undefined
  if (mayAsk && listed && listed.folders.length > 1 && listed.folders.some(isNewToReader))
    return 'needs-answer'

  const folder = answer.folder === undefined ? folderAgain(draft, wish) : answer.folder
  if (folder === 'needs-answer') return folder
  if (folder === null && !draft.rules.unfiled && answer.folder === null) return 'needs-folder'
  if (folder !== undefined) {
    const place = placeIn(draft, folder)
    if (place === 'not-found') return 'not-found'
    delete wish.folderName
    Object.assign(wish, place)
  }
  const needsFolder = wish.kind === 'follow' && draft.rules.deletedFolderFeeds === 'ask'
  if (needsFolder && !wish.folder) return 'needs-answer'
  if (isEmptyWish(wish)) {
    draft.drop(edit)
    return null
  }
  draft.wish(edit, wish)
  if (listed) edit.leaves = union(edit.leaves, listed.folders)
  return null
}

/** While an unsubscribe was refused, the new folder its Undo would put the feed in may have gone. */
function forgetLostFolder(draft: Draft, wish: Extract<FeedWish, { kind: 'gone' }>): void {
  const { before } = wish
  if (!before?.folder || !isNewFolder(before.folder) || draft.folderEdit(before.folder)) return
  delete before.folder
  delete before.folderName
  if (isEmptyWish(before)) delete wish.before
}

/** The folder of a refused wish, if a feed can still go there. A new one may have to be made again. */
function folderAgain(
  draft: Draft,
  { folder, folderName }: FeedPlace
): FolderRef | null | undefined | 'needs-answer' {
  if (!folder || canHoldFeeds(draft, folder)) return folder
  if (!isNewFolder(folder) || folderName === undefined) return 'needs-answer'
  const existing = draft.view().folders.find((f) => f.name === folderName)
  if (existing) return existing.ref
  // Its own edit is still there to be tried again, or the name can't be used.
  if (draft.folderEdit(folder) || folderNameProblem(draft, folderName)) return 'needs-answer'
  const id = folder.slice(1)
  if (draft.edits.some((e) => e.id === id)) return 'needs-answer'
  addFolderEdit(draft, folder, { kind: 'name', name: folderName }, id)
  return folder
}
