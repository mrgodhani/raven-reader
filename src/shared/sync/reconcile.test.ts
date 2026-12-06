import { describe, expect, it } from 'vitest'
import { reconcileDelta, reconcileSnapshot } from './reconcile'
import type { LocalFlags, StateFlags } from './reconcile'
import type { RemoteState } from './types'

type Snapshot = Extract<RemoteState, { kind: 'snapshot' }>
type Delta = Extract<RemoteState, { kind: 'delta' }>
type Change = Delta['changes'][number]

const row = (n: number, read: boolean, favourite: boolean): LocalFlags => ({
  id: `feed:${n}`,
  remoteId: String(n),
  read,
  favourite
})

const snapshot = (unread: string[], starred: string[]): Snapshot => ({
  kind: 'snapshot',
  unread: new Set(unread),
  starred: new Set(starred)
})

const delta = (changes: Change[]): Delta => ({ kind: 'delta', changes, token: 't' })

const none: ReadonlySet<string> = new Set()

const empty: StateFlags = { read: [], unread: [], favourite: [], unfavourite: [], missing: [] }

describe('reconcileSnapshot', () => {
  it('sets read from the unread set and favourite from the starred set', () => {
    const local = [
      row(1, false, false), // not in unread → read
      row(2, true, false), // in unread → unread
      row(3, false, true), // not starred → unfavourite
      row(4, true, false) // starred, not unread → favourite
    ]
    const result = reconcileSnapshot(local, snapshot(['2', '3'], ['4']), none)
    expect(result).toEqual({
      read: ['feed:1'],
      unread: ['feed:2'],
      favourite: ['feed:4'],
      unfavourite: ['feed:3'],
      missing: []
    })
  })

  it('returns only changes that differ from the local value', () => {
    const local = [row(1, false, true), row(2, true, false)]
    expect(reconcileSnapshot(local, snapshot(['1'], ['1']), none)).toEqual(empty)
  })

  it('lets a pending read block only the read flag', () => {
    const local = [row(1, false, false)]
    const result = reconcileSnapshot(local, snapshot([], ['1']), new Set(['feed:1|read']))
    expect(result).toEqual({ ...empty, favourite: ['feed:1'] })
  })

  it('lets a pending favourite block only the favourite flag', () => {
    const local = [row(1, false, false)]
    const result = reconcileSnapshot(local, snapshot([], ['1']), new Set(['feed:1|favourite']))
    expect(result).toEqual({ ...empty, read: ['feed:1'] })
  })

  it('lists remote ids not held locally as missing, sorted and de-duplicated', () => {
    const local = [row(1, true, false)]
    const result = reconcileSnapshot(local, snapshot(['9', '1', '7'], ['7', '8']), none)
    expect(result.missing).toEqual(['7', '8', '9'])
    expect(result.read).toEqual([])
  })
})

describe('reconcileDelta', () => {
  it('applies only the fields present in each change', () => {
    const local = [row(1, false, false), row(2, true, true), row(3, false, false)]
    const result = reconcileDelta(
      local,
      delta([
        { remoteId: '1', read: true },
        { remoteId: '2', starred: false },
        { remoteId: '3', read: true, starred: true }
      ]),
      none
    )
    expect(result).toEqual({
      read: ['feed:1', 'feed:3'],
      unread: [],
      favourite: ['feed:3'],
      unfavourite: ['feed:2'],
      missing: []
    })
  })

  it('returns only changes that differ from the local value', () => {
    const local = [row(1, true, true)]
    expect(
      reconcileDelta(local, delta([{ remoteId: '1', read: true, starred: true }]), none)
    ).toEqual(empty)
  })

  it('ignores ids not held locally', () => {
    const local = [row(1, false, false)]
    const result = reconcileDelta(
      local,
      delta([
        { remoteId: '42', read: true, starred: true },
        { remoteId: '1', starred: true }
      ]),
      none
    )
    expect(result).toEqual({ ...empty, favourite: ['feed:1'] })
  })

  it('takes the last change per field when an id appears several times', () => {
    const local = [row(1, false, false)]
    const result = reconcileDelta(
      local,
      delta([
        { remoteId: '1', read: true, starred: true },
        { remoteId: '1', read: false },
        { remoteId: '1', starred: true }
      ]),
      none
    )
    // read: true then false → false (unchanged); starred: true, last still true.
    expect(result).toEqual({ ...empty, favourite: ['feed:1'] })
  })

  it('lets a pending read block only the read flag, and a pending favourite only favourite', () => {
    const local = [row(1, false, false), row(2, false, false)]
    const result = reconcileDelta(
      local,
      delta([
        { remoteId: '1', read: true, starred: true },
        { remoteId: '2', read: true, starred: true }
      ]),
      new Set(['feed:1|read', 'feed:2|favourite'])
    )
    expect(result).toEqual({ ...empty, read: ['feed:2'], favourite: ['feed:1'] })
  })
})

// A small deterministic PRNG (mulberry32), so property cases are the same on every run.
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function apply(local: LocalFlags[], flags: StateFlags): LocalFlags[] {
  const read = new Set(flags.read)
  const unread = new Set(flags.unread)
  const fav = new Set(flags.favourite)
  const unfav = new Set(flags.unfavourite)
  return local.map((r) => ({
    ...r,
    read: read.has(r.id) ? true : unread.has(r.id) ? false : r.read,
    favourite: fav.has(r.id) ? true : unfav.has(r.id) ? false : r.favourite
  }))
}

function changedIds(flags: StateFlags): Array<[string, 'read' | 'favourite']> {
  return [
    ...flags.read.map((id) => [id, 'read'] as [string, 'read']),
    ...flags.unread.map((id) => [id, 'read'] as [string, 'read']),
    ...flags.favourite.map((id) => [id, 'favourite'] as [string, 'favourite']),
    ...flags.unfavourite.map((id) => [id, 'favourite'] as [string, 'favourite'])
  ]
}

interface Case {
  local: LocalFlags[]
  pending: Set<string>
  snap: Snapshot
  del: Delta
}

function randomCase(seed: number): Case {
  const rand = prng(seed)
  const size = 1 + Math.floor(rand() * 40)
  const universe = size + Math.floor(rand() * 10) // some remote ids aren't held locally
  const local: LocalFlags[] = []
  const pending = new Set<string>()
  for (let n = 0; n < size; n++) {
    const r = row(n, rand() < 0.5, rand() < 0.3)
    local.push(r)
    if (rand() < 0.2) pending.add(`${r.id}|read`)
    if (rand() < 0.2) pending.add(`${r.id}|favourite`)
  }
  const unread: string[] = []
  const starred: string[] = []
  for (let n = 0; n < universe; n++) {
    if (rand() < 0.5) unread.push(String(n))
    if (rand() < 0.3) starred.push(String(n))
  }
  const changes: Change[] = []
  const count = Math.floor(rand() * universe * 2)
  for (let i = 0; i < count; i++) {
    const change: Change = { remoteId: String(Math.floor(rand() * universe)) }
    if (rand() < 0.6) change.read = rand() < 0.5
    if (rand() < 0.6) change.starred = rand() < 0.5
    changes.push(change)
  }
  return { local, pending, snap: snapshot(unread, starred), del: delta(changes) }
}

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1)

describe('properties over seeded random cases', () => {
  it('snapshot: reconciling again after applying the changes yields nothing', () => {
    for (const seed of SEEDS) {
      const c = randomCase(seed)
      const first = reconcileSnapshot(c.local, c.snap, c.pending)
      const second = reconcileSnapshot(apply(c.local, first), c.snap, c.pending)
      expect({ ...second, missing: [] }, `seed ${seed}`).toEqual(empty)
      expect(second.missing, `seed ${seed}`).toEqual(first.missing)
    }
  })

  it('delta: reconciling again after applying the changes yields nothing', () => {
    for (const seed of SEEDS) {
      const c = randomCase(seed)
      const first = reconcileDelta(c.local, c.del, c.pending)
      const second = reconcileDelta(apply(c.local, first), c.del, c.pending)
      expect(second, `seed ${seed}`).toEqual(empty)
    }
  })

  it('never changes a pending field, and never lists an id twice', () => {
    for (const seed of SEEDS) {
      const c = randomCase(seed)
      for (const flags of [
        reconcileSnapshot(c.local, c.snap, c.pending),
        reconcileDelta(c.local, c.del, c.pending)
      ]) {
        const changed = changedIds(flags)
        for (const [id, field] of changed) {
          expect(c.pending.has(`${id}|${field}`), `seed ${seed}: ${id}|${field}`).toBe(false)
        }
        const keys = changed.map(([id, field]) => `${id}|${field}`)
        expect(new Set(keys).size, `seed ${seed}`).toBe(keys.length)
      }
    }
  })

  it('snapshot: missing ids are exactly the remote ids not held locally', () => {
    for (const seed of SEEDS) {
      const c = randomCase(seed)
      const held = new Set(c.local.map((r) => r.remoteId))
      const expected = [...new Set([...c.snap.unread, ...c.snap.starred])]
        .filter((id) => !held.has(id))
        .sort()
      expect(reconcileSnapshot(c.local, c.snap, c.pending).missing, `seed ${seed}`).toEqual(
        expected
      )
    }
  })
})

describe('scale', () => {
  it('reconciles 50,000 local rows in well under a second', () => {
    const local: LocalFlags[] = []
    const unread: string[] = []
    const starred: string[] = []
    const changes: Change[] = []
    const pending = new Set<string>()
    for (let n = 0; n < 50_000; n++) {
      local.push(row(n, n % 2 === 0, n % 7 === 0))
      if (n % 3 === 0) unread.push(String(n))
      if (n % 5 === 0) starred.push(String(n))
      if (n % 11 === 0) pending.add(`feed:${n}|read`)
      changes.push({ remoteId: String(n), read: n % 3 !== 0, starred: n % 5 === 0 })
    }
    for (let n = 50_000; n < 55_000; n++) unread.push(String(n))

    const started = performance.now()
    const snap = reconcileSnapshot(local, snapshot(unread, starred), pending)
    const del = reconcileDelta(local, delta(changes), pending)
    const elapsed = performance.now() - started

    expect(elapsed).toBeLessThan(1000)
    expect(snap.missing).toHaveLength(5_000)
    expect(snap.read.length + snap.unread.length).toBeGreaterThan(0)
    expect(del.read.length + del.unread.length).toBeGreaterThan(0)
  })
})
