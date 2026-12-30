// @vitest-environment node
// A save judges only what its rule can change. Whatever the order of changes, the articles must
// end up as if every rule had been judged on every one of them.
import { eq, getTableColumns, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { compileRules, type Rule } from '../../shared/rules'
import { seedLargeLibrary } from './fixture'
import { closeDb, openDb, type Db } from './index'
import { readRules } from './ruleRows'
import { deleteRule, saveRule } from './rules'
import { articles, feeds, hiddenArticles } from './schema'

const NOW = new Date('2026-11-29T12:00:00.000Z')

/** The same sequence every run, so a failure can be repeated. */
function sequence(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648
    return Math.floor((state / 2147483648) * below)
  }
}

function expectJudged(db: Db): number {
  const { hiddenBy } = compileRules(readRules(db))
  const rows = db
    .select({ ...getTableColumns(articles), hiddenBy: hiddenArticles.ruleId })
    .from(articles)
    .leftJoin(hiddenArticles, sql`${hiddenArticles.articleRowid} = ${articles}.rowid`)
    .all()
  const wrong = rows.filter((r) => r.hiddenBy !== hiddenBy(r)).map((r) => r.id)
  expect(wrong).toEqual([])
  return rows.filter((r) => r.hiddenBy !== null).length
}

describe('saving and deleting rules', () => {
  it.each([1, 2, 3])('leaves every article as the rules say (sequence %i)', (seed) => {
    const db = openDb(':memory:')
    seedLargeLibrary(db, { articles: 400, now: NOW })
    const feedIds = db
      .select({ id: feeds.id })
      .from(feeds)
      .all()
      .map((f) => f.id)
    const words = db
      .select({ title: articles.title })
      .from(articles)
      .limit(40)
      .all()
      .flatMap((a) => a.title.split(/\s+/))
    const next = sequence(seed)
    let mostHidden = 0
    for (let step = 0; step < 60; step++) {
      const n = next(6)
      if (next(6) === 0) deleteRule(db, `r${n}`)
      else {
        const rule: Rule = {
          id: `r${n}`,
          name: '',
          enabled: next(4) > 0,
          match: next(2) ? 'any' : 'all',
          action: next(5) ? 'hide' : 'read',
          conditions: Array.from({ length: 1 + next(2) }, () => ({
            field: next(2) ? 'title' : 'text',
            test: next(3) ? 'contains' : 'word',
            value: words[next(words.length)]
          })),
          feedIds: next(3) ? null : feedIds.filter(() => next(2) === 0),
          // Not in the order they are saved, so a new rule can be older than the others.
          createdAt: new Date(NOW.getTime() - ((n * 7) % 6) * 1000).toISOString()
        }
        saveRule(db, rule)
      }
      mostHidden = Math.max(mostHidden, expectJudged(db))
    }
    expect(mostHidden).toBeGreaterThan(20)
    closeDb(db)
  })

  it('forgets what was hidden along with the articles, so a new one is never hidden for them', () => {
    const db = openDb(':memory:')
    seedLargeLibrary(db, { articles: 200, now: NOW })
    saveRule(db, {
      id: 'all',
      name: '',
      enabled: true,
      match: 'all',
      action: 'hide',
      conditions: [{ field: 'title', test: 'not-word', value: 'nowhere' }],
      feedIds: null,
      createdAt: NOW.toISOString()
    })
    const [{ id }] = db.select({ id: feeds.id }).from(feeds).limit(1).all()
    const left = db
      .select()
      .from(articles)
      .all()
      .filter((a) => a.feedId !== id).length
    expect(left).toBeLessThan(200)
    db.delete(feeds).where(eq(feeds.id, id)).run()
    expect(db.select().from(hiddenArticles).all()).toHaveLength(left)
    expect(expectJudged(db)).toBe(left)
    closeDb(db)
  })
})
