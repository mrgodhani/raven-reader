import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useArticleListStore } from '@/stores/articleList'
import { useLibraryStore } from '@/stores/library'
import { useUiStore } from '@/stores/ui'
import { useSettingsStore } from '@/stores/settings'
import ArticleList from './ArticleList.vue'

beforeEach(async () => {
  // jsdom has no scrolling; the list scrolls to the top when its source changes.
  Element.prototype.scrollTo = (): void => {}
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

describe('ArticleList across accounts', () => {
  it('lists only the open account’s articles', async () => {
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    expect(w.findAll('[data-article-id]').length).toBeGreaterThan(0)
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'feedbin-1',
      service: 'feedbin',
      serverUrl: 'https://api.feedbin.com',
      username: 'me@example.com',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    settings.state.account = 'feedbin-1'
    await flushPromises()
    expect(w.findAll('[data-article-id]')).toHaveLength(0)
    expect(w.text()).toContain('Feedbin isn’t connected yet')
    expect(w.text()).toContain('feedbin.com')
    await w.get('[data-action="open-local"]').trigger('click')
    expect(settings.state.account).toBe('local')
  })
})

describe('ArticleList paging and states', () => {
  const mountList = () => mount(ArticleList, { global: { stubs: { teleport: true } } })

  it('shows nothing, not “Nothing here yet”, until the first page has arrived', async () => {
    const w = mountList()
    expect(w.text()).not.toContain('Nothing here yet')
    await flushPromises()
    expect(w.findAll('[data-article-id]').length).toBeGreaterThan(0)
    // With articles on screen there is no empty state beneath them, even at the end of the list.
    expect(w.text()).not.toContain('Nothing here yet')
  })

  it('keeps loading pages until the pane is full, then stops at the end', async () => {
    useArticleListStore().pageSize = 5
    const w = mountList()
    await vi.waitFor(() => expect(useArticleListStore().next).toBeNull())
    await flushPromises()
    const rows = w.findAll('[data-article-id]').length
    expect(rows).toBeGreaterThan(5)
    expect(useArticleListStore().next).toBeNull()
    expect(
      new Set(w.findAll('[data-article-id]').map((r) => r.attributes('data-article-id'))).size
    ).toBe(rows)
  })

  it('says so when a search matches nothing, and recovers when cleared', async () => {
    vi.useFakeTimers()
    const w = mountList()
    await flushPromises()
    useUiStore().query = 'zzzzzqqqq'
    await vi.advanceTimersByTimeAsync(200)
    await flushPromises()
    expect(w.text()).toContain('No articles match')
    await w.get('button[aria-label="Clear search"]').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-article-id]').length).toBeGreaterThan(0)
    vi.useRealTimers()
  })

  it('keeps each row’s time current while the list stays open', async () => {
    vi.useFakeTimers()
    try {
      const w = mountList()
      await flushPromises()
      const newest = (): string => w.get('[data-article-id] time').text()
      const before = newest()
      await vi.advanceTimersByTimeAsync(2 * 3_600_000)
      expect(newest()).not.toBe(before)
      expect(newest()).toMatch(/^\d+h ago$/)
    } finally {
      vi.useRealTimers()
    }
  })

  it('marks everything read from the toolbar button', async () => {
    const w = mountList()
    await flushPromises()
    const library = useLibraryStore()
    expect(library.unreadCount({ kind: 'all' })).toBeGreaterThan(0)
    await w.get('button[aria-label="Mark all as read"]').trigger('click')
    await flushPromises()
    await library.settled()
    expect(library.unreadCount({ kind: 'all' })).toBe(0)
  })

  it('doesn’t call the list caught up while unread articles are still to load', async () => {
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
    const settings = useSettingsStore()
    const library = useLibraryStore()
    const list = useArticleListStore()
    settings.state.unreadOnly = true
    list.pageSize = 3
    // Hold back further pages, to look at the moment between "all shown rows are read" and
    // "the next page has arrived".
    vi.spyOn(list, 'loadMore').mockResolvedValue()
    await list.reload()
    const w = mountList()
    await flushPromises()
    for (const a of list.items) library.setRead(a.id, true)
    await nextTick()
    expect(list.visible).toHaveLength(0)
    expect(list.next).not.toBeNull()
    expect(w.text()).not.toMatch(/all caught up|Nothing here yet/)
  })
})
