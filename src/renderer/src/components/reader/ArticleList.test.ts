import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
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
import en from '@shared/i18n/catalogs/en.json'
import { useRulesStore } from '@/stores/rules'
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

const EN = en.list.hidden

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
      pending: 0,
      waitingEdits: 0,
      refusedEdits: 0,
      canManage: true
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
    // A shown pane has a height; a hidden one (0) loads nothing.
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400)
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
    // Fake timers, so the search's delayed reload can't fire during the next test: a store action
    // run then would make this test's Pinia the active one again.
    vi.useFakeTimers()
    try {
      const w = mountList()
      await flushPromises()
      useUiStore().query = 'raven'
      await flushPromises()
      // WCAG 2.5.8 (AA): a pointer target is 24 CSS px or more on each side.
      const classes = w.get('button[aria-label="Clear search"]').classes()
      expect(classes).toContain('size-6')
      expect(classes).not.toContain('size-5')
    } finally {
      vi.useRealTimers()
    }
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
    const library = useLibraryStore()
    const w = mountList()
    await flushPromises()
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
        hasKey: {
          anthropic: false,
          gemini: false,
          openai: true,
          openrouter: false,
          ollama: false,
          'ollama-cloud': false
        },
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
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      }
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

describe('ArticleList on what a rule hides', () => {
  const openHidden = async (name = '') => {
    const rules = useRulesStore()
    await rules.save({
      id: 'r',
      name,
      enabled: true,
      match: 'all',
      action: 'hide',
      conditions: [{ field: 'title', test: 'word', value: 'grid' }],
      feedIds: null,
      createdAt: '2026-12-01T00:00:00.000Z'
    })
    useUiStore().showHidden('r')
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    return w
  }

  it('says which rule, lists the articles, and goes back to Rules', async () => {
    const w = await openHidden()
    expect(w.get('h1, h2').text()).toBe('Hidden when the title has “grid”')
    expect(w.findAll('[data-article-id]')).toHaveLength(1)
    expect(w.find('[role="group"][aria-label="Show"]').exists()).toBe(false)
    expect(w.find('[aria-label="Mark all as read"]').exists()).toBe(false)
    await w.get('[data-action="back-to-rules"]').trigger('click')
    expect(useUiStore().view).toBe('settings')
    expect(useUiStore().settingsSection).toBe('rules')
  })

  it('names a named rule, and says when it hides nothing any more', async () => {
    const w = await openHidden('No grids')
    expect(w.text()).toContain('Hidden by No grids')
    useLibraryStore().toggleFavourite(w.get('[data-article-id]').attributes('data-article-id')!)
    await vi.waitFor(() => expect(w.text()).toContain(EN.noneBody))
  })

  it('says when what it hides is in another account', async () => {
    const w = await openHidden()
    useUiStore().switchAccount('miniflux-x')
    await vi.waitFor(() => expect(w.text()).toContain(EN.otherTitle))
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

describe('ArticleList header filter', () => {
  it('switches between Unread and All with the segmented control', async () => {
    const settings = useSettingsStore()
    settings.state.unreadOnly = true
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    const filter = (text: string) =>
      w
        .get('[role="group"][aria-label="Show"]')
        .findAll('button')
        .find((b) => b.text() === text)!
    await filter('All').trigger('click')
    expect(settings.state.unreadOnly).toBe(false)
    expect(filter('All').attributes('aria-pressed')).toBe('true')
    await filter('Unread').trigger('click')
    expect(settings.state.unreadOnly).toBe(true)
    expect(filter('Unread').attributes('aria-pressed')).toBe('true')
  })
})

describe('ArticleList while Focus hides it', () => {
  const mountList = () => mount(ArticleList, { global: { stubs: { teleport: true } } })

  // jsdom does no layout, so the scroller's measurements are stubbed on the element itself.
  function stubScroller(el: HTMLElement, box: { clientHeight: number; scrollHeight: number }) {
    const state = { ...box, scrollTop: 0 }
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => state.clientHeight })
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => state.scrollHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => state.scrollTop,
      set: (v: number) => {
        state.scrollTop = v
      }
    })
    return state
  }

  async function setUp() {
    // Stores are taken before the first await, while this test's Pinia is the active one.
    const list = useArticleListStore()
    const ui = useUiStore()
    list.pageSize = 3
    const loadMore = vi.spyOn(list, 'loadMore').mockResolvedValue()
    await list.reload()
    expect(list.next).not.toBeNull()
    const w = mountList()
    await flushPromises()
    const scroller = w.get<HTMLElement>('div.overflow-y-auto.border-t').element
    ui.selectedId = list.items[0].id
    return { w, list, loadMore, scroller, ui }
  }

  it('doesn’t load page after page while the hidden list measures 0', async () => {
    const { list, loadMore, scroller, ui } = await setUp()
    stubScroller(scroller, { clientHeight: 0, scrollHeight: 0 })
    ui.focus = true
    await flushPromises()
    loadMore.mockClear()
    // A background refresh or sync grows the list while it is hidden.
    list.items = [...list.items, { ...list.items[0], id: 'grown-while-hidden' }]
    await flushPromises()
    expect(loadMore).not.toHaveBeenCalled()
  })

  it('catches up once when Focus turns off and the bottom is near', async () => {
    const { list, loadMore, scroller, ui } = await setUp()
    const box = stubScroller(scroller, { clientHeight: 0, scrollHeight: 0 })
    ui.focus = true
    await flushPromises()
    list.items = [...list.items, { ...list.items[0], id: 'grown-while-hidden' }]
    await flushPromises()
    loadMore.mockClear()
    box.clientHeight = 800
    box.scrollHeight = 1000
    ui.focus = false
    await flushPromises()
    expect(loadMore).toHaveBeenCalledTimes(1)
  })

  it('puts the list back at the same scroll position after a Focus round trip', async () => {
    const { scroller, ui } = await setUp()
    const box = stubScroller(scroller, { clientHeight: 800, scrollHeight: 20_000 })
    box.scrollTop = 1200
    ui.focus = true
    await flushPromises()
    // Chromium resets the scroll position of a `display: none` element.
    box.scrollTop = 0
    ui.focus = false
    await flushPromises()
    expect(box.scrollTop).toBe(1200)
  })

  it('records the scroll position before a parent’s render hides it', async () => {
    // AppShell's render job runs before this component's `pre` watchers (lower uid), so a hide
    // bound in a parent's template is already applied by then. Only a sync capture sees the
    // position the reader left.
    const list = useArticleListStore()
    const ui = useUiStore()
    list.pageSize = 3
    vi.spyOn(list, 'loadMore').mockResolvedValue()
    await list.reload()
    const Host = defineComponent({
      setup: () => () =>
        h('div', { style: { display: ui.focus ? 'none' : undefined } }, [h(ArticleList)])
    })
    const w = mount(Host, { global: { stubs: { teleport: true } } })
    await flushPromises()
    const scroller = w.get<HTMLElement>('div.overflow-y-auto.border-t').element
    ui.selectedId = list.items[0].id
    // Chromium reads 0 from a scroller under a `display: none` ancestor.
    const hidden = (): boolean => {
      for (let el: HTMLElement | null = scroller; el; el = el.parentElement)
        if (el.style.display === 'none') return true
      return false
    }
    let top = 1200
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      get: () => (hidden() ? 0 : 800)
    })
    Object.defineProperty(scroller, 'scrollHeight', {
      configurable: true,
      get: () => (hidden() ? 0 : 20_000)
    })
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => (hidden() ? 0 : top),
      set: (v: number) => {
        top = v
      }
    })
    ui.focus = true
    await flushPromises()
    expect(hidden()).toBe(true)
    // …and loses the position it had once shown again.
    top = 0
    ui.focus = false
    await flushPromises()
    expect(hidden()).toBe(false)
    expect(top).toBe(1200)
  })

  it('stays at the top of a new source that ended Focus', async () => {
    const { scroller, ui } = await setUp()
    const box = stubScroller(scroller, { clientHeight: 800, scrollHeight: 20_000 })
    box.scrollTop = 1200
    ui.focus = true
    await flushPromises()
    box.scrollTop = 0
    ui.selectSource({ kind: 'favourites' })
    await flushPromises()
    expect(ui.focus).toBe(false)
    expect(box.scrollTop).toBe(0)
  })
})
