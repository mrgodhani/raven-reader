// The behaviour every LibraryBackend must have. The in-memory backend (renderer, dev:web, tests)
// and the SQLite repository (main process) both run this suite, so they can't drift apart.
import { describe, expect, it } from 'vitest'
import { MAX_RULES, type Rule } from './rules'
import type {
  FeedCheckResult,
  Article,
  ArticleFilter,
  ArticleQuery,
  ArticleSummary,
  Feed,
  LibraryBackend,
  LibraryState,
  MetaChange,
  ParsedItem
} from './types'

export const TODAY = { from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' }

const feed = (id: string, over: Partial<Feed> = {}): Feed => ({
  id,
  title: id,
  url: `https://${id}.example/feed.xml`,
  siteUrl: `https://${id}.example`,
  folderId: null,
  color: '#2F5D8A',
  kind: 'article',
  status: 'ok',
  ...over
})

const article = (
  id: string,
  feedId: string,
  publishedAt: string,
  over: Partial<Article> = {}
): Article => ({
  id,
  feedId,
  title: id,
  url: `https://${feedId}.example/${id}`,
  publishedAt,
  summary: '',
  contentHtml: `<p>Body of ${id}</p>`,
  ...over
})

/** Eight Local articles, one article in a sync account, and a mix of read and favourite flags. */
export function contractFixture(): LibraryState {
  return {
    version: 1,
    seeded: true,
    folders: [
      { id: 'fo-tech', name: 'Tech' },
      { id: 'fo-work', name: 'Work', accountId: 'acct1' }
    ],
    feeds: [
      feed('f1', { title: 'Alpha Blog', folderId: 'fo-tech' }),
      feed('f2', { title: 'Beta Cast', kind: 'podcast', folderId: 'fo-tech' }),
      feed('f3', { title: 'Gamma News' }),
      feed('s1', { title: 'Synced Feed', folderId: 'fo-work', accountId: 'acct1' })
    ],
    articles: [
      article('f1:rust', 'f1', '2026-11-29T09:00:00.000Z', {
        title: 'Rust tooling update',
        summary: 'cargo and friends'
      }),
      article('f1:cafe', 'f1', '2026-11-29T08:00:00.000Z', { title: 'Café culture in Lisbon' }),
      // Same instant as ep12, and stored before it: only the id decides their order.
      article('f2:ep11', 'f2', '2026-11-28T12:00:00.000Z', { title: 'Episode 11: tie breaker' }),
      article('f2:ep12', 'f2', '2026-11-28T12:00:00.000Z', {
        title: 'Episode 12: sound design',
        media: {
          kind: 'audio',
          src: 'https://f2.example/12.mp3',
          type: 'audio/mpeg',
          durationSec: 60
        }
      }),
      article('f3:news', 'f3', '2026-11-27T10:00:00.000Z', { title: 'Reader news roundup' }),
      article('f3:quiet', 'f3', '2026-11-26T10:00:00.000Z', { title: 'Quiet week' }),
      article('f1:old', 'f1', '2026-11-25T10:00:00.000Z', {
        title: 'Unread oldie',
        fullContentHtml: `<p>${'word '.repeat(500)}</p>`
      }),
      article('f3:note', 'f3', '2026-11-24T10:00:00.000Z', { title: 'Another note' }),
      article('s1:synced', 's1', '2026-11-29T07:00:00.000Z', { title: 'Synced article' })
    ],
    states: {
      'f1:rust': { read: false, favourite: true },
      'f1:cafe': { read: true, favourite: false },
      'f3:news': { read: true, favourite: true }
    }
  }
}

const LOCAL_NEWEST_FIRST = [
  'f1:rust',
  'f1:cafe',
  'f2:ep12',
  'f2:ep11',
  'f3:news',
  'f3:quiet',
  'f1:old',
  'f3:note'
]

const item = (guid: string, publishedAt: string, over: Partial<ParsedItem> = {}): ParsedItem => ({
  guid,
  title: `Item ${guid}`,
  url: `https://f1.example/${guid}`,
  publishedAt,
  summary: '',
  contentHtml: '<p>x</p>',
  ...over
})

/** Hides articles with this word in the title, unless `over` says otherwise. */
const ruleFor = (word: string, over: Partial<Rule> = {}): Rule => ({
  id: `rule-${word}`,
  name: '',
  enabled: true,
  match: 'all',
  action: 'hide',
  conditions: [{ field: 'title', test: 'word', value: word }],
  feedIds: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  ...over
})

export type MakeBackend = (fixture: LibraryState) => Promise<LibraryBackend>

export function runBackendContract(name: string, make: MakeBackend): void {
  const base: ArticleFilter = { account: 'local', source: { kind: 'all' }, unreadOnly: false }
  const query = (over: Partial<ArticleQuery> = {}): ArticleQuery => ({
    ...base,
    today: TODAY,
    limit: 100,
    ...over
  })
  const ids = (items: ArticleSummary[]): string[] => items.map((a) => a.id)

  describe(`LibraryBackend contract: ${name}`, () => {
    describe('metadata', () => {
      it('loads folders and feeds of every account', async () => {
        const meta = await (await make(contractFixture())).loadMeta()
        expect(meta.folders.map((f) => f.id).sort()).toEqual(['fo-tech', 'fo-work'])
        expect(meta.feeds.map((f) => f.id).sort()).toEqual(['f1', 'f2', 'f3', 's1'])
        expect(meta.feeds.find((f) => f.id === 'f2')).toMatchObject({
          title: 'Beta Cast',
          kind: 'podcast',
          folderId: 'fo-tech',
          status: 'ok'
        })
      })

      it('applies upserts and deletes in one change', async () => {
        const b = await make(contractFixture())
        await b.applyMetaChange({
          upsertFolders: [{ id: 'fo-new', name: 'New' }],
          deleteFolderIds: [],
          upsertFeeds: [
            feed('f4', { title: 'Delta', folderId: 'fo-new' }),
            feed('f3', { title: 'Gamma Renamed' })
          ],
          deleteFeedIds: []
        })
        const meta = await b.loadMeta()
        expect(meta.folders.map((f) => f.id)).toContain('fo-new')
        expect(meta.feeds.find((f) => f.id === 'f4')?.folderId).toBe('fo-new')
        expect(meta.feeds.find((f) => f.id === 'f3')?.title).toBe('Gamma Renamed')
        expect(meta.feeds).toHaveLength(5)
      })

      it('deleting a feed removes its articles and reading state', async () => {
        const b = await make(contractFixture())
        await b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          upsertFeeds: [],
          deleteFeedIds: ['f3']
        })
        expect((await b.loadMeta()).feeds.map((f) => f.id)).not.toContain('f3')
        expect(ids((await b.page(query())).items)).toEqual([
          'f1:rust',
          'f1:cafe',
          'f2:ep12',
          'f2:ep11',
          'f1:old'
        ])
        expect(await b.get('f3:news')).toBeNull()
        expect((await b.counts({ account: 'local', today: TODAY })).favourites).toBe(1)
      })

      it('deleting a folder keeps its feeds, now unfiled', async () => {
        const b = await make(contractFixture())
        await b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: ['fo-tech'],
          upsertFeeds: [],
          deleteFeedIds: []
        })
        const meta = await b.loadMeta()
        expect(meta.folders.map((f) => f.id)).toEqual(['fo-work'])
        expect(meta.feeds.find((f) => f.id === 'f1')?.folderId).toBeNull()
        expect(await b.get('f1:rust')).not.toBeNull()
      })
    })

    describe('paging', () => {
      it('lists the open account newest first, ties broken by id', async () => {
        const b = await make(contractFixture())
        const page = await b.page(query())
        expect(ids(page.items)).toEqual(LOCAL_NEWEST_FIRST)
        expect(page.next).toBeNull()
      })

      it('returns light rows with flags and reading time, never the body', async () => {
        const b = await make(contractFixture())
        const rows = (await b.page(query())).items
        const rust = rows.find((a) => a.id === 'f1:rust')
        expect(rust).toMatchObject({
          feedId: 'f1',
          title: 'Rust tooling update',
          summary: 'cargo and friends',
          read: false,
          favourite: true,
          readingMinutes: 1
        })
        expect(rust).not.toHaveProperty('contentHtml')
        expect(rust).not.toHaveProperty('fullContentHtml')
        expect(rows.find((a) => a.id === 'f2:ep12')?.media).toMatchObject({ kind: 'audio' })
        // Reading time comes from the full text when there is one: 500 words at 230 per minute.
        expect(rows.find((a) => a.id === 'f1:old')?.readingMinutes).toBe(3)
        expect(rows.find((a) => a.id === 'f1:cafe')).toMatchObject({ read: true, favourite: false })
      })

      it('walks every article once, in order, page by page', async () => {
        const b = await make(contractFixture())
        const seen: string[] = []
        let cursor: ArticleQuery['cursor'] = null
        let pages = 0
        do {
          const page = await b.page(query({ limit: 3, cursor }))
          seen.push(...ids(page.items))
          cursor = page.next
          pages++
        } while (cursor && pages < 10)
        expect(seen).toEqual(LOCAL_NEWEST_FIRST)
        expect(pages).toBe(3)
      })

      it('keeps pages stable when newer articles arrive between requests', async () => {
        const b = await make(contractFixture())
        const first = await b.page(query({ limit: 3 }))
        await b.importItems('f1', [item('fresh', '2026-11-29T10:00:00.000Z')])
        const second = await b.page(query({ limit: 3, cursor: first.next }))
        expect(ids(first.items)).toEqual(['f1:rust', 'f1:cafe', 'f2:ep12'])
        expect(ids(second.items)).toEqual(['f2:ep11', 'f3:news', 'f3:quiet'])
      })

      it('restricts a page to one source', async () => {
        const b = await make(contractFixture())
        const of = async (source: ArticleFilter['source']): Promise<string[]> =>
          ids((await b.page(query({ source }))).items)
        expect(await of({ kind: 'feed', id: 'f2' })).toEqual(['f2:ep12', 'f2:ep11'])
        expect(await of({ kind: 'folder', id: 'fo-tech' })).toEqual([
          'f1:rust',
          'f1:cafe',
          'f2:ep12',
          'f2:ep11',
          'f1:old'
        ])
        expect(await of({ kind: 'favourites' })).toEqual(['f1:rust', 'f3:news'])
        expect(await of({ kind: 'today' })).toEqual(['f1:rust', 'f1:cafe'])
      })

      it('shows only the open account’s articles', async () => {
        const b = await make(contractFixture())
        expect(ids((await b.page(query({ account: 'acct1' }))).items)).toEqual(['s1:synced'])
        expect(ids((await b.page(query())).items)).not.toContain('s1:synced')
        expect((await b.page(query({ account: 'nobody' }))).items).toEqual([])
      })

      it('hides read articles when unread-only, except the one being read', async () => {
        const b = await make(contractFixture())
        const unread = ids((await b.page(query({ unreadOnly: true }))).items)
        expect(unread).toEqual(['f1:rust', 'f2:ep12', 'f2:ep11', 'f3:quiet', 'f1:old', 'f3:note'])
        const kept = ids((await b.page(query({ unreadOnly: true, keepId: 'f1:cafe' }))).items)
        expect(kept).toEqual([
          'f1:rust',
          'f1:cafe',
          'f2:ep12',
          'f2:ep11',
          'f3:quiet',
          'f1:old',
          'f3:note'
        ])
      })
    })

    describe('search', () => {
      const find = async (
        b: LibraryBackend,
        q: string,
        over: Partial<ArticleQuery> = {}
      ): Promise<string[]> => ids((await b.page(query({ query: q, ...over }))).items)

      it('matches any part of a word, ignoring case and accents', async () => {
        const b = await make(contractFixture())
        expect(await find(b, 'cafe')).toEqual(['f1:cafe'])
        expect(await find(b, 'CAFÉ')).toEqual(['f1:cafe'])
        expect(await find(b, 'olling')).toEqual([])
        expect(await find(b, 'ooling')).toEqual(['f1:rust'])
      })

      it('needs every word, in any order, across title, summary and feed name', async () => {
        const b = await make(contractFixture())
        expect(await find(b, 'rust cargo')).toEqual(['f1:rust'])
        expect(await find(b, 'cargo rust')).toEqual(['f1:rust'])
        expect(await find(b, 'rust zebra')).toEqual([])
        expect(await find(b, 'beta episode')).toEqual(['f2:ep12', 'f2:ep11'])
      })

      it('handles words shorter than three characters', async () => {
        const b = await make(contractFixture())
        expect(await find(b, 'ep')).toEqual(['f2:ep12', 'f2:ep11'])
        expect(await find(b, '12')).toEqual(['f2:ep12'])
        expect(await find(b, 'ep 12')).toEqual(['f2:ep12'])
      })

      it('combines with source, unread-only and paging', async () => {
        const b = await make(contractFixture())
        expect(await find(b, 'e', { source: { kind: 'feed', id: 'f3' } })).toEqual([
          'f3:news',
          'f3:quiet',
          'f3:note'
        ])
        expect(
          await find(b, 'e', { source: { kind: 'feed', id: 'f3' }, unreadOnly: true })
        ).toEqual(['f3:quiet', 'f3:note'])
        const page = await b.page(query({ query: 'episode', limit: 1 }))
        expect(ids(page.items)).toEqual(['f2:ep12'])
        const next = await b.page(query({ query: 'episode', limit: 1, cursor: page.next }))
        expect(ids(next.items)).toEqual(['f2:ep11'])
        expect(next.next).toBeNull()
      })

      it('treats an empty or blank query as no search', async () => {
        const b = await make(contractFixture())
        expect(await find(b, '   ')).toEqual(LOCAL_NEWEST_FIRST)
      })
    })

    describe('counts', () => {
      it('counts unread articles per feed, overall, today and favourite', async () => {
        const b = await make(contractFixture())
        expect(await b.counts({ account: 'local', today: TODAY })).toEqual({
          all: 6,
          today: 1,
          favourites: 1,
          byFeed: { f1: 2, f2: 2, f3: 2 }
        })
        expect(await b.counts({ account: 'acct1', today: TODAY })).toEqual({
          all: 1,
          today: 1,
          favourites: 0,
          byFeed: { s1: 1 }
        })
      })
    })

    describe('reading state', () => {
      it('fetches a whole article, or nothing for an unknown id', async () => {
        const b = await make(contractFixture())
        expect(await b.get('f1:rust')).toMatchObject({
          id: 'f1:rust',
          contentHtml: '<p>Body of f1:rust</p>'
        })
        expect(await b.get('nope')).toBeNull()
      })

      it('marks articles read and unread, updating counts', async () => {
        const b = await make(contractFixture())
        await b.setRead(['f3:quiet', 'f3:note'], true)
        let counts = await b.counts({ account: 'local', today: TODAY })
        expect(counts.all).toBe(4)
        expect(counts.byFeed.f3).toBeUndefined()
        await b.setRead(['f1:cafe'], false)
        counts = await b.counts({ account: 'local', today: TODAY })
        expect(counts.all).toBe(5)
        expect(counts.today).toBe(2)
      })

      it('toggles the favourite flag without touching read state', async () => {
        const b = await make(contractFixture())
        expect(await b.toggleFavourite('f3:quiet')).toBe(true)
        expect(await b.toggleFavourite('f1:rust')).toBe(false)
        const rows = (await b.page(query())).items
        expect(rows.find((a) => a.id === 'f3:quiet')).toMatchObject({
          favourite: true,
          read: false
        })
        expect(rows.find((a) => a.id === 'f1:rust')).toMatchObject({
          favourite: false,
          read: false
        })
      })

      it('ignores ids it doesn’t have: no new articles, no flags', async () => {
        const b = await make(contractFixture())
        expect(await b.toggleFavourite('nope')).toBe(false)
        await b.setRead(['nope'], true)
        expect(await b.get('nope')).toBeNull()
        expect((await b.page(query())).items.map((a) => a.id)).toEqual(LOCAL_NEWEST_FIRST)
        expect((await b.counts({ account: 'local', today: TODAY })).all).toBe(6)
      })

      it('saves full text beside the feed text, replaces it on a second save, and ignores unknown ids', async () => {
        const b = await make(contractFixture())
        const long = `<p>${'word '.repeat(700)}</p>`
        const minutes = async (): Promise<number | undefined> =>
          (await b.page(query())).items.find((a) => a.id === 'f1:rust')?.readingMinutes
        expect(await minutes()).toBe(1)

        await b.setFullContent('f1:rust', long)
        const saved = await b.get('f1:rust')
        expect(saved?.fullContentHtml).toBe(long)
        expect(saved?.contentHtml).toBe('<p>Body of f1:rust</p>')
        expect(await minutes()).toBe(4)
        const row = (await b.page(query())).items.find((a) => a.id === 'f1:rust')
        expect(row).not.toHaveProperty('contentHtml')
        expect(row).not.toHaveProperty('fullContentHtml')

        await b.setFullContent('f1:rust', '<p>short</p>')
        expect((await b.get('f1:rust'))?.fullContentHtml).toBe('<p>short</p>')
        expect(await minutes()).toBe(1)

        await b.setFullContent('nope', long)
        expect(await b.get('nope')).toBeNull()
        expect((await b.page(query())).items.map((a) => a.id)).toEqual(LOCAL_NEWEST_FIRST)
      })

      it('marks everything a filter matches as read and says which ones changed', async () => {
        const b = await make(contractFixture())
        const changed = await b.markAllRead({ ...base, source: { kind: 'feed', id: 'f3' } })
        expect(changed.sort()).toEqual(['f3:note', 'f3:quiet'])
        expect((await b.counts({ account: 'local', today: TODAY })).all).toBe(4)
        // Nothing left to change, and undoing restores exactly those articles.
        expect(await b.markAllRead({ ...base, source: { kind: 'feed', id: 'f3' } })).toEqual([])
        await b.setRead(changed, false)
        expect((await b.counts({ account: 'local', today: TODAY })).all).toBe(6)
      })

      it('ignores search and the open article, like the unread count does', async () => {
        const b = await make(contractFixture())
        const changed = await b.markAllRead({
          ...base,
          unreadOnly: true,
          query: 'episode',
          keepId: 'f1:cafe'
        })
        expect(changed).toHaveLength(6)
        expect(changed).toContain('f3:note')
      })

      it('marks only the open account’s articles when the view is all', async () => {
        const b = await make(contractFixture())
        const changed = await b.markAllRead({ ...base })
        expect(changed).toHaveLength(6)
        expect(changed).not.toContain('s1:synced')
        expect((await b.counts({ account: 'acct1', today: TODAY })).all).toBe(1)
      })

      it('marks today’s articles using the day the caller sends', async () => {
        const b = await make(contractFixture())
        const changed = await b.markAllRead({ ...base, source: { kind: 'today' }, today: TODAY })
        expect(changed).toEqual(['f1:rust'])
      })
    })

    describe('importing', () => {
      it('adds new items as articles and skips ones it already has', async () => {
        const b = await make(contractFixture())
        const items = [item('a', '2026-11-29T11:00:00.000Z'), item('b', '2026-11-29T12:00:00.000Z')]
        expect(await b.importItems('f1', items)).toBe(2)
        expect(await b.importItems('f1', items)).toBe(0)
        const rows = (await b.page(query())).items
        expect(rows.slice(0, 2).map((a) => a.title)).toEqual(['Item b', 'Item a'])
        expect(rows[0]).toMatchObject({ feedId: 'f1', read: false, favourite: false })
        expect((await b.get(rows[0].id))?.contentHtml).toBe('<p>x</p>')
      })

      it('adds every item of a large backlog', async () => {
        const b = await make(contractFixture())
        const many = Array.from({ length: 1000 }, (_, i) =>
          item(`g${i}`, new Date(Date.UTC(2026, 9, 1, i)).toISOString())
        )
        const unread = async (): Promise<number> =>
          (await b.counts({ account: 'local', today: TODAY })).byFeed.f2 ?? 0
        const before = await unread()
        expect(await b.importItems('f2', many)).toBe(1000)
        expect(await unread()).toBe(before + 1000)
      })

      it('ignores items for a feed that doesn’t exist', async () => {
        const b = await make(contractFixture())
        expect(await b.importItems('ghost', [item('a', '2026-11-29T11:00:00.000Z')])).toBe(0)
      })

      it('makes unread counts include imported articles', async () => {
        const b = await make(contractFixture())
        await b.importItems('f3', [item('a', '2026-11-29T11:00:00.000Z')])
        const counts = await b.counts({ account: 'local', today: TODAY })
        expect(counts.all).toBe(7)
        expect(counts.today).toBe(2)
        expect(counts.byFeed.f3).toBe(3)
      })
    })

    describe('refresh', () => {
      const good = (feedId: string, extra: object = {}): FeedCheckResult => ({
        feedId,
        ok: true,
        url: `https://${feedId}.example/feed.xml`,
        feed: { siteUrl: 'https://x.example/', kind: 'article', items: [] },
        ...extra
      })

      // The validators say "I have this version", so the server may not send what was left out again.
      it('leaves no article behind when it saves the validators of a busy feed', async () => {
        const b = await make(contractFixture())
        const many = Array.from({ length: 1000 }, (_, i) =>
          item(`busy${i}`, new Date(Date.UTC(2026, 9, 1, i)).toISOString())
        )
        const check = good('f2', {
          etag: '"v1"',
          feed: { siteUrl: 'https://x.example/', kind: 'article', items: many }
        })
        expect((await b.applyFeedCheck(check)).added).toBe(1000)
        expect((await b.refreshableFeeds()).find((f) => f.id === 'f2')?.etag).toBe('"v1"')
        expect((await b.applyFeedCheck(check)).added).toBe(0)
      })

      it('lists the Local feeds that are not paused, and no sync account feed', async () => {
        const fixture = contractFixture()
        fixture.feeds = fixture.feeds.map((f) => (f.id === 'f2' ? { ...f, status: 'paused' } : f))
        const b = await make(fixture)
        const list = await b.refreshableFeeds()
        expect(list.map((f) => f.id).sort()).toEqual(['f1', 'f3'])
        expect(list.find((f) => f.id === 'f1')?.url).toMatch(/^https:/)
      })

      it('remembers the validators a good check returned and hands them back', async () => {
        const b = await make(contractFixture())
        await b.applyFeedCheck(
          good('f1', { etag: '"v1"', lastModified: 'Mon, 30 Nov 2026 10:00:00 GMT' })
        )
        expect((await b.refreshableFeeds()).find((f) => f.id === 'f1')).toMatchObject({
          etag: '"v1"',
          lastModified: 'Mon, 30 Nov 2026 10:00:00 GMT'
        })
      })

      it('keeps the validators through a 304 and through a failed check', async () => {
        const b = await make(contractFixture())
        await b.applyFeedCheck(good('f1', { etag: '"v1"' }))
        await b.applyFeedCheck({
          feedId: 'f1',
          ok: true,
          notModified: true,
          url: 'https://f1.example/feed.xml'
        })
        await b.applyFeedCheck({
          feedId: 'f1',
          ok: false,
          url: 'https://f1.example/feed.xml',
          error: { code: 'timeout' }
        })
        expect((await b.refreshableFeeds()).find((f) => f.id === 'f1')?.etag).toBe('"v1"')
      })

      it('drops old validators when a good check returns none', async () => {
        const b = await make(contractFixture())
        await b.applyFeedCheck(good('f1', { etag: '"v1"' }))
        await b.applyFeedCheck(good('f1'))
        expect((await b.refreshableFeeds()).find((f) => f.id === 'f1')?.etag).toBeUndefined()
      })

      it('editing a feed does not lose its validators', async () => {
        const b = await make(contractFixture())
        await b.applyFeedCheck(good('f1', { etag: '"v1"' }))
        await b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          upsertFeeds: [feed('f1', { title: 'Alpha Renamed', folderId: 'fo-tech' })],
          deleteFeedIds: []
        })
        expect((await b.refreshableFeeds()).find((f) => f.id === 'f1')?.etag).toBe('"v1"')
      })

      it('editing a feed from an older copy keeps what a check found since', async () => {
        const b = await make(contractFixture())
        const before = (await b.loadMeta()).feeds.find((f) => f.id === 'f1')!
        await b.applyFeedCheck({
          ...good('f1'),
          feed: { siteUrl: 'https://found.example/', kind: 'podcast', items: [] }
        } as FeedCheckResult)
        await b.applyFeedCheck(
          {
            feedId: 'f1',
            ok: false,
            url: 'https://f1.example/feed.xml',
            error: { code: 'http', status: 500 }
          },
          '2026-12-01T09:00:00.000Z'
        )
        const checked = (await b.loadMeta()).feeds.find((f) => f.id === 'f1')!
        await b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          upsertFeeds: [
            { ...before, title: 'Renamed', url: 'https://f1.example/new.xml', folderId: null }
          ],
          deleteFeedIds: []
        })
        expect((await b.loadMeta()).feeds.find((f) => f.id === 'f1')).toEqual({
          ...checked,
          title: 'Renamed',
          url: 'https://f1.example/new.xml',
          folderId: null
        })
        expect(checked).toMatchObject({
          status: 'error',
          lastError: 'http:500',
          kind: 'podcast',
          siteUrl: 'https://found.example/',
          lastCheckedAt: '2026-12-01T09:00:00.000Z'
        })
      })

      it('a 304 is a good check: status ok, error cleared, nothing added, checked time set', async () => {
        const b = await make(contractFixture())
        await b.applyFeedCheck({
          feedId: 'f3',
          ok: false,
          url: 'https://f3.example/feed.xml',
          error: { code: 'timeout' }
        })
        const result = await b.applyFeedCheck(
          { feedId: 'f3', ok: true, notModified: true, url: 'https://f3.example/feed.xml' },
          '2026-12-01T10:00:00.000Z'
        )
        expect(result.added).toBe(0)
        expect(result.feed).toMatchObject({
          status: 'ok',
          lastCheckedAt: '2026-12-01T10:00:00.000Z'
        })
        expect(result.feed?.lastError).toBeUndefined()
      })

      it('every check records when it ran, failed or not', async () => {
        const b = await make(contractFixture())
        const failed = await b.applyFeedCheck(
          {
            feedId: 'f3',
            ok: false,
            url: 'https://f3.example/feed.xml',
            error: { code: 'network' }
          },
          '2026-12-01T09:00:00.000Z'
        )
        expect(failed.feed?.lastCheckedAt).toBe('2026-12-01T09:00:00.000Z')
        expect((await b.loadMeta()).feeds.find((f) => f.id === 'f3')?.lastCheckedAt).toBe(
          '2026-12-01T09:00:00.000Z'
        )
      })

      it('a check never changes read or favourite state', async () => {
        const b = await make(contractFixture())
        await b.applyFeedCheck(good('f1'))
        const rows = (await b.page(query({ source: { kind: 'feed', id: 'f1' } }))).items
        expect(rows.find((a) => a.id === 'f1:rust')).toMatchObject({ read: false, favourite: true })
        expect(rows.find((a) => a.id === 'f1:cafe')).toMatchObject({ read: true })
      })

      it('stores and returns the time of the last refresh', async () => {
        const b = await make(contractFixture())
        expect(await b.lastRefreshAt()).toBeNull()
        await b.setLastRefreshAt('2026-12-01T10:00:00.000Z')
        expect(await b.lastRefreshAt()).toBe('2026-12-01T10:00:00.000Z')
      })
    })

    describe('feed checks', () => {
      it('records a good check: kind, site, favicon and new articles', async () => {
        const b = await make(contractFixture())
        const result = await b.applyFeedCheck({
          feedId: 'f3',
          ok: true,
          url: 'https://f3.example/feed.xml',
          feed: {
            siteUrl: 'https://gamma.example/',
            kind: 'video',
            items: [item('v1', '2026-11-29T11:00:00.000Z')]
          }
        })
        expect(result.added).toBe(1)
        expect(result.feed).toMatchObject({
          id: 'f3',
          status: 'ok',
          kind: 'video',
          siteUrl: 'https://gamma.example/',
          iconUrl: 'https://gamma.example/favicon.ico'
        })
        expect((await b.loadMeta()).feeds.find((f) => f.id === 'f3')).toMatchObject({
          kind: 'video',
          iconUrl: 'https://gamma.example/favicon.ico'
        })
      })

      it('keeps a direct video file on an imported item', async () => {
        const b = await make(contractFixture())
        const media = {
          kind: 'video' as const,
          provider: 'file' as const,
          src: 'https://f3.example/ep.mp4',
          type: 'video/mp4',
          durationSec: 90
        }
        await b.importItems('f3', [item('clip', '2026-11-29T11:00:00.000Z', { media })])
        const rows = (await b.page(query({ source: { kind: 'feed', id: 'f3' } }))).items
        expect(rows.find((a) => a.title === 'Item clip')?.media).toEqual(media)
      })

      it('records a failed check on the feed without touching its articles', async () => {
        const b = await make(contractFixture())
        const result = await b.applyFeedCheck({
          feedId: 'f3',
          ok: false,
          url: 'https://f3.example/feed.xml',
          error: { code: 'http', status: 500 }
        })
        expect(result.added).toBe(0)
        expect(result.feed).toMatchObject({ status: 'error', lastError: 'http:500' })
        expect(
          ids((await b.page(query({ source: { kind: 'feed', id: 'f3' } }))).items)
        ).toHaveLength(3)
      })

      it('stores a failed check’s error as its code, and loads it back unchanged', async () => {
        const b = await make(contractFixture())
        await b.applyFeedCheck({
          feedId: 'f3',
          ok: false,
          url: 'https://f3.example/feed.xml',
          error: { code: 'http', status: 404 }
        })
        await b.applyFeedCheck({
          feedId: 'f1',
          ok: false,
          url: 'https://f1.example/feed.xml',
          error: { code: 'timeout' }
        })
        const feeds = (await b.loadMeta()).feeds
        expect(feeds.find((f) => f.id === 'f3')).toMatchObject({
          status: 'error',
          lastError: 'http:404'
        })
        expect(feeds.find((f) => f.id === 'f1')).toMatchObject({
          status: 'error',
          lastError: 'timeout'
        })
      })

      it('keeps an error stored as a sentence, from before codes, exactly as it was', async () => {
        const legacy = 'Couldn’t reach f2.example: the server timed out after 30 seconds.'
        const fixture = contractFixture()
        fixture.feeds = fixture.feeds.map((f) =>
          f.id === 'f2' ? { ...f, status: 'error', lastError: legacy } : f
        )
        const b = await make(fixture)
        expect((await b.loadMeta()).feeds.find((f) => f.id === 'f2')?.lastError).toBe(legacy)
        await b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          upsertFeeds: [
            feed('f9', { status: 'error', lastError: 'The site answered with HTTP 500.' })
          ],
          deleteFeedIds: []
        })
        const feeds = (await b.loadMeta()).feeds
        expect(feeds.find((f) => f.id === 'f2')).toMatchObject({
          status: 'error',
          lastError: legacy
        })
        expect(feeds.find((f) => f.id === 'f9')?.lastError).toBe('The site answered with HTTP 500.')
      })

      it('clears a stored error, coded or not, when a later check succeeds', async () => {
        const fixture = contractFixture()
        fixture.feeds = fixture.feeds.map((f) =>
          f.id === 'f2' ? { ...f, status: 'error', lastError: 'An old sentence.' } : f
        )
        const b = await make(fixture)
        await b.applyFeedCheck({
          feedId: 'f3',
          ok: false,
          url: 'https://f3.example/feed.xml',
          error: { code: 'network' }
        })
        for (const feedId of ['f2', 'f3']) {
          await b.applyFeedCheck({
            feedId,
            ok: true,
            url: `https://${feedId}.example/feed.xml`,
            feed: { siteUrl: `https://${feedId}.example/`, kind: 'article', items: [] }
          })
        }
        const feeds = (await b.loadMeta()).feeds
        for (const feedId of ['f2', 'f3']) {
          const stored = feeds.find((f) => f.id === feedId)
          expect(stored?.status, feedId).toBe('ok')
          expect(stored, feedId).not.toHaveProperty('lastError')
        }
      })

      it('says so when the feed is gone', async () => {
        const b = await make(contractFixture())
        expect(
          await b.applyFeedCheck({
            feedId: 'ghost',
            ok: false,
            url: 'u',
            error: { code: 'network' }
          })
        ).toEqual({ feed: null, added: 0 })
      })
    })

    describe('accounts', () => {
      it('forgets a sync account’s folders, feeds and articles, and leaves Local alone', async () => {
        const b = await make(contractFixture())
        await b.removeAccountData('acct1')
        const meta = await b.loadMeta()
        expect(meta.feeds.map((f) => f.id).sort()).toEqual(['f1', 'f2', 'f3'])
        expect(meta.folders.map((f) => f.id)).toEqual(['fo-tech'])
        expect(await b.get('s1:synced')).toBeNull()
        expect(ids((await b.page(query())).items)).toEqual(LOCAL_NEWEST_FIRST)
      })

      it('never removes Local', async () => {
        const b = await make(contractFixture())
        await b.removeAccountData('local')
        expect(ids((await b.page(query())).items)).toEqual(LOCAL_NEWEST_FIRST)
      })
    })

    describe('a feed waiting to be unsubscribed', () => {
      /** Both feeds of the sync account have an unread favourite of today; the first is hidden. */
      const fixture = (): LibraryState => {
        const f = contractFixture()
        const [synced] = f.feeds.splice(3, 1)
        f.feeds.push({ ...synced, hidden: true }, { ...synced, id: 's2', title: 'Kept', url: 'x' })
        f.articles.push(article('s2:kept', 's2', '2026-11-29T06:00:00.000Z', { title: 'Kept one' }))
        for (const id of ['s1:synced', 's2:kept']) f.states[id] = { read: false, favourite: true }
        return f
      }
      const synced = (over: Partial<ArticleQuery> = {}): ArticleQuery =>
        query({ account: 'acct1', ...over })

      it('is still listed as a feed, marked', async () => {
        const { feeds } = await (await make(fixture())).loadMeta()
        const hidden = Object.fromEntries(feeds.map((f) => [f.id, f.hidden]))
        expect(hidden).toMatchObject({ s1: true, s2: undefined, f1: undefined })
      })

      it('has no article in any list or search', async () => {
        const b = await make(fixture())
        for (const source of [
          { kind: 'all' },
          { kind: 'today' },
          { kind: 'favourites' },
          { kind: 'folder', id: 'fo-work' }
        ] as const) {
          expect(ids((await b.page(synced({ source }))).items), source.kind).toEqual(['s2:kept'])
        }
        const own = { source: { kind: 'feed', id: 's1' } } as const
        expect((await b.page(synced(own))).items).toEqual([])
        // By the article's text, by the feed's name, and as the article being read.
        for (const q of ['synced article', 'synced feed', 'sy'])
          expect((await b.page(synced({ query: q }))).items, q).toEqual([])
        const kept = synced({ unreadOnly: true, keepId: 's1:synced' })
        expect(ids((await b.page(kept)).items)).toEqual(['s2:kept'])
      })

      it('counts for nothing, and its articles can’t be opened', async () => {
        const b = await make(fixture())
        expect(await b.counts({ account: 'acct1', today: TODAY })).toEqual({
          all: 1,
          today: 1,
          favourites: 1,
          byFeed: { s2: 1 }
        })
        expect(await b.get('s1:synced')).toBeNull()
        expect(await b.get('s2:kept')).not.toBeNull()
      })

      it('isn’t marked read with the rest', async () => {
        const b = await make(fixture())
        const all = { ...base, account: 'acct1' }
        expect(await b.markAllRead(all)).toEqual(['s2:kept'])
        const own = { ...all, source: { kind: 'feed', id: 's1' } } as const
        expect(await b.markAllRead(own)).toEqual([])
      })

      it('stays hidden when it is edited from a copy that doesn’t say so', async () => {
        const b = await make(fixture())
        const copy = { ...(await b.loadMeta()).feeds.find((f) => f.id === 's1')! }
        delete copy.hidden
        await b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          upsertFeeds: [{ ...copy, title: 'Renamed' }],
          deleteFeedIds: []
        })
        const after = (await b.loadMeta()).feeds.find((f) => f.id === 's1')
        expect(after).toMatchObject({ title: 'Renamed', hidden: true })
      })
    })

    describe('rules', () => {
      const day = '2026-11-29'
      /** Two ads (one read), a favourite ad and news in f1, an ad in f3, an ad in the account. */
      const withAds = (): LibraryState => ({
        ...contractFixture(),
        articles: [
          article('news', 'f1', `${day}T10:00:00.000Z`, { title: 'News', summary: 'Buy ad space' }),
          article('ad1', 'f1', `${day}T09:00:00.000Z`, { title: 'An ad', author: 'Ann' }),
          article('ad2', 'f1', `${day}T08:00:00.000Z`, { title: 'Ad again' }),
          article('loved', 'f1', `${day}T07:00:00.000Z`, { title: 'Loved ad' }),
          article('ad3', 'f3', `${day}T06:00:00.000Z`, { title: 'Ad three' }),
          article('ad4', 's1', `${day}T05:00:00.000Z`, { title: 'Synced ad' })
        ],
        states: {
          ad2: { read: true, favourite: false },
          loved: { read: false, favourite: true }
        }
      })
      const list = async (b: LibraryBackend, over: Partial<ArticleQuery> = {}): Promise<string[]> =>
        ids((await b.page(query(over))).items)
      const hiddenBy = async (b: LibraryBackend, id = 'rule-ad'): Promise<number | undefined> =>
        (await b.rules()).find((r) => r.rule.id === id)?.hidden
      const drop = (deleteFeedIds: string[]): MetaChange => ({
        upsertFolders: [],
        deleteFolderIds: [],
        upsertFeeds: [],
        deleteFeedIds
      })

      it('has none to begin with, and lists saved ones oldest first', async () => {
        const b = await make(contractFixture())
        expect(await b.rules()).toEqual([])
        const newer = ruleFor('b', { createdAt: '2026-11-02T00:00:00.000Z', feedIds: ['f1'] })
        await b.saveRule(newer)
        await b.saveRule(ruleFor('a'))
        expect(await b.rules()).toEqual([
          { rule: ruleFor('a'), hidden: 0 },
          { rule: newer, hidden: 0 }
        ])
      })

      it('hides stored articles from every list, search and count, and never a favourite', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad'))
        const left = ['news', 'loved']
        expect(await list(b)).toEqual(left)
        expect(await list(b, { source: { kind: 'today' } })).toEqual(left)
        expect(await list(b, { source: { kind: 'feed', id: 'f1' } })).toEqual(left)
        expect(await list(b, { source: { kind: 'feed', id: 'f3' } })).toEqual([])
        expect(await list(b, { source: { kind: 'folder', id: 'fo-tech' } })).toEqual(left)
        expect(await list(b, { source: { kind: 'favourites' } })).toEqual(['loved'])
        expect(await list(b, { query: 'ad' })).toEqual(left)
        expect(await list(b, { query: 'again' })).toEqual([])
        expect(await b.counts({ account: 'local', today: TODAY })).toEqual({
          all: 2,
          today: 2,
          favourites: 1,
          byFeed: { f1: 2 }
        })
        expect((await b.counts({ account: 'acct1', today: TODAY })).all).toBe(0)
        expect(await hiddenBy(b)).toBe(4)
      })

      it('lists what a rule hides in the open account, with search and paging', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad'))
        const source = { kind: 'hidden', ruleId: 'rule-ad' } as const
        expect(await list(b, { source })).toEqual(['ad1', 'ad2', 'ad3'])
        expect(await list(b, { source, unreadOnly: true })).toEqual(['ad1', 'ad3'])
        expect(await list(b, { source, query: 'three' })).toEqual(['ad3'])
        expect(await list(b, { source, account: 'acct1' })).toEqual(['ad4'])
        const first = await b.page(query({ source, limit: 2 }))
        expect(ids(first.items)).toEqual(['ad1', 'ad2'])
        expect(await list(b, { source, cursor: first.next })).toEqual(['ad3'])
        expect(await list(b, { source: { kind: 'hidden', ruleId: 'other' } })).toEqual([])
        expect(await b.get('ad1')).toMatchObject({ title: 'An ad' })
      })

      it('brings every article back as it was when it is turned off, edited or deleted', async () => {
        const b = await make(withAds())
        const before = await b.page(query())
        const counts = await b.counts({ account: 'local', today: TODAY })
        const undo = [
          () => b.saveRule(ruleFor('ad', { enabled: false })),
          () => b.saveRule({ ...ruleFor('ad'), conditions: ruleFor('zebra').conditions }),
          () => b.saveRule(ruleFor('ad', { action: 'read' })),
          () => b.deleteRule('rule-ad')
        ]
        for (const back of undo) {
          await b.saveRule(ruleFor('ad'))
          expect(await list(b)).toEqual(['news', 'loved'])
          await back()
          expect(await b.page(query())).toEqual(before)
          expect(await b.counts({ account: 'local', today: TODAY })).toEqual(counts)
        }
        expect(await b.rules()).toEqual([])
      })

      it('gives an article to its oldest rule, and to the next when that one goes', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('again', { createdAt: '2026-11-02T00:00:00.000Z' }))
        await b.saveRule(ruleFor('ad'))
        expect([await hiddenBy(b), await hiddenBy(b, 'rule-again')]).toEqual([4, 0])
        await b.deleteRule('rule-ad')
        expect(await hiddenBy(b, 'rule-again')).toBe(1)
        expect(await list(b)).toEqual(['news', 'ad1', 'loved', 'ad3'])
      })

      it('hides an article again once it is no longer a favourite', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad'))
        await b.toggleFavourite('loved')
        expect(await list(b)).toEqual(['news'])
        await b.toggleFavourite('ad1')
        expect(await list(b)).toEqual(['news', 'ad1'])
        expect(await hiddenBy(b)).toBe(4)
      })

      it('leaves hidden articles unread when everything is marked read', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad'))
        expect((await b.markAllRead({ ...base })).sort()).toEqual(['loved', 'news'])
        await b.deleteRule('rule-ad')
        expect(await list(b, { unreadOnly: true })).toEqual(['ad1', 'ad3'])
      })

      it('hides new articles as they arrive, on a feed’s first import too', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad'))
        const fresh = (guid: string): ParsedItem[] => [
          item(`${guid}-ad`, `${day}T12:00:00.000Z`, { title: 'New ad' }),
          item(`${guid}-ok`, `${day}T11:00:00.000Z`, { title: 'Fine' })
        ]
        expect(await b.importItems('f1', fresh('a'))).toBe(2)
        expect(await b.importItems('f2', fresh('b'))).toBe(2)
        const titles = (await b.page(query())).items.map((a) => a.title)
        expect(titles).toEqual(['Fine', 'Fine', 'News', 'Loved ad'])
      })

      it('marks and favourites only articles that arrive after a feed’s first import', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad', { action: 'read' }))
        await b.saveRule(ruleFor('new', { action: 'favourite' }))
        expect((await b.page(query())).items.find((a) => a.id === 'ad1')?.read).toBe(false)

        const arrive = async (feedId: string): Promise<ArticleSummary> => {
          await b.importItems(feedId, [item('x', `${day}T12:00:00.000Z`, { title: 'New ad' })])
          return (await b.page(query({ source: { kind: 'feed', id: feedId } }))).items[0]
        }
        const later = await arrive('f1')
        expect(later).toMatchObject({ title: 'New ad', read: true, favourite: true })
        expect(await arrive('f2')).toMatchObject({ read: false, favourite: false })

        // The reader's own change stands: the article doesn't arrive a second time.
        await b.setRead([later.id], false)
        expect(await arrive('f1')).toMatchObject({ read: false })
      })

      it('applies to a feed check as to an import', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad', { action: 'read' }))
        await b.applyFeedCheck({
          feedId: 'f1',
          ok: true,
          url: 'https://f1.example/feed.xml',
          feed: {
            title: 'Alpha',
            siteUrl: 'https://f1.example',
            kind: 'article',
            items: [item('c', `${day}T12:00:00.000Z`, { title: 'Checked ad' })]
          }
        } as FeedCheckResult)
        expect((await b.page(query())).items[0]).toMatchObject({ title: 'Checked ad', read: true })
      })

      it('applies only to the feeds it names', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad', { feedIds: ['f3', 's1'] }))
        expect(await list(b)).toEqual(['news', 'ad1', 'ad2', 'loved'])
        expect(await hiddenBy(b)).toBe(2)
      })

      it('loses a feed that goes, and goes off, never wider, with the last one', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad', { feedIds: ['f3', 's1'] }))
        await b.saveRule(ruleFor('news'))
        const rule = async (): Promise<Rule> => (await b.rules())[0].rule
        await b.applyMetaChange(drop(['f3']))
        expect(await rule()).toMatchObject({ enabled: true, feedIds: ['s1'] })
        await b.removeAccountData('acct1')
        expect(await rule()).toMatchObject({ enabled: false, feedIds: [] })
        expect(await list(b)).toEqual(['ad1', 'ad2', 'loved'])
        expect((await b.rules())[1].rule).toEqual(ruleFor('news'))
      })

      it('leaves out feeds that went while the rule was being written', async () => {
        const b = await make(withAds())
        await b.saveRule(ruleFor('ad', { feedIds: ['f3', 'gone'] }))
        await b.saveRule(ruleFor('news', { feedIds: ['gone'] }))
        expect((await b.rules()).map((r) => [r.rule.enabled, r.rule.feedIds])).toEqual([
          [true, ['f3']],
          [false, []]
        ])
      })

      it('keeps when it was made through an edit, and refuses one rule too many', async () => {
        const b = await make(contractFixture())
        for (let i = 0; i < MAX_RULES; i++) await b.saveRule(ruleFor(`w${i}`, { enabled: false }))
        await expect(b.saveRule(ruleFor('more'))).rejects.toThrow('Too many rules')
        await b.saveRule(ruleFor('w0', { name: 'Kept', createdAt: '2026-12-01T00:00:00.000Z' }))
        const rules = await b.rules()
        expect(rules).toHaveLength(MAX_RULES)
        expect(rules.find((r) => r.rule.id === 'rule-w0')?.rule).toEqual(
          ruleFor('w0', { name: 'Kept' })
        )
      })

      it('previews what a rule matches in every account, and changes nothing', async () => {
        const b = await make(withAds())
        const before = await b.page(query())
        const preview = await b.previewRule(ruleFor('ad'), `${day}T05:30:00.000Z`)
        expect(preview).toEqual({
          matched: 4,
          total: 5,
          samples: [
            { id: 'ad1', feedId: 'f1', title: 'An ad' },
            { id: 'ad2', feedId: 'f1', title: 'Ad again' },
            { id: 'loved', feedId: 'f1', title: 'Loved ad' },
            { id: 'ad3', feedId: 'f3', title: 'Ad three' }
          ]
        })
        const since = `${day}T00:00:00.000Z`
        expect((await b.previewRule(ruleFor('ad'), since)).matched).toBe(5)
        expect(await b.previewRule(ruleFor('ad', { feedIds: ['f3'] }), since)).toMatchObject({
          matched: 1,
          total: 1
        })
        expect(await b.rules()).toEqual([])
        expect(await b.page(query())).toEqual(before)
        // Saving hides what the preview counted, less the favourite.
        await b.saveRule(ruleFor('ad'))
        expect(await hiddenBy(b)).toBe(4)
      })

      it('shows at most five samples', async () => {
        const b = await make(withAds())
        await b.importItems(
          'f1',
          Array.from({ length: 9 }, (_, i) => item(`n${i}`, `${day}T12:0${i}:00.000Z`))
        )
        const preview = await b.previewRule(ruleFor('item'), `${day}T00:00:00.000Z`)
        expect([preview.matched, preview.samples.length]).toEqual([9, 5])
      })
    })
  })
}
