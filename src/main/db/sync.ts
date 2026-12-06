// Sync progress and the outbox of local changes, per account. Queuing a change is done inside
// the article writes (articles.ts) so it shares their transaction; this module reads and drains.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { isErrorCode, isHttpStatus, type CodedError } from '../../shared/errors'
import type { Db } from './index'
import { chunks } from './library'
import { syncOutbox, syncState } from './schema'

export interface SyncStateRow {
  accountId: string
  cursor: string | null
  stateToken: string | null
  validators: Record<string, string>
  lastSyncAt: string | null
  lastError: CodedError | null
  retryAfter: string | null
}

export interface OutboxRow {
  accountId: string
  articleId: string
  field: 'read' | 'favourite'
  value: boolean
  queuedAt: string
}

/** Any database or open transaction. */
type Tx = Pick<Db, 'select' | 'insert' | 'delete'>

function parseValidators(json: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(json)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(value)) if (typeof v === 'string') out[k] = v
    return out
  } catch {
    return {}
  }
}

function parseError(json: string | null): CodedError | null {
  if (json === null) return null
  try {
    const value = JSON.parse(json) as { code?: unknown; status?: unknown } | null
    if (typeof value !== 'object' || value === null || !isErrorCode(value.code)) return null
    if (value.code === 'http')
      return isHttpStatus(value.status) ? { code: 'http', status: value.status } : null
    return { code: value.code }
  } catch {
    return null
  }
}

export function readSyncState(db: Tx, accountId: string): SyncStateRow | null {
  const row = db.select().from(syncState).where(eq(syncState.accountId, accountId)).get()
  if (!row) return null
  return {
    accountId: row.accountId,
    cursor: row.cursor,
    stateToken: row.stateToken,
    validators: parseValidators(row.validatorsJson),
    lastSyncAt: row.lastSyncAt,
    lastError: parseError(row.lastError),
    retryAfter: row.retryAfter
  }
}

/** Creates the account's row if needed and changes only the columns present in `patch`. */
export function writeSyncState(
  db: Tx,
  accountId: string,
  patch: Partial<Omit<SyncStateRow, 'accountId'>>
): void {
  const set: Partial<typeof syncState.$inferInsert> = {}
  if (patch.cursor !== undefined) set.cursor = patch.cursor
  if (patch.stateToken !== undefined) set.stateToken = patch.stateToken
  if (patch.validators !== undefined) set.validatorsJson = JSON.stringify(patch.validators)
  if (patch.lastSyncAt !== undefined) set.lastSyncAt = patch.lastSyncAt
  if (patch.lastError !== undefined)
    set.lastError = patch.lastError === null ? null : JSON.stringify(patch.lastError)
  if (patch.retryAfter !== undefined) set.retryAfter = patch.retryAfter
  const insert = db.insert(syncState).values({ accountId, ...set })
  if (Object.keys(set).length === 0) insert.onConflictDoNothing().run()
  else insert.onConflictDoUpdate({ target: syncState.accountId, set }).run()
}

/** The oldest queued changes first, at most `limit`. */
export function pendingChanges(db: Tx, accountId: string, limit: number): OutboxRow[] {
  return db
    .select()
    .from(syncOutbox)
    .where(eq(syncOutbox.accountId, accountId))
    .orderBy(asc(syncOutbox.queuedAt), asc(syncOutbox.articleId), asc(syncOutbox.field))
    .limit(limit)
    .all()
}

/** Removes the sent changes, in one transaction. */
export function dropChanges(
  db: Db,
  accountId: string,
  keys: Array<{ articleId: string; field: 'read' | 'favourite' }>
): void {
  if (keys.length === 0) return
  db.transaction((tx) => {
    for (const field of ['read', 'favourite'] as const) {
      const ids = keys.filter((k) => k.field === field).map((k) => k.articleId)
      for (const part of chunks(ids)) {
        tx.delete(syncOutbox)
          .where(
            and(
              eq(syncOutbox.accountId, accountId),
              eq(syncOutbox.field, field),
              inArray(syncOutbox.articleId, part)
            )
          )
          .run()
      }
    }
  })
}

export function pendingCount(db: Tx, accountId: string): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(syncOutbox)
    .where(eq(syncOutbox.accountId, accountId))
    .get()
  return row?.n ?? 0
}

/** `${articleId}|${field}` for every queued change of the account. */
export function pendingKeys(db: Tx, accountId: string): Set<string> {
  return new Set(
    db
      .select({ articleId: syncOutbox.articleId, field: syncOutbox.field })
      .from(syncOutbox)
      .where(eq(syncOutbox.accountId, accountId))
      .all()
      .map((r) => `${r.articleId}|${r.field}`)
  )
}
