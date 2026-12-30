import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import type { DigestRecord } from '@shared/ai/digest'
import type { RavenApi, SourceView } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { localDayRange } from '@/lib/time'
import { useAiStore } from '@/stores/ai'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { useNarrationStore } from '@/stores/narration'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ReaderPane from './ReaderPane.vue'

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

describe('ReaderPane with nothing selected', () => {
  it('counts unread across the open account', () => {
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    expect(w.text()).toMatch(/\d+ unread across your library/)
  })

  it('never calls an account that hasn’t synced “caught up”', () => {
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'miniflux-1',
      service: 'miniflux',
      serverUrl: 'https://reader.example.com',
      username: '',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    settings.state.account = 'miniflux-1'
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    expect(w.text()).not.toMatch(/caught up/i)
    expect(w.text()).toContain('Nothing to read in Miniflux yet')
  })
})

describe('ReaderPane when an article can’t be loaded', () => {
  it('stops showing the previous article instead of leaving it beside the new selection', async () => {
    // jsdom has no Element.scrollTo.
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
    const library = useLibraryStore()
    const ui = useUiStore()
    const first = (
      await library.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 2 })
    ).items
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = first[0].id
    await flushPromises()
    expect(w.text()).toContain(first[0].title)

    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(library, 'getArticle').mockRejectedValueOnce(new Error('IPC failed'))
    ui.selectedId = first[1].id
    await flushPromises()
    expect(w.text()).not.toContain(first[0].title)
  })
})

describe('ReaderPane leaves Focus when the article can’t be shown', () => {
  beforeEach(() => {
    // jsdom has no Element.scrollTo.
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
  })

  async function firstTwo() {
    const library = useLibraryStore()
    return (
      await library.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 2 })
    ).items
  }

  it('turns Focus off when the article fails to load', async () => {
    const library = useLibraryStore()
    const ui = useUiStore()
    const [a] = await firstTwo()
    vi.spyOn(library, 'getArticle').mockResolvedValueOnce(null)
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = a.id
    ui.toggleFocus()
    expect(ui.focus).toBe(true)
    await flushPromises()
    expect(ui.focus).toBe(false)
    w.unmount()
  })

  it('turns Focus off when loading the article throws', async () => {
    const library = useLibraryStore()
    const ui = useUiStore()
    const [a, b] = await firstTwo()
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = a.id
    await flushPromises()
    ui.toggleFocus()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(library, 'getArticle').mockRejectedValueOnce(new Error('IPC failed'))
    ui.selectedId = b.id
    await flushPromises()
    expect(ui.focus).toBe(false)
    w.unmount()
  })

  it('turns Focus off when the article’s feed is removed from the library', async () => {
    const library = useLibraryStore()
    const ui = useUiStore()
    const [a] = await firstTwo()
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = a.id
    await flushPromises()
    ui.toggleFocus()
    await flushPromises()
    expect(ui.focus).toBe(true)
    library.deleteSelected([a.feedId])
    await flushPromises()
    expect(ui.selectedId).toBe(a.id)
    expect(ui.focus).toBe(false)
    w.unmount()
  })

  it('keeps Focus on while the article is still loading', async () => {
    const library = useLibraryStore()
    const ui = useUiStore()
    const [a] = await firstTwo()
    vi.spyOn(library, 'getArticle').mockReturnValueOnce(new Promise(() => undefined))
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = a.id
    ui.toggleFocus()
    await flushPromises()
    expect(ui.focus).toBe(true)
    w.unmount()
  })

  it('keeps Focus on when moving from one article to another', async () => {
    const ui = useUiStore()
    const [a, b] = await firstTwo()
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = a.id
    await flushPromises()
    ui.toggleFocus()
    ui.openArticle(b.id)
    expect(ui.focus).toBe(true)
    await flushPromises()
    expect(ui.focus).toBe(true)
    expect(w.get('article h1').text()).toBe(b.title)
    w.unmount()
  })
})

// ---- Keeping the reader's place ----

describe('ReaderPane keeps the reader’s place when the width or Focus changes', () => {
  // jsdom has no layout, so the boxes are stubbed. A box's top is its position in the content
  // (`y`) minus the live scrollTop, below the scroller's top edge at 52px. The layout is wide
  // when the article has no max-width (Fluid) or the host marks Focus on, so a box moves only
  // once Vue has patched the DOM, as real layout does.
  const EDGE = 52
  type Box = { y: number; height: number }

  // Ten paragraphs inside the feed's own wrapper `<div>`, inside `.article-body`.
  // Narrow: 200px paragraphs with a 20px gap, p2 spans 510–710. Wide: 120px, p2 spans 340–460.
  function layout(bodyTop: number, pHeight: number, gap: number) {
    const paragraphs: Box[] = []
    for (let i = 0; i < 10; i++)
      paragraphs.push({ y: bodyTop + i * (pHeight + gap), height: pHeight })
    const body = { y: bodyTop, height: paragraphs[9].y + pHeight - bodyTop }
    return { paragraphs, body }
  }
  const LAYOUTS = { narrow: layout(70, 200, 20), wide: layout(60, 120, 20) }
  const html = `<div>${Array.from({ length: 10 }, (_, i) => `<p>Paragraph ${i} of the body.</p>`).join('')}</div>`

  let scrollTop = 0
  let writes = 0
  let rectSpy: ReturnType<typeof vi.spyOn>
  const observers: { callback: ResizeObserverCallback; observer: ResizeObserver }[] = []

  function rect(top: number, height: number): DOMRect {
    return {
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 600,
      width: 600,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect
  }

  function boxOf(el: Element): Box | null {
    const article = el.closest('article') as HTMLElement | null
    const wide = (article && !article.style.maxWidth) || el.closest('[data-focus="on"]')
    const boxes = LAYOUTS[wide ? 'wide' : 'narrow']
    if (el.classList.contains('article-body')) return boxes.body
    // The feed's wrapper has the same box as the body it fills.
    if (el.parentElement?.classList.contains('article-body')) return boxes.body
    if (el.tagName === 'P' && el.parentElement?.parentElement?.classList.contains('article-body'))
      return boxes.paragraphs[Array.from(el.parentElement.children).indexOf(el)]
    return null
  }

  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
    scrollTop = 0
    writes = 0
    observers.length = 0
    // The toolbar and the Listen row watch their own size; the test fires their callbacks.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push({ callback, observer: this as unknown as ResizeObserver })
        }
        observe = vi.fn()
        unobserve = vi.fn()
        disconnect = vi.fn()
      }
    )
    rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      if (!this.isConnected) return rect(0, 0)
      if (this.matches('main > .overflow-y-auto')) return rect(EDGE, 600)
      const box = boxOf(this)
      return box ? rect(EDGE + box.y - scrollTop, box.height) : rect(0, 0)
    })
  })

  afterEach(() => {
    rectSpy.mockRestore()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  // The reader pane under a parent that owns the Focus mark, as AppShell owns the panes.
  const Host = defineComponent({
    setup() {
      const ui = useUiStore()
      return () => h('div', { 'data-focus': ui.focus ? 'on' : 'off' }, [h(ReaderPane)])
    }
  })

  async function open() {
    const library = useLibraryStore()
    const ui = useUiStore()
    const [row] = (
      await library.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 1 })
    ).items
    const found = await library.getArticle(row.id)
    vi.spyOn(library, 'getArticle').mockResolvedValue({ ...found!, contentHtml: html })
    const w = mount(Host, { attachTo: document.body })
    ui.selectedId = row.id
    await flushPromises()
    const scroller = w.get('main > .overflow-y-auto').element as HTMLElement
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (v: number) => {
        writes++
        scrollTop = v
      }
    })
    const paragraphs = Array.from(scroller.querySelectorAll<HTMLElement>('.article-body > div > p'))
    expect(paragraphs).toHaveLength(10)
    return { w, ui, scroller, paragraphs }
  }

  const offsetOf = (el: Element) => el.getBoundingClientRect().top - EDGE

  it('puts the paragraph at the top edge back at the same offset when the width changes', async () => {
    const { w, scroller, paragraphs } = await open()
    const settings = useSettingsStore()
    scrollTop = 500
    // p2 sits 10px below the edge; p1 has scrolled out of view above it.
    expect(offsetOf(paragraphs[2])).toBe(10)

    settings.state.reader.width = 'fluid'
    await flushPromises()
    // Anchoring on `.article-body` or the feed's wrapper would restore by the whole body's ratio
    // (about 332); only the paragraph gives 330.
    expect(scrollTop).toBe(330)
    expect(offsetOf(paragraphs[2])).toBe(10)

    settings.state.reader.width = 'fixed'
    await flushPromises()
    expect(scrollTop).toBe(500)
    expect(offsetOf(paragraphs[2])).toBe(10)
    // Same pane, same scroller: nothing was remounted.
    expect(w.get('main > .overflow-y-auto').element).toBe(scroller)
    w.unmount()
  })

  it('puts the paragraph at the top edge back when Focus turns on and off', async () => {
    const { w, ui, scroller, paragraphs } = await open()
    scrollTop = 500

    ui.toggleFocus()
    expect(ui.focus).toBe(true)
    await flushPromises()
    expect(scrollTop).toBe(330)
    expect(offsetOf(paragraphs[2])).toBe(10)

    ui.toggleFocus()
    expect(ui.focus).toBe(false)
    await flushPromises()
    expect(scrollTop).toBe(500)
    expect(offsetOf(paragraphs[2])).toBe(10)
    expect(w.get('main > .overflow-y-auto').element).toBe(scroller)
    w.unmount()
  })

  it('leaves a reader at the top at the top', async () => {
    const { w, ui } = await open()
    const settings = useSettingsStore()
    settings.state.reader.width = 'fluid'
    await flushPromises()
    ui.toggleFocus()
    await flushPromises()
    expect(scrollTop).toBe(0)
    expect(writes).toBe(0)
    w.unmount()
  })

  it('stays where it put the reader after a tick and the toolbar’s and Listen row’s resize callbacks', async () => {
    const { w } = await open()
    useNarrationStore().open = true
    await flushPromises()
    expect(w.find('[data-narration-player]').exists()).toBe(true)
    expect(observers.length).toBeGreaterThanOrEqual(2)
    const settings = useSettingsStore()
    scrollTop = 500

    settings.state.reader.width = 'fluid'
    await flushPromises()
    expect(scrollTop).toBe(330)
    const after = writes

    await nextTick()
    for (const { callback, observer } of observers) callback([], observer)
    await nextTick()
    await flushPromises()
    expect(scrollTop).toBe(330)
    expect(writes).toBe(after)
    w.unmount()
  })
})

// ---- Catch-up ----

type Bridge = RavenApi['ai']

async function withAi(opts: { ready?: boolean } = {}) {
  const ready = opts.ready ?? true
  const settings = useSettingsStore()
  settings.state.ai = {
    enabled: ready,
    provider: 'openai',
    models: { openai: 'gpt-test' },
    outputLanguage: 'interface',
    ollamaAddress: 'http://127.0.0.1:11434',
    narration: { voice: {}, speed: 1 }
  }
  let next = 0
  const bridge = {
    status: vi.fn(async () => ({
      enabled: ready,
      provider: 'openai' as const,
      model: 'gpt-test',
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: true,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok' as const
    })),
    setPrefs: vi.fn<Bridge['setPrefs']>(async () => undefined),
    saveKey: vi.fn<Bridge['saveKey']>(async () => ({ ok: true, models: [] })),
    removeKey: vi.fn<Bridge['removeKey']>(async () => undefined),
    listModels: vi.fn<Bridge['listModels']>(async () => ({ ok: true, models: [] })),
    test: vi.fn<Bridge['test']>(async () => ({ ok: true, ms: 1 })),
    start: vi.fn<Bridge['start']>(async () => ({ ok: true, jobId: `j${++next}` })),
    cancel: vi.fn<Bridge['cancel']>(async () => undefined),
    digestLatest: vi.fn<Bridge['digestLatest']>(async () => null),
    summaryFor: vi.fn<Bridge['summaryFor']>(async () => null),
    onJob: vi.fn(() => () => undefined)
  } satisfies Bridge
  setBridge({ ai: bridge })
  await useAiStore().init()
  return { bridge, digest: useAiDigestStore(), ui: useUiStore(), library: useLibraryStore() }
}

async function savedBriefing(ctx: Awaited<ReturnType<typeof withAi>>, n = 3): Promise<void> {
  const rows = (
    await ctx.library.page({
      account: 'local',
      source: { kind: 'all' },
      unreadOnly: false,
      limit: n
    })
  ).items
  const record: DigestRecord = {
    items: rows.map((a, i) => ({
      n: i + 1,
      id: a.id,
      feedId: a.feedId,
      title: a.title,
      publishedAt: a.publishedAt,
      read: false,
      favourite: false,
      missing: false
    })),
    sent: n,
    total: n,
    language: 'en',
    provider: 'openai',
    model: 'gpt-test',
    text: '## Topic\n- A point [1]\n',
    newer: 0,
    truncated: false,
    createdAt: new Date().toISOString()
  }
  ctx.bridge.digestLatest.mockResolvedValue(record)
}

const mountPane = () => mount(ReaderPane, { attachTo: document.body })
const catchUpButton = (w: ReturnType<typeof mountPane>) => w.find('[data-catch-up]')

describe('ReaderPane empty state: Catch up', () => {
  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('offers to catch up on all unread articles when All is open', async () => {
    await withAi()
    const count = useLibraryStore().unreadCount({ kind: 'all' })
    const w = mountPane()
    await flushPromises()
    const button = catchUpButton(w)
    expect(button.text()).toBe(`Catch up on all ${count} unread`)
    expect(button.classes()).toEqual(expect.arrayContaining(['border', 'h-8']))
    // Under the existing lines.
    expect(w.text()).toContain('Pick an article to start reading')
    expect(w.text()).toMatch(/\d+ unread across your library/)
    w.unmount()
  })

  it('names any other source and counts only its unread articles', async () => {
    const { ui, library } = await withAi()
    const feed = library.lib.feeds.find((f) => library.unreadCount({ kind: 'feed', id: f.id }) > 1)!
    ui.selectSource({ kind: 'feed', id: feed.id })
    const count = library.unreadCount({ kind: 'feed', id: feed.id })
    const w = mountPane()
    await flushPromises()
    expect(catchUpButton(w).text()).toBe(`Catch up on ${count} unread in ${feed.title}`)
    w.unmount()
  })

  it('is absent while AI isn’t ready', async () => {
    await withAi({ ready: false })
    const w = mountPane()
    await flushPromises()
    expect(catchUpButton(w).exists()).toBe(false)
    w.unmount()
  })

  it('is absent when the open source has nothing unread', async () => {
    const { ui, library } = await withAi()
    const feed = library.lib.feeds[0]
    ui.selectSource({ kind: 'feed', id: feed.id })
    const ids = (
      await library.page({
        account: 'local',
        source: { kind: 'feed', id: feed.id },
        unreadOnly: true,
        limit: 500
      })
    ).items.map((a) => a.id)
    library.setReadMany(ids, true)
    await flushPromises()
    expect(library.unreadCount({ kind: 'feed', id: feed.id })).toBe(0)
    const w = mountPane()
    await flushPromises()
    expect(catchUpButton(w).exists()).toBe(false)
    w.unmount()
  })

  it('is absent in a sync account with nothing downloaded', async () => {
    await withAi()
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'miniflux-1',
      service: 'miniflux',
      serverUrl: 'https://reader.example.com',
      username: '',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    settings.state.account = 'miniflux-1'
    const w = mountPane()
    await flushPromises()
    expect(catchUpButton(w).exists()).toBe(false)
    w.unmount()
  })

  it('opens the open source’s catch-up in the reading pane', async () => {
    const { ui, bridge } = await withAi()
    const w = mountPane()
    await flushPromises()
    await catchUpButton(w).trigger('click')
    await flushPromises()
    expect(ui.catchUp).toEqual({ kind: 'all' })
    expect(bridge.digestLatest).toHaveBeenCalled()
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(w.get('h1').text()).toBe('Catch-up: All articles')
    expect(w.text()).not.toContain('Pick an article to start reading')
    w.unmount()
  })
})

describe('ReaderPane with a catch-up open', () => {
  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('shows the briefing instead of the empty state', async () => {
    const ctx = await withAi()
    await savedBriefing(ctx)
    await ctx.digest.show({ kind: 'all' })
    const w = mountPane()
    await flushPromises()
    expect(w.find('section[aria-label="Catch-up"]').exists()).toBe(true)
    expect(catchUpButton(w).exists()).toBe(false)
    w.unmount()
  })

  it('shows an article opened from it, then the briefing again on Back, at its scroll position', async () => {
    const ctx = await withAi()
    await savedBriefing(ctx)
    await ctx.digest.show({ kind: 'all' })
    const w = mountPane()
    await flushPromises()
    const scroller = () => w.get('[data-catch-up-scroller]').element as HTMLElement
    scroller().scrollTop = 240

    const chip = w.get('[data-briefing] li button')
    const id = chip.attributes('data-article-id')!
    await chip.trigger('click')
    await flushPromises()
    expect(ctx.ui.catchUpScroll).toBe(240)
    expect(w.find('section[aria-label="Catch-up"]').exists()).toBe(false)
    const article = await ctx.library.getArticle(id)
    expect(w.get('article h1').text()).toBe(article!.title)

    ctx.ui.backToCatchUp()
    await flushPromises()
    expect(w.find('section[aria-label="Catch-up"]').exists()).toBe(true)
    expect(scroller().scrollTop).toBe(240)
    w.unmount()
  })

  it('shows a list article over the briefing, which closes', async () => {
    const ctx = await withAi()
    await savedBriefing(ctx)
    await ctx.digest.show({ kind: 'all' })
    const w = mountPane()
    await flushPromises()
    const [row] = (
      await ctx.library.page({
        account: 'local',
        source: { kind: 'all' },
        unreadOnly: false,
        limit: 5
      })
    ).items.slice(4)
    ctx.ui.openArticle(row.id)
    await flushPromises()
    expect(ctx.ui.catchUp).toBeNull()
    expect(w.get('article h1').text()).toBe(row.title)
    w.unmount()
  })

  it('past midnight, Catch up on Today opens the new day’s briefing in place of the open one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T23:50:00'))
    try {
      const ctx = await withAi()
      await savedBriefing(ctx)
      // The list passes the same source object each time, as ArticleList passes ui.source.
      const today: SourceView = { kind: 'today' }
      await ctx.digest.show(today)
      const w = mountPane()
      await flushPromises()
      expect(w.find('[data-action="again"]').exists()).toBe(true)
      vi.setSystemTime(new Date('2026-12-05T00:05:00'))
      ctx.bridge.digestLatest.mockResolvedValue(null)
      await ctx.digest.show(today)
      await flushPromises()
      expect(ctx.bridge.start).toHaveBeenLastCalledWith({
        kind: 'digest',
        args: expect.objectContaining({ today: localDayRange(new Date()) })
      })
      expect(w.find('[data-action="stop"]').exists()).toBe(true)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts a briefing opened afresh at the top', async () => {
    const ctx = await withAi()
    await savedBriefing(ctx)
    await ctx.digest.show({ kind: 'all' })
    const w = mountPane()
    await flushPromises()
    ;(w.get('[data-catch-up-scroller]').element as HTMLElement).scrollTop = 300
    const feed = ctx.library.lib.feeds[0]
    ctx.ui.openCatchUp(
      { kind: 'feed', id: feed.id },
      ctx.digest.keyFor({ kind: 'feed', id: feed.id })
    )
    await flushPromises()
    expect((w.get('[data-catch-up-scroller]').element as HTMLElement).scrollTop).toBe(0)
    w.unmount()
  })

  it('releases the briefing when it closes: another source, account or Settings', async () => {
    const ctx = await withAi()
    const release = vi.spyOn(ctx.digest, 'release')
    const key = ctx.digest.keyFor({ kind: 'all' })
    ctx.ui.openCatchUp({ kind: 'all' }, ctx.digest.keyFor({ kind: 'all' }))
    const w = mountPane()
    await flushPromises()

    // Opening an article from it keeps it.
    const [row] = (
      await ctx.library.page({
        account: 'local',
        source: { kind: 'all' },
        unreadOnly: false,
        limit: 1
      })
    ).items
    ctx.ui.openArticle(row.id, { fromCatchUp: true })
    await flushPromises()
    expect(release).not.toHaveBeenCalled()
    ctx.ui.backToCatchUp()
    await flushPromises()

    ctx.ui.selectSource({ kind: 'today' })
    await flushPromises()
    expect(release).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenLastCalledWith(key)

    ctx.ui.openCatchUp({ kind: 'favourites' }, ctx.digest.keyFor({ kind: 'favourites' }))
    await flushPromises()
    const favourites = ctx.digest.keyFor({ kind: 'favourites' })
    ctx.ui.switchAccount('local')
    await flushPromises()
    expect(release).toHaveBeenLastCalledWith(favourites)
    w.unmount()
  })

  it('releases the briefing when Settings replaces the reader before it can watch', async () => {
    const ctx = await withAi()
    const release = vi.spyOn(ctx.digest, 'release')
    ctx.ui.openCatchUp({ kind: 'all' }, ctx.digest.keyFor({ kind: 'all' }))
    const w = mountPane()
    await flushPromises()
    // In the app, Settings unmounts the reader in the same tick that closes the briefing.
    ctx.ui.openSettings('ai')
    w.unmount()
    expect(release).toHaveBeenCalledWith(ctx.digest.keyFor({ kind: 'all' }))
  })

  it('drops a stopped briefing once it closes', async () => {
    const ctx = await withAi()
    const key = await ctx.digest.show({ kind: 'all' })
    const w = mountPane()
    await flushPromises()
    ctx.digest.stop(key)
    expect(ctx.digest.stateByKey(key).phase).toBe('stopped')
    ctx.ui.selectSource({ kind: 'all' })
    await flushPromises()
    expect(ctx.digest.stateByKey(key).phase).toBe('idle')
    w.unmount()
  })
})

describe('ReaderPane Listen dock', () => {
  it('renders the dock under the scroller only while narration is open', async () => {
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
    const library = useLibraryStore()
    const ui = useUiStore()
    const narration = useNarrationStore()
    const first = (
      await library.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 1 })
    ).items[0]
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = first.id
    await flushPromises()
    expect(w.find('[data-narration-player]').exists()).toBe(false)
    narration.open = true
    await flushPromises()
    const dock = w.find('[data-narration-player]')
    expect(dock.exists()).toBe(true)
    const scroller = w.find('.overflow-y-auto')
    expect(scroller.classes()).toEqual(expect.arrayContaining(['min-h-0', 'flex-1']))
    expect(scroller.element.nextElementSibling).toBe(dock.element)
    narration.open = false
    await flushPromises()
    expect(w.find('[data-narration-player]').exists()).toBe(false)
  })
})
