// @vitest-environment node
// The spec's targets on a 50,000-article library, held as gates. Numbers are the best of a few
// runs, so one noisy sample on a busy machine doesn't fail the build; recorded in tasks/plan.md.
import { mkdtempSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ArticleQuery } from '../../shared/types'
import { seedLargeLibrary } from './fixture'
import { closeDb, openDb, type Db } from './index'
import { createLibraryRepository } from './repository'
import { createSyncEngine } from '../sync/engine'
import { createFakeProvider } from '../sync/testing/fakeProvider'
import { createMockAccount } from '../sync/testing/mockAccount'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const TODAY = { from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' }
const base: ArticleQuery = {
  account: 'local',
  source: { kind: 'all' },
  unreadOnly: false,
  limit: 100
}

let dir: string
let db: Db
let repo: ReturnType<typeof createLibraryRepository>

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'raven-perf-'))
  db = openDb(join(dir, 'raven.db'))
  seedLargeLibrary(db, { articles: 50_000, now: NOW })
  db.$client.exec('analyze')
  repo = createLibraryRepository(db)
}, 120_000)

afterAll(() => {
  closeDb(db)
  rmSync(dir, { recursive: true, force: true })
})

/** Milliseconds for the best of `runs` runs. */
async function best(fn: () => Promise<unknown>, runs = 5): Promise<number> {
  await fn() // warm the page cache and the prepared-statement path
  let min = Infinity
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    await fn()
    min = Math.min(min, performance.now() - t)
  }
  return min
}

const report = (name: string, ms: number): void => {
  console.log(`perf ${name}: ${ms.toFixed(1)} ms`)
}

describe('50,000-article library', () => {
  it('has the size the targets assume', () => {
    expect(
      (db.$client.prepare('select count(*) as n from articles').get() as { n: number }).n
    ).toBe(50_000)
    console.log(`perf file size: ${(statSync(join(dir, 'raven.db')).size / 1e6).toFixed(0)} MB`)
  })

  it('loads metadata and counts in under 200 ms', async () => {
    const ms = await best(async () => {
      await repo.loadMeta()
      await repo.counts({ account: 'local', today: TODAY })
    })
    report('metadata + counts', ms)
    expect(ms).toBeLessThan(200)
  })

  const views: [string, Partial<ArticleQuery>][] = [
    ['all', {}],
    ['all, unread only', { unreadOnly: true }],
    ['all, unread only, open article kept', { unreadOnly: true, keepId: 'f1:a1' }],
    [
      'today',
      {
        source: { kind: 'today' },
        today: { from: '2026-10-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' }
      }
    ],
    ['favourites', { source: { kind: 'favourites' } }],
    ['favourites, unread only', { source: { kind: 'favourites' }, unreadOnly: true }],
    ['folder', { source: { kind: 'folder', id: 'fo3' } }],
    ['folder, unread only', { source: { kind: 'folder', id: 'fo3' }, unreadOnly: true }],
    ['feed', { source: { kind: 'feed', id: 'f7' } }],
    ['feed, unread only', { source: { kind: 'feed', id: 'f7' }, unreadOnly: true }],
    ['sync account', { account: 'acct1' }]
  ]
  for (const [name, over] of views) {
    it(`serves the first page of ${name} in under 50 ms`, async () => {
      const q = { ...base, ...over }
      const ms = await best(async () => {
        const page = await repo.page(q)
        expect(page.items.length).toBeGreaterThan(0)
      })
      report(`first page, ${name}`, ms)
      expect(ms).toBeLessThan(50)
    })
  }

  it('serves a deep page as fast as the first (keyset, not offset)', async () => {
    let cursor = (await repo.page(base)).next
    for (let i = 0; i < 300; i++) cursor = (await repo.page({ ...base, cursor })).next
    const ms = await best(() => repo.page({ ...base, cursor }))
    report('page 300 of all', ms)
    expect(ms).toBeLessThan(50)
  })

  for (const q of ['compiler', 'update guide', 'term5x', 'rust term9x', 'ru', 'up ne']) {
    it(`searches “${q}” in under 100 ms`, async () => {
      const ms = await best(async () => {
        await repo.page({ ...base, query: q })
      })
      report(`search "${q}"`, ms)
      expect(ms).toBeLessThan(100)
    })
  }

  it('marks one article read and fetches one article quickly', async () => {
    const id = (await repo.page(base)).items[0].id
    expect(await best(() => repo.setRead([id], true))).toBeLessThan(20)
    expect(await best(() => repo.get(id))).toBeLessThan(20)
  })

  it('marks everything read, and undoes it', async () => {
    const t = performance.now()
    const ids = await repo.markAllRead({
      account: 'local',
      source: { kind: 'all' },
      unreadOnly: true
    })
    await repo.setRead(ids, false)
    report(`mark all read + undo (${ids.length} ids)`, performance.now() - t)
    expect((await repo.counts({ account: 'local', today: TODAY })).all).toBeGreaterThan(0)
    // No target is set for this one (tasks/plan.md: reported only). It takes under 1 s locally but
    // 3 to 5 s on CI runners, so Vitest's default 5 s timeout, not the code, decided whether it passed.
  }, 30_000)
})

// A sync account's 5,000 unread entries, brought in by the real engine through the fake provider,
// on top of the 50,000 Local articles above. The same targets must still hold.
describe('50,000 Local articles plus a 5,000-entry sync account', () => {
  const SYNC_ACCOUNT = 'feedbin-perf'
  const ENTRIES = 5_000
  const FEEDS = 50

  beforeAll(async () => {
    const mock = createMockAccount({ start: '2026-11-20T00:00:00.000Z', stepMs: 60_000 })
    const feedIds: string[] = []
    for (let i = 1; i <= FEEDS; i++) {
      feedIds.push(
        mock.addFeed({
          title: `Perf feed ${i}`,
          feedUrl: `https://perf-${i}.example.test/feed.xml`,
          siteUrl: `https://perf-${i}.example.test/`,
          folderNames: i % 5 === 0 ? [] : [`Perf folder ${i % 5}`]
        }).remoteId
      )
    }
    for (let k = 0; k < ENTRIES / FEEDS; k++) {
      feedIds.forEach((feedId, f) =>
        mock.addEntries(feedId, [
          {
            title: `Perf entry ${k} of feed ${f}`,
            contentHtml: `<p>Perf entry ${k} of feed ${f}.</p>`,
            summary: `Perf entry ${k}.`,
            unread: true
          }
        ])
      )
    }
    const provider = createFakeProvider(mock, { stateMode: 'snapshot', pageSize: 100 })
    const engine = createSyncEngine({ db, now: () => NOW })
    const t = performance.now()
    const outcome = await engine.sync({
      accountId: SYNC_ACCOUNT,
      provider,
      http: {
        async request(): Promise<never> {
          throw new Error('no http in the perf test')
        }
      },
      signal: new AbortController().signal
    })
    report(`sync of ${ENTRIES} entries (no target)`, performance.now() - t)
    expect(outcome.ok).toBe(true)
    db.$client.exec('analyze')
  }, 120_000)

  it('holds the 5,000 unread entries next to the 50,000 Local articles', async () => {
    const synced = db.$client
      .prepare(
        'select count(*) as n from articles a join feeds f on f.id = a.feed_id where f.account_id = ? and a.is_read = 0'
      )
      .get(SYNC_ACCOUNT) as { n: number }
    expect(synced.n).toBe(ENTRIES)
    expect(
      (db.$client.prepare('select count(*) as n from articles').get() as { n: number }).n
    ).toBeGreaterThanOrEqual(50_000 + ENTRIES)
  })

  // A launch reads the metadata and the counts of the account that's open, so each account is
  // its own case, as in the Local-only suite above.
  for (const account of ['local', SYNC_ACCOUNT]) {
    it(`loads metadata and counts with ${account} open in under 200 ms`, async () => {
      const ms = await best(async () => {
        await repo.loadMeta()
        await repo.counts({ account, today: TODAY })
      })
      report(`metadata + counts, ${account} open, with the sync account`, ms)
      expect(ms).toBeLessThan(200)
    })
  }

  for (const [name, over] of [
    ['the sync account', { account: SYNC_ACCOUNT }],
    ['the sync account, unread only', { account: SYNC_ACCOUNT, unreadOnly: true }],
    ['all (Local)', {}]
  ] as [string, Partial<ArticleQuery>][]) {
    it(`serves the first page of ${name} in under 50 ms`, async () => {
      const q = { ...base, ...over }
      const ms = await best(async () => {
        const page = await repo.page(q)
        expect(page.items.length).toBeGreaterThan(0)
      })
      report(`first page, ${name}, with the sync account`, ms)
      expect(ms).toBeLessThan(50)
    })
  }
})
