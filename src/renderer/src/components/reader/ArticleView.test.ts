import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article, Feed } from '@shared/types'
import { initI18n, resetI18nForTests } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ArticleView from './ArticleView.vue'

const { colour, openExternalMock, toastError } = vi.hoisted(() => ({
  colour: vi.fn(async () => {}),
  openExternalMock: vi.fn(),
  toastError: vi.fn()
}))
vi.mock('@/lib/highlight', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/highlight')>()),
  colourCodeBlocks: colour
}))
vi.mock('@/lib/backend', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/backend')>()),
  openExternal: openExternalMock
}))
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
  await useSettingsStore().init(createMemoryBackend())
})

const srcs = (html: string, src: string): number => html.split(`src="${src}"`).length - 1

describe('ArticleView', () => {
  it('shows the article image as a lead image', () => {
    const article = { ...base, thumbnail: 'https://img.example/lead.jpg' }
    const w = mount(ArticleView, { props: { article, feed } })
    expect(srcs(w.html(), 'https://img.example/lead.jpg')).toBe(1)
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

  it('says in words why the full article couldn’t be fetched', () => {
    useUiStore().fullContent[base.id] = 'error'
    const w = mount(ArticleView, { props: { article: base, feed: failing('not-a-feed') } })
    expect(w.get('[role="alert"]').text()).toContain(
      'Couldn’t fetch the full article. This address isn’t a feed.'
    )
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
    expect(w.get('.code-block pre').attributes('aria-label')).toBe('Scrollable code block')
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
