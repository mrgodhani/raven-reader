// Helpers for the database tests: a temp-file or in-memory database that closes itself, and a
// way to see the SQL a repository call runs.
import { afterEach } from 'vitest'
import type { LibraryBackend, LibraryState } from '../../shared/types'
import { closeDb, openDb, type Db } from './index'
import { createLibraryRepository } from './repository'
import { seedLibrary } from './seed'

const opened: Db[] = []
afterEach(() => {
  for (const db of opened.splice(0)) if (db.$client.open) closeDb(db)
})

export function memoryDb(fixture?: LibraryState): Db {
  const db = openDb(':memory:')
  opened.push(db)
  if (fixture) seedLibrary(db, fixture)
  return db
}

export function repoFor(fixture: LibraryState): { db: Db; repo: LibraryBackend } {
  const db = memoryDb(fixture)
  return { db, repo: createLibraryRepository(db) }
}

export interface RecordedQuery {
  sql: string
  params: unknown[]
}

/** Runs `fn` and returns the statements it executed, with their bound values. */
export function recordQueries<T>(db: Db, fn: () => T): { result: T; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = []
  const client = db.$client
  const original = client.prepare.bind(client)
  const wrap = (stmt: unknown, sql: string): unknown =>
    new Proxy(stmt as object, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          if (prop === 'all' || prop === 'get' || prop === 'run' || prop === 'iterate')
            queries.push({ sql, params: args })
          const out = (value as (...a: unknown[]) => unknown).apply(target, args)
          return prop === 'raw' || prop === 'pluck' ? wrap(out, sql) : out
        }
      }
    })
  ;(client as unknown as { prepare: unknown }).prepare = (sql: string) => wrap(original(sql), sql)
  try {
    return { result: fn(), queries }
  } finally {
    ;(client as unknown as { prepare: unknown }).prepare = original
  }
}

/** SQLite's description of how it would run a recorded query, one line per step. */
export function queryPlan(db: Db, q: RecordedQuery): string[] {
  const rows = db.$client.prepare(`explain query plan ${q.sql}`).all(...q.params) as {
    detail: string
  }[]
  return rows.map((r) => r.detail)
}
