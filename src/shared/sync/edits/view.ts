// What Raven shows for a sync account: the service's last list with the waiting changes applied
// (rule 9). It is always worked out from the two, so an undo, a refusal and a new list need no
// code of their own here. Refused changes don't count: Raven shows what the service has.
import type { ManageRules } from '../services'
import {
  isNewFolder,
  remoteFolderOf,
  type Edit,
  type FeedEdit,
  type FolderEdit,
  type FolderRef,
  type ListedFeed,
  type ListedFolder,
  type ServiceList
} from './types'

export interface ViewFeed {
  remoteId?: string
  url: string
  title: string
  siteUrl: string
  iconUrl?: string
  /** Each of them is in the view's `folders`. Empty for a hidden feed. */
  folders: FolderRef[]
  /** `hidden` waits to be unsubscribed; `to-add` isn't on the service yet. */
  state: 'listed' | 'hidden' | 'to-add'
}

export interface QueueView {
  feeds: ViewFeed[]
  /** The folders shown, under the names shown. */
  folders: ListedFolder[]
}

/** Finds the listed feed an edit is about. A follow has only an address until it is answered. */
export function feedFinder(list: ServiceList): (edit: FeedEdit) => ListedFeed | undefined {
  const byId = new Map<string, ListedFeed>()
  const byUrl = new Map<string, ListedFeed>()
  for (const feed of list.feeds) {
    if (!byId.has(feed.remoteId)) byId.set(feed.remoteId, feed)
    if (!byUrl.has(feed.url)) byUrl.set(feed.url, feed)
  }
  return ({ remoteId, url, wish }) => {
    const known = remoteId === undefined ? undefined : byId.get(remoteId)
    if (known) return known
    return remoteId === undefined || wish.kind === 'follow' ? byUrl.get(url) : undefined
  }
}

const isWaiting = (edit: Edit): boolean => !edit.refused

/** The name Raven shows for a folder, or null when nothing says what it is called. */
function folderNamer(
  rules: ManageRules,
  list: ServiceList,
  folderEdits: readonly FolderEdit[]
): (ref: FolderRef) => string | null {
  const names = new Map(list.folders.map(({ ref, name }) => [ref, name]))
  for (const { ref, wish } of folderEdits) if (wish.kind === 'name') names.set(ref, wish.name)
  // Where folders exist only through their feeds, putting a feed in an unlisted one makes it.
  return (ref) => names.get(ref) ?? (rules.emptyFolders ? null : remoteFolderOf(ref))
}

/** Where feeds end up once the waiting folder deletes are done. */
function deleteFollower(
  rules: ManageRules,
  folderEdits: readonly FolderEdit[]
): (refs: readonly FolderRef[]) => FolderRef[] {
  const deleted = new Map<FolderRef, FolderRef | undefined>()
  for (const { ref, wish } of folderEdits) if (wish.kind === 'gone') deleted.set(ref, wish.to)

  const endOf = (start: FolderRef): FolderRef | undefined => {
    const passed = new Set<FolderRef>()
    let ref: FolderRef | undefined = start
    while (ref !== undefined && deleted.has(ref)) {
      if (rules.deletedFolderFeeds !== 'ask' || passed.has(ref)) return undefined
      passed.add(ref)
      ref = deleted.get(ref)
    }
    return ref
  }
  return (refs) => [...new Set(refs.map(endOf).filter((ref) => ref !== undefined))]
}

/** Null without a stored list: a missing list is never taken for an empty one. */
export function viewOf(
  rules: ManageRules,
  list: ServiceList | null,
  edits: readonly Edit[]
): QueueView | null {
  if (!list) return null
  const waiting = edits.filter(isWaiting)
  const folderEdits = waiting.filter((edit) => edit.subject === 'folder')
  const nameOf = folderNamer(rules, list, folderEdits)
  const afterDeletes = deleteFollower(rules, folderEdits)

  const placeOf = (edit: FeedEdit | undefined, listed: readonly FolderRef[]): FolderRef[] => {
    const wished = edit && edit.wish.kind !== 'gone' ? edit.wish.folder : undefined
    if (wished !== undefined) {
      const place = afterDeletes(wished === null ? [] : [wished])
      if (place.every((ref) => nameOf(ref) !== null)) return place
    }
    return afterDeletes(listed).filter((ref) => nameOf(ref) !== null)
  }

  const findListed = feedFinder(list)
  const editOf = new Map<ListedFeed, FeedEdit>()
  const toAdd: ViewFeed[] = []
  for (const edit of waiting) {
    if (edit.subject !== 'feed') continue
    const listed = findListed(edit)
    if (listed) editOf.set(listed, edit)
    else if (edit.wish.kind === 'follow')
      toAdd.push({
        ...(edit.remoteId !== undefined && { remoteId: edit.remoteId }),
        url: edit.url,
        title: edit.wish.title ?? edit.url,
        siteUrl: '',
        folders: placeOf(edit, []),
        state: 'to-add'
      })
  }

  const feeds = list.feeds.map((feed): ViewFeed => {
    const edit = editOf.get(feed)
    if (edit?.wish.kind === 'gone') {
      const title = edit.wish.before?.title ?? feed.title
      return { ...feed, title, folders: [], state: 'hidden' }
    }
    const title = edit?.wish.title ?? feed.title
    return { ...feed, title, folders: placeOf(edit, feed.folders), state: 'listed' }
  })
  feeds.push(...toAdd)

  const used = new Set(feeds.flatMap((feed) => feed.folders))
  const deleted = new Set(folderEdits.filter((e) => e.wish.kind === 'gone').map((e) => e.ref))
  const refs = new Set([
    ...list.folders.map((folder) => folder.ref),
    ...folderEdits.map((edit) => edit.ref).filter(isNewFolder),
    ...used
  ])
  const folders: ListedFolder[] = []
  for (const ref of refs) {
    const name = nameOf(ref)
    if (name !== null && !deleted.has(ref) && (rules.emptyFolders || used.has(ref)))
      folders.push({ ref, name })
  }
  return { feeds, folders }
}

/**
 * The names a folder can't be given. `shown` are those the reader sees or has just made; `listed`
 * are the rest: only in the service's last list, or held until a rename or delete is confirmed.
 * `except` leaves out one folder's own names, which it may be given back.
 */
export function namesInUse(
  rules: ManageRules,
  list: ServiceList,
  edits: readonly Edit[],
  except?: FolderRef
): { shown: Set<string>; listed: Set<string> } {
  const shown = new Set<string>()
  for (const { ref, name } of viewOf(rules, list, edits)?.folders ?? [])
    if (ref !== except) shown.add(name)

  const held: string[] = []
  for (const { ref, name } of list.folders) if (ref !== except) held.push(name)
  for (const edit of edits) {
    if (edit.subject !== 'folder' || edit.ref === except) continue
    const { ref, wish, sent } = edit
    // Sent without an answer, so the service may use the name even if the change was refused.
    if (sent?.wish.kind === 'name') held.push(sent.wish.name)
    if (edit.refused) continue
    if (wish.kind === 'name') {
      if (isNewFolder(ref)) shown.add(wish.name)
      else held.push(wish.name)
    }
    const remote = remoteFolderOf(ref)
    if (!rules.emptyFolders && remote !== null) held.push(remote)
  }
  return { shown, listed: new Set(held.filter((name) => !shown.has(name))) }
}
