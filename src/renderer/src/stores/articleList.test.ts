import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryBackend } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useArticleListStore } from './articleList'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

let backend: LibraryBackend

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  backend = await sampleLibraryBackend()
  // The list store exists before the library is ready, as it does in the app.
  useArticleListStore()
  await useLibraryStore().init(backend)
})

afterEach(() => vi.useRealTimers())

const ids = (list: { items: { id: string }[] }): string[] => list.items.map((a) => a.id)

describe('the article list', () => {
  it('loads the newest articles once the library is ready', async () => {
    const list = useArticleListStore()
    await list.whenIdle()
    expect(list.loaded).toBe(true)
    expect(list.items.length).toBeGreaterThan(5)
    const dates = list.items.map((a) => a.publishedAt)
    expect(dates).toEqual([...dates].sort().reverse())
  })

  it('pages in more on request, with no repeats, until the end', async () => {
    const list = useArticleListStore()
    list.pageSize = 7
    await list.reload()
    expect(list.items).toHaveLength(7)
    expect(list.next).not.toBeNull()
    let guard = 0
    while (list.next && guard++ < 50) {
      await list.loadMore()
    }
    expect(new Set(ids(list)).size).toBe(list.items.length)
    const all = await backend.page({
      account: 'local',
      source: { kind: 'all' },
      unreadOnly: false,
      limit: 200
    })
    expect(ids(list)).toEqual(all.items.map((a) => a.id))
    expect(list.next).toBeNull()
  })

  it('does nothing when asked for more with nothing left or a load under way', async () => {
    const list = useArticleListStore()
    await list.whenIdle()
    while (list.next) await list.loadMore()
    const before = list.items.length
    await list.loadMore()
    expect(list.items).toHaveLength(before)
  })

  it('starts over when the source changes', async () => {
    const list = useArticleListStore()
    const ui = useUiStore()
    const library = useLibraryStore()
    await list.whenIdle()
    const feed = library.lib.feeds.find((f) => f.status === 'ok')!
    ui.selectSource({ kind: 'feed', id: feed.id })
    await list.whenIdle()
    expect(list.items.length).toBeGreaterThan(0)
    expect(list.items.every((a) => a.feedId === feed.id)).toBe(true)
  })

  it('shows only the answer to the latest request when sources change quickly', async () => {
    const list = useArticleListStore()
    const ui = useUiStore()
    const library = useLibraryStore()
    const [a, b] = library.lib.feeds.filter((f) => f.status === 'ok')
    ui.selectSource({ kind: 'feed', id: a.id })
    ui.selectSource({ kind: 'feed', id: b.id })
    await list.whenIdle()
    expect(list.items.length).toBeGreaterThan(0)
    expect(list.items.every((a2) => a2.feedId === b.id)).toBe(true)
  })

  it('searches after a short pause and clears at once', async () => {
    vi.useFakeTimers()
    const list = useArticleListStore()
    const ui = useUiStore()
    await list.whenIdle()
    const everything = list.items.length
    const word = list.items[0].title.split(/\s+/)[0].slice(0, 4)
    ui.query = word
    await vi.advanceTimersByTimeAsync(200)
    await list.whenIdle()
    expect(list.items.length).toBeGreaterThan(0)
    expect(list.items.length).toBeLessThanOrEqual(everything)
    ui.query = ''
    await vi.advanceTimersByTimeAsync(0)
    await list.whenIdle()
    expect(list.items).toHaveLength(everything)
  })

  it('reloads for unread-only and for another account', async () => {
    const list = useArticleListStore()
    const settings = useSettingsStore()
    await list.whenIdle()
    const everything = list.items.length
    settings.state.unreadOnly = true
    await list.whenIdle()
    expect(list.items.length).toBeLessThan(everything)
    settings.state.account = 'nobody'
    await list.whenIdle()
    expect(list.items).toEqual([])
  })

  it('tells the library each row’s flags', async () => {
    const list = useArticleListStore()
    const library = useLibraryStore()
    await list.whenIdle()
    const read = list.items.find((a) => a.read)
    const unread = list.items.find((a) => !a.read)
    expect(library.stateFor(read!.id).read).toBe(true)
    expect(library.stateFor(unread!.id).read).toBe(false)
  })
})

describe('what is visible while reading', () => {
  it('hides an article read in unread-only, except the open one', async () => {
    const list = useArticleListStore()
    const library = useLibraryStore()
    const settings = useSettingsStore()
    const ui = useUiStore()
    settings.state.unreadOnly = true
    await list.whenIdle()
    const [first, second] = list.visible
    library.setRead(first.id, true)
    library.setRead(second.id, true)
    ui.selectedId = second.id
    expect(list.visible.map((a) => a.id)).not.toContain(first.id)
    expect(list.visible.map((a) => a.id)).toContain(second.id)
    await library.settled()
  })

  it('drops an article from Favourites the moment it is unstarred', async () => {
    const list = useArticleListStore()
    const library = useLibraryStore()
    const ui = useUiStore()
    ui.selectSource({ kind: 'favourites' })
    await list.whenIdle()
    expect(list.visible.length).toBeGreaterThan(0)
    const before = list.visible.length
    library.toggleFavourite(list.visible[0].id)
    expect(list.visible).toHaveLength(before - 1)
    await library.settled()
  })
})

describe('when articles arrive or go', () => {
  it('refreshes without losing the pages already scrolled to', async () => {
    const list = useArticleListStore()
    const library = useLibraryStore()
    list.pageSize = 5
    await list.reload()
    await list.loadMore()
    const had = list.items.length
    expect(had).toBe(10)
    const feed = library.lib.feeds.find((f) => f.status === 'ok')!
    await library.recordCheck({
      feedId: feed.id,
      ok: true,
      url: feed.url,
      feed: {
        siteUrl: feed.siteUrl,
        kind: 'article',
        items: [
          {
            guid: 'brand-new',
            title: 'Brand new',
            url: 'https://x.example/n',
            publishedAt: new Date(Date.now() + 60_000).toISOString(),
            summary: '',
            contentHtml: '<p>x</p>'
          }
        ]
      }
    })
    await list.whenIdle()
    expect(list.items[0].title).toBe('Brand new')
    expect(list.items.length).toBeGreaterThanOrEqual(had)
  })

  it('keeps the row objects of unchanged articles, so only changed rows render again', async () => {
    const list = useArticleListStore()
    list.pageSize = 5
    await list.reload()
    await list.loadMore()
    const before = [...list.items]
    expect(before.length).toBeGreaterThan(5)

    await list.refresh()
    expect(list.items.every((a, i) => a === before[i])).toBe(true)

    // One article changes under the list: only its row gets a new object.
    const target = before[2]
    await backend.setRead([target.id], !target.read)
    await list.refresh()
    expect(ids(list)).toEqual(before.map((a) => a.id))
    list.items.forEach((a, i) => {
      if (i === 2) {
        expect(a).not.toBe(before[i])
        expect(a.read).toBe(!target.read)
      } else expect(a).toBe(before[i])
    })
  })

  it('forgets the articles of a feed that is deleted', async () => {
    const list = useArticleListStore()
    const library = useLibraryStore()
    await list.whenIdle()
    const feedId = list.items[0].feedId
    library.deleteSelected([feedId])
    await library.settled()
    await list.whenIdle()
    expect(list.items.some((a) => a.feedId === feedId)).toBe(false)
  })
})
