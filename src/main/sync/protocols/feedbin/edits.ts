// Changes to a Feedbin account's feeds and folders (SPEC-sync-manage-feeds). A folder is a tag,
// known by its name, and is there only while a feed carries it. A feed may carry several.
//
// Two rows on Feedbin have ids that a change needs: a subscription (the reader follows a feed) and
// a tagging (a feed is in a folder). `FeedbinRows` reads each list once a sync and keeps it up to
// date, so that 200 changes don't read it 200 times.
//
// What Feedbin answers, from its source (a95c645e):
// - `302` to a follow or a tagging: it was there already, and comes with the answer.
// - `300` to a follow: the address leads to several feeds. `404`: to none, or it couldn't be read.
// - `403` or `404` when the row in the path isn't there. A suspended account gets `403` for
//   everything, so the list is read again: that says which it was.
// - `404` with a page in HTML when it crashed, as it does over a folder to rename or delete that it
//   has never heard of, so Raven looks first. Its own `404` is JSON.
// - `200` with the new title to a rename of a feed it made itself, which keeps the old one.
// - `200` to a rename it ignored, and to one onto a name in use, which merges the two folders.
// - A comma in a tagging's name makes two folders of it.
//
// A success is checked as well: a sign-in or maintenance page can come with status 200.
import type { ErrorCode } from '../../../../shared/errors'
import { foldName } from '../../../../shared/i18n/format'
import { unusableName } from '../../../../shared/sync/edits/names'
import type { RemoteEdit, RemoteEditResult } from '../../../../shared/sync/edits/types'
import { MANAGE_RULES } from '../../../../shared/sync/services'
import { SUBSCRIBE_TIMEOUT_MS } from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'
import type { EditContext, SyncContext, SyncRequest, SyncResponse } from '../types'
import {
  badResponse,
  expectNoContent,
  isErrorAnswer,
  jsonId,
  parseSubscription,
  parseSubscriptions,
  parseTagging,
  parseTaggings,
  type WireSubscription,
  type WireTagging
} from './map'

const SUBSCRIPTIONS = '/v2/subscriptions.json'
const TAGGINGS = '/v2/taggings.json'
const TAGS = '/v2/tags.json'

/** The ids of the account's rows, for one sync. */
export class FeedbinRows {
  /** By feed. Until the list is read, only the feeds followed in this sync. */
  private subscriptions = new Map<string, string>()
  private hasSubscriptions = false
  private taggings: WireTagging[] | null = null

  /** The id of the feed's subscription, or undefined when the reader doesn't follow it. */
  async subscriptionOf(ctx: SyncContext, feedId: string): Promise<string | undefined> {
    if (!this.hasSubscriptions && !this.subscriptions.has(feedId)) await this.readSubscriptions(ctx)
    return this.subscriptions.get(feedId)
  }

  async readSubscriptions(ctx: SyncContext): Promise<void> {
    const { body } = await ctx.http.request({ method: 'GET', path: SUBSCRIPTIONS })
    this.setSubscriptions(parseSubscriptions(body))
  }

  private setSubscriptions(list: readonly WireSubscription[]): void {
    this.subscriptions = new Map(list.map(({ feedId, id }) => [feedId, id]))
    this.hasSubscriptions = true
  }

  /** The sync read both lists itself. What it sends next is about the feeds in these. */
  listed(subscriptions: readonly WireSubscription[], taggings: WireTagging[]): void {
    this.setSubscriptions(subscriptions)
    this.taggings = taggings
  }

  followed({ feedId, id }: WireSubscription): void {
    this.subscriptions.set(feedId, id)
  }

  unfollowed(feedId: string): void {
    this.subscriptions.delete(feedId)
    if (this.taggings) this.taggings = this.taggings.filter((t) => t.feedId !== feedId)
  }

  async allTaggings(ctx: SyncContext): Promise<readonly WireTagging[]> {
    return this.taggings ?? (await this.readTaggings(ctx))
  }

  async readTaggings(ctx: SyncContext): Promise<readonly WireTagging[]> {
    return this.setTaggings((await ctx.http.request({ method: 'GET', path: TAGGINGS })).body)
  }

  /** A change to a folder answers with the whole list as it is after it. */
  setTaggings(body: unknown): readonly WireTagging[] {
    this.taggings = parseTaggings(body)
    return this.taggings
  }

  tagged(tagging: WireTagging): void {
    this.untagged(tagging.id)
    this.taggings?.push(tagging)
  }

  untagged(id: string): void {
    if (this.taggings) this.taggings = this.taggings.filter((t) => t.id !== id)
  }
}

interface Context extends EditContext {
  rows: FeedbinRows
}

type Change<Kind extends RemoteEdit['kind']> = Extract<RemoteEdit, { kind: Kind }>

const DONE: RemoteEditResult = { kind: 'done' }
const GONE: RemoteEditResult = { kind: 'gone' }
const refused = (code: ErrorCode, partly = false): RemoteEditResult => ({
  kind: 'refused',
  code,
  ...(partly && { partly })
})

/** An answer that says nothing about the change. */
const unclear = (status: number): SyncHttpError => new SyncHttpError({ code: 'http', status })

/** Feedbin strips these from what it is sent, so a name with one is never the name it stores. */
const HAS_OUTER_SPACE = /^[\0\t-\r ]|[\0\t-\r ]$/

const isUsable = (name: string): boolean =>
  unusableName(MANAGE_RULES.feedbin, name) === null && !HAS_OUTER_SPACE.test(name)

const hasFolder = (taggings: readonly WireTagging[], name: string): boolean =>
  taggings.some((t) => t.name === name)

// ── Feeds ──────────────────────────────────────────────────────────────────────────────────

/** Sends a change to the feed's subscription. Null when the reader doesn't follow the feed. */
async function onSubscription(
  ctx: Context,
  feedId: string,
  request: Pick<SyncRequest, 'method' | 'json'>
): Promise<SyncResponse | null> {
  let id = await ctx.rows.subscriptionOf(ctx, feedId)
  while (id !== undefined) {
    const path = `/v2/subscriptions/${id}.json`
    const res = await ctx.http.request({ ...request, path, answers: [403, 404] })
    if (res.status < 400) return res
    // The feed may have been followed again since, in another app, which gives it a new row.
    await ctx.rows.readSubscriptions(ctx)
    const next = await ctx.rows.subscriptionOf(ctx, feedId)
    if (next === id) throw unclear(res.status)
    id = next
  }
  return null
}

/** Null when Feedbin has the new title, else what became of the change. */
async function rename(
  ctx: Context,
  feedId: string,
  title: string
): Promise<RemoteEditResult | null> {
  const ask = async (request: Pick<SyncRequest, 'method' | 'json'>): Promise<string | null> => {
    const res = await onSubscription(ctx, feedId, request)
    if (!res) return null
    const now = parseSubscription(res.body)
    if (now.feedId !== feedId) throw badResponse()
    return now.title ?? ''
  }
  if ((await ask({ method: 'PATCH', json: { title } })) === null) return GONE
  // It answers with the new title even where it keeps the old one: for Pages, a feed of its own.
  const kept = await ask({ method: 'GET' })
  if (kept === null) return GONE
  return kept === title ? null : refused('sync-not-applied')
}

/** False when the reader doesn't follow the feed. */
async function tag(ctx: Context, feedId: string, name: string): Promise<boolean> {
  const json = { feed_id: jsonId(feedId), name }
  const res = await ctx.http.request({
    method: 'POST',
    path: TAGGINGS,
    json,
    answers: [302, 403]
  })
  if (res.status === 403) {
    await ctx.rows.readSubscriptions(ctx)
    if ((await ctx.rows.subscriptionOf(ctx, feedId)) !== undefined) throw unclear(res.status)
    return false
  }
  const tagging = parseTagging(res.body)
  if (tagging.feedId !== feedId || tagging.name !== name) throw badResponse()
  ctx.rows.tagged(tagging)
  return true
}

/**
 * Names a feed, puts it in a folder and takes it out of its others, in that order: a move that is
 * stopped leaves the feed in one folder too many, never in none. A folder that isn't in `leaves`
 * stops the move, because the reader wasn't asked about it (rule 25).
 */
async function place(
  ctx: Context,
  feedId: string,
  { title, folder, leaves }: Pick<Change<'edit-feed'>, 'title' | 'folder' | 'leaves'>
): Promise<RemoteEditResult> {
  if (folder && !isUsable(folder.name)) return refused('sync-folder-name')
  if ((await ctx.rows.subscriptionOf(ctx, feedId)) === undefined) return GONE

  const others = async (): Promise<WireTagging[]> => {
    if (folder === undefined) return []
    const taggings = await ctx.rows.allTaggings(ctx)
    return taggings.filter((t) => t.feedId === feedId && t.name !== folder?.name)
  }
  const isAgreed = ({ name }: WireTagging): boolean => leaves.includes(name)

  let toLeave = await others()
  if (!toLeave.every(isAgreed)) return refused('sync-folders-changed')
  if (title !== undefined) {
    const problem = await rename(ctx, feedId, title)
    if (problem) return problem
  }
  if (folder && !(await tag(ctx, feedId, folder.name))) return GONE

  /** The rows Feedbin said aren't there. */
  const missing = new Set<string>()
  for (;;) {
    const known = missing.size
    for (const { id } of toLeave) {
      const path = `/v2/taggings/${id}.json`
      const res = await ctx.http.request({ method: 'DELETE', path, answers: [403] })
      if (res.status === 403) missing.add(id)
      else expectNoContent(res.body)
      ctx.rows.untagged(id)
    }
    if (missing.size === known) return DONE
    // Another app took it out first, and may have put it somewhere else.
    await ctx.rows.readTaggings(ctx)
    toLeave = await others()
    if (!toLeave.every(isAgreed)) return refused('sync-folders-changed', true)
    if (toLeave.some((t) => missing.has(t.id))) throw unclear(403)
  }
}

async function subscribe(
  ctx: Context,
  { url, title, folder }: Change<'subscribe'>
): Promise<RemoteEditResult> {
  if (folder && !isUsable(folder.name)) return refused('sync-folder-name')
  const res = await ctx.http.request({
    method: 'POST',
    path: SUBSCRIPTIONS,
    json: { feed_url: url },
    timeoutMs: SUBSCRIBE_TIMEOUT_MS,
    answers: [300, 302, 404]
  })
  if (res.status === 300) return refused('sync-feed-refused')
  if (res.status === 404) {
    if (!isErrorAnswer(res)) throw unclear(res.status)
    return refused('sync-feed-refused')
  }
  const subscription = parseSubscription(res.body)
  const { feedId } = subscription
  ctx.rows.followed(subscription)
  ctx.saveFollowed(feedId)
  // Another app followed it before, and may have put it in a folder since the list was read.
  if (res.status === 302 && folder !== undefined) await ctx.rows.readTaggings(ctx)
  const placed = await place(ctx, feedId, { title, folder, leaves: [] })
  if (placed.kind === 'done') return { kind: 'done', remoteId: feedId }
  return placed.kind === 'refused' ? { ...placed, partly: true } : placed
}

async function unsubscribe(
  ctx: Context,
  { remoteId }: Change<'unsubscribe'>
): Promise<RemoteEditResult> {
  const res = await onSubscription(ctx, remoteId, { method: 'DELETE' })
  if (!res) return GONE
  expectNoContent(res.body)
  ctx.rows.unfollowed(remoteId)
  return DONE
}

// ── Folders ────────────────────────────────────────────────────────────────────────────────

async function renameFolder(
  ctx: Context,
  { folder: { name: from }, name }: Change<'rename-folder'>
): Promise<RemoteEditResult> {
  if (!isUsable(name)) return refused('sync-folder-name')
  // Read again each time: two folders that were merged can't be told apart any more.
  const taggings = await ctx.rows.readTaggings(ctx)
  if (!hasFolder(taggings, from)) return GONE
  if (taggings.some((t) => t.name !== from && foldName(t.name) === foldName(name)))
    return refused('sync-folder-exists')
  const json = { old_name: from, new_name: name }
  const res = await ctx.http.request({ method: 'POST', path: TAGS, json })
  return hasFolder(ctx.rows.setTaggings(res.body), name) ? DONE : refused('sync-folder-name')
}

/** Its feeds stay followed. */
async function deleteFolder(
  ctx: Context,
  { folder: { name } }: Change<'delete-folder'>
): Promise<RemoteEditResult> {
  if (!hasFolder(await ctx.rows.allTaggings(ctx), name)) return GONE
  const res = await ctx.http.request({ method: 'DELETE', path: TAGS, json: { name } })
  ctx.rows.setTaggings(res.body)
  return DONE
}

/** Makes one change to the account's feeds and folders. */
export async function editFeedbin(ctx: Context, change: RemoteEdit): Promise<RemoteEditResult> {
  switch (change.kind) {
    case 'subscribe':
      return subscribe(ctx, change)
    case 'unsubscribe':
      return unsubscribe(ctx, change)
    case 'edit-feed':
      return place(ctx, change.remoteId, change)
    case 'rename-folder':
      return renameFolder(ctx, change)
    case 'delete-folder':
      return deleteFolder(ctx, change)
    case 'create-folder':
      // A folder comes with its first feed, so the queue never asks for one on its own.
      throw new Error('Feedbin has no empty folders')
  }
}
