import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryBackend, SyncAccount } from '@shared/types'
import { localDayRange } from '@/lib/time'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { createMemoryBackend } from '@/lib/persist'
import { initI18n, resetI18nForTests, useI18n } from '@/composables/useI18n'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'

const miniflux: SyncAccount = {
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

let backend: LibraryBackend

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  backend = await sampleLibraryBackend()
  await useLibraryStore().init(backend)
})

async function newestUnread(): Promise<string> {
  const page = await backend.page({
    account: 'local',
    source: { kind: 'all' },
    unreadOnly: true,
    limit: 1
  })
  return page.items[0].id
}

describe('the library store across accounts', () => {
  it('shows the sample library as the Local account', () => {
    const library = useLibraryStore()
    expect(library.view.feeds.length).toBe(library.lib.feeds.length)
    expect(library.unreadCount({ kind: 'all' })).toBeGreaterThan(0)
  })

  it('shows only the open account’s feeds, folders and counts', async () => {
    const settings = useSettingsStore()
    const library = useLibraryStore()
    settings.state.accounts.push(miniflux)
    settings.state.account = 'miniflux-1'
    await library.settled()
    expect(library.view.feeds).toEqual([])
    expect(library.folders).toEqual([])
    expect(library.unreadCount({ kind: 'all' })).toBe(0)
    expect(library.accountSummary('local').feeds).toBe(library.lib.feeds.length)
    expect(library.accountSummary('local').unread).toBeGreaterThan(0)
    expect(library.accountSummary('miniflux-1').unread).toBe(0)
  })

  it('marks only the open account’s articles read', async () => {
    const settings = useSettingsStore()
    const library = useLibraryStore()
    const unread = library.unreadCount({ kind: 'all' })
    settings.state.accounts.push(miniflux)
    settings.state.account = 'miniflux-1'
    await library.markAllRead({ kind: 'all' })
    settings.state.account = 'local'
    await library.settled()
    expect(library.unreadCount({ kind: 'all' })).toBe(unread)
  })

  it('forgets an account’s library when the account is removed', async () => {
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: [
        ...library.lib.feeds,
        { ...library.lib.feeds[0], id: 'synced', accountId: 'miniflux-1' }
      ]
    }
    library.removeAccount('miniflux-1')
    await library.settled()
    expect(library.lib.feeds.some((f) => f.id === 'synced')).toBe(false)
    expect(library.lib.feeds.length).toBeGreaterThan(0)
  })
})

describe('sorting names by the interface language', () => {
  const NAMES = ['张', '李', '王']

  afterEach(() => resetI18nForTests())

  it('sorts folders by the interface language and re-sorts when it changes', async () => {
    const library = useLibraryStore()
    for (const name of NAMES) expect(library.addFolder(name)).toMatchObject({ ok: true })
    await library.settled()
    const sorted = (): string[] =>
      library.folders.map((f) => f.name).filter((name) => NAMES.includes(name))

    await initI18n(['en'])
    expect(sorted()).toEqual(['张', '李', '王'])

    useSettingsStore().state.language = 'zh-CN'
    await vi.waitFor(() => expect(useI18n().uiLocale.value).toBe('zh-CN'))
    expect(sorted()).toEqual(['李', '王', '张'])
  })

  it('sorts the feeds in a folder by title the same way', async () => {
    const library = useLibraryStore()
    const folderId = library.folders[0].id
    const ids = ['张', '李', '王'].map((title, i) => {
      const r = library.addFeed({ url: `https://feed${i}.example/rss`, folderId, title })
      if (!r.ok) throw new Error(`could not add ${title}`)
      return r.id
    })
    await library.settled()
    const titles = (): string[] =>
      library
        .feedsIn(folderId)
        .filter((f) => ids.includes(f.id))
        .map((f) => f.title)

    await initI18n(['en'])
    expect(titles()).toEqual(['张', '李', '王'])
    useSettingsStore().state.language = 'zh-CN'
    await vi.waitFor(() => expect(useI18n().uiLocale.value).toBe('zh-CN'))
    expect(titles()).toEqual(['李', '王', '张'])
  })
})

describe('feedsIn', () => {
  it('hands back the same list until the feeds change, so a render does not sort again', async () => {
    const library = useLibraryStore()
    const folderId = library.folders[0].id
    const first = library.feedsIn(folderId)
    expect(library.feedsIn(folderId)).toBe(first)
    expect(library.feedsIn(null)).toBe(library.feedsIn(null))

    const added = library.addFeed({ url: 'https://new.example/rss', folderId, title: 'Zzz new' })
    if (!added.ok) throw new Error('could not add the feed')
    await library.settled()
    const after = library.feedsIn(folderId)
    expect(after).not.toBe(first)
    expect(after.map((f) => f.id)).toContain(added.id)
  })

  it('is empty for a folder with no feeds', () => {
    expect(useLibraryStore().feedsIn('no-such-folder')).toEqual([])
  })
})

describe('counts', () => {
  it('count per source, from the backend', () => {
    const library = useLibraryStore()
    const feed = library.lib.feeds[0]
    expect(library.unreadCount({ kind: 'feed', id: feed.id })).toBeGreaterThanOrEqual(0)
    const folder = library.lib.folders[0]
    const inFolder = library
      .feedsIn(folder.id)
      .reduce((sum, f) => sum + library.unreadCount({ kind: 'feed', id: f.id }), 0)
    expect(library.unreadCount({ kind: 'folder', id: folder.id })).toBe(inFolder)
  })

  it('follow reading state', async () => {
    const library = useLibraryStore()
    const before = library.unreadCount({ kind: 'all' })
    library.setRead(await newestUnread(), true)
    await library.settled()
    expect(library.unreadCount({ kind: 'all' })).toBe(before - 1)
  })
})

describe('reading state', () => {
  it('shows a change at once and saves it to the backend', async () => {
    const library = useLibraryStore()
    const id = await newestUnread()
    library.setRead(id, true)
    expect(library.stateFor(id).read).toBe(true)
    await library.settled()
    expect(
      (
        await backend.page({
          account: 'local',
          source: { kind: 'all' },
          unreadOnly: true,
          limit: 200
        })
      ).items.map((a) => a.id)
    ).not.toContain(id)
  })

  it('toggles favourites and keeps the backend’s answer', async () => {
    const library = useLibraryStore()
    const id = await newestUnread()
    library.toggleFavourite(id)
    expect(library.stateFor(id).favourite).toBe(true)
    await library.settled()
    expect(library.stateFor(id).favourite).toBe(true)
    library.toggleFavourite(id)
    await library.settled()
    expect(library.stateFor(id).favourite).toBe(false)
  })

  it('marks a view read and undoes exactly that', async () => {
    const library = useLibraryStore()
    const before = library.unreadCount({ kind: 'all' })
    const undo = await library.markAllRead({ kind: 'all' })
    expect(library.unreadCount({ kind: 'all' })).toBe(0)
    undo()
    await library.settled()
    expect(library.unreadCount({ kind: 'all' })).toBe(before)
  })

  it('learns flags from loaded rows without overwriting a change still being saved', async () => {
    const library = useLibraryStore()
    const id = await newestUnread()
    library.setRead(id, true)
    library.noteFlags([{ id, read: false, favourite: false }])
    expect(library.stateFor(id).read).toBe(true)
    await library.settled()
    library.noteFlags([{ id, read: false, favourite: true }])
    expect(library.stateFor(id)).toEqual({ read: false, favourite: true })
  })
})

describe('folders and feeds', () => {
  it('sends each edit to the backend as one change', async () => {
    const library = useLibraryStore()
    expect(library.addFolder('Reading list')).toMatchObject({ ok: true })
    await library.settled()
    expect((await backend.loadMeta()).folders.some((f) => f.name === 'Reading list')).toBe(true)
    const feed = library.lib.feeds[0]
    library.deleteSelected([feed.id])
    await library.settled()
    expect((await backend.loadMeta()).feeds.some((f) => f.id === feed.id)).toBe(false)
    expect(await backend.get(`${feed.id}:none`)).toBeNull()
  })

  it('refuses a duplicate folder name without touching the backend', async () => {
    const library = useLibraryStore()
    const name = library.lib.folders[0].name
    const before = (await backend.loadMeta()).folders.length
    expect(library.addFolder(name)).toMatchObject({ ok: false, error: 'duplicate' })
    await library.settled()
    expect((await backend.loadMeta()).folders).toHaveLength(before)
  })

  it('bumps the articles version when feeds are deleted, so lists reload', async () => {
    const library = useLibraryStore()
    const v = library.articlesVersion
    library.deleteSelected([library.lib.feeds[0].id])
    await library.settled()
    expect(library.articlesVersion).toBeGreaterThan(v)
  })
})

describe('adding articles', () => {
  const item = {
    guid: 'new-1',
    title: 'Brand new',
    url: 'https://x.example/new',
    publishedAt: new Date().toISOString(),
    summary: '',
    contentHtml: '<p>hi</p>'
  }

  it('records a feed check: the feed, its new articles and the counts', async () => {
    const library = useLibraryStore()
    const feed = library.lib.feeds.find((f) => f.status === 'ok')!
    const unread = library.unreadCount({ kind: 'all' })
    const added = await library.recordCheck({
      feedId: feed.id,
      ok: true,
      url: feed.url,
      feed: { siteUrl: feed.siteUrl, kind: 'article', items: [item] }
    })
    await library.settled()
    expect(added).toBe(1)
    expect(library.unreadCount({ kind: 'all' })).toBe(unread + 1)
    expect(library.articlesVersion).toBeGreaterThan(0)
  })

  it('records a failed check on the feed without adding articles', async () => {
    const library = useLibraryStore()
    const feed = library.lib.feeds.find((f) => f.status === 'ok')!
    const added = await library.recordCheck({
      feedId: feed.id,
      ok: false,
      url: feed.url,
      error: { code: 'http', status: 500 }
    })
    expect(added).toBe(0)
    expect(library.lib.feeds.find((f) => f.id === feed.id)).toMatchObject({
      status: 'error',
      lastError: 'http:500'
    })
  })

  it('records when a feed was checked, in what the reader sees too', async () => {
    const library = useLibraryStore()
    const feed = library.lib.feeds.find((f) => f.status === 'ok')!
    await library.recordCheck({
      feedId: feed.id,
      ok: false,
      url: feed.url,
      error: { code: 'timeout' }
    })
    expect(library.feedsById.get(feed.id)?.lastCheckedAt).toBeTruthy()
  })

  it('subscribes to discovered feeds with their articles', async () => {
    const library = useLibraryStore()
    const result = await library.subscribe(
      [
        {
          url: 'https://fresh.example/feed',
          title: 'Fresh',
          format: 'rss',
          itemCount: 1,
          siteUrl: 'https://fresh.example',
          iconUrl: 'https://fresh.example/favicon.ico',
          kind: 'article',
          feed: {
            format: 'rss',
            title: 'Fresh',
            siteUrl: 'https://fresh.example',
            kind: 'article',
            items: [item]
          }
        }
      ],
      null
    )
    expect(result.feedIds).toHaveLength(1)
    expect(result.articles).toBe(1)
    expect(library.feedsById.get(result.feedIds[0])?.title).toBe('Fresh')
    const page = await backend.page({
      account: 'local',
      source: { kind: 'feed', id: result.feedIds[0] },
      unreadOnly: false,
      today: localDayRange(new Date()),
      limit: 10
    })
    expect(page.items.map((a) => a.title)).toEqual(['Brand new'])
  })

  it('can fetch a whole article and find the newest in a source', async () => {
    const library = useLibraryStore()
    const id = (await library.newestIn({ kind: 'all' }))!
    expect((await library.getArticle(id))?.contentHtml).toBeTruthy()
    expect(await library.getArticle('nope')).toBeNull()
    await flushPromises()
  })
})

describe('after a refresh ran outside the store', () => {
  const check = (feedId: string, over: object = {}) =>
    ({
      feedId,
      ok: true,
      url: 'https://x.example/feed',
      feed: {
        siteUrl: 'https://x.example/',
        kind: 'article',
        items: [
          {
            guid: 'new-1',
            title: 'Fresh',
            url: 'https://x.example/fresh',
            publishedAt: new Date().toISOString(),
            summary: 's',
            contentHtml: '<p>x</p>'
          }
        ]
      },
      ...over
    }) as never

  it('shows new articles and counts, and bumps the version so open lists reload', async () => {
    const library = useLibraryStore()
    const feedId = library.lib.feeds[0].id
    const before = library.unreadCount({ kind: 'all' })
    const version = library.articlesVersion
    await backend.applyFeedCheck(check(feedId))
    await library.reloadAfterRefresh()
    expect(library.unreadCount({ kind: 'all' })).toBe(before + 1)
    expect(library.articlesVersion).toBe(version + 1)
  })

  it('takes the feeds’ new status and last-checked time but keeps the reader’s own edits', async () => {
    const library = useLibraryStore()
    const feed = library.lib.feeds[0]
    library.updateFeed(feed.id, { title: 'Renamed by the reader' })
    await library.settled()
    await backend.applyFeedCheck({
      feedId: feed.id,
      ok: false,
      url: feed.url,
      error: { code: 'timeout' }
    })
    await library.reloadAfterRefresh()
    const now = library.lib.feeds.find((f) => f.id === feed.id)!
    expect(now.title).toBe('Renamed by the reader')
    expect(now.status).toBe('error')
    expect(now.lastError).toBe('timeout')
    expect(now.lastCheckedAt).toBeTruthy()
  })

  it('keeps a failure found mid-run when the reader renames that feed before the run ends', async () => {
    const library = useLibraryStore()
    const feed = library.lib.feeds.find((f) => f.status === 'ok')!
    await backend.applyFeedCheck({
      feedId: feed.id,
      ok: false,
      url: feed.url,
      error: { code: 'http', status: 500 }
    })
    library.updateFeed(feed.id, { title: 'Renamed mid-run' })
    await library.reloadAfterRefresh()
    const expected = { title: 'Renamed mid-run', status: 'error', lastError: 'http:500' }
    expect(library.lib.feeds.find((f) => f.id === feed.id)).toMatchObject(expected)
    expect((await backend.loadMeta()).feeds.find((f) => f.id === feed.id)).toMatchObject(expected)
  })

  it('does not bring back a feed the reader deleted meanwhile', async () => {
    const library = useLibraryStore()
    const feed = library.lib.feeds[0]
    library.deleteSelected([feed.id])
    await library.settled()
    await library.reloadAfterRefresh()
    expect(library.lib.feeds.some((f) => f.id === feed.id)).toBe(false)
  })
})

describe('reloadAccount', () => {
  const remoteFeed = (over: Record<string, unknown> = {}) => ({
    id: 'miniflux-1:f:1',
    accountId: 'miniflux-1',
    title: 'Synced feed',
    url: 'https://example.com/feed',
    siteUrl: 'https://example.com',
    folderId: null,
    color: '#7a7a7a',
    kind: 'article' as const,
    status: 'ok' as const,
    ...over
  })

  it('replaces that account’s folders and feeds and leaves the rest, sending no change back', async () => {
    const library = useLibraryStore()
    const local = library.lib.feeds.filter((f) => !f.accountId).length
    const stale = remoteFeed({ id: 'miniflux-1:f:old', title: 'Gone' })
    library.lib = { ...library.lib, feeds: [...library.lib.feeds, stale] }
    const fresh = remoteFeed()
    vi.spyOn(backend, 'loadMeta').mockResolvedValue({
      folders: library.lib.folders,
      feeds: [...library.lib.feeds.filter((f) => !f.accountId), fresh]
    } as never)
    const apply = vi.spyOn(backend, 'applyMetaChange')
    const version = library.articlesVersion
    await library.reloadAccount('miniflux-1')
    const remote = library.lib.feeds.filter((f) => f.accountId === 'miniflux-1')
    expect(remote.map((f) => f.id)).toEqual([fresh.id])
    expect(library.lib.feeds.filter((f) => !f.accountId)).toHaveLength(local)
    expect(library.articlesVersion).toBe(version + 1)
    expect(apply).not.toHaveBeenCalled()
  })

  it('forgets that account’s remembered flags, and only its own', async () => {
    const library = useLibraryStore()
    library.noteFlags([
      { id: 'miniflux-1:a', read: true, favourite: false },
      { id: 'local-article', read: true, favourite: false }
    ] as never)
    await library.reloadAccount('miniflux-1')
    expect(library.stateFor('miniflux-1:a').read).toBe(false)
    expect(library.stateFor('local-article').read).toBe(true)
  })

  it('keeps the flags while a write is still being saved', async () => {
    const library = useLibraryStore()
    library.noteFlags([{ id: 'miniflux-1:a', read: true, favourite: false }] as never)
    let release: () => void = () => {}
    vi.spyOn(backend, 'setRead')
      .mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
      .mockResolvedValue(undefined)
    library.setRead('other', true)
    await flushPromises()
    const done = library.reloadAccount('miniflux-1')
    // A write made after the reload was asked for is still queued when the reload finishes.
    library.setRead('other2', true)
    release()
    await done
    expect(library.stateFor('miniflux-1:a').read).toBe(true)
  })
})

describe('reloading an account several times at once', () => {
  it('reads once for calls that wait together, and again after a later write', async () => {
    const library = useLibraryStore()
    await library.settled()
    const load = vi.spyOn(backend, 'loadMeta')
    const version = library.articlesVersion
    await Promise.all([library.reloadAccount('miniflux-1'), library.reloadAccount('miniflux-1')])
    expect(load).toHaveBeenCalledTimes(1)
    expect(library.articlesVersion).toBe(version + 1)

    const early = library.reloadAccount('miniflux-1')
    library.setRead('other', true)
    await Promise.all([early, library.reloadAccount('miniflux-1')])
    expect(load).toHaveBeenCalledTimes(3)
    await library.reloadAccount('miniflux-1')
    expect(load).toHaveBeenCalledTimes(4)
  })
})

describe('managing Local', () => {
  it('saves all of a selection’s changes in one go, and reloads lists only for a deleted feed', async () => {
    const library = useLibraryStore()
    await library.settled()
    const apply = vi.spyOn(backend, 'applyMetaChange')
    const [a, b] = library.view.feeds
    const version = library.articlesVersion
    const folder = { name: 'Together' }
    expect(
      library.manage([
        { kind: 'edit-feed', feedId: a.id, folder },
        { kind: 'edit-feed', feedId: b.id, folder }
      ])
    ).toEqual({ kind: 'made', results: [{ state: 'done' }, { state: 'done' }] })
    const together = library.folders.find((f) => f.name === 'Together')!
    expect(
      library
        .feedsIn(together.id)
        .map((f) => f.id)
        .sort()
    ).toEqual([a.id, b.id].sort())
    await library.settled()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(library.articlesVersion).toBe(version)

    library.manage([{ kind: 'unsubscribe', feedId: a.id }])
    await library.settled()
    expect(library.view.feeds.some((f) => f.id === a.id)).toBe(false)
    expect(library.articlesVersion).toBe(version + 1)
  })

  it('saves nothing when a name can’t be used', () => {
    const library = useLibraryStore()
    const before = library.lib
    const reply = library.manage([{ kind: 'new-folder', name: '' }])
    expect(reply).toEqual({ kind: 'failed', why: 'name-empty' })
    expect(library.lib).toBe(before)
  })
})

describe('setReadMany', () => {
  it('is exported and sets many flags at once', async () => {
    const library = useLibraryStore()
    const a = await newestUnread()
    library.setReadMany([a, 'other'], true)
    expect(library.stateFor(a).read).toBe(true)
    expect(library.stateFor('other').read).toBe(true)
    library.setReadMany([a], false)
    expect(library.stateFor(a).read).toBe(false)
  })
})
