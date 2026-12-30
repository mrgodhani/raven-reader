import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article, Feed } from '@shared/types'
import { initI18n, resetI18nForTests } from '@/composables/useI18n'
import { setBridge } from '@/lib/bridge/port'
import type { FullArticleResult } from '@/lib/fullArticle'
import { createMemoryBackend } from '@/lib/persist'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useFullArticleStore } from '@/stores/fullArticle'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ArticleView from './ArticleView.vue'

const { colour, fetchFullArticle, openExternalMock, toastError } = vi.hoisted(() => ({
  fetchFullArticle: vi.fn(),
  colour: vi.fn(async () => {}),
  openExternalMock: vi.fn(),
  toastError: vi.fn()
}))
vi.mock('@/lib/highlight', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/highlight')>()),
  colourCodeBlocks: colour
}))
vi.mock('@/lib/fullArticle', () => ({ fetchFullArticle }))
vi.mock('vue-sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))

const feed: Feed = {
  id: 'vox',
  title: 'Vox',
  url: 'https://www.vox.com/rss/index.xml',
  siteUrl: 'https://www.vox.com/',
  folderId: null,
  color: '#2F5D8A',
  kind: 'article',
  status: 'ok'
}

const base: Article = {
  id: 'vox:1',
  feedId: 'vox',
  title: 'How Bogotá became a paradise for bicyclists',
  url: 'https://www.vox.com/bogota',
  publishedAt: '2026-11-29T07:00:00.000Z',
  summary: 'When Carlos leaves his home…',
  contentHtml: '<p>Body</p>'
}

// A mounted component that outlives its test re-renders on the next language change, and
// pinia then makes its store the active one.
enableAutoUnmount(afterEach)

beforeEach(async () => {
  setActivePinia(createPinia())
  setBridge({
    shell: { openExternal: openExternalMock, share: vi.fn(async () => 'unsupported' as const) }
  })
  await useSettingsStore().init(createMemoryBackend())
})

const srcs = (html: string, src: string): number => html.split(`src="${src}"`).length - 1

describe('ArticleView', () => {
  it('shows the article image as a lead image', () => {
    const article = { ...base, thumbnail: 'https://img.example/lead.jpg' }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(srcs(w.html(), 'https://img.example/lead.jpg')).toBe(1)
  })

  it('never enlarges a lead image smaller than the column', async () => {
    const article = { ...base, thumbnail: 'https://img.example/small.jpg' }
    const w = mount(ArticleView, { props: { article, feed } })
    const img = w.get('figure img')
    const sized = (natural: number): void => {
      Object.defineProperty(img.element, 'naturalWidth', { value: natural, configurable: true })
      Object.defineProperty(img.element, 'clientWidth', { value: 658, configurable: true })
    }
    sized(1200)
    await img.trigger('load')
    expect(img.classes()).toContain('w-full')
    sized(150)
    await img.trigger('load')
    expect(img.classes()).not.toContain('w-full')
    expect(img.classes()).not.toContain('object-cover')
    // Another article’s image starts at full width again.
    await w.setProps({ article: { ...article, thumbnail: 'https://img.example/next.jpg' } })
    expect(w.get('figure img').classes()).toContain('w-full')
  })

  it('does not repeat the lead image when the article body already shows it', () => {
    const article = {
      ...base,
      thumbnail: 'https://img.example/lead.jpg',
      contentHtml: '<p><img src="https://img.example/lead.jpg" alt=""></p><p>Body</p>'
    }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(srcs(w.html(), 'https://img.example/lead.jpg')).toBe(1)
  })

  it('does not repeat the lead image when the body writes its address differently', () => {
    const article = {
      ...base,
      thumbnail: 'https://img.example/lead.jpg?w=1200',
      contentHtml: '<p><img src="//img.example/lead.jpg?w=640&amp;q=80" alt=""></p><p>Body</p>'
    }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.html().match(/img\.example\/lead\.jpg/g)).toHaveLength(1)
  })

  it('shows a picture the body loads late, once, instead of a blank space', () => {
    const lead = 'https://img.example/lead.jpg'
    const article = {
      ...base,
      thumbnail: lead,
      contentHtml: `<p><img src="data:image/gif;base64,R0lG" data-src="${lead}" alt=""></p>`
    }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(srcs(w.html(), lead)).toBe(1)
    expect(w.find('figure').exists()).toBe(false)
  })

  it('resolves a relative image in the body against the article address', () => {
    const article = { ...base, contentHtml: '<p><img src="/a.png" alt=""></p>' }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.find('.article-body img').attributes('src')).toBe('https://www.vox.com/a.png')
  })
})

describe('ArticleView column', () => {
  it('caps the column when the width is fixed and leaves it open when fluid', async () => {
    const w = mount(ArticleView, { props: { article: base, feed } })
    expect(w.get('article').attributes('style')).toContain('max-width: calc(68ch + 5rem)')
    useSettingsStore().state.reader.width = 'fluid'
    await w.vm.$nextTick()
    expect(w.get('article').attributes('style')).not.toContain('max-width')
  })
})

describe('ArticleView media', () => {
  it('plays a direct video file in the reader', () => {
    const article: Article = {
      ...base,
      media: {
        kind: 'video',
        provider: 'file',
        src: 'https://v.example/a.mp4',
        type: 'video/mp4',
        durationSec: 60
      }
    }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.find('video source').attributes('src')).toBe('https://v.example/a.mp4')
    expect(w.find('iframe').exists()).toBe(false)
  })

  it('still offers a YouTube video as a click-to-load embed', () => {
    const article: Article = {
      ...base,
      media: { kind: 'video', provider: 'youtube', videoId: 'abc123', durationSec: 60 }
    }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.find('video').exists()).toBe(false)
    expect(w.find('button[aria-label^="Play"]').exists()).toBe(true)
  })

  it('offers a Vimeo video as a click-to-load embed that opens the Vimeo player', async () => {
    const article: Article = {
      ...base,
      url: 'https://vimeo.com/76979871',
      media: {
        kind: 'video',
        provider: 'vimeo',
        videoId: '76979871',
        hash: 'f1e2d3c4b5',
        durationSec: 62
      }
    }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.find('video').exists()).toBe(false)
    expect(w.find('iframe').exists()).toBe(false)
    const play = w.get(`button[aria-label="Play ${article.title}"]`)
    expect(play.text()).toContain('1:02')
    await play.trigger('click')
    expect(w.get('iframe').attributes('src')).toBe(
      'https://player.vimeo.com/video/76979871?autoplay=1&dnt=1&h=f1e2d3c4b5'
    )
  })

  it('still plays audio', () => {
    // The audio player's slider measures itself; jsdom has no ResizeObserver.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        unobserve = vi.fn()
        disconnect = vi.fn()
      }
    )
    const article: Article = {
      ...base,
      media: { kind: 'audio', src: 'https://a.example/a.mp3', type: 'audio/mpeg', durationSec: 60 }
    }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.find('audio').exists()).toBe(true)
  })
})

describe('ArticleView last error', () => {
  /** What the reader sees: the bidi isolates around filled-in values are invisible. */
  const visible = (text: string): string => text.replace(/[\u2068\u2069]/g, '')
  const failing = (lastError: string): Feed => ({ ...feed, status: 'error', lastError })

  afterEach(() => {
    resetI18nForTests()
  })

  it('says in words why the last refresh failed', () => {
    const w = mount(ArticleView, { props: { article: base, feed: failing('timeout') } })
    expect(w.text()).toContain('Last refresh failed. The site took too long to respond.')
    const http = mount(ArticleView, { props: { article: base, feed: failing('http:404') } })
    expect(visible(http.text())).toContain('Last refresh failed. The site answered with HTTP 404.')
  })

  it('shows an error stored as a sentence, from before codes, as it is', () => {
    const legacy = 'Couldn’t reach vox.com: the server timed out after 30 seconds.'
    const w = mount(ArticleView, { props: { article: base, feed: failing(legacy) } })
    expect(w.text()).toContain(`Last refresh failed. ${legacy}`)
  })

  it('translates the reason again when the language changes', async () => {
    await initI18n(['en'])
    const w = mount(ArticleView, { props: { article: base, feed: failing('timeout') } })
    expect(w.text()).toContain('The site took too long to respond.')
    useSettingsStore().state.language = 'de'
    await vi.waitFor(() =>
      expect(w.text()).toContain('Die Website hat zu lange nicht geantwortet.')
    )
    expect(w.text()).not.toContain('The site took too long to respond.')
  })
})

describe('ArticleView code blocks', () => {
  const codeArticle: Article = {
    ...base,
    contentHtml:
      '<p>Intro words</p><pre data-lang="javascript"><code>const a = 1\nconst b = 2</code></pre>'
  }
  const mountCode = (article: Article = codeArticle) =>
    mount(ArticleView, { props: { article, feed }, attachTo: document.body })

  beforeEach(() => {
    colour.mockClear()
    openExternalMock.mockClear()
    toastError.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('renders the strip, the language and a Copy button', () => {
    const w = mountCode()
    expect(w.get('.code-block .code-lang').text()).toBe('JavaScript')
    expect(w.get('button[data-copy]').attributes('aria-label')).toBe('Copy code')
  })

  describe('scrollable blocks', () => {
    let widths = { scroll: 100, client: 100 }
    let resize: (() => void) | undefined
    let disconnect: ReturnType<typeof vi.fn>
    beforeEach(() => {
      widths = { scroll: 100, client: 100 }
      resize = undefined
      disconnect = vi.fn()
      vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => widths.scroll)
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => widths.client)
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            resize = cb
          }
          observe = vi.fn()
          disconnect = disconnect
        }
      )
    })
    afterEach(() => vi.restoreAllMocks())

    it('leaves a block that fits as a plain pre', async () => {
      const pre = mountCode().get('.code-block pre')
      await vi.waitFor(() => expect(resize).toBeDefined())
      expect(pre.attributes('tabindex')).toBeUndefined()
      expect(pre.attributes('role')).toBeUndefined()
      expect(pre.attributes('aria-label')).toBeUndefined()
    })

    it('makes an overflowing block a focusable, named region, and the Copy button stays tabbable', async () => {
      widths = { scroll: 400, client: 100 }
      const w = mountCode()
      const pre = w.get('.code-block pre')
      await vi.waitFor(() => expect(pre.attributes('tabindex')).toBe('0'))
      expect(pre.attributes('tabindex')).toBe('0')
      expect(pre.attributes('role')).toBe('region')
      expect(pre.attributes('aria-label')).toBe('Scrollable code block')
      expect((w.get('button[data-copy]').element as HTMLButtonElement).tabIndex).toBe(0)
    })

    it('makes an overflowing table a focusable, named region, and one that fits plain', async () => {
      const table = '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>'
      widths = { scroll: 400, client: 100 }
      const w = mountCode({ ...codeArticle, contentHtml: table })
      const box = w.get('.table-scroll')
      await vi.waitFor(() => expect(box.attributes('tabindex')).toBe('0'))
      expect(box.attributes('role')).toBe('region')
      expect(box.attributes('aria-label')).toBe('Scrollable table')
      widths = { scroll: 100, client: 100 }
      resize!()
      expect(box.attributes('tabindex')).toBeUndefined()
      expect(box.attributes('role')).toBeUndefined()
      expect(box.attributes('aria-label')).toBeUndefined()
    })

    it('follows a resize both ways, and stops watching on unmount', async () => {
      const w = mountCode()
      const pre = w.get('.code-block pre')
      await vi.waitFor(() => expect(resize).toBeDefined())
      widths = { scroll: 400, client: 100 }
      resize!()
      expect(pre.attributes('tabindex')).toBe('0')
      widths = { scroll: 100, client: 100 }
      resize!()
      expect(pre.attributes('tabindex')).toBeUndefined()
      expect(pre.attributes('role')).toBeUndefined()
      w.unmount()
      expect(disconnect).toHaveBeenCalled()
    })
  })

  it('colours the blocks after each render, and aborts the previous run on change', async () => {
    const w = mountCode()
    await vi.waitFor(() => expect(colour).toHaveBeenCalledTimes(1))
    const calls = colour.mock.calls as unknown as [HTMLElement, AbortSignal][]
    const first = calls[0][1]
    expect(calls[0][0]).toBe(w.get('.article-body').element)
    expect(first.aborted).toBe(false)
    await w.setProps({
      article: { ...codeArticle, id: 'vox:2', contentHtml: '<pre><code>x = 1</code></pre>' }
    })
    await vi.waitFor(() => expect(colour).toHaveBeenCalledTimes(2))
    expect(first.aborted).toBe(true)
    w.unmount()
    expect(calls[1][1].aborted).toBe(true)
  })

  it('copies the block’s exact text, shows the check for 1.5 s and announces Copied', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const w = mountCode()
    const button = w.get('button[data-copy]')
    const before = button.element.innerHTML
    await button.trigger('click')
    expect(writeText).toHaveBeenCalledWith('const a = 1\nconst b = 2')
    await vi.advanceTimersByTimeAsync(0)
    expect(button.attributes('data-copied')).toBeDefined()
    expect(button.element.innerHTML).not.toBe(before)
    expect(w.get('[aria-live="polite"]').text()).toBe('Copied')
    await vi.advanceTimersByTimeAsync(1600)
    expect(button.attributes('data-copied')).toBeUndefined()
    expect(button.element.innerHTML).toBe(before)
    expect(w.get('[aria-live="polite"]').text()).toBe('')
  })

  it('shows the copy-failed toast when the clipboard refuses', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const w = mountCode()
    await w.get('button[data-copy]').trigger('click')
    await vi.waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(w.get('button[data-copy]').attributes('data-copied')).toBeUndefined()
  })

  it('has a real, focusable button, so Enter and Space work', () => {
    const w = mountCode()
    const button = w.get('button[data-copy]').element as HTMLButtonElement
    expect(button.type).toBe('button')
    expect(button.tabIndex).toBeGreaterThanOrEqual(0)
    button.focus()
    expect(document.activeElement).toBe(button)
  })

  it('never lets a click on Copy reach the link handler', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) }
    })
    const article = {
      ...base,
      contentHtml: '<a href="https://x.example/p"><pre><code>linked()</code></pre></a>'
    }
    const w = mountCode(article)
    await w.get('button[data-copy]').trigger('click')
    expect(openExternalMock).not.toHaveBeenCalled()
  })

  it('leaves code unchanged under bionic reading', () => {
    const plain = mountCode().get('.code-block').html()
    document.body.innerHTML = ''
    useUiStore().toggleBionic(codeArticle.id)
    const w = mountCode()
    expect(w.find('.article-body p b.bionic').exists()).toBe(true)
    expect(w.get('.code-block').html()).toBe(plain)
  })
})

describe('ArticleView full article', () => {
  // Fresh objects each test: a successful fetch writes the text onto the article it was asked for.
  let plain: Article
  let withFull: Article

  beforeEach(() => {
    plain = { ...base, contentHtml: '<p>Feed excerpt</p>' }
    withFull = { ...plain, fullContentHtml: '<p>The whole article</p>' }
    fetchFullArticle.mockReset()
    openExternalMock.mockClear()
    toastError.mockClear()
  })

  it('shows feed text with no full text', () => {
    const w = mount(ArticleView, { props: { article: plain, feed } })
    expect(w.text()).toContain('Feed excerpt')
    expect(w.find('[role="status"]').exists()).toBe(false)
    expect(w.find('[role="alert"]').exists()).toBe(false)
  })

  it('opens with saved full text, and switches to feed text and back through the store', async () => {
    const w = mount(ArticleView, { props: { article: withFull, feed } })
    expect(w.text()).toContain('The whole article')
    expect(w.text()).not.toContain('Feed excerpt')
    useFullArticleStore().toggle(withFull)
    await flushPromises()
    expect(w.text()).toContain('Feed excerpt')
    useFullArticleStore().toggle(withFull)
    await flushPromises()
    expect(w.text()).toContain('The whole article')
  })

  it('keeps the feed text and shows skeleton lines while loading, then swaps in the full text', async () => {
    let finish!: (r: FullArticleResult) => void
    fetchFullArticle.mockReturnValue(new Promise<FullArticleResult>((r) => (finish = r)))
    const w = mount(ArticleView, { props: { article: plain, feed } })
    void useFullArticleStore().request(plain)
    await flushPromises()
    expect(w.text()).toContain('Feed excerpt')
    const status = w.get('[role="status"]')
    expect(status.attributes('aria-label')).toBe('Fetching the full article')
    expect(status.findAll('span').length).toBe(5)
    finish({ ok: true, html: '<p>Fetched whole</p>' })
    await flushPromises()
    expect(w.text()).toContain('Fetched whole')
    expect(w.text()).not.toContain('Feed excerpt')
    expect(w.find('[role="status"]').exists()).toBe(false)
  })

  it('shows the full text fetched this session even when the article object is a copy', async () => {
    fetchFullArticle.mockResolvedValue({ ok: true, html: '<p>Fetched whole</p>' })
    const w = mount(ArticleView, { props: { article: plain, feed } })
    await useFullArticleStore().request({ ...plain })
    await flushPromises()
    expect(w.text()).toContain('Fetched whole')
  })

  it('says why it failed, with Try again and Open in browser, and no toast', async () => {
    fetchFullArticle.mockResolvedValueOnce({ ok: false, error: { code: 'timeout' } })
    const w = mount(ArticleView, { props: { article: plain, feed } })
    void useFullArticleStore().request(plain)
    await flushPromises()
    const alert = w.get('[role="alert"]')
    expect(alert.text()).toContain(
      'Couldn’t fetch the full article. The site took too long to respond.'
    )
    expect(w.text()).toContain('Feed excerpt')
    expect(toastError).not.toHaveBeenCalled()

    const buttons = alert.findAll('button')
    expect(buttons.map((b) => b.text())).toEqual(['Try again', 'Open in browser'])
    await buttons[1].trigger('click')
    expect(openExternalMock).toHaveBeenCalledWith(plain.url)

    fetchFullArticle.mockResolvedValueOnce({ ok: true, html: '<p>Second time lucky</p>' })
    await buttons[0].trigger('click')
    await flushPromises()
    expect(fetchFullArticle).toHaveBeenCalledTimes(2)
    expect(w.find('[role="alert"]').exists()).toBe(false)
    expect(w.text()).toContain('Second time lucky')
  })

  it('keeps focus on the toolbar’s Full article button when Try again replaces the notice', async () => {
    const toolbarButton = document.createElement('button')
    toolbarButton.setAttribute('data-action', 'full-article')
    document.body.append(toolbarButton)
    fetchFullArticle.mockResolvedValueOnce({ ok: false, error: { code: 'timeout' } })
    const w = mount(ArticleView, { props: { article: plain, feed }, attachTo: document.body })
    void useFullArticleStore().request(plain)
    await flushPromises()
    fetchFullArticle.mockReturnValueOnce(new Promise(() => {}))
    const retry = w.get('[role="alert"] button')
    ;(retry.element as HTMLElement).focus()
    await retry.trigger('click')
    await flushPromises()
    expect(w.find('[role="alert"]').exists()).toBe(false)
    expect(document.activeElement).toBe(toolbarButton)
    toolbarButton.remove()
  })

  it('falls back to the loading status when no toolbar button is on screen', async () => {
    fetchFullArticle.mockResolvedValueOnce({ ok: false, error: { code: 'timeout' } })
    const w = mount(ArticleView, { props: { article: plain, feed }, attachTo: document.body })
    void useFullArticleStore().request(plain)
    await flushPromises()
    fetchFullArticle.mockReturnValueOnce(new Promise(() => {}))
    await w.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.get('[role="status"]').element)
  })

  it('shows the failure under the byline, before the article, not after it', async () => {
    fetchFullArticle.mockResolvedValue({ ok: false, error: { code: 'timeout' } })
    const w = mount(ArticleView, { props: { article: plain, feed } })
    await useFullArticleStore().request(plain)
    await flushPromises()
    const alert = w.get('[role="alert"]').element
    const follows = Node.DOCUMENT_POSITION_FOLLOWING
    expect(w.get('time').element.compareDocumentPosition(alert) & follows).toBeTruthy()
    expect(alert.compareDocumentPosition(w.get('.article-body').element) & follows).toBeTruthy()
  })

  it('says so quietly when the page has no more text, and keeps the feed text', async () => {
    fetchFullArticle.mockResolvedValue({ ok: true, html: null })
    const w = mount(ArticleView, { props: { article: plain, feed } })
    await useFullArticleStore().request(plain)
    await flushPromises()
    const note = w.get('[role="status"]')
    expect(note.text()).toContain('The article’s page has no more text than this feed.')
    expect(w.find('[role="alert"]').exists()).toBe(false)
    expect(w.text()).toContain('Feed excerpt')
    expect(note.findAll('button').map((b) => b.text())).toEqual(['Open in browser'])
    await note.get('button').trigger('click')
    expect(openExternalMock).toHaveBeenCalledWith(plain.url)
  })

  it('uses the failure’s own reason, not the feed’s', async () => {
    fetchFullArticle.mockResolvedValue({ ok: false, error: { code: 'http', status: 404 } })
    const w = mount(ArticleView, {
      props: { article: plain, feed: { ...feed, status: 'error', lastError: 'timeout' } }
    })
    void useFullArticleStore().request(plain)
    await flushPromises()
    const alert = w.get('[role="alert"]').text()
    expect(alert).toContain('The site answered with HTTP 404.')
    expect(alert).not.toContain('took too long')
  })

  describe('returning to the start of the body', () => {
    const scrollIntoView = vi.fn()
    beforeEach(() => {
      scrollIntoView.mockReset()
      Element.prototype.scrollIntoView = scrollIntoView
    })

    // The pane's own scroller, as ReaderPane provides it; the toolbar sits outside it.
    function mountInScroller(article: Article = withFull) {
      const box = document.createElement('div')
      box.style.overflowY = 'auto'
      box.getBoundingClientRect = () => ({ top: 52 }) as DOMRect
      box.scrollTop = 500
      document.body.append(box)
      const w = mount(ArticleView, { props: { article, feed }, attachTo: box })
      return { w, box }
    }

    it.each([
      ['a failure', { ok: false, error: { code: 'timeout' } }],
      ['nothing more', { ok: true, html: null }]
    ])(
      'brings the notice into view for %s when the reader has scrolled past it',
      async (_, result) => {
        fetchFullArticle.mockResolvedValue(result)
        const { w, box } = mountInScroller(plain)
        const rect = vi
          .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
          .mockImplementation(() => ({ top: -248 }) as DOMRect)
        await useFullArticleStore().request(plain)
        await flushPromises()
        rect.mockRestore()
        // 16px of room above it.
        expect(box.scrollTop).toBe(500 - 300 - 16)
        w.unmount()
      }
    )

    it('leaves the pane alone when an article is opened with an old notice', async () => {
      fetchFullArticle.mockResolvedValue({ ok: false, error: { code: 'timeout' } })
      await useFullArticleStore().request(plain)
      const { w, box } = mountInScroller({ ...plain, id: 'another' })
      const rect = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(() => ({ top: -248 }) as DOMRect)
      await w.setProps({ article: plain })
      await flushPromises()
      rect.mockRestore()
      expect(w.find('[role="alert"]').exists()).toBe(true)
      expect(box.scrollTop).toBe(500)
    })

    it('scrolls only the pane’s scroller back to the body when the text swaps', async () => {
      const { w, box } = mountInScroller()
      w.get('.article-body').element.getBoundingClientRect = () => ({ top: -188 }) as DOMRect
      useFullArticleStore().toggle(withFull)
      await flushPromises()
      expect(box.scrollTop).toBe(500 - 240)
      // scrollIntoView would also scroll the clipped ancestors and push the toolbar away.
      expect(scrollIntoView).not.toHaveBeenCalled()
    })

    it('leaves the scroll alone when the body’s start is still in view', async () => {
      const { w, box } = mountInScroller()
      w.get('.article-body').element.getBoundingClientRect = () => ({ top: 172 }) as DOMRect
      useFullArticleStore().toggle(withFull)
      await flushPromises()
      expect(box.scrollTop).toBe(500)
    })
  })
})

describe('ArticleView back to catch-up', () => {
  it('shows the link only when the article was opened from the briefing', async () => {
    const ui = useUiStore()
    const w = mount(ArticleView, { props: { article: base, feed } })
    expect(w.text()).not.toContain('Back to catch-up')
    ui.returnToCatchUp = true
    await flushPromises()
    expect(w.text()).toContain('Back to catch-up')
  })

  it('returns to the briefing when pressed, and mirrors its arrow for right-to-left', async () => {
    const ui = useUiStore()
    ui.returnToCatchUp = true
    ui.selectedId = base.id
    const w = mount(ArticleView, { props: { article: base, feed } })
    const back = w.findAll('button').find((b) => b.text() === 'Back to catch-up')!
    expect(back.find('svg').classes()).toContain('rtl:-scale-x-100')
    await back.trigger('click')
    expect(ui.selectedId).toBeNull()
    expect(ui.returnToCatchUp).toBe(false)
  })
})

describe('ArticleView summary', () => {
  const longArticle: Article = {
    ...base,
    thumbnail: 'https://img.example/lead.jpg',
    contentHtml: `<p>${'A sentence about cycling in the city. '.repeat(40)}</p>`
  }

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

  const region = (w: ReturnType<typeof mount>) => w.find('section[aria-label="Summary"]')

  beforeEach(async () => {
    await initI18n(['en'])
  })
  afterEach(() => resetI18nForTests())

  it('shows nothing and loads nothing while AI is off, even with a summary in the store', async () => {
    const summary = useAiSummaryStore()
    const load = vi.spyOn(summary, 'load')
    summary.seedPreview(longArticle.id, 'done')
    const w = mount(ArticleView, { props: { article: longArticle, feed } })
    await flushPromises()
    expect(region(w).exists()).toBe(false)
    expect(load).not.toHaveBeenCalled()
  })

  it('places the summary after the byline and before the lead image while AI is ready', async () => {
    aiReady()
    useAiSummaryStore().seedPreview(longArticle.id, 'done')
    const w = mount(ArticleView, { props: { article: longArticle, feed } })
    await flushPromises()
    const section = region(w).element
    const byline = w.find('time').element
    const lead = w.find('figure').element
    expect(byline.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section.compareDocumentPosition(lead) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('hides the summary the reader hid this session', async () => {
    aiReady()
    useAiSummaryStore().seedPreview(longArticle.id, 'hidden')
    const w = mount(ArticleView, { props: { article: longArticle, feed } })
    await flushPromises()
    expect(region(w).exists()).toBe(false)
  })

  it('loads the saved summary when an article opens, when it changes and when AI becomes ready', async () => {
    const summary = useAiSummaryStore()
    const load = vi.spyOn(summary, 'load').mockResolvedValue()
    const w = mount(ArticleView, { props: { article: longArticle, feed } })
    await flushPromises()
    expect(load).not.toHaveBeenCalled()

    aiReady()
    await flushPromises()
    expect(load).toHaveBeenLastCalledWith(longArticle.id)

    await w.setProps({ article: { ...longArticle, id: 'vox:2' } })
    await flushPromises()
    expect(load).toHaveBeenLastCalledWith('vox:2')
  })
})
