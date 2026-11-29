// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { contractFixture } from '../../shared/backendContract'
import type { ArticleQuery } from '../../shared/types'
import { queryPlan, recordQueries, repoFor } from './testing'

const base: ArticleQuery = {
  account: 'local',
  source: { kind: 'all' },
  unreadOnly: false,
  limit: 100
}
const find = async (q: string, over: Partial<ArticleQuery> = {}): Promise<string[]> => {
  const { repo } = repoFor(contractFixture())
  return (await repo.page({ ...base, query: q, ...over })).items.map((i) => i.id)
}

describe('search', () => {
  it('uses the trigram index for words of three or more characters', async () => {
    const { db, repo } = repoFor(contractFixture())
    const { queries } = recordQueries(db, () => repo.page({ ...base, query: 'rust' }))
    const last = queries[queries.length - 1]
    expect(last.sql).toMatch(/articles_fts/)
    expect(queryPlan(db, last).join('\n')).toMatch(/articles_fts VIRTUAL TABLE INDEX/)
  })

  it('scans instead of using the index for words under three characters', async () => {
    const { db, repo } = repoFor(contractFixture())
    const { queries } = recordQueries(db, () => repo.page({ ...base, query: 'ep' }))
    expect(queries[queries.length - 1].sql).not.toMatch(/articles_fts/)
  })

  it('matches a feed name for words of any length', async () => {
    expect(await find('gamma')).toEqual(['f3:news', 'f3:quiet', 'f3:note'])
    expect(await find('ga', { source: { kind: 'feed', id: 'f3' } })).toEqual([
      'f3:news',
      'f3:quiet',
      'f3:note'
    ])
  })

  it('needs every word, each found in the title, summary or feed name', async () => {
    // "gamma" is in the feed name, "quiet" in the title of one of its articles.
    expect(await find('gamma quiet')).toEqual(['f3:quiet'])
    expect(await find('gamma zebra')).toEqual([])
  })

  it('folds accents in the query and in the text', async () => {
    expect(await find('CAFÉ')).toEqual(['f1:cafe'])
    expect(await find('cafe')).toEqual(['f1:cafe'])
    expect(await find('lisb')).toEqual(['f1:cafe'])
  })

  it('finds words in scripts whose letters carry combining marks', async () => {
    const { repo } = repoFor(contractFixture())
    const titles = [
      'Новый выпуск',
      'Ёлка во дворе',
      'ガイド か゛',
      'Ελληνικά νέα ά',
      'Crème brûlée'
    ]
    await repo.importItems(
      'f1',
      titles.map((title, i) => ({
        guid: `u${i}`,
        title,
        url: `https://f1.example/u${i}`,
        publishedAt: `2026-11-29T1${i}:00:00.000Z`,
        summary: '',
        contentHtml: '<p>x</p>'
      })),
      '2026-11-29T12:00:00.000Z'
    )
    const find = async (q: string): Promise<string[]> =>
      (await repo.page({ ...base, query: q })).items
        .map((i) => i.title)
        .filter((t) => titles.includes(t))
    expect(await find('новый')).toEqual(['Новый выпуск'])
    expect(await find('НОВЫЙ')).toEqual(['Новый выпуск'])
    expect(await find('ёлка')).toEqual(['Ёлка во дворе'])
    expect(await find('ガイド')).toEqual(['ガイド か゛'])
    expect(await find('νέα')).toEqual(['Ελληνικά νέα ά'])
    // Latin accents still fold both ways.
    expect(await find('creme brulee')).toEqual(['Crème brûlée'])
    expect(await find('crème')).toEqual(['Crème brûlée'])
  })

  it('treats quotes, operators and wildcards as plain text', async () => {
    for (const q of [
      '"',
      '""',
      'rust"',
      'rust OR cafe',
      'NEAR(rust)',
      '*',
      'rust*',
      "it's",
      '%',
      '_',
      '\\'
    ]) {
      await expect(find(q)).resolves.toEqual(expect.any(Array))
    }
    expect(await find('rust OR cafe')).toEqual([])
    expect(await find('%')).toEqual([])
  })

  it('only searches the open account', async () => {
    expect(await find('synced')).toEqual([])
    expect(await find('synced', { account: 'acct1' })).toEqual(['s1:synced'])
  })

  it('finds articles added after the database was created', async () => {
    const { repo } = repoFor(contractFixture())
    await repo.importItems(
      'f1',
      [
        {
          guid: 'new',
          title: 'Zanzibar travelogue',
          url: 'https://f1.example/new',
          publishedAt: '2026-11-29T10:00:00.000Z',
          summary: '',
          contentHtml: '<p>x</p>'
        }
      ],
      '2026-11-29T12:00:00.000Z'
    )
    const page = await repo.page({ ...base, query: 'zanzib' })
    expect(page.items.map((i) => i.title)).toEqual(['Zanzibar travelogue'])
  })
})
