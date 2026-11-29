// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { contractFixture, TODAY } from '../../shared/backendContract'
import type { ArticleQuery } from '../../shared/types'
import { queryPlan, recordQueries, repoFor } from './testing'

const base: ArticleQuery = {
  account: 'local',
  source: { kind: 'all' },
  unreadOnly: false,
  limit: 100
}

describe('article queries', () => {
  it('never reads article bodies when listing', async () => {
    const { db, repo } = repoFor(contractFixture())
    const views: Partial<ArticleQuery>[] = [
      {},
      { source: { kind: 'today' }, today: TODAY },
      { source: { kind: 'favourites' } },
      { source: { kind: 'folder', id: 'fo-tech' } },
      { source: { kind: 'feed', id: 'f1' }, unreadOnly: true, keepId: 'f1:cafe' },
      { query: 'rust' },
      { query: 'ep' }
    ]
    for (const v of views) {
      const { queries } = recordQueries(db, () => repo.page({ ...base, ...v }))
      expect(queries.length).toBeGreaterThan(0)
      for (const q of queries) expect(q.sql).not.toMatch(/content_html/)
    }
  })

  it('reads the body only when one article is opened', async () => {
    const { db, repo } = repoFor(contractFixture())
    const { queries } = recordQueries(db, () => repo.get('f1:rust'))
    expect(queries[0].sql).toMatch(/content_html/)
  })

  it('marking one article read writes one row', async () => {
    const { db, repo } = repoFor(contractFixture())
    const before = db.$client.prepare('select total_changes() as n').get() as { n: number }
    await repo.setRead(['f1:rust'], true)
    const after = db.$client.prepare('select total_changes() as n').get() as { n: number }
    expect(after.n - before.n).toBe(1)
  })

  it('toggles an unknown article to nothing, without creating a row', async () => {
    const { db, repo } = repoFor(contractFixture())
    expect(await repo.toggleFavourite('nope')).toBe(false)
    expect(
      db.$client.prepare("select count(*) as n from articles where id = 'nope'").get()
    ).toEqual({
      n: 0
    })
  })

  it('marks a large set read and back again (chunked updates)', async () => {
    const { repo } = repoFor(contractFixture())
    const ids = Array.from({ length: 1500 }, (_, i) => `ghost${i}`)
    await repo.setRead(ids, true) // unknown ids are ignored, and 1,500 binds don't overflow
    const done = await repo.markAllRead({
      account: 'local',
      source: { kind: 'all' },
      unreadOnly: false
    })
    await repo.setRead(done, false)
    expect((await repo.counts({ account: 'local', today: TODAY })).all).toBe(6)
  })

  describe('indexes', () => {
    const plan = async (over: Partial<ArticleQuery>): Promise<string> => {
      const { db, repo } = repoFor(contractFixture())
      const { queries } = recordQueries(db, () => repo.page({ ...base, ...over }))
      return queryPlan(db, queries[queries.length - 1]).join('\n')
    }

    it('walks the newest-first index for All', async () => {
      expect(await plan({})).toMatch(/articles_recent/)
      expect(await plan({})).not.toMatch(/USE TEMP B-TREE/)
    })
    it('uses the per-feed index for a feed', async () => {
      const p = await plan({ source: { kind: 'feed', id: 'f1' } })
      expect(p).toMatch(/articles_feed_recent/)
      expect(p).not.toMatch(/USE TEMP B-TREE/)
    })
    it('uses the favourites index for Favourites', async () => {
      const p = await plan({ source: { kind: 'favourites' } })
      expect(p).toMatch(/articles_favourite_recent/)
      expect(p).not.toMatch(/USE TEMP B-TREE/)
    })
    it('avoids a sort for Today', async () => {
      expect(await plan({ source: { kind: 'today' }, today: TODAY })).not.toMatch(/USE TEMP B-TREE/)
    })
    // A folder spans several feeds, so SQLite finds its articles through the feed index and sorts
    // them. That is bounded by the folder's size; perf.test.ts holds it to the first-page target.
  })
})
