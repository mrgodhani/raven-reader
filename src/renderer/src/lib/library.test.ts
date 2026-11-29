import { describe, expect, it } from 'vitest'
import type { LibraryState } from '@shared/types'
import {
  addFeed,
  addFolder,
  applyFeedCheck,
  importArticles,
  countUnread,
  deleteFeeds,
  deleteFolder,
  markAllRead,
  moveFeeds,
  renameFolder,
  selectArticles,
  setRead,
  toggleFavourite,
  updateFeed
} from './library'

const NOW = new Date(2026, 10, 28, 10, 30)
const iso = (d: number, h = 9): string => new Date(2026, 10, d, h, 0).toISOString()

function fixture(): LibraryState {
  return {
    version: 1,
    folders: [
      { id: 'f-design', name: 'Design' },
      { id: 'f-science', name: 'Science' }
    ],
    feeds: [
      {
        id: 'm',
        title: 'Margins & Measures',
        url: 'https://mm.example/feed',
        siteUrl: 'https://mm.example',
        folderId: 'f-design',
        color: '#B4462E',
        kind: 'article',
        status: 'ok'
      },
      {
        id: 'g',
        title: 'Grid Theory',
        url: 'https://grid.example/rss',
        siteUrl: 'https://grid.example',
        folderId: 'f-design',
        color: '#2F5D8A',
        kind: 'article',
        status: 'ok'
      },
      {
        id: 's',
        title: 'Field Station',
        url: 'https://field.example/atom',
        siteUrl: 'https://field.example',
        folderId: 'f-science',
        color: '#3F6E4E',
        kind: 'article',
        status: 'ok'
      },
      {
        id: 'u',
        title: 'Loose Notes',
        url: 'https://loose.example/feed',
        siteUrl: 'https://loose.example',
        folderId: null,
        color: '#555555',
        kind: 'article',
        status: 'ok'
      }
    ],
    articles: [
      {
        id: 'a1',
        feedId: 'm',
        title: 'Quiet return',
        url: 'https://mm.example/1',
        publishedAt: iso(28, 9),
        summary: 'Personal sites',
        contentHtml: '<p>x</p>'
      },
      {
        id: 'a2',
        feedId: 'g',
        title: 'Grid habit',
        url: 'https://grid.example/2',
        publishedAt: iso(28, 8),
        summary: 'Columns',
        contentHtml: '<p>x</p>'
      },
      {
        id: 'a3',
        feedId: 's',
        title: 'Weather station',
        url: 'https://field.example/3',
        publishedAt: iso(27, 7),
        summary: 'Hourly logs',
        contentHtml: '<p>x</p>'
      },
      {
        id: 'a4',
        feedId: 'm',
        title: 'Hyphenation',
        url: 'https://mm.example/4',
        publishedAt: iso(25, 7),
        summary: 'Ragged edges',
        contentHtml: '<p>x</p>'
      },
      {
        id: 'a5',
        feedId: 'u',
        title: 'Loose thought',
        url: 'https://loose.example/5',
        publishedAt: iso(20, 7),
        summary: 'Unfiled',
        contentHtml: '<p>x</p>'
      }
    ],
    states: { a4: { read: true, favourite: true } }
  }
}

const ids = (list: { id: string }[]): string[] => list.map((a) => a.id)

describe('selectArticles', () => {
  it('lists every article newest first for the all view', () => {
    expect(ids(selectArticles(fixture(), { kind: 'all' }, { now: NOW }))).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5'
    ])
  })

  it('filters by folder, feed, today and favourites', () => {
    const s = fixture()
    expect(ids(selectArticles(s, { kind: 'folder', id: 'f-design' }, { now: NOW }))).toEqual([
      'a1',
      'a2',
      'a4'
    ])
    expect(ids(selectArticles(s, { kind: 'feed', id: 'm' }, { now: NOW }))).toEqual(['a1', 'a4'])
    expect(ids(selectArticles(s, { kind: 'today' }, { now: NOW }))).toEqual(['a1', 'a2'])
    expect(ids(selectArticles(s, { kind: 'favourites' }, { now: NOW }))).toEqual(['a4'])
  })

  it('hides read articles when unreadOnly is set, except the one being read', () => {
    const s = fixture()
    expect(
      ids(selectArticles(s, { kind: 'feed', id: 'm' }, { now: NOW, unreadOnly: true }))
    ).toEqual(['a1'])
    expect(
      ids(
        selectArticles(s, { kind: 'feed', id: 'm' }, { now: NOW, unreadOnly: true, keepId: 'a4' })
      )
    ).toEqual(['a1', 'a4'])
  })

  it('applies the search query across title, summary and feed name', () => {
    const s = fixture()
    expect(ids(selectArticles(s, { kind: 'all' }, { now: NOW, query: 'hourly' }))).toEqual(['a3'])
    expect(ids(selectArticles(s, { kind: 'all' }, { now: NOW, query: 'grid theory' }))).toEqual([
      'a2'
    ])
  })
})

describe('countUnread', () => {
  it('counts unread articles per view', () => {
    const s = fixture()
    expect(countUnread(s, { kind: 'all' }, NOW)).toBe(4)
    expect(countUnread(s, { kind: 'folder', id: 'f-design' }, NOW)).toBe(2)
    expect(countUnread(s, { kind: 'feed', id: 'm' }, NOW)).toBe(1)
  })
})

describe('reading state', () => {
  it('marks an article read and unread', () => {
    let s = setRead(fixture(), 'a1', true)
    expect(s.states.a1.read).toBe(true)
    s = setRead(s, 'a1', false)
    expect(s.states.a1.read).toBe(false)
  })

  it('toggles favourites without touching read state', () => {
    const s = toggleFavourite(fixture(), 'a4')
    expect(s.states.a4).toEqual({ read: true, favourite: false })
  })

  it('marks everything in a view as read', () => {
    const s = markAllRead(fixture(), { kind: 'folder', id: 'f-design' }, NOW)
    expect(countUnread(s, { kind: 'folder', id: 'f-design' }, NOW)).toBe(0)
    expect(countUnread(s, { kind: 'all' }, NOW)).toBe(2)
  })
})

describe('folders', () => {
  it('adds a folder with a trimmed name', () => {
    const r = addFolder(fixture(), '  Podcasts ')
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.state.folders.map((f) => f.name)).toContain('Podcasts')
  })

  it('refuses empty and duplicate names', () => {
    expect(addFolder(fixture(), '   ')).toEqual({ ok: false, error: 'empty' })
    expect(addFolder(fixture(), 'design')).toEqual({ ok: false, error: 'duplicate' })
  })

  it('renames a folder, allowing a case change of its own name', () => {
    const r = renameFolder(fixture(), 'f-design', 'DESIGN')
    expect(r.ok && r.state.folders[0].name).toBe('DESIGN')
    expect(renameFolder(fixture(), 'f-design', 'Science')).toEqual({
      ok: false,
      error: 'duplicate'
    })
  })

  it('deleting a folder keeps its feeds, now unfiled', () => {
    const s = deleteFolder(fixture(), 'f-design')
    expect(s.folders.map((f) => f.id)).toEqual(['f-science'])
    expect(s.feeds.filter((f) => f.folderId === null).map((f) => f.id)).toEqual(['m', 'g', 'u'])
  })
})

describe('feeds', () => {
  it('adds a feed from a bare address, titled by its host', () => {
    const r = addFeed(fixture(), { url: 'smallstudio.example/feed', folderId: 'f-design' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const feed = r.state.feeds.find((f) => f.id === r.id)
    expect(feed).toMatchObject({
      url: 'https://smallstudio.example/feed',
      title: 'smallstudio.example',
      folderId: 'f-design'
    })
  })

  it('detects YouTube channels as video feeds', () => {
    const r = addFeed(fixture(), {
      url: 'https://www.youtube.com/feeds/videos.xml?channel_id=abc',
      folderId: null
    })
    expect(r.ok && r.state.feeds.find((f) => f.id === r.id)?.kind).toBe('video')
  })

  it('refuses invalid and duplicate urls', () => {
    expect(addFeed(fixture(), { url: 'not a url', folderId: null })).toEqual({
      ok: false,
      error: 'invalid-url'
    })
    expect(addFeed(fixture(), { url: 'https://mm.example/feed', folderId: null })).toEqual({
      ok: false,
      error: 'duplicate'
    })
  })

  it('updates title, url and folder with validation', () => {
    const r = updateFeed(fixture(), 'g', {
      title: ' Grid ',
      url: 'https://grid.example/new',
      folderId: 'f-science'
    })
    expect(r.ok && r.state.feeds.find((f) => f.id === 'g')).toMatchObject({
      title: 'Grid',
      url: 'https://grid.example/new',
      folderId: 'f-science'
    })
    expect(updateFeed(fixture(), 'g', { title: '' })).toEqual({ ok: false, error: 'empty' })
    expect(updateFeed(fixture(), 'g', { url: 'https://mm.example/feed' })).toEqual({
      ok: false,
      error: 'duplicate'
    })
  })

  it('moves many feeds at once', () => {
    const s = moveFeeds(fixture(), ['m', 'u'], 'f-science')
    expect(s.feeds.filter((f) => f.folderId === 'f-science').map((f) => f.id)).toEqual([
      'm',
      's',
      'u'
    ])
  })

  it('deletes many feeds with their articles and reading state', () => {
    const s = deleteFeeds(fixture(), ['m', 'g'])
    expect(s.feeds.map((f) => f.id)).toEqual(['s', 'u'])
    expect(ids(s.articles)).toEqual(['a3', 'a5'])
    expect(s.states.a4).toBeUndefined()
  })
})

describe('discovered feeds', () => {
  it('keeps the title, icon, site and kind discovery found', () => {
    const r = addFeed(fixture(), {
      url: 'https://site.example/rss/index.xml',
      folderId: 'f-design',
      title: 'Vox - All',
      iconUrl: 'https://site.example/apple-touch-icon.png',
      siteUrl: 'https://site.example/',
      kind: 'podcast'
    })
    if (!r.ok) throw new Error(r.error)
    expect(r.state.feeds.find((f) => f.id === r.id)).toMatchObject({
      title: 'Vox - All',
      iconUrl: 'https://site.example/apple-touch-icon.png',
      siteUrl: 'https://site.example/',
      kind: 'podcast'
    })
  })

  it('keeps only the newest articles when a feed brings a large backlog', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      guid: `g-${i}`,
      title: `Item ${i}`,
      url: `https://x.example/${i}`,
      publishedAt: new Date(2026, 10, 1 + (i % 28), i % 24).toISOString(),
      summary: '',
      contentHtml: '<p>x</p>'
    }))
    const s = importArticles(fixture(), 'm', many)
    const added = s.articles.filter((a) => a.title.startsWith('Item'))
    expect(added).toHaveLength(25)
    const newest = [...many].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0]
    expect(added.some((a) => a.title === newest.title)).toBe(true)
  })

  it('imports fetched items as articles with stable ids', () => {
    const items = [
      {
        guid: 'g-1',
        title: 'One',
        url: 'https://x.example/1',
        publishedAt: iso(28),
        summary: 'S1',
        contentHtml: '<p>1</p>',
        thumbnail: 'https://x.example/1.jpg'
      },
      {
        guid: 'g-2',
        title: 'Two',
        url: 'https://x.example/2',
        publishedAt: iso(27),
        summary: 'S2',
        contentHtml: '<p>2</p>'
      }
    ]
    const once = importArticles(fixture(), 'm', items)
    const imported = once.articles.filter((a) => a.title === 'One' || a.title === 'Two')
    expect(imported).toHaveLength(2)
    expect(imported[0]).toMatchObject({
      feedId: 'm',
      url: 'https://x.example/1',
      thumbnail: 'https://x.example/1.jpg'
    })
    const twice = importArticles(once, 'm', items)
    expect(twice.articles).toHaveLength(once.articles.length)
  })

  it('stamps feeds the reader adds, so the app can tell them from the sample library', () => {
    const r = addFeed(fixture(), { url: 'https://site.example/feed', folderId: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.state.feeds.find((f) => f.id === r.id)?.addedAt).toEqual(expect.any(String))
  })

  it('records a failed check on the feed, with its reason', () => {
    const s = applyFeedCheck(fixture(), {
      feedId: 'g',
      ok: false,
      url: 'https://grid.example/rss',
      error: 'The site answered with HTTP 404.'
    })
    expect(s.feeds.find((f) => f.id === 'g')).toMatchObject({
      status: 'error',
      lastError: 'The site answered with HTTP 404.'
    })
  })

  it('applies a successful check: kind, favicon and articles', () => {
    const feed = {
      format: 'rss' as const,
      title: 'Grid',
      siteUrl: 'https://grid.example/',
      kind: 'podcast' as const,
      items: [
        {
          guid: 'p1',
          title: 'Ep',
          url: 'https://grid.example/p1',
          publishedAt: iso(28),
          summary: '',
          contentHtml: ''
        }
      ]
    }
    const s = applyFeedCheck(fixture(), {
      feedId: 'g',
      ok: true,
      url: 'https://grid.example/rss',
      feed
    })
    expect(s.feeds.find((f) => f.id === 'g')).toMatchObject({
      status: 'ok',
      kind: 'podcast',
      iconUrl: 'https://grid.example/favicon.ico'
    })
    expect(s.articles.some((a) => a.feedId === 'g' && a.title === 'Ep')).toBe(true)
  })
})

describe('folders and feeds across accounts', () => {
  it('lets Local use a folder name or feed address a sync account already has', () => {
    const lib = fixture()
    const synced = {
      ...lib,
      folders: [
        ...lib.folders,
        { id: 'sync-folder', name: 'Reading list', accountId: 'miniflux-1' }
      ],
      feeds: [
        ...lib.feeds,
        {
          ...lib.feeds[0],
          id: 'sync-feed',
          url: 'https://synced.example/feed',
          accountId: 'miniflux-1'
        }
      ]
    }
    expect(addFolder(synced, 'Reading list').ok).toBe(true)
    expect(addFeed(synced, { url: 'https://synced.example/feed', folderId: null }).ok).toBe(true)
  })

  it('still refuses a duplicate inside the same account', () => {
    const lib = fixture()
    expect(addFolder(lib, lib.folders[0].name.toUpperCase())).toMatchObject({ ok: false })
    expect(addFeed(lib, { url: lib.feeds[0].url, folderId: null })).toMatchObject({ ok: false })
  })
})
