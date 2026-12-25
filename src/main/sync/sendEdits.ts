// A sync's step for the reader's waiting feed and folder changes, and what the service's list then
// says about them (SPEC-sync-manage-feeds, rules 2 and 4 to 8). The rules are pure, in
// src/shared/sync/edits/; this asks them what to send, sends it, and saves what they make of the
// answer. The reader may change the queue during any request, so it is read again after each one.
import type { ErrorCode } from '../../shared/errors'
import {
  markSending,
  nextEdit,
  noteFollowed,
  refuseRename,
  resumeEdits,
  settleAnswer,
  settleList,
  TRIES
} from '../../shared/sync/edits/settle'
import type { EditAnswer } from '../../shared/sync/edits/settle'
import {
  listedFolder,
  type Edit,
  type RemoteEdit,
  type ServiceList
} from '../../shared/sync/edits/types'
import { feedFinder } from '../../shared/sync/edits/view'
import type { QueueState } from '../../shared/sync/edits/wishes'
import type { ManageRules } from '../../shared/sync/services'
import type { Db } from '../db/index'
import { writeSyncState } from '../db/sync'
import {
  readFolderCheck,
  readQueue,
  readRefetch,
  saveQueue,
  writeFolderCheck,
  writeRefetch
} from '../db/syncEdits'
import type { EditContext, RemoteStructure, SyncContext, SyncProvider } from './protocols/types'
import { SyncHttpError } from './transport'

/** After this many lost answers in a row the service is taken to be silent, and the rest wait. */
const MAX_LOST_IN_A_ROW = 2

/**
 * What an error says about the account's service as a whole: it can't be reached, or won't have
 * this account now. Anything else is about the one request, and the next may well work.
 */
export const isUnavailable = (error: unknown): boolean =>
  error instanceof SyncHttpError &&
  (error.unsent || error.error.code === 'sync-auth' || error.error.code === 'sync-rate-limit')

/** For the log: a code, or the error's name. A message could hold an address or a title. */
export const nameOfError = (error: unknown): string =>
  error instanceof SyncHttpError
    ? error.error.code
    : error instanceof Error
      ? error.name
      : typeof error

const throwIfAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
}

/** One account's queue during one sync. */
export interface EditSync {
  db: Db
  accountId: string
  rules: ManageRules
  provider: SyncProvider
  ctx: SyncContext
  /** The time new feeds are stored with. */
  stamp: string
  /** The rows whose change lost its answer in this sync (see `nextEdit`). */
  lost: Set<string>
  /** The check of a folder rename failed in this sync. */
  checkFailed: boolean
  /** Sends the queued read and starred changes. False when there was none to send. */
  push(): Promise<boolean>
  /** Called when the library changed. */
  onChange(): void
}

function save(sync: EditSync, edits: readonly Edit[], list?: ServiceList): void {
  const { db, accountId, rules, stamp } = sync
  if (saveQueue(db, accountId, rules, { edits, ...(list && { list }) }, stamp)) sync.onChange()
}

/** Every list is read whole until one is saved, as some services don't see a rename as a change. */
export function forgetValidators({ db, accountId, ctx }: EditSync): void {
  if (Object.keys(ctx.validators).length === 0) return
  for (const key of Object.keys(ctx.validators)) delete ctx.validators[key]
  writeSyncState(db, accountId, { validators: {} })
}

interface Attempt {
  answer: EditAnswer
  error?: unknown
}

/** Makes one change, and says what became of it when no answer about the change itself came. */
async function attempt(sync: EditSync, id: string, edit: RemoteEdit): Promise<Attempt> {
  const { db, accountId, provider, ctx } = sync
  let wasPartlyMade = false
  const editing: EditContext = {
    ...ctx,
    http: {
      request: async (request) => {
        const response = await ctx.http.request(request)
        if (request.method !== 'GET' && response.status < 400) wasPartlyMade = true
        return response
      }
    },
    saveCheck: (check) => {
      throwIfAborted(ctx.signal)
      writeFolderCheck(db, accountId, check)
    },
    saveFollowed: (remoteId) => {
      throwIfAborted(ctx.signal)
      save(sync, noteFollowed(readQueue(db, accountId).edits, id, remoteId))
    }
  }
  try {
    if (!provider.edit) throw new Error('the provider can’t make changes')
    return { answer: await provider.edit(editing, edit) }
  } catch (error) {
    throwIfAborted(ctx.signal)
    const partly = wasPartlyMade ? { partly: true } : {}
    if (isUnavailable(error))
      return { answer: { kind: 'stopped', cause: 'unavailable', ...partly }, error }
    // Its kind and code only: the change is the reader's own.
    console.warn('[sync] a feed or folder change got no clear answer', {
      kind: edit.kind,
      error: nameOfError(error)
    })
    const code: ErrorCode | null = error instanceof SyncHttpError ? error.error.code : null
    if (code === 'sync-server')
      return { answer: { kind: 'stopped', cause: 'server-error', ...partly }, error }
    return { answer: { kind: 'lost' }, error }
  }
}

/**
 * Finishes looking at a folder rename that was stopped halfway. False when it couldn't: nothing is
 * sent then, and `saveList` counts the failure.
 */
async function finishCheck(sync: EditSync): Promise<boolean> {
  const { db, accountId, provider, ctx } = sync
  const check = readFolderCheck(db, accountId)
  if (!check) return true
  const { from, to, tries } = check
  forgetValidators(sync)
  try {
    await provider.finishCheck?.(
      {
        ...ctx,
        saveCheck: (next) => {
          throwIfAborted(ctx.signal)
          writeFolderCheck(db, accountId, next, tries)
        }
      },
      { from, to }
    )
  } catch (error) {
    if (ctx.signal.aborted || isUnavailable(error)) throw error
    console.warn('[sync] couldn’t check a folder rename', { error: nameOfError(error) })
    sync.checkFailed = true
    return false
  }
  throwIfAborted(ctx.signal)
  writeFolderCheck(db, accountId, null)
  return true
}

/**
 * Sends the waiting changes that may go now, one after the other. True when all of them went out;
 * false when the service had trouble with one, and the rest should wait for another sync. Throws
 * when the service can't take changes at all, which ends the sync: they wait as they are.
 */
export async function sendEdits(sync: EditSync): Promise<boolean> {
  const { db, accountId, rules, ctx, lost } = sync
  const read = (): { rules: ManageRules; list: ServiceList | null; edits: Edit[] } => ({
    rules,
    ...readQueue(db, accountId)
  })

  const { edits } = read()
  if (edits.some((e) => e.sent?.status === 'sending')) save(sync, resumeEdits(edits))

  let lostInARow = 0
  for (;;) {
    throwIfAborted(ctx.signal)
    if (!(await finishCheck(sync))) return false
    const state = read()
    const next = nextEdit(state, lost)
    if (!next) return true
    // A favourite made meanwhile goes first, as the feed's articles may go with it (rule 2). The
    // reader may have changed the queue while it did.
    if (next.edit.kind === 'unsubscribe' && (await sync.push())) continue

    forgetValidators(sync)
    save(sync, markSending(state, next.id))
    const { answer, error } = await attempt(sync, next.id, next.edit)
    // The row stays marked as sent, and the next sync looks in the list for what became of it.
    throwIfAborted(ctx.signal)
    save(sync, settleAnswer(read(), next.id, answer))

    if (answer.kind === 'stopped') {
      // A service that says how long to leave it alone is left alone, and the wait is stored.
      const isToWait = error instanceof SyncHttpError && error.retryAfterMs !== undefined
      if (answer.cause === 'unavailable' || isToWait) throw error
      lost.add(next.id)
      return false
    }
    if (answer.kind !== 'lost') {
      lostInARow = 0
      continue
    }
    lost.add(next.id)
    lostInARow += 1
    if (lostInARow === MAX_LOST_IN_A_ROW) return false
  }
}

/** The service's list as the queue's rules know it. Folders without ids are known by their names. */
function listOf({ feeds, folders }: RemoteStructure): ServiceList {
  const names = new Set(feeds.flatMap((f) => f.folderNames))
  const listed = (folders ?? [...names].map((name) => ({ remoteId: name, name }))).map(
    ({ remoteId, name }) => ({ ref: listedFolder(remoteId), name })
  )
  const refs = new Map(listed.map(({ ref, name }) => [name, ref]))
  return {
    folders: listed,
    feeds: feeds.map(({ remoteId, title, feedUrl, siteUrl, iconUrl, folderNames }) => ({
      remoteId,
      title,
      url: feedUrl,
      siteUrl,
      ...(iconUrl !== undefined && { iconUrl }),
      folders: folderNames.map((name) => {
        const ref = refs.get(name)
        // Leaving the folder out would show the feed as moved, so the answer can't be used.
        if (!ref) throw new SyncHttpError({ code: 'sync-bad-response' })
        return ref
      })
    }))
  }
}

/**
 * Feeds the reader followed that this list has for the first time, or whose follow it confirms: a
 * lost one may have been listed before, under an address nobody could match to it (rule 21).
 */
function newlyFollowed(edits: readonly Edit[], before: ServiceList, list: ServiceList): string[] {
  const had = new Set(before.feeds.map((f) => f.remoteId))
  const find = feedFinder(list)
  return edits.flatMap((edit) => {
    // Any other change is about a feed the account had already.
    const feed = edit.subject === 'feed' ? find(edit) : undefined
    const isConfirmed = edit.sent?.wish.kind === 'follow' && edit.sent.status === 'accepted'
    return feed && (isConfirmed || !had.has(feed.remoteId)) ? [feed.remoteId] : []
  })
}

/**
 * Saves a list just read, with what it means for the changes that were sent. Call it in the
 * transaction that saves the rest of the step.
 */
export function saveList(sync: EditSync, structure: RemoteStructure): void {
  const { db, accountId, rules, provider } = sync
  const list = listOf(structure)
  const { list: before, edits } = readQueue(db, accountId)
  if (provider.feedEntries && before) {
    const followed = newlyFollowed(edits, before, list)
    if (followed.length > 0)
      writeRefetch(db, accountId, [...new Set([...readRefetch(db, accountId), ...followed])])
  }
  const settled = settleList({ rules, list: before, edits }, list)
  save(sync, sync.checkFailed ? countCheck(sync, { rules, list, edits: settled }) : settled, list)
}

/** A check that keeps failing while the list can be read is given up, so nothing waits for good. */
function countCheck({ db, accountId }: EditSync, state: QueueState): Edit[] {
  const check = readFolderCheck(db, accountId)
  if (!check) return [...state.edits]
  const tries = check.tries + 1
  writeFolderCheck(db, accountId, tries < TRIES ? check : null, tries)
  return tries < TRIES ? [...state.edits] : refuseRename(state, check)
}

/** Whether a change that may go now is waiting, once a list was saved. */
export const hasMoreToSend = ({ db, accountId, rules, lost }: EditSync): boolean =>
  nextEdit({ rules, ...readQueue(db, accountId) }, lost) !== null
