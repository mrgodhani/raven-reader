// @vitest-environment node
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

describe('SQLite (better-sqlite3, Drizzle, FTS5)', () => {
  it('opens a database and runs a Drizzle query', () => {
    const db = drizzle(new Database(':memory:'))
    expect(db.get<{ one: number }>(sql`select 1 as one`).one).toBe(1)
  })

  it('has FTS5 with a trigram tokenizer that folds diacritics', () => {
    const raw = new Database(':memory:')
    const version = raw.prepare('select sqlite_version() as v').get() as { v: string }
    const [major, minor] = version.v.split('.').map(Number)
    // Trigram's remove_diacritics option needs SQLite 3.45.
    expect(major * 100 + minor).toBeGreaterThanOrEqual(345)
    raw.exec(
      `create virtual table t using fts5(title, tokenize = 'trigram remove_diacritics 1');
       insert into t(title) values ('Café culture'), ('Reader news');`
    )
    const hit = (q: string): string[] =>
      (raw.prepare('select title from t where t match ?').all(`"${q}"`) as { title: string }[]).map(
        (r) => r.title
      )
    expect(hit('cafe')).toEqual(['Café culture'])
    expect(hit('eade')).toEqual(['Reader news'])
    expect(hit('CULT')).toEqual(['Café culture'])
  })
})
