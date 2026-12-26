// Managing feeds and folders, whichever account they are in: what an account allows, the changes
// to Local (made here, on the library), and the parts a change to a sync account is sent in. The
// calls are in `useManage`, `stores/library` and `stores/sync`; the queue's rules are in main.
import {
  MAX_CHANGES,
  type FolderChoice,
  type ManageChange,
  type ManageProblem,
  type ManageReply,
  type ManageResult
} from '@shared/sync/manage'
import { SERVICES, type ManageRules } from '@shared/sync/services'
import { localFolderId } from '@shared/sync/ids'
import type { AccountSyncStatus } from '@shared/sync/types'
import type { LibraryMeta } from '@shared/types'
import type { AccountEntry } from './accounts'
import * as ops from './library'

/** What Raven's own library allows. */
export const LOCAL_RULES: ManageRules = {
  unfiled: true,
  severalFolders: false,
  emptyFolders: true,
  deletedFolderFeeds: 'unfiled',
  keepsStarred: false,
  folderName: null,
  uncheckedAddress: null
}

export type Management =
  | { state: 'ready'; rules: ManageRules }
  /** Its feeds and folders haven't been read yet, so there is nothing to change. */
  | { state: 'after-sync' }
  /** Raven can only read it; its feeds and folders are managed on the service. */
  | { state: 'on-service' }
  /** Raven has no way to sync it yet. */
  | { state: 'no-sync' }

export function managementOf(
  entry: AccountEntry,
  status: AccountSyncStatus | undefined,
  services: typeof SERVICES = SERVICES
): Management {
  if (entry.kind === 'local') return { state: 'ready', rules: LOCAL_RULES }
  const { protocol, manage } = services[entry.account.service]
  if (protocol === null) return { state: 'no-sync' }
  if (!manage) return { state: 'on-service' }
  return status?.canManage ? { state: 'ready', rules: manage } : { state: 'after-sync' }
}

/**
 * What came of asking for changes. Once they are saved, `reply` says later what became of them,
 * which for a sync account can take a minute. It never rejects.
 */
export type Started =
  { kind: 'saved'; reply: Promise<ManageReply> } | Exclude<ManageReply, { kind: 'made' }>

/** A change Local can make by itself. Following a feed also brings its articles (`subscribe`). */
export type LocalChange = Exclude<ManageChange, { kind: 'follow' }>

class Refusal extends Error {
  constructor(readonly why: ManageProblem) {
    super(why)
  }
}

/** The changes made to Local, all of them or none. */
export function applyLocally(
  lib: LibraryMeta,
  changes: readonly LocalChange[]
): { state: LibraryMeta; reply: ManageReply } {
  let state = lib
  const made = new Map<string, string>()

  const take = (result: ops.LibraryResult<'empty' | 'duplicate'>): string => {
    if (!result.ok) throw new Refusal(result.error === 'empty' ? 'name-empty' : 'name-taken')
    state = result.state
    return result.id
  }
  const folderId = (choice: FolderChoice): string | null => {
    if (choice === null) return null
    if ('id' in choice) return choice.id
    const id = made.get(choice.name) ?? take(ops.addFolder(state, choice.name))
    made.set(choice.name, id)
    return id
  }
  const apply = (change: LocalChange): ManageResult => {
    switch (change.kind) {
      case 'unsubscribe':
        state = ops.deleteFeeds(state, [change.feedId])
        break
      case 'edit-feed': {
        const { feedId, title, folder } = change
        if (!state.feeds.some((f) => f.id === feedId)) return { state: 'gone' }
        if (folder !== undefined) {
          const id = folderId(folder) // before `state` is read: it may make the folder
          state = ops.moveFeeds(state, [feedId], id)
        }
        if (title !== undefined) {
          const renamed = ops.updateFeed(state, feedId, { title })
          if (!renamed.ok) throw new Refusal('name-empty')
          state = renamed.state
        }
        break
      }
      case 'new-folder':
        take(ops.addFolder(state, change.name))
        break
      case 'rename-folder':
        if (!state.folders.some((f) => f.id === change.folderId)) return { state: 'gone' }
        take(ops.renameFolder(state, change.folderId, change.name))
        break
      case 'delete-folder':
        state = ops.deleteFolder(state, change.folderId)
        break
    }
    return { state: 'done' }
  }

  try {
    return { reply: { kind: 'made', results: changes.map(apply) }, state }
  } catch (error) {
    if (error instanceof Refusal) return { state: lib, reply: { kind: 'failed', why: error.why } }
    throw error
  }
}

/**
 * The calls a long list of changes goes in. A folder the first one makes is there for the rest, so
 * they name it by its id, except in a trial, which makes nothing.
 */
export function inParts(
  accountId: string,
  changes: readonly ManageChange[],
  { isTrial = false } = {}
): ManageChange[][] {
  const parts: ManageChange[][] = []
  for (let i = 0; i < changes.length; i += MAX_CHANGES)
    parts.push(changes.slice(i, i + MAX_CHANGES))
  if (isTrial) return parts
  const isThere = (change: ManageChange): ManageChange =>
    change.kind === 'edit-feed' && change.folder && 'name' in change.folder
      ? { ...change, folder: { id: localFolderId(accountId, change.folder.name.trim()) } }
      : change
  return parts.map((part, i) => (i === 0 ? part : part.map(isThere)))
}

/**
 * Where a folder that was there before is now: itself, or what it was renamed to, which gives a
 * synced folder another id. Null once it is gone. A rename is told by its feeds, whichever app
 * renamed it: they are in one folder that wasn't there before. Some can show in a folder that was,
 * because where a feed is in several folders Raven shows one.
 */
export function folderNow(before: LibraryMeta, now: LibraryMeta, id: string): string | null {
  if (now.folders.some((f) => f.id === id)) return id
  const wasThere = new Set(before.folders.map((f) => f.id))
  const added = now.folders.filter((f) => !wasThere.has(f.id)).map((f) => f.id)
  const held = new Set(before.feeds.filter((f) => f.folderId === id).map((f) => f.id))
  const holders = new Set(now.feeds.filter((f) => held.has(f.id)).map((f) => f.folderId))
  if (held.size > 0) {
    const names = added.filter((a) => holders.has(a))
    return names.length === 1 && !holders.has(null) ? names[0] : null
  }
  const isEmpty = (a: string): boolean => !now.feeds.some((f) => f.folderId === a)
  return added.length === 1 && isEmpty(added[0]) ? added[0] : null
}

/** The folder a dialog starts from for a new feed; undefined is the server's own default. */
export function firstChoice(
  rules: ManageRules,
  folders: readonly { id: string }[],
  open?: string
): FolderChoice | undefined {
  if (open !== undefined && folders.some((f) => f.id === open)) return { id: open }
  if (rules.unfiled) return null
  if (folders.length > 0) return { id: folders[0].id }
  // The service can't add a feed without one, so it has to be named.
  return rules.deletedFolderFeeds === 'ask' ? { name: '' } : undefined
}

/** Whether a dialog can go on with this choice: a new folder needs a name. */
export const isChosen = (choice: FolderChoice | undefined): boolean =>
  !choice || !('name' in choice) || choice.name.trim() !== ''

/** One answer for all the parts; `sizes` says how many changes each held. */
export function joinReplies(
  replies: readonly ManageReply[],
  sizes: readonly number[]
): ManageReply {
  const asked = replies.flatMap((r) => (r.kind === 'ask-folders' ? r.feeds : []))
  if (asked.length > 0) return { kind: 'ask-folders', feeds: asked }
  if (replies[0]?.kind === 'failed') return replies[0]
  return {
    kind: 'made',
    results: replies.flatMap((r, i) =>
      r.kind === 'made'
        ? r.results
        : Array.from({ length: sizes[i] }, (): ManageResult => ({ state: 'gone' }))
    )
  }
}

export interface Tally {
  done: number
  waiting: number
  notConfirmed: number
  /** Refused by the service, or about a feed or folder it no longer has. */
  failed: number
}

export function tally(results: readonly ManageResult[]): Tally {
  const count = (...states: ManageResult['state'][]): number =>
    results.filter((r) => states.includes(r.state)).length
  return {
    done: count('done'),
    waiting: count('waiting'),
    notConfirmed: count('not-confirmed'),
    failed: count('refused', 'gone')
  }
}
