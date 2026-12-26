// The feed and folder changes of a sync account that wait to be sent, and the service's last list.
// Their rules are pure (src/shared/sync/edits/); this module stores what those return and keeps the
// account's feeds and folders equal to the list with the waiting changes applied.
import { and, asc, eq, isNotNull } from 'drizzle-orm'
import {
  parseEdit,
  parseList,
  type Edit,
  type FolderCheck,
  type ServiceList
} from '../../shared/sync/edits/types'
import { viewOf, type QueueView } from '../../shared/sync/edits/view'
import type { ManageRules } from '../../shared/sync/services'
import { structureChange } from '../../shared/sync/structure'
import type { RemoteFeed } from '../../shared/sync/types'
import type { Db } from './index'
import { applyServiceChange, chunks, loadMeta } from './library'
import { syncEdits, syncState } from './schema'

/** Any database or open transaction. */
type Tx = Pick<Db, 'select' | 'insert' | 'delete'>

export interface StoredQueue {
  /** Null when no list was ever stored, which is never the same as an empty one. */
  list: ServiceList | null
  edits: Edit[]
}

/** Parses stored JSON, or logs that it couldn't be read: what it holds is the reader's own. */
function readJson<T>(json: string, what: string, parse: (value: unknown) => T | null): T | null {
  let parsed: T | null = null
  try {
    parsed = parse(JSON.parse(json))
  } catch {
    // Logged below, like JSON of the wrong shape.
  }
  if (parsed === null) console.warn(`[sync] Couldn’t read ${what}; leaving it out`)
  return parsed
}

const stateOf = (db: Tx, accountId: string): typeof syncState.$inferSelect | undefined =>
  db.select().from(syncState).where(eq(syncState.accountId, accountId)).get()

function writeState(
  db: Tx,
  accountId: string,
  set: Partial<Pick<typeof syncState.$inferInsert, 'listJson' | 'refetchJson' | 'checkJson'>>
): void {
  db.insert(syncState)
    .values({ accountId, ...set })
    .onConflictDoUpdate({ target: syncState.accountId, set })
    .run()
}

function readEdits(db: Tx, accountId: string): Edit[] {
  return db
    .select({ json: syncEdits.editJson })
    .from(syncEdits)
    .where(eq(syncEdits.accountId, accountId))
    .orderBy(asc(syncEdits.position))
    .all()
    .flatMap(({ json }) => readJson(json, 'a waiting feed or folder change', parseEdit) ?? [])
}

export function readQueue(db: Tx, accountId: string): StoredQueue {
  const json = stateOf(db, accountId)?.listJson ?? null
  return {
    list: json === null ? null : readJson(json, 'the stored list of feeds', parseList),
    edits: readEdits(db, accountId)
  }
}

/** Whether the service's feeds and folders were ever stored, which any change to them needs. */
export const hasList = (db: Tx, accountId: string): boolean =>
  db
    .select({ id: syncState.accountId })
    .from(syncState)
    .where(and(eq(syncState.accountId, accountId), isNotNull(syncState.listJson)))
    .get() !== undefined

export function queueCounts(db: Tx, accountId: string): { waiting: number; refused: number } {
  const edits = readEdits(db, accountId)
  const refused = edits.filter((e) => e.refused).length
  return { waiting: edits.length - refused, refused }
}

/**
 * Saves the changes, with a new list when there is one, and brings the account's feeds and folders
 * in line, all in one transaction. True when a feed or folder changed. Without a stored list the
 * library is left alone; with one, only a feed that list lacks is deleted.
 */
export function saveQueue(
  db: Db,
  accountId: string,
  rules: ManageRules,
  { list, edits }: { list?: ServiceList; edits: readonly Edit[] },
  now?: string
): boolean {
  return db.transaction((tx) => {
    if (list) writeState(tx, accountId, { listJson: JSON.stringify(list) })
    tx.delete(syncEdits).where(eq(syncEdits.accountId, accountId)).run()
    const rows = edits.map((edit, position) => ({
      accountId,
      id: edit.id,
      position,
      editJson: JSON.stringify(edit)
    }))
    for (const part of chunks(rows)) tx.insert(syncEdits).values(part).run()

    const view = viewOf(rules, list ?? readQueue(tx, accountId).list, edits)
    if (!view) return false
    const names = foldersWithoutFeeds(rules, view)
    const change = structureChange(accountId, loadMeta(db), remoteFeeds(view), now, names)
    if (Object.values(change).every((part: unknown[]) => part.length === 0)) return false
    applyServiceChange(db, change)
    return true
  })
}

/**
 * The folders to show even when no listed feed is shown in them: all of them where a folder can be
 * empty, else those of feeds still to be added. A feed's other folders aren't among them, because
 * they would look empty while they hold it (rule 25).
 */
function foldersWithoutFeeds(rules: ManageRules, { feeds, folders }: QueueView): string[] {
  if (rules.emptyFolders) return folders.map((f) => f.name)
  const awaited = new Set(feeds.filter((f) => f.state === 'to-add').flatMap((f) => f.folders))
  return folders.filter((f) => awaited.has(f.ref)).map((f) => f.name)
}

/** The feeds of a view as a service would list them. One still to be added has no articles yet. */
function remoteFeeds(view: QueueView): RemoteFeed[] {
  const nameOf = new Map(view.folders.map((f) => [f.ref, f.name]))
  return view.feeds.flatMap(({ remoteId, title, url, siteUrl, iconUrl, folders, state }) => {
    if (state === 'to-add' || remoteId === undefined) return []
    return {
      remoteId,
      title,
      feedUrl: url,
      siteUrl,
      folderNames: folders.flatMap((ref) => nameOf.get(ref) ?? []),
      ...(iconUrl && { iconUrl }),
      ...(state === 'hidden' && { hidden: true })
    }
  })
}

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string')

/** `tries` counts the syncs that couldn't finish it. */
export type StoredCheck = FolderCheck & { tries: number }

function parseCheck(value: unknown): StoredCheck | null {
  if (typeof value !== 'object' || value === null) return null
  const { from, to, tries = 0 } = value as Partial<Record<keyof StoredCheck, unknown>>
  if (typeof from !== 'string' || typeof to !== 'string') return null
  return { from, to, tries: typeof tries === 'number' ? tries : 0 }
}

/** The service's ids of feeds whose own articles are still to be read. */
export function readRefetch(db: Tx, accountId: string): string[] {
  const json = stateOf(db, accountId)?.refetchJson ?? null
  if (json === null) return []
  return readJson(json, 'which feeds to read again', (v) => (isTextList(v) ? v : null)) ?? []
}

export function writeRefetch(db: Tx, accountId: string, remoteIds: readonly string[]): void {
  writeState(db, accountId, {
    refetchJson: remoteIds.length === 0 ? null : JSON.stringify(remoteIds)
  })
}

export function readFolderCheck(db: Tx, accountId: string): StoredCheck | null {
  const json = stateOf(db, accountId)?.checkJson ?? null
  return json === null ? null : readJson(json, 'which folder rename to check', parseCheck)
}

export function writeFolderCheck(
  db: Tx,
  accountId: string,
  check: FolderCheck | null,
  tries = 0
): void {
  const checkJson = check && JSON.stringify({ from: check.from, to: check.to, tries })
  writeState(db, accountId, { checkJson })
}
