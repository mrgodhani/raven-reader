// Changes to a Miniflux account's feeds and folders (SPEC-sync-manage-feeds). A folder is a
// Miniflux category, known by its id. Every feed is in exactly one, and an empty one stays.
//
// What Miniflux answers, from its source (2.3.7):
// - `400` with a message: it won't make the change. Which reason it was is only in the message,
//   in the server's own words, so Raven looks at the account instead and never reads them.
// - `404` with a message: the feed or folder in the path isn't there.
// - `500` with a message to a follow: it couldn't fetch the feed, or has it already under the
//   address this one redirects to. To anything else a `500` is the server's own trouble.
// The same statuses without Miniflux's message come from something in front of the server, such as
// a proxy while the server restarts. They say nothing about the change and are thrown.
//
// A success is checked as well: a sign-in or maintenance page can come with status 200.
//
// Deleting a category deletes its feeds and all their articles, starred ones included. So a folder
// is deleted only straight after the server has said that it is empty (rule 28). That alone isn't
// enough just after a feed left it: see `RefreshGuard`.
import type { ErrorCode } from '../../../../shared/errors'
import type {
  RemoteEdit,
  RemoteEditResult,
  RemoteFolder
} from '../../../../shared/sync/edits/types'
import { SUBSCRIBE_TIMEOUT_MS } from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'
import type { EditContext, SyncContext, SyncRequest, SyncResponse } from '../types'
import {
  expectId,
  expectNoContent,
  isErrorAnswer,
  isId,
  jsonId,
  parseCategories,
  parseCategory,
  parseCreatedFeed,
  parseFeeds,
  type WireCategory,
  type WireFeed
} from './map'

export const FEEDS = '/v1/feeds'
export const CATEGORIES = '/v1/categories'

/** Longer than Miniflux gives a feed to answer, which is 20 seconds unless its owner changed it. */
const REFRESH_MS = 25_000

export type Pause = (ms: number, signal: AbortSignal) => Promise<void>

/**
 * Miniflux refreshes a feed by reading its row, fetching the feed, and writing the row back whole,
 * with the category it had at the start. So a refresh that began before a feed was moved can put
 * it back in its old folder afterwards. Before a folder is deleted, such refreshes get the time to
 * end, and only then does Raven look whether the folder is empty.
 *
 * The time counts from the last move. An earlier sync or another app may have made one just before
 * this sync, so it counts from the start of the sync at the earliest.
 */
export interface RefreshGuard {
  moved(): void
  outwait(signal: AbortSignal): Promise<void>
}

export function createRefreshGuard(pause: Pause): RefreshGuard {
  let lastMove = performance.now()
  return {
    moved() {
      lastMove = performance.now()
    },
    async outwait(signal) {
      const left = REFRESH_MS - (performance.now() - lastMove)
      if (left > 0) await pause(Math.ceil(left), signal)
    }
  }
}

interface Context extends EditContext {
  refreshes: RefreshGuard
}

type Change<Kind extends RemoteEdit['kind']> = Extract<RemoteEdit, { kind: Kind }>

const DONE: RemoteEditResult = { kind: 'done' }
const GONE: RemoteEditResult = { kind: 'gone' }
const refused = (code: ErrorCode, partly = false): RemoteEditResult => ({
  kind: 'refused',
  code,
  ...(partly && { partly })
})

/** Sends a change. A listed status comes back only when the answer is Miniflux's own. */
async function send(ctx: SyncContext, request: SyncRequest): Promise<SyncResponse> {
  const res = await ctx.http.request(request)
  if (res.status < 400 || isErrorAnswer(res.body)) return res
  throw new SyncHttpError(
    res.status < 500 ? { code: 'http', status: res.status } : { code: 'sync-server' }
  )
}

export async function readFeeds(ctx: SyncContext, path = FEEDS): Promise<WireFeed[]> {
  return parseFeeds((await ctx.http.request({ method: 'GET', path })).body)
}

export async function readCategories(ctx: SyncContext): Promise<WireCategory[]> {
  return parseCategories((await ctx.http.request({ method: 'GET', path: CATEGORIES })).body)
}

async function remove(ctx: SyncContext, path: string): Promise<RemoteEditResult> {
  const res = await send(ctx, { method: 'DELETE', path, answers: [404] })
  if (res.status === 404) return GONE
  expectNoContent(res.body)
  return DONE
}

const hasCategory = async (ctx: SyncContext, id: string): Promise<boolean> =>
  (await readCategories(ctx)).some((c) => c.id === id)

/** The folder's id, or null when the change names none the server could have. */
const idOfFolder = (folder: RemoteFolder | null | undefined): string | null =>
  folder?.remote !== undefined && isId(folder.remote) ? folder.remote : null

// ── Feeds ──────────────────────────────────────────────────────────────────────────────────

/** Names a feed, moves it, or both: Miniflux makes all of it or none. */
async function place(
  ctx: Context,
  remoteId: string,
  { title, folder }: Pick<Change<'edit-feed'>, 'title' | 'folder'>
): Promise<RemoteEditResult> {
  if (!isId(remoteId)) return GONE
  const category = idOfFolder(folder)
  if (folder !== undefined && category === null) return refused('sync-folder-kept')
  const json = {
    ...(title !== undefined && { title }),
    ...(category !== null && { category_id: jsonId(category) })
  }
  if (Object.keys(json).length === 0) return DONE
  const path = `${FEEDS}/${remoteId}`
  const res = await send(ctx, { method: 'PUT', path, json, answers: [400, 404] })
  if (category !== null) ctx.refreshes.moved()
  if (res.status === 404) return GONE
  if (res.status !== 400) {
    expectId(res.body, remoteId)
    return DONE
  }
  if (category !== null && !(await hasCategory(ctx, category))) return refused('sync-folder-kept')
  // The folder is there, so this isn't an answer Raven knows.
  throw new SyncHttpError({ code: 'http', status: res.status })
}

/** `place` for a feed that was just followed, or that the account turned out to have. */
async function placeFollowed(
  ctx: Context,
  remoteId: string,
  wish: Pick<Change<'subscribe'>, 'title' | 'folder'>
): Promise<RemoteEditResult> {
  ctx.saveFollowed(remoteId)
  const placed = await place(ctx, remoteId, wish)
  if (placed.kind === 'done') return { kind: 'done', remoteId }
  return placed.kind === 'refused' ? { ...placed, partly: true } : placed
}

async function subscribe(
  ctx: Context,
  { url, title, folder }: Change<'subscribe'>
): Promise<RemoteEditResult> {
  // Older servers don't choose a folder themselves. The first in the list is what newer ones take.
  const category = folder ? idOfFolder(folder) : ((await readCategories(ctx))[0]?.id ?? null)
  if (category === null) return refused('sync-folder-kept')
  const res = await send(ctx, {
    method: 'POST',
    path: FEEDS,
    json: { feed_url: url, category_id: jsonId(category) },
    timeoutMs: SUBSCRIBE_TIMEOUT_MS,
    answers: [400, 500]
  })
  if (res.status < 400) return placeFollowed(ctx, parseCreatedFeed(res.body), { title })

  const followed = (await readFeeds(ctx)).find((f) => f.feedUrl === url)
  if (followed) return placeFollowed(ctx, followed.remoteId, { title, folder: folder ?? undefined })
  if (res.status === 400 && !(await hasCategory(ctx, category))) return refused('sync-folder-kept')
  return refused('sync-feed-refused')
}

async function unsubscribe(
  ctx: SyncContext,
  { remoteId }: Change<'unsubscribe'>
): Promise<RemoteEditResult> {
  if (!isId(remoteId)) return GONE
  return remove(ctx, `${FEEDS}/${remoteId}`)
}

// ── Folders ────────────────────────────────────────────────────────────────────────────────

/** Why a name was refused: another folder has it, in any capitals, or it can't be a name. */
async function refusedName(ctx: SyncContext, name: string): Promise<RemoteEditResult> {
  const lower = name.toLowerCase()
  const isTaken = (await readCategories(ctx)).some((c) => c.title.toLowerCase() === lower)
  return refused(isTaken ? 'sync-folder-exists' : 'sync-folder-name')
}

async function createFolder(
  ctx: SyncContext,
  { name }: Change<'create-folder'>
): Promise<RemoteEditResult> {
  const json = { title: name }
  const res = await send(ctx, { method: 'POST', path: CATEGORIES, json, answers: [400] })
  if (res.status === 400) return refusedName(ctx, name)
  return { kind: 'done', remoteId: parseCategory(res.body).id }
}

async function renameFolder(
  ctx: SyncContext,
  { folder, name }: Change<'rename-folder'>
): Promise<RemoteEditResult> {
  const id = idOfFolder(folder)
  if (id === null) return GONE
  const res = await send(ctx, {
    method: 'PUT',
    path: `${CATEGORIES}/${id}`,
    json: { title: name },
    answers: [400, 404]
  })
  if (res.status === 404) return GONE
  if (res.status === 400) return refusedName(ctx, name)
  expectId(res.body, id)
  return DONE
}

/**
 * Moves the folder's feeds to `to`, outwaits refreshes that could undo a move, reads the folder
 * again, and deletes it only if the server now says it is empty. Whatever else happens, the folder is kept, with the feeds still in it.
 */
async function deleteFolder(
  ctx: Context,
  { folder, to }: Change<'delete-folder'>
): Promise<RemoteEditResult> {
  const id = idOfFolder(folder)
  const categories = await readCategories(ctx)
  if (id === null || !categories.some((c) => c.id === id)) return GONE
  // An account needs one to follow anything.
  if (categories.length === 1) return refused('sync-folder-kept')

  const inside = `${CATEGORIES}/${id}/feeds`
  const feeds = await readFeeds(ctx, inside)
  let hasMoved = false
  if (feeds.length > 0) {
    const target = idOfFolder(to)
    if (target === null || target === id || !categories.some((c) => c.id === target))
      return refused('sync-folder-kept')
    for (const { remoteId } of feeds) {
      const moved = await place(ctx, remoteId, { folder: to })
      if (moved.kind === 'refused') return refused('sync-folder-kept', hasMoved)
      if (moved.kind === 'done') hasMoved = true
    }
  }
  await ctx.refreshes.outwait(ctx.signal)
  // Nothing may come between this last look inside and the delete.
  if ((await readFeeds(ctx, inside)).length > 0) return refused('sync-folder-kept', hasMoved)
  return remove(ctx, `${CATEGORIES}/${id}`)
}

/** Makes one change to the account's feeds and folders. */
export function editMiniflux(ctx: Context, change: RemoteEdit): Promise<RemoteEditResult> {
  switch (change.kind) {
    case 'subscribe':
      return subscribe(ctx, change)
    case 'unsubscribe':
      return unsubscribe(ctx, change)
    case 'edit-feed':
      return place(ctx, change.remoteId, change)
    case 'create-folder':
      return createFolder(ctx, change)
    case 'rename-folder':
      return renameFolder(ctx, change)
    case 'delete-folder':
      return deleteFolder(ctx, change)
  }
}
