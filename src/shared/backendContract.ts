// The behaviour every LibraryBackend must have. The in-memory backend (renderer, dev:web, tests)
// and the SQLite repository (main process) both run this suite, so they can't drift apart.
import { describe, expect, it } from 'vitest'
import type {
  FeedCheckResult,
  Article,
  ArticleFilter,
  ArticleQuery,
  ArticleSummary,
  Feed,
  LibraryBackend,
  LibraryState,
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
  })
}
