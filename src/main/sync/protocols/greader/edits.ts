// Changes to a FreshRSS account's feeds and folders (SPEC-sync-manage-feeds). A folder is a
// FreshRSS category, known by its name. Every feed is in exactly one. One without feeds stays on
// the server, but Raven doesn't show it, and servers before 1.25.0 don't list it either.
//
// On MySQL and MariaDB two names are the same when only capitals or accents differ. Raven can't
// see the database, so it goes by capitals alone, and what it sends must do no harm if the server
// finds a folder or label with an accent more.
//
// What FreshRSS answers, from its source (1.20.0 to 1.31.1):
// - `400` with `Bad Request!`: it doesn't have what the change is about, or won't make it.
// - `200` with an error in it, in English, to a follow: the address can't be read, or is followed
//   already. Raven looks in the list for the feed instead of reading the sentence.
// - `OK` to a change of a feed it doesn't have, and, before 1.31.1, to a rename it didn't make.
//   So `OK` settles nothing that Raven can look up.
//
// Folders and article labels share their names and their requests: a rename or delete of a name
// that no folder has is about the label. A feed put in a folder with a label's name goes to the
// default folder. So Raven reads which name is what before each of these.
//
// The default folder can't be renamed or deleted, and nothing marks it. The server says OK to a
// rename, stores the name, and goes on showing the old one; feeds put in a folder of the new name
// would then land in the default one. See `lookAtRename`.
import type { ErrorCode } from '../../../../shared/errors'
import { foldName } from '../../../../shared/i18n/format'
import { unusableName } from '../../../../shared/sync/edits/names'
import type {
  FolderCheck,
  RemoteEdit,
  RemoteEditResult,
  RemoteFolder
} from '../../../../shared/sync/edits/types'
import { MANAGE_RULES } from '../../../../shared/sync/services'
import { SUBSCRIBE_TIMEOUT_MS, type RemoteFeed } from '../../../../shared/sync/types'
import { SyncHttpError } from '../../transport'
import type { CheckContext, EditContext, SyncContext } from '../types'
import { expectOk, parseAdded, parseSubscriptions, parseTags, type WireTags } from './map'

const API = '/reader/api/0'
const LABEL = 'user/-/label/'
/** The name every server stores for its default folder, whatever name it shows. */
const STORED_DEFAULT = 'Uncategorized'

export async function readSubscriptions(ctx: SyncContext): Promise<RemoteFeed[]> {
  const path = `${API}/subscription/list`
  const { body } = await ctx.http.request({ method: 'GET', path, query: { output: 'json' } })
  return parseSubscriptions(body)
}

/** The names of the account's folders and labels, read once a sync unless a change needs them new. */
export class GreaderTags {
  private tags: WireTags | null = null

  async read(ctx: SyncContext): Promise<WireTags> {
    const path = `${API}/tag/list`
    const { body } = await ctx.http.request({ method: 'GET', path, query: { output: 'json' } })
    this.tags = parseTags(body)
    return this.tags
  }

  async known(ctx: SyncContext): Promise<WireTags> {
    return this.tags ?? (await this.read(ctx))
  }
}

type Tagged<Context> = Context & { tags: GreaderTags }
type Change<Kind extends RemoteEdit['kind']> = Extract<RemoteEdit, { kind: Kind }>

const DONE: RemoteEditResult = { kind: 'done' }
const GONE: RemoteEditResult = { kind: 'gone' }
const refused = (code: ErrorCode): RemoteEditResult => ({ kind: 'refused', code })

/** Sends a change. False when FreshRSS itself said no, and not something in front of it. */
async function send(
  ctx: SyncContext,
  path: 'subscription/edit' | 'rename-tag' | 'disable-tag',
  form: Record<string, string>
): Promise<boolean> {
  const { status, body } = await ctx.http.request({
    method: 'POST',
    path: `${API}/${path}`,
    form,
    writeToken: true,
    answers: [400]
  })
  if (status !== 400) {
    expectOk(body)
    return true
  }
  if (typeof body === 'string' && body.trim() === 'Bad Request!') return false
  throw new SyncHttpError({ code: 'http', status })
}

/** FreshRSS trims these from what it is sent, so a name with one is never the name it stores. */
const HAS_OUTER_SPACE = /^[\0\t\n\v\r ]|[\0\t\n\v\r ]$/

const isUsable = (name: string): boolean =>
  unusableName(MANAGE_RULES.freshrss, name) === null && !HAS_OUTER_SPACE.test(name)

/** Whether a name is in use, in any capitals. */
const isTaken = (names: Iterable<string>, name: string): boolean =>
  [...names].some((other) => foldName(other) === foldName(name))

// ── Feeds ──────────────────────────────────────────────────────────────────────────────────

async function canHoldFeeds(ctx: Tagged<SyncContext>, { name }: RemoteFolder): Promise<boolean> {
  if (!isUsable(name)) return false
  const { folders, labels } = await ctx.tags.known(ctx)
  return folders.has(name) || !isTaken([...folders, ...labels], name)
}

/** Names a feed, moves it, or both. FreshRSS says OK for a feed it doesn't have; its list tells. */
async function place(
  ctx: Tagged<EditContext>,
  remoteId: string,
  { title, folder }: Pick<Change<'edit-feed'>, 'title' | 'folder'>
): Promise<RemoteEditResult> {
  if (title === undefined && folder === undefined) return DONE
  if (folder && !(await canHoldFeeds(ctx, folder))) return refused('sync-folder-name')
  const isMade = await send(ctx, 'subscription/edit', {
    ac: 'edit',
    s: remoteId,
    ...(folder && { a: LABEL + folder.name }),
    // Leaving a folder without going to another leads to the default one, whatever it is called.
    ...(folder === null && { r: LABEL }),
    ...(title !== undefined && { t: title })
  })
  return isMade ? DONE : GONE
}

async function subscribe(
  ctx: Tagged<EditContext>,
  { url, title, folder }: Change<'subscribe'>
): Promise<RemoteEditResult> {
  if (folder && !(await canHoldFeeds(ctx, folder))) return refused('sync-folder-name')
  const { body } = await ctx.http.request({
    method: 'POST',
    path: `${API}/subscription/quickadd`,
    form: { quickadd: url },
    writeToken: true,
    timeoutMs: SUBSCRIBE_TIMEOUT_MS
  })
  const remoteId =
    parseAdded(body) ?? (await readSubscriptions(ctx)).find((f) => f.feedUrl === url)?.remoteId
  if (remoteId === undefined) return refused('sync-feed-refused')
  ctx.saveFollowed(remoteId)
  // A new feed is in the default folder already.
  const placed = await place(ctx, remoteId, { title, folder: folder ?? undefined })
  if (placed.kind === 'done') return { kind: 'done', remoteId }
  return placed.kind === 'refused' ? { ...placed, partly: true } : placed
}

// ── Folders ────────────────────────────────────────────────────────────────────────────────

const renameTag = (ctx: SyncContext, from: string, to: string): Promise<boolean> =>
  send(ctx, 'rename-tag', { s: LABEL + from, dest: LABEL + to })

/**
 * Looks at what became of a rename (rule 29). If the old name is still there, the folder may be
 * the default one with the new name stored but hidden, so it gets its stored name back. That name
 * is free only then: if the server finds any other folder or label, it can't take it. One that
 * shows the new name isn't the hidden one, so nothing is sent.
 */
async function lookAtRename(
  ctx: Tagged<CheckContext>,
  { from, to }: FolderCheck
): Promise<RemoteEditResult> {
  const { folders, labels } = await ctx.tags.read(ctx)
  const isKept = folders.has(from)
  const others = [...folders].filter((name) => name !== from)
  if (isKept && !isTaken([...others, ...labels], to)) await renameTag(ctx, to, STORED_DEFAULT)
  ctx.saveCheck(null)
  if (isKept) return refused('sync-folder-kept')
  return folders.has(to) ? DONE : GONE
}

/*
 * Only the name the default folder is shown under can be a label's as well. Servers before 1.31.0
 * don't know the folder by that name and would change the label, so neither is touched below.
 */

async function renameFolder(
  ctx: Tagged<EditContext>,
  { folder: { name: from }, name: to }: Change<'rename-folder'>
): Promise<RemoteEditResult> {
  if (!isUsable(to)) return refused('sync-folder-name')
  const { folders, labels } = await ctx.tags.read(ctx)
  if (!folders.has(from)) return GONE
  if (labels.has(from)) return refused('sync-folder-kept')
  const others = [...folders].filter((name) => name !== from)
  if (isTaken(others, to)) return refused('sync-folder-exists')
  if (isTaken(labels, to)) return refused('sync-folder-name')
  ctx.saveCheck({ from, to })
  // Yes or no, only the list says what was done.
  await renameTag(ctx, from, to)
  return lookAtRename(ctx, { from, to })
}

/** Its feeds go to the default folder. */
async function deleteFolder(
  ctx: Tagged<EditContext>,
  { folder: { name } }: Change<'delete-folder'>
): Promise<RemoteEditResult> {
  const { folders, labels } = await ctx.tags.read(ctx)
  if (!folders.has(name)) return GONE
  if (labels.has(name)) return refused('sync-folder-kept')
  await send(ctx, 'disable-tag', { s: LABEL + name })
  return (await ctx.tags.read(ctx)).folders.has(name) ? refused('sync-folder-kept') : DONE
}

/** Finishes a rename that an earlier sync was stopped in. */
export async function finishGreaderCheck(
  ctx: Tagged<CheckContext>,
  check: FolderCheck
): Promise<void> {
  await lookAtRename(ctx, check)
}

/** Makes one change to the account's feeds and folders. */
export async function editGreader(
  ctx: Tagged<EditContext>,
  change: RemoteEdit
): Promise<RemoteEditResult> {
  switch (change.kind) {
    case 'subscribe':
      return subscribe(ctx, change)
    case 'unsubscribe': {
      const form = { ac: 'unsubscribe', s: change.remoteId }
      return (await send(ctx, 'subscription/edit', form)) ? DONE : GONE
    }
    case 'edit-feed':
      return place(ctx, change.remoteId, change)
    case 'rename-folder':
      return renameFolder(ctx, change)
    case 'delete-folder':
      return deleteFolder(ctx, change)
    case 'create-folder':
      // A folder comes with its first feed, so the queue never asks for one on its own.
      throw new Error('FreshRSS shows no empty folders')
  }
}
