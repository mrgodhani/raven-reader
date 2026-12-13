import { describe, expect, it, vi } from 'vitest'
import type { LibraryMeta } from '@shared/types'
import {
  addFeed,
  addFolder,
  deleteFeeds,
  deleteFolder,
  moveFeeds,
  renameFolder,
  updateFeed
} from './library'

function fixture(): LibraryMeta {
  return {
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
    ]
  }
}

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

  it('counts folder names as duplicates under a Turkish default locale', () => {
    const lib = { ...fixture(), folders: [{ id: 'f-inbox', name: 'inbox' }] }
    const lower = String.prototype.toLocaleLowerCase
    vi.spyOn(String.prototype, 'toLocaleLowerCase').mockImplementation(function (
      this: string,
      locales?: Intl.LocalesArgument
    ) {
      return lower.call(this, locales ?? 'tr')
    })
    expect('I'.toLocaleLowerCase()).toBe('ı')
    expect(addFolder(lib, 'INBOX')).toEqual({ ok: false, error: 'duplicate' })
    expect(addFolder(lib, 'Inbox')).toEqual({ ok: false, error: 'duplicate' })
    expect(addFolder({ ...fixture(), folders: [{ id: 'f', name: 'Inbox' }] }, 'INBOX')).toEqual({
      ok: false,
      error: 'duplicate'
    })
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

  it.each([
    ['https://vimeo.com/channels/staffpicks/rss', 'vimeo.com'],
    ['https://www.vimeo.com/user1234/videos/rss', 'www.vimeo.com']
  ])('detects Vimeo feeds as video feeds by default (%s)', (url) => {
    const r = addFeed(fixture(), { url, folderId: null })
    expect(r.ok && r.state.feeds.find((f) => f.id === r.id)?.kind).toBe('video')
  })

  it('keeps a title passed in for a Vimeo feed', () => {
    const r = addFeed(fixture(), {
      url: 'https://vimeo.com/channels/staffpicks/rss',
      folderId: null,
      title: '  Staff Picks  '
    })
    expect(r.ok && r.state.feeds.find((f) => f.id === r.id)?.title).toBe('Staff Picks')
  })

  it.each(['https://notvimeo.com/feed', 'https://vimeo.com.example.org/feed'])(
    'treats a look-alike host as an article feed (%s)',
    (url) => {
      const r = addFeed(fixture(), { url, folderId: null })
      expect(r.ok && r.state.feeds.find((f) => f.id === r.id)?.kind).toBe('article')
    }
  )

  it('keeps an explicit kind over the host default', () => {
    const r = addFeed(fixture(), {
      url: 'https://vimeo.com/channels/staffpicks/rss',
      folderId: null,
      kind: 'article'
    })
    expect(r.ok && r.state.feeds.find((f) => f.id === r.id)?.kind).toBe('article')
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

  it('treats the same feed over another scheme, www or a trailing slash as a duplicate', () => {
    for (const url of [
      'http://mm.example/feed',
      'https://www.mm.example/feed/',
      'feed://mm.example/feed'
    ]) {
      expect(addFeed(fixture(), { url, folderId: null })).toEqual({
        ok: false,
        error: 'duplicate'
      })
    }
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

  it('deletes many feeds', () => {
    const s = deleteFeeds(fixture(), ['m', 'g'])
    expect(s.feeds.map((f) => f.id)).toEqual(['s', 'u'])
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

  it('stamps feeds the reader adds, so the app can tell them from the sample library', () => {
    const r = addFeed(fixture(), { url: 'https://site.example/feed', folderId: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.state.feeds.find((f) => f.id === r.id)?.addedAt).toEqual(expect.any(String))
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
