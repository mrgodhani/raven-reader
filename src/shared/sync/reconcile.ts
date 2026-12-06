// Reconciles the service's read and starred state with the local flags (SPEC-service-sync,
// behaviour 8). Pure: the engine supplies the local rows and the pending outbox keys, applies the
// result, and fetches `missing` through entriesByIds. A field with a queued local change keeps its
// local value until the service has accepted it (Assumption 5).
import type { RemoteState } from './types'

/** One local article: its id, the service's id for the same entry, and its flags. */
export interface LocalFlags {
  id: string
  remoteId: string
  read: boolean
  favourite: boolean
}

/**
 * Local article ids whose flag must change, each list holding only real changes. `missing` holds
 * remote ids the service reports as unread or starred that aren't held locally (snapshot only).
 */
export interface StateFlags {
  read: string[]
  unread: string[]
  favourite: string[]
  unfavourite: string[]
  missing: string[]
}

type Snapshot = Extract<RemoteState, { kind: 'snapshot' }>
type Delta = Extract<RemoteState, { kind: 'delta' }>

/** The outbox key for a pending change: `${localArticleId}|read` or `${localArticleId}|favourite`. */
const pendingKey = (id: string, field: 'read' | 'favourite'): string => `${id}|${field}`

function collect(
  local: readonly LocalFlags[],
  pending: ReadonlySet<string>,
  remoteFor: (row: LocalFlags) => { read?: boolean; favourite?: boolean } | undefined
): Omit<StateFlags, 'missing'> {
  const out: Omit<StateFlags, 'missing'> = { read: [], unread: [], favourite: [], unfavourite: [] }
  for (const row of local) {
    const remote = remoteFor(row)
    if (!remote) continue
    if (
      remote.read !== undefined &&
      remote.read !== row.read &&
      !pending.has(pendingKey(row.id, 'read'))
    ) {
      if (remote.read) out.read.push(row.id)
      else out.unread.push(row.id)
    }
    if (
      remote.favourite !== undefined &&
      remote.favourite !== row.favourite &&
      !pending.has(pendingKey(row.id, 'favourite'))
    ) {
      if (remote.favourite) out.favourite.push(row.id)
      else out.unfavourite.push(row.id)
    }
  }
  return out
}

/** Complete unread and starred sets: read = not unread, favourite = starred. */
export function reconcileSnapshot(
  local: readonly LocalFlags[],
  snapshot: Snapshot,
  pending: ReadonlySet<string>
): StateFlags {
  const changes = collect(local, pending, (row) => ({
    read: !snapshot.unread.has(row.remoteId),
    favourite: snapshot.starred.has(row.remoteId)
  }))
  const held = new Set<string>()
  for (const row of local) held.add(row.remoteId)
  const missing = new Set<string>()
  for (const id of snapshot.unread) if (!held.has(id)) missing.add(id)
  for (const id of snapshot.starred) if (!held.has(id)) missing.add(id)
  return { ...changes, missing: [...missing].sort() }
}

/** Only what changed: each change sets the fields it carries, the last one per field winning. */
export function reconcileDelta(
  local: readonly LocalFlags[],
  delta: Delta,
  pending: ReadonlySet<string>
): StateFlags {
  const latest = new Map<string, { read?: boolean; favourite?: boolean }>()
  for (const change of delta.changes) {
    let entry = latest.get(change.remoteId)
    if (!entry) {
      entry = {}
      latest.set(change.remoteId, entry)
    }
    if (change.read !== undefined) entry.read = change.read
    if (change.starred !== undefined) entry.favourite = change.starred
  }
  const changes = collect(local, pending, (row) => latest.get(row.remoteId))
  return { ...changes, missing: [] }
}
