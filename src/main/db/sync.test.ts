// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  dropChanges,
  pendingChanges,
  pendingCount,
  pendingKeys,
  readSyncState,
  writeSyncState
} from './sync'
import { syncOutbox } from './schema'
import { memoryDb } from './testing'

function queue(
  db: ReturnType<typeof memoryDb>,
  accountId: string,
  articleId: string,
  field: 'read' | 'favourite',
  value: boolean,
  queuedAt: string
): void {
  db.insert(syncOutbox).values({ accountId, articleId, field, value, queuedAt }).run()
}

describe('sync state', () => {
  it('reads null when nothing was written', () => {
    expect(readSyncState(memoryDb(), 'a1')).toBeNull()
  })

  it('round-trips every column, including validators and the coded error', () => {
    const db = memoryDb()
    writeSyncState(db, 'a1', {
      cursor: 'c1',
      stateToken: 's1',
      validators: { structure: 'W/"x"', tags: 'y' },
      lastSyncAt: '2026-12-01T00:00:00.000Z',
      lastError: { code: 'http', status: 503 },
      retryAfter: '2026-12-01T00:05:00.000Z'
    })
    expect(readSyncState(db, 'a1')).toEqual({
      accountId: 'a1',
      cursor: 'c1',
      stateToken: 's1',
      validators: { structure: 'W/"x"', tags: 'y' },
      lastSyncAt: '2026-12-01T00:00:00.000Z',
      lastError: { code: 'http', status: 503 },
      retryAfter: '2026-12-01T00:05:00.000Z'
    })
  })

  it('starts with defaults when only some columns are written', () => {
    const db = memoryDb()
    writeSyncState(db, 'a1', { cursor: 'c1' })
    expect(readSyncState(db, 'a1')).toEqual({
      accountId: 'a1',
      cursor: 'c1',
      stateToken: null,
      validators: {},
      lastSyncAt: null,
      lastError: null,
      retryAfter: null
    })
  })

  it('a partial patch changes only the patched columns, and null clears one', () => {
    const db = memoryDb()
    writeSyncState(db, 'a1', {
      cursor: 'c1',
      validators: { a: 'b' },
      lastError: { code: 'timeout' },
      retryAfter: 'r'
    })
    writeSyncState(db, 'a1', { cursor: 'c2', lastError: null })
    expect(readSyncState(db, 'a1')).toMatchObject({
      cursor: 'c2',
      validators: { a: 'b' },
      lastError: null,
      retryAfter: 'r'
    })
    writeSyncState(db, 'a1', {})
    expect(readSyncState(db, 'a1')?.cursor).toBe('c2')
  })

  it('keeps accounts apart', () => {
    const db = memoryDb()
    writeSyncState(db, 'a1', { cursor: 'one' })
    writeSyncState(db, 'a2', { cursor: 'two' })
    expect(readSyncState(db, 'a1')?.cursor).toBe('one')
    expect(readSyncState(db, 'a2')?.cursor).toBe('two')
  })

  it('reads corrupt JSON as empty validators and no error, never throwing', () => {
    const db = memoryDb()
    writeSyncState(db, 'a1', { cursor: 'c' })
    const set = db.$client.prepare('update sync_state set validators_json = ?, last_error = ?')
    for (const [v, e] of [
      ['{nope', '{nope'],
      ['[1,2]', '"str"'],
      ['{"a":1}', '{"code":"made-up"}'],
      ['null', '{"code":"http"}']
    ]) {
      set.run(v, e)
      const row = readSyncState(db, 'a1')
      expect(row?.validators).toEqual(v === '{"a":1}' ? {} : {})
      expect(row?.lastError).toBeNull()
    }
  })
})

describe('sync outbox', () => {
  it('lists oldest first, then by article id, up to the limit, for one account', () => {
    const db = memoryDb()
    queue(db, 'a1', 'a1:z', 'read', true, '2026-12-01T00:00:03.000Z')
    queue(db, 'a1', 'a1:b', 'read', true, '2026-12-01T00:00:01.000Z')
    queue(db, 'a1', 'a1:a', 'favourite', false, '2026-12-01T00:00:01.000Z')
    queue(db, 'a2', 'a2:q', 'read', true, '2026-12-01T00:00:00.000Z')
    const all = pendingChanges(db, 'a1', 10)
    expect(all.map((r) => r.articleId)).toEqual(['a1:a', 'a1:b', 'a1:z'])
    expect(all[0]).toEqual({
      accountId: 'a1',
      articleId: 'a1:a',
      field: 'favourite',
      value: false,
      queuedAt: '2026-12-01T00:00:01.000Z'
    })
    expect(pendingChanges(db, 'a1', 2).map((r) => r.articleId)).toEqual(['a1:a', 'a1:b'])
    expect(pendingChanges(db, 'none', 5)).toEqual([])
  })

  it('drops by article and field only, for that account', () => {
    const db = memoryDb()
    queue(db, 'a1', 'a1:x', 'read', true, 't1')
    queue(db, 'a1', 'a1:x', 'favourite', true, 't2')
    queue(db, 'a1', 'a1:y', 'read', true, 't3')
    queue(db, 'a2', 'a1:x', 'read', true, 't4')
    dropChanges(db, 'a1', [{ articleId: 'a1:x', field: 'read' }])
    expect([...pendingKeys(db, 'a1')].sort()).toEqual(['a1:x|favourite', 'a1:y|read'])
    expect(pendingCount(db, 'a2')).toBe(1)
    dropChanges(db, 'a1', [])
    expect(pendingCount(db, 'a1')).toBe(2)
  })

  it('drops many keys at once, past one chunk', () => {
    const db = memoryDb()
    const keys = Array.from({ length: 1200 }, (_, i) => ({
      articleId: `a1:${i}`,
      field: 'read' as const
    }))
    for (const k of keys) queue(db, 'a1', k.articleId, k.field, true, 't')
    expect(pendingCount(db, 'a1')).toBe(1200)
    dropChanges(db, 'a1', keys.slice(0, 1100))
    expect(pendingCount(db, 'a1')).toBe(100)
  })

  it('counts and keys per account', () => {
    const db = memoryDb()
    expect(pendingCount(db, 'a1')).toBe(0)
    expect(pendingKeys(db, 'a1').size).toBe(0)
    queue(db, 'a1', 'a1:x', 'read', true, 't1')
    queue(db, 'a1', 'a1:x', 'favourite', true, 't2')
    queue(db, 'a2', 'a2:x', 'read', true, 't3')
    expect(pendingCount(db, 'a1')).toBe(2)
    expect(pendingKeys(db, 'a1')).toEqual(new Set(['a1:x|read', 'a1:x|favourite']))
  })
})
