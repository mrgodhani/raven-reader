import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import type { AiStatus } from '@shared/ai/types'
import type { RavenApi } from '@shared/types'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useAiStore } from '@/stores/ai'
import { useArticleListStore } from '@/stores/articleList'
import { useLibraryStore } from '@/stores/library'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useSettingsStore } from '@/stores/settings'
import ArticleList from './ArticleList.vue'

// These tests include a service with no adapter; Miniflux stands in as one.
vi.mock('@shared/sync/services', async (importOriginal) =>
  (await import('@/test/withoutAdapter')).withoutAdapter(await importOriginal(), 'miniflux')
)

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
    expect(w.text()).toContain('Feedbin hasn’t synced yet')
    expect(w.text()).toContain('feedbin.com')
    await w.get('[data-action="open-local"]').trigger('click')
    expect(settings.state.account).toBe('local')
  })

  it('uses the normal empty state once the account has synced', async () => {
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
    useSyncStore().statuses['feedbin-1'] = {
      accountId: 'feedbin-1',
      phase: 'synced',
      lastSyncAt: '2026-12-01T10:00:00Z',
      error: null,
      pending: 0
    }
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    expect(w.text()).not.toContain('hasn’t synced yet')
    expect(w.text()).not.toContain('isn’t connected yet')
    expect(w.text()).toContain('Nothing here yet')
  })

  it('keeps the not-connected copy for a service without an adapter', async () => {
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'mf-1',
      service: 'miniflux',
      serverUrl: 'https://rss.example.net',
      username: 'me',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    settings.state.account = 'mf-1'
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    expect(w.text()).toContain('Miniflux isn’t connected yet')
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

  it('gives the clear-search button a target of at least 24px', async () => {
    const w = mountList()
    await flushPromises()
    useUiStore().query = 'raven'
    await flushPromises()
    // WCAG 2.5.8 (AA): a pointer target is 24 CSS px or more on each side.
    const classes = w.get('button[aria-label="Clear search"]').classes()
    expect(classes).toContain('size-6')
    expect(classes).not.toContain('size-5')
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

describe('ArticleList Catch up button', () => {
  const mountList = () => mount(ArticleList, { global: { stubs: { teleport: true } } })
  const sel = 'button[aria-label^="Catch up on"]'

  async function turnAiOn(status: Partial<AiStatus> = {}): Promise<void> {
    const settings = useSettingsStore()
    settings.state.ai.enabled = true
    settings.state.ai.provider = 'openai'
    settings.state.ai.models.openai = 'gpt-x'
    const bridge = {
      status: vi.fn(async () => ({
        enabled: true,
        provider: 'openai',
        model: 'gpt-x',
        hasKey: { anthropic: false, gemini: false, openai: true, openrouter: false },
        keychain: 'ok',
        ...status
      })),
      setPrefs: vi.fn(async () => undefined),
      listModels: vi.fn(async () => ({
        ok: true,
        models: [{ id: 'gpt-x', name: 'gpt-x' }]
      })),
      onJob: vi.fn(() => () => undefined)
    } as unknown as RavenApi['ai']
    setBridge({ ai: bridge })
    await useAiStore().init()
    await flushPromises()
  }

  it('is absent while AI is off', async () => {
    const w = mountList()
    await flushPromises()
    expect(useLibraryStore().unreadCount(useUiStore().source)).toBeGreaterThan(0)
    expect(w.find(sel).exists()).toBe(false)
  })

  it('is absent when AI is on but not ready (no key)', async () => {
    await turnAiOn({
      hasKey: { anthropic: false, gemini: false, openai: false, openrouter: false }
    })
    const w = mountList()
    await flushPromises()
    expect(useAiStore().ready).toBe(false)
    expect(w.find(sel).exists()).toBe(false)
  })

  it('is absent when nothing is unread', async () => {
    await turnAiOn()
    const library = useLibraryStore()
    await library.markAllRead(useUiStore().source)
    const w = mountList()
    await flushPromises()
    expect(useAiStore().ready).toBe(true)
    expect(w.find(sel).exists()).toBe(false)
  })

  it('is absent in an empty sync account', async () => {
    await turnAiOn()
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
    const w = mountList()
    await flushPromises()
    expect(w.find(sel).exists()).toBe(false)
  })

  it('is present when ready with unread, named by the count, and opens the digest', async () => {
    await turnAiOn()
    const ui = useUiStore()
    const show = vi.spyOn(useAiDigestStore(), 'show')
    const w = mountList()
    await flushPromises()
    const n = useLibraryStore().unreadCount(ui.source)
    const button = w.get(sel)
    expect(button.attributes('aria-label')).toBe(`Catch up on ${n} unread`)
    // It sits immediately before Mark all as read.
    const buttons = w.findAll('header button')
    const i = buttons.findIndex((b) => b.attributes('aria-label') === 'Mark all as read')
    expect(buttons[i - 1]!.attributes('aria-label')).toBe(`Catch up on ${n} unread`)
    await button.trigger('click')
    expect(show).toHaveBeenCalledWith(ui.source)
    expect(ui.catchUp).toEqual(ui.source)
    expect(ui.catchUpKey).toBe(useAiDigestStore().keyFor(ui.source))
  })

  it('opens a row through ui.openArticle: selected, read, briefing cleared', async () => {
    const ui = useUiStore()
    ui.openCatchUp(ui.source, useAiDigestStore().keyFor(ui.source))
    ui.returnToCatchUp = true
    const w = mountList()
    await flushPromises()
    const row = w.get('[data-article-id]')
    const id = row.attributes('data-article-id')!
    await row.trigger('click')
    expect(ui.selectedId).toBe(id)
    expect(useLibraryStore().stateFor(id).read).toBe(true)
    expect(ui.catchUp).toBeNull()
    expect(ui.returnToCatchUp).toBe(false)
  })
})

describe('ArticleList row menu', () => {
  const menuItem = (text: string): HTMLElement | undefined =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes(text)
    )

  it('acts on the row that was right-clicked, then on the next one', async () => {
    useSettingsStore().state.unreadOnly = false
    const w = mount(ArticleList, { attachTo: document.body })
    await flushPromises()
    const library = useLibraryStore()
    const rows = w.findAll('[data-article-id]')
    const [first, second] = rows.map((r) => r.attributes('data-article-id')!)
    library.setRead(first, false)
    library.setRead(second, false)

    await rows[0].trigger('contextmenu', { clientX: 10, clientY: 10 })
    await vi.waitFor(() => expect(menuItem('Mark as read')).toBeDefined())
    menuItem('Mark as read')!.click()
    await flushPromises()
    expect(library.stateFor(first).read).toBe(true)
    expect(library.stateFor(second).read).toBe(false)

    await rows[1].trigger('contextmenu', { clientX: 10, clientY: 40 })
    await vi.waitFor(() => expect(menuItem('Mark as read')).toBeDefined())
    menuItem('Mark as read')!.click()
    await flushPromises()
    expect(library.stateFor(second).read).toBe(true)
    w.unmount()
  })

  it('offers “Mark as unread” and the favourite toggle for the row’s own state', async () => {
    useSettingsStore().state.unreadOnly = false
    const w = mount(ArticleList, { attachTo: document.body })
    await flushPromises()
    const library = useLibraryStore()
    const rows = w.findAll('[data-article-id]')
    const id = rows[0].attributes('data-article-id')!
    library.setRead(id, true)
    await flushPromises()

    await rows[0].trigger('contextmenu', { clientX: 10, clientY: 10 })
    await vi.waitFor(() => expect(menuItem('Mark as unread')).toBeDefined())
    expect(menuItem('Add to favourites')).toBeDefined()
    w.unmount()
  })

  it('uses one menu for the whole list, not one per row', async () => {
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    expect(w.findAll('[data-article-id]').length).toBeGreaterThan(5)
    expect(w.findAll('[data-slot="context-menu-trigger"]')).toHaveLength(1)
  })
})
