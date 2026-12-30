// @vitest-environment node
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  MAX_SAVED_DIGESTS,
  digestKey,
  parseDigestRequest,
  type DigestRequest,
  type SavedDigest
} from '../../shared/ai/digest'
import { TODAY, contractFixture } from '../../shared/backendContract'
import type { Article, ArticleFilter, LibraryState } from '../../shared/types'
import { latestDigest, saveDigest, unreadForDigest } from './digest'
import { aiDigests, feeds } from './schema'
import { page } from './articles'
import { memoryDb, repoFor } from './testing'

function fixture(): LibraryState {
  const f = contractFixture()
  const art = (id: string, feedId: string, publishedAt: string): Article => ({
    id,
    feedId,
    title: id,
    url: `https://x.example/${id}`,
    publishedAt,
    summary: `summary of ${id}`,
    contentHtml: '<p>body</p>'
  })
  return {
    ...f,
    articles: [
      ...f.articles,
      art('f3:today2', 'f3', '2026-11-29T20:00:00.000Z'),
      art('s1:b', 's1', '2026-11-28T07:00:00.000Z'),
      art('s1:today', 's1', '2026-11-29T10:00:00.000Z')
    ]
  }
}

const sources = [
  { kind: 'all' },
  { kind: 'today' },
  { kind: 'favourites' },
  { kind: 'folder', id: 'fo-tech' },
  { kind: 'feed', id: 'f3' }
] as const

function requestFor(account: string, source: DigestRequest['source']): DigestRequest {
  const s =
    account === 'local'
      ? source
      : source.kind === 'folder'
        ? { kind: 'folder' as const, id: 'fo-work' }
        : source.kind === 'feed'
          ? { kind: 'feed' as const, id: 's1' }
          : source
  return s.kind === 'today' ? { account, source: s, today: TODAY } : { account, source: s }
}

function pagedIds(db: ReturnType<typeof memoryDb>, r: DigestRequest): string[] {
  const filter: ArticleFilter = {
    account: r.account,
    source: r.source,
    today: r.today,
    unreadOnly: true,
    query: ''
  }
  const out: string[] = []
  let cursor: { publishedAt: string; id: string } | null = null
  do {
    const p = page(db, { ...filter, cursor, limit: 2 })
    out.push(...p.items.map((i) => i.id))
    cursor = p.next
  } while (cursor)
  return out
}

describe('unreadForDigest', () => {
  for (const account of ['local', 'acct1']) {
    for (const source of sources) {
      it(`matches the unread page for ${account} / ${source.kind}`, () => {
        const db = memoryDb(fixture())
        const r = requestFor(account, source)
        const expected = pagedIds(db, r)
        const got = unreadForDigest(db, r, 100)
        expect(got.items.map((i) => i.id)).toEqual(expected)
        expect(got.total).toBe(expected.length)
        const limited = unreadForDigest(db, r, 1)
        expect(limited.items.map((i) => i.id)).toEqual(expected.slice(0, 1))
        expect(limited.total).toBe(expected.length)
      })
    }
  }

  it('is not empty for the main cases', () => {
    const db = memoryDb(fixture())
    expect(unreadForDigest(db, { account: 'local', source: { kind: 'all' } }, 100).total).toBe(7)
    expect(unreadForDigest(db, { account: 'acct1', source: { kind: 'all' } }, 100).total).toBe(3)
    expect(
      unreadForDigest(
        db,
        { account: 'local', source: { kind: 'today' }, today: TODAY },
        100
      ).items.map((i) => i.id)
    ).toEqual(['f3:today2', 'f1:rust'])
  })

  it('returns the feed title and summary and no body column', () => {
    const db = memoryDb(fixture())
    const { items } = unreadForDigest(
      db,
      { account: 'local', source: { kind: 'feed', id: 'f1' } },
      5
    )
    expect(items[0]).toEqual({
      id: 'f1:rust',
      feedId: 'f1',
      feedTitle: 'Alpha Blog',
      title: 'Rust tooling update',
      publishedAt: '2026-11-29T09:00:00.000Z',
      summary: 'cargo and friends'
    })
    expect(Object.keys(items[0]).sort()).toEqual([
      'feedId',
      'feedTitle',
      'id',
      'publishedAt',
      'summary',
      'title'
    ])
  })

  it('ignores read articles and any search (it never reads a query)', () => {
    const db = memoryDb(fixture())
    const ids = unreadForDigest(db, { account: 'local', source: { kind: 'all' } }, 100).items.map(
      (i) => i.id
    )
    expect(ids).not.toContain('f1:cafe')
    expect(ids).not.toContain('f3:news')
  })
})

const saved = (over: Partial<SavedDigest> = {}): SavedDigest => ({
  accountId: 'local',
  text: 'Hello',
  items: [
    {
      n: 1,
      id: 'f1:rust',
      feedId: 'f1',
      title: 'Rust tooling update',
      publishedAt: '2026-11-29T09:00:00.000Z'
    },
    {
      n: 2,
      id: 'f1:old',
      feedId: 'f1',
      title: 'Unread oldie',
      publishedAt: '2026-11-25T10:00:00.000Z'
    }
  ],
  provider: 'anthropic',
  model: 'm1',
  language: 'article',
  sent: 2,
  total: 7,
  truncated: true,
  createdAt: '2026-11-30T00:00:00.000Z',
  ...over
})

const all: DigestRequest = { account: 'local', source: { kind: 'all' } }

describe('saveDigest', () => {
  it('upserts by key', () => {
    const db = memoryDb(fixture())
    const key = digestKey(all)
    saveDigest(db, key, saved({ text: 'one' }))
    saveDigest(db, key, saved({ text: 'two' }))
    expect(db.select().from(aiDigests).all()).toHaveLength(1)
    expect(latestDigest(db, all)?.text).toBe('two')
  })

  it('keeps the newest MAX_SAVED_DIGESTS', () => {
    const db = memoryDb(fixture())
    for (let i = 0; i < 55; i++) {
      saveDigest(
        db,
        `k${i}`,
        saved({ createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })
      )
    }
    const keys = db
      .select()
      .from(aiDigests)
      .all()
      .map((r) => r.key)
    expect(keys).toHaveLength(MAX_SAVED_DIGESTS)
    expect(keys).not.toContain('k4')
    expect(keys).toContain('k5')
    expect(keys).toContain('k54')
  })

  it('breaks created_at ties by key', () => {
    const db = memoryDb(fixture())
    for (let i = 0; i < 52; i++) saveDigest(db, `k${String(i).padStart(2, '0')}`, saved())
    const keys = db
      .select()
      .from(aiDigests)
      .all()
      .map((r) => r.key)
      .sort()
    expect(keys).toHaveLength(50)
    expect(keys[0]).toBe('k00')
    expect(keys).not.toContain('k51')
  })
})

describe('latestDigest', () => {
  it('is null when absent', () => {
    expect(latestDigest(memoryDb(fixture()), all)).toBeNull()
  })

  it('round-trips with current read state', async () => {
    const { db, repo } = repoFor(fixture())
    saveDigest(db, digestKey(all), saved())
    const first = latestDigest(db, all)
    expect(first).toMatchObject({
      text: 'Hello',
      truncated: true,
      createdAt: '2026-11-30T00:00:00.000Z',
      provider: 'anthropic',
      model: 'm1',
      language: 'article',
      sent: 2,
      total: 7,
      newer: 1
    })
    expect(first?.items.map((i) => [i.id, i.read, i.missing])).toEqual([
      ['f1:rust', false, false],
      ['f1:old', false, false]
    ])
    await repo.setRead(['f1:old'], true)
    expect(latestDigest(db, all)?.items[1]).toMatchObject({ read: true, missing: false })
  })

  it('reports each item’s current favourite state', async () => {
    const { db, repo } = repoFor(fixture())
    saveDigest(db, digestKey(all), saved())
    // f1:rust starts as a favourite in the contract fixture.
    expect(latestDigest(db, all)?.items[0]).toMatchObject({ favourite: true })
    await repo.toggleFavourite('f1:rust')
    expect(latestDigest(db, all)?.items[0]).toMatchObject({ favourite: false })
  })

  it('marks deleted articles missing and unread', () => {
    const db = memoryDb(fixture())
    saveDigest(db, digestKey(all), saved())
    db.$client.prepare('delete from articles where id = ?').run('f1:old')
    expect(latestDigest(db, all)?.items[1]).toMatchObject({
      read: false,
      favourite: false,
      missing: true
    })
  })

  it('leaves out a feed waiting to be unsubscribed, as if its articles were gone', () => {
    const { db } = repoFor(fixture())
    const synced: DigestRequest = { account: 'acct1', source: { kind: 'all' } }
    const { items } = unreadForDigest(db, synced, 10)
    const [newest, ...older] = items
    expect(older.length).toBeGreaterThan(0)
    // A briefing from before the unsubscribe, with one article that came in after it.
    const cited = older.map((i, at) => ({
      n: at + 1,
      id: i.id,
      feedId: i.feedId,
      title: i.title,
      publishedAt: i.publishedAt
    }))
    saveDigest(db, digestKey(synced), saved({ accountId: 'acct1', items: cited }))
    expect(latestDigest(db, synced)).toMatchObject({ newer: 1, items: [{ missing: false }, {}] })

    db.update(feeds).set({ hidden: true }).where(eq(feeds.id, newest.feedId)).run()
    expect(unreadForDigest(db, synced, 10)).toEqual({ items: [], total: 0 })
    const after = latestDigest(db, synced)
    expect(after?.newer).toBe(0)
    expect(after?.items.every((i) => i.missing)).toBe(true)

    db.update(feeds).set({ hidden: false }).run()
    expect(unreadForDigest(db, synced, 10).items).toEqual(items)
  })

  it('counts unread articles newer than item 1, in the same source only', () => {
    const db = memoryDb(fixture())
    saveDigest(db, digestKey(all), saved())
    // Newer than f1:rust (09:00 on the 29th) and unread in Local: only f3:today2.
    expect(latestDigest(db, all)?.newer).toBe(1)
    const feedReq: DigestRequest = { account: 'local', source: { kind: 'feed', id: 'f1' } }
    saveDigest(db, digestKey(feedReq), saved())
    expect(latestDigest(db, feedReq)?.newer).toBe(0)
    // A read newer article does not count.
    db.$client.prepare('update articles set is_read = 1 where id = ?').run('f3:today2')
    expect(latestDigest(db, all)?.newer).toBe(0)
  })

  it('uses the stored newest item even when its article is gone', () => {
    const db = memoryDb(fixture())
    saveDigest(db, digestKey(all), saved())
    db.$client.prepare('delete from articles where id = ?').run('f1:rust')
    expect(latestDigest(db, all)?.newer).toBe(1)
  })

  it('applies the day range for Today', () => {
    const db = memoryDb(fixture())
    const req: DigestRequest = { account: 'local', source: { kind: 'today' }, today: TODAY }
    saveDigest(db, digestKey(req), saved())
    expect(latestDigest(db, req)?.newer).toBe(1)
    // A different day is a different row.
    const other = {
      ...req,
      today: { from: '2026-11-28T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z' }
    }
    expect(latestDigest(db, other)).toBeNull()
  })

  it('has no newer articles when the digest has no items', () => {
    const db = memoryDb(fixture())
    saveDigest(db, digestKey(all), saved({ items: [], sent: 0 }))
    expect(latestDigest(db, all)).toMatchObject({ items: [], newer: 0 })
  })

  it('reads damaged items_json and an invalid provider as null', () => {
    const db = memoryDb(fixture())
    const key = digestKey(all)
    saveDigest(db, key, saved())
    db.$client.prepare('update ai_digests set items_json = ? where key = ?').run('{nope', key)
    expect(latestDigest(db, all)).toBeNull()
    db.$client.prepare('update ai_digests set items_json = ? where key = ?').run('[{"n":"x"}]', key)
    expect(latestDigest(db, all)).toBeNull()
    saveDigest(db, key, saved())
    db.$client.prepare('update ai_digests set provider = ? where key = ?').run('nope', key)
    expect(latestDigest(db, all)).toBeNull()
  })
})

describe('removeAccountData', () => {
  it('deletes that account digests and leaves Local’s', async () => {
    const { db, repo } = repoFor(fixture())
    const acct: DigestRequest = { account: 'acct1', source: { kind: 'all' } }
    saveDigest(db, digestKey(all), saved())
    saveDigest(db, digestKey(acct), saved({ accountId: 'acct1' }))
    await repo.removeAccountData('acct1')
    expect(latestDigest(db, acct)).toBeNull()
    expect(
      db
        .select()
        .from(aiDigests)
        .all()
        .map((r) => r.accountId)
    ).toEqual(['local'])
    await repo.removeAccountData('local')
    expect(db.select().from(aiDigests).all()).toHaveLength(1)
  })
})

describe('articles a rule hides', () => {
  it('are left out of a briefing, and can’t be asked for one', async () => {
    const { db, repo } = repoFor(fixture())
    const request = requestFor('local', { kind: 'feed', id: 'f3' })
    const before = unreadForDigest(db, request, 100)
    expect(before.items.map((i) => i.id)).toContain('f3:today2')
    await repo.saveRule({
      id: 'r',
      name: '',
      enabled: true,
      match: 'all',
      action: 'hide',
      conditions: [{ field: 'title', test: 'contains', value: 'today2' }],
      feedIds: null,
      createdAt: '2026-11-01T00:00:00.000Z'
    })
    const after = unreadForDigest(db, request, 100)
    expect(after.total).toBe(before.total - 1)
    expect(after.items.map((i) => i.id)).not.toContain('f3:today2')
    expect(
      parseDigestRequest({ account: 'local', source: { kind: 'hidden', ruleId: 'r' } })
    ).toBeNull()
  })
})
