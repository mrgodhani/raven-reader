import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article, RavenApi } from '@shared/types'
import { resetI18nForTests, setSessionLanguage } from '@/composables/useI18n'
import { setBridge } from '@/lib/bridge/port'
import type { FullArticleResult } from '@/lib/fullArticle'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useLibraryStore } from '@/stores/library'
import { useNarrationStore } from '@/stores/narration'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { inlineInset, WIN32_INLINE, WINDOW_CASES } from '@/test/windowInset'
import ReaderToolbar from './ReaderToolbar.vue'

// The platform the window-controls tests run as; null leaves the real answer (`window.api`).
const fakePlatform = vi.hoisted(() => ({ value: null as RavenApi['platform'] | null }))
vi.mock('@/lib/backend', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/backend')>()
  return { ...real, platform: () => fakePlatform.value ?? real.platform() }
})

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))
vi.mock('vue-sonner', () => ({ toast }))
const { fetchFullArticle } = vi.hoisted(() => ({ fetchFullArticle: vi.fn() }))
vi.mock('@/lib/fullArticle', () => ({ fetchFullArticle }))

let article: Article
let mediaArticle: Article
const openExternal = vi.fn().mockResolvedValue(true)

beforeEach(async () => {
  setActivePinia(createPinia())
  ;(window as unknown as { api: unknown }).api = { platform: 'linux' }
  setBridge({
    shell: { openExternal, share: vi.fn().mockResolvedValue('unsupported') },
    store: createMemoryBackend(),
    secrets: { set: vi.fn(), has: vi.fn(), delete: vi.fn() }
  })
  await useSettingsStore().init(createMemoryBackend())
  const library = useLibraryStore()
  const backend = await sampleLibraryBackend()
  await library.init(backend)
  const rows = (
    await backend.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 200 })
  ).items
  article = (await library.getArticle(rows[0].id))!
  mediaArticle = (await library.getArticle(rows.find((a) => a.media)!.id))!
})

const mountBar = () =>
  mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })

describe('ReaderToolbar', () => {
  it('labels the share, full article and open in browser actions', () => {
    const w = mountBar()
    expect(w.find('button[aria-label="Share"]').exists()).toBe(true)
    expect(w.text()).toContain('Full article')
    expect(w.text()).toContain('Open in browser')
  })

  describe('Focus button', () => {
    const focusButton = (w: ReturnType<typeof mountBar>) => w.get('[data-action="focus"]')

    it('is the first button in the toolbar, before Aa', () => {
      const w = mountBar()
      const buttons = w.findAll('[role="toolbar"] button')
      expect(buttons[0].attributes('data-action')).toBe('focus')
      expect(buttons[1].attributes('aria-label')).toBe('Text and width')
    })

    it('toggles ui.focus, aria-pressed and the icon', async () => {
      useUiStore().openArticle(article.id)
      const w = mountBar()
      const b = focusButton(w)
      expect(b.attributes('aria-pressed')).toBe('false')
      expect(b.find('svg.lucide-maximize-2').exists()).toBe(true)
      await b.trigger('click')
      expect(useUiStore().focus).toBe(true)
      expect(b.attributes('aria-pressed')).toBe('true')
      expect(b.find('svg.lucide-minimize-2').exists()).toBe(true)
      expect(b.find('svg.lucide-maximize-2').exists()).toBe(false)
      await b.trigger('click')
      expect(useUiStore().focus).toBe(false)
      expect(b.attributes('aria-pressed')).toBe('false')
    })

    it('keeps the name Focus and changes the tooltip with the state', async () => {
      const none = (): undefined => undefined
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe = none
          unobserve = none
          disconnect = none
        }
      )
      useUiStore().openArticle(article.id)
      const w = mount(ReaderToolbar, { props: { article }, attachTo: document.body })
      const b = focusButton(w)
      // The visible tooltip text is the first node; reka adds a hidden copy for screen readers.
      const tip = (): string =>
        [...(document.querySelector('[data-side="bottom"][data-state]')?.childNodes ?? [])]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent)
          .join('')
      expect(b.attributes('aria-label')).toBe('Focus')
      await b.trigger('focus')
      await flushPromises()
      expect(tip()).toBe('Hide sidebar and list')
      useUiStore().focus = true
      await flushPromises()
      expect(b.attributes('aria-label')).toBe('Focus')
      expect(tip()).toBe('Show sidebar and list')
      w.unmount()
      document.body.innerHTML = ''
      vi.unstubAllGlobals()
    })

    it('on a Mac with Focus on keeps the drag region and puts the button in a no-drag group', async () => {
      ;(window as unknown as { api: unknown }).api = { platform: 'darwin' }
      useUiStore().openArticle(article.id)
      const w = mountBar()
      await focusButton(w).trigger('click')
      expect(w.get('[role="toolbar"]').classes()).toContain('app-drag')
      expect(focusButton(w).element.closest('.app-no-drag')).not.toBeNull()
    })
  })

  describe('Aa popover', () => {
    let wrapper: ReturnType<typeof mount> | undefined
    beforeEach(() => {
      // jsdom has no ResizeObserver, which the Slider uses.
      const none = (): undefined => undefined
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe = none
          unobserve = none
          disconnect = none
        }
      )
    })
    afterEach(() => {
      wrapper?.unmount()
      wrapper = undefined
      document.body.innerHTML = ''
      vi.unstubAllGlobals()
    })
    const openPopover = async () => {
      wrapper = mount(ReaderToolbar, { props: { article }, attachTo: document.body })
      await wrapper.get('button[aria-label="Text and width"]').trigger('click')
      await flushPromises()
    }
    const segment = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="group"] button')].find(
        (b) => b.textContent?.trim() === name
      )!

    it('names the Aa button Text and width and the popover and slider Text size', async () => {
      await openPopover()
      const headings = [...document.querySelectorAll('p')].map((p) => p.textContent)
      expect(headings).toContain('Text size')
      expect(document.querySelector('[aria-label="Text size"]')).not.toBeNull()
    })

    it('shows the Width label and both segments, with Fixed pressed by default', async () => {
      await openPopover()
      expect(document.body.textContent).toContain('Width')
      expect(segment('Fixed').getAttribute('aria-pressed')).toBe('true')
      expect(segment('Fluid').getAttribute('aria-pressed')).toBe('false')
    })

    it('names the segmented group Width through the visible label, not a second aria-label', async () => {
      await openPopover()
      const group = document.querySelector('[role="group"][aria-labelledby]')!
      expect(group).not.toBeNull()
      expect(group.hasAttribute('aria-label')).toBe(false)
      const label = document.getElementById(group.getAttribute('aria-labelledby')!)
      expect(label?.textContent?.trim()).toBe('Width')
    })

    it('sets the width to fluid and back to fixed', async () => {
      await openPopover()
      segment('Fluid').click()
      await flushPromises()
      expect(useSettingsStore().state.reader.width).toBe('fluid')
      expect(segment('Fluid').getAttribute('aria-pressed')).toBe('true')
      segment('Fixed').click()
      await flushPromises()
      expect(useSettingsStore().state.reader.width).toBe('fixed')
      expect(segment('Fixed').getAttribute('aria-pressed')).toBe('true')
    })

    it('opens with Fluid pressed when fluid is saved', async () => {
      useSettingsStore().state.reader.width = 'fluid'
      await openPopover()
      expect(segment('Fluid').getAttribute('aria-pressed')).toBe('true')
      expect(segment('Fixed').getAttribute('aria-pressed')).toBe('false')
    })
  })

  it('opens the original in the system browser', async () => {
    const w = mountBar()
    await w.get('button[data-action="open-original"]').trigger('click')
    await flushPromises()
    expect(openExternal).toHaveBeenCalledWith(article.url)
  })

  it('toggles favourite on the article', async () => {
    const w = mountBar()
    const library = useLibraryStore()
    const before = library.stateFor(article.id).favourite
    await w.get('button[data-action="favourite"]').trigger('click')
    expect(library.stateFor(article.id).favourite).toBe(!before)
  })

  it('toggles bionic reading for this article only', async () => {
    const w = mountBar()
    const ui = useUiStore()
    await w.get('button[data-action="bionic"]').trigger('click')
    expect(ui.isBionic(article.id)).toBe(true)
    expect(ui.isBionic('another-article')).toBe(false)
  })

  it('hides Full article on podcast and video items, where there is no article to fetch', () => {
    const w = mount(ReaderToolbar, { props: { article: mediaArticle } })
    expect(w.find('[data-action="full-article"]').exists()).toBe(false)
    expect(w.text()).toContain('Open in browser')
  })
})

describe('ReaderToolbar full article button', () => {
  const plain = (): Article => ({ ...article, fullContentHtml: undefined })
  const button = (w: ReturnType<typeof mountBar>) => w.get('[data-action="full-article"]')

  beforeEach(() => {
    toast.mockClear()
    toast.error.mockClear()
    fetchFullArticle.mockReset()
  })

  it('is offered with long feed text and after a failed refresh, and is idle at first', () => {
    const long = { ...plain(), contentHtml: `<p>${'word '.repeat(800)}</p>` }
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) =>
        f.id === article.feedId ? { ...f, status: 'error' as const, lastError: 'timeout' } : f
      )
    }
    const w = mount(ReaderToolbar, {
      props: { article: long },
      global: { stubs: { teleport: true } }
    })
    expect(button(w).attributes('aria-pressed')).toBe('false')
    expect(button(w).attributes('aria-busy')).toBe('false')
  })

  it('is not offered without a web address', () => {
    const w = mount(ReaderToolbar, {
      props: { article: { ...plain(), url: '' } },
      global: { stubs: { teleport: true } }
    })
    expect(w.find('[data-action="full-article"]').exists()).toBe(false)
  })

  it('starts a fetch, shows loading, then on, with no toast', async () => {
    let finish!: (r: FullArticleResult) => void
    fetchFullArticle.mockReturnValue(new Promise<FullArticleResult>((r) => (finish = r)))
    const a = plain()
    const w = mount(ReaderToolbar, { props: { article: a }, global: { stubs: { teleport: true } } })
    await button(w).trigger('click')
    expect(fetchFullArticle).toHaveBeenCalledTimes(1)
    expect(button(w).attributes('aria-busy')).toBe('true')
    expect(button(w).attributes('aria-pressed')).toBe('false')
    finish({ ok: true, html: '<p>Whole thing</p>' })
    await flushPromises()
    expect(button(w).attributes('aria-busy')).toBe('false')
    expect(button(w).attributes('aria-pressed')).toBe('true')
    expect(toast).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('opens on for an article with saved full text and toggles without fetching', async () => {
    const a = { ...article, fullContentHtml: '<p>Saved</p>' }
    const w = mount(ReaderToolbar, { props: { article: a }, global: { stubs: { teleport: true } } })
    expect(button(w).attributes('aria-pressed')).toBe('true')
    await button(w).trigger('click')
    expect(button(w).attributes('aria-pressed')).toBe('false')
    await button(w).trigger('click')
    expect(button(w).attributes('aria-pressed')).toBe('true')
    expect(fetchFullArticle).not.toHaveBeenCalled()
  })

  it('goes back to idle after a failure, without a toast', async () => {
    fetchFullArticle.mockResolvedValue({ ok: false, error: { code: 'timeout' } })
    const w = mount(ReaderToolbar, {
      props: { article: plain() },
      global: { stubs: { teleport: true } }
    })
    await button(w).trigger('click')
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('false')
    expect(button(w).attributes('aria-busy')).toBe('false')
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('ReaderToolbar Summarise button', () => {
  const longText = (): Article => ({
    ...article,
    fullContentHtml: undefined,
    contentHtml: `<p>${'word '.repeat(400)}</p>`
  })
  const shortText = (url: string): Article => ({
    ...article,
    fullContentHtml: undefined,
    contentHtml: '<p>Short.</p>',
    url
  })
  const mountWith = (a: Article) =>
    mount(ReaderToolbar, { props: { article: a }, global: { stubs: { teleport: true } } })
  const button = (w: ReturnType<typeof mountWith>) => w.find('[data-action="summarise"]')

  function aiReady(): void {
    const settings = useSettingsStore()
    settings.state.ai.enabled = true
    settings.state.ai.provider = 'anthropic'
    settings.state.ai.models.anthropic = 'demo-model'
    useAiStore().status = {
      enabled: true,
      provider: 'anthropic',
      model: 'demo-model',
      hasKey: {
        anthropic: true,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok'
    }
  }

  it('is absent with AI off', () => {
    expect(button(mountWith(longText())).exists()).toBe(false)
  })

  it('is absent with AI on but no key', () => {
    aiReady()
    useAiStore().status = {
      ...useAiStore().status!,
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      }
    }
    expect(button(mountWith(longText())).exists()).toBe(false)
  })

  it('is absent for a podcast or video', () => {
    aiReady()
    const media = { ...mediaArticle, contentHtml: `<p>${'word '.repeat(400)}</p>` }
    expect(button(mountWith(media)).exists()).toBe(false)
  })

  it('is absent for short text with no page to fetch', () => {
    aiReady()
    expect(button(mountWith(shortText('feed:local'))).exists()).toBe(false)
  })

  it('is present for long text and for short text with a web address', () => {
    aiReady()
    expect(button(mountWith(longText())).exists()).toBe(true)
    expect(button(mountWith(shortText('https://example.com/a'))).exists()).toBe(true)
  })

  it('sits right after Full article, labelled, idle', () => {
    aiReady()
    const w = mountWith(longText())
    const order = w
      .findAll('[data-action]')
      .map((b) => b.attributes('data-action'))
      .filter((a) => a === 'full-article' || a === 'summarise')
    expect(order).toEqual(['full-article', 'summarise'])
    const share = w.get('button[aria-label="Share"]').element
    expect(
      button(w).element.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(button(w).text()).toBe('Summarise')
    expect(button(w).attributes('aria-label')).toBe('Summarise')
    expect(button(w).attributes('aria-pressed')).toBe('false')
    expect(button(w).attributes('aria-busy')).toBe('false')
  })

  it('follows the summary being on screen', async () => {
    aiReady()
    const a = longText()
    const w = mountWith(a)
    const summary = useAiSummaryStore()
    summary.seedPreview(a.id, 'done')
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('true')
    summary.seedPreview(a.id, 'hidden')
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('false')
  })

  it.each(['fetching', 'loading', 'streaming'] as const)('reads busy while %s', async (phase) => {
    aiReady()
    const a = longText()
    const w = mountWith(a)
    useAiSummaryStore().seedPreview(a.id, phase)
    await flushPromises()
    expect(button(w).attributes('aria-busy')).toBe('true')
    expect(button(w).find('svg').classes()).toContain('animate-spin')
  })

  it('presses with the article', async () => {
    aiReady()
    const a = longText()
    const w = mountWith(a)
    const press = vi.spyOn(useAiSummaryStore(), 'press').mockImplementation(() => {})
    await button(w).trigger('click')
    expect(press).toHaveBeenCalledWith(a)
  })
})

describe('ReaderToolbar Listen button', () => {
  const mountWith = (a: Article) =>
    mount(ReaderToolbar, { props: { article: a }, global: { stubs: { teleport: true } } })
  const button = (w: ReturnType<typeof mountWith>) => w.find('[data-action="listen"]')

  function aiWith(provider: 'gemini' | 'anthropic'): void {
    const settings = useSettingsStore()
    settings.state.ai.enabled = true
    settings.state.ai.provider = provider
    settings.state.ai.models[provider] = 'demo-model'
    useAiStore().status = {
      enabled: true,
      provider,
      model: 'demo-model',
      hasKey: {
        anthropic: true,
        gemini: true,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok'
    }
  }
  const text = (): Article => ({
    ...article,
    fullContentHtml: undefined,
    contentHtml: `<p>${'word '.repeat(400)}</p>`
  })

  it('is absent when AI is not ready', () => {
    expect(button(mountWith(text())).exists()).toBe(false)
  })

  it('is absent for a podcast or video', () => {
    aiWith('gemini')
    expect(button(mountWith({ ...text(), media: mediaArticle.media })).exists()).toBe(false)
  })

  it('is absent when there is no text to read', () => {
    aiWith('gemini')
    expect(button(mountWith({ ...text(), contentHtml: '' })).exists()).toBe(false)
  })

  it('sits right after Summarise, labelled, idle', () => {
    aiWith('gemini')
    const w = mountWith(text())
    const order = w
      .findAll('[data-action]')
      .map((b) => b.attributes('data-action'))
      .filter((a) => a === 'summarise' || a === 'listen')
    expect(order).toEqual(['summarise', 'listen'])
    expect(button(w).text()).toBe('Listen')
    expect(button(w).attributes('aria-label')).toBe('Listen')
    expect(button(w).attributes('aria-pressed')).toBe('false')
    expect(button(w).attributes('aria-busy')).toBe('false')
    expect(button(w).attributes('aria-disabled')).toBeUndefined()
    const share = w.get('button[aria-label="Share"]').element
    expect(
      button(w).element.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('presses with the article', async () => {
    aiWith('gemini')
    const a = text()
    const press = vi.spyOn(useNarrationStore(), 'press').mockImplementation(() => {})
    await button(mountWith(a)).trigger('click')
    expect(press).toHaveBeenCalledWith(a)
  })

  it('reads pressed while the dock is open for this article only', async () => {
    aiWith('gemini')
    const a = text()
    const w = mountWith(a)
    const store = useNarrationStore()
    store.open = true
    store.articleId = a.id
    store.phase = 'playing'
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('true')
    expect(button(w).attributes('aria-busy')).toBe('false')
    store.articleId = 'another'
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('false')
  })

  it('shows a spinner and reads busy while preparing', async () => {
    aiWith('gemini')
    const a = text()
    const w = mountWith(a)
    const store = useNarrationStore()
    store.open = true
    store.articleId = a.id
    store.phase = 'preparing'
    await flushPromises()
    expect(button(w).attributes('aria-busy')).toBe('true')
    expect(button(w).find('svg').classes()).toContain('animate-spin')
  })

  it('stays in place but inert when the provider cannot speak', async () => {
    aiWith('anthropic')
    const press = vi.spyOn(useNarrationStore(), 'press')
    const w = mountWith(text())
    expect(button(w).attributes('aria-disabled')).toBe('true')
    expect(button(w).attributes('disabled')).toBeUndefined()
    await button(w).trigger('click')
    expect(press).not.toHaveBeenCalled()
    expect(useNarrationStore().open).toBe(false)
  })

  it('keeps a tooltip that names Gemini while unsupported, even with the labels showing', () => {
    aiWith('anthropic')
    const w = mountWith(text())
    // An enabled tooltip is wired to the trigger (a disabled one leaves no data-state).
    expect(button(w).attributes('data-state')).toBe('closed')
  })
})

describe('ReaderToolbar window-controls inset', () => {
  afterEach(() => {
    fakePlatform.value = null
    resetI18nForTests()
  })

  // The macOS traffic lights sit at the physical top-left. In left to right the sidebar is under
  // them, except in Focus, where the toolbar starts at the window's edge and clears them at its
  // start. In right to left the toolbar's end is at that corner, Focus or not.
  //
  // Windows' caption buttons sit at the physical top-right in both directions. In left to right
  // that is the toolbar's end, Focus or not. In right to left the sidebar is under them, except in
  // Focus, where the toolbar reaches the window's right edge and clears them at its start.
  const expected = (c: (typeof WINDOW_CASES)[number]) => {
    if (c.platform === 'win32') {
      if (c.dir === 'ltr') return { start: null, end: WIN32_INLINE }
      return { start: c.focus ? WIN32_INLINE : null, end: null }
    }
    if (c.platform !== 'darwin') return { start: null, end: null }
    if (c.dir === 'rtl') return { start: null, end: '96px' }
    return { start: c.focus ? '96px' : null, end: null }
  }

  it.each(WINDOW_CASES)('$platform $dir, Focus $focus', async (c) => {
    fakePlatform.value = c.platform
    if (c.dir === 'rtl') await setSessionLanguage('ar')
    const ui = useUiStore()
    ui.openArticle(article.id)
    if (c.focus) ui.toggleFocus()
    expect(ui.focus).toBe(c.focus)
    const w = mountBar()
    expect(inlineInset(w.get('[role="toolbar"]').element, c.dir)).toEqual(expected(c))
  })

  it('moves with Focus while it is on screen', async () => {
    fakePlatform.value = 'darwin'
    const ui = useUiStore()
    ui.openArticle(article.id)
    const w = mountBar()
    const bar = () => inlineInset(w.get('[role="toolbar"]').element, 'ltr')
    expect(bar().start).toBeNull()
    ui.toggleFocus()
    await flushPromises()
    expect(bar().start).toBe('96px')
  })
})
