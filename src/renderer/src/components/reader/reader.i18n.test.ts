import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { Article, Feed } from '@shared/types'
import { initI18n, setSessionLanguage } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useFullArticleStore } from '@/stores/fullArticle'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import ArticleView from './ArticleView.vue'
import AudioPlayer from './AudioPlayer.vue'
import FileVideoPlayer from './FileVideoPlayer.vue'
import ReaderPane from './ReaderPane.vue'
import ReaderToolbar from './ReaderToolbar.vue'
import VideoEmbed from './VideoEmbed.vue'

useI18nTestReset()

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))
vi.mock('vue-sonner', () => ({ toast }))
const { fetchFullArticle } = vi.hoisted(() => ({ fetchFullArticle: vi.fn() }))
vi.mock('@/lib/fullArticle', () => ({ fetchFullArticle }))

const feed: Feed = {
  id: 'f',
  title: 'Margins & Measures',
  url: 'https://mm.example/feed',
  siteUrl: 'https://mm.example',
  folderId: null,
  color: '#B4462E',
  kind: 'article',
  status: 'ok'
}
const failing: Feed = { ...feed, status: 'error', lastError: 'timeout' }

const article: Article = {
  id: 'f:1',
  feedId: 'f',
  title: 'The quiet return of the personal website',
  url: 'https://mm.example/quiet-return',
  publishedAt: '2026-11-28T12:00:00.000Z',
  summary: 'People started writing at home again.',
  contentHtml: '<p>Body words go here for a moment.</p>'
}
const audio: Article = {
  ...article,
  id: 'f:2',
  media: { kind: 'audio', src: 'https://mm.example/ep.mp3', type: 'audio/mpeg', durationSec: 3725 }
}
const youtube: Article = {
  ...article,
  id: 'f:3',
  media: { kind: 'video', provider: 'youtube', videoId: 'abc', durationSec: 635 }
}
const fileVideo: Article = {
  ...article,
  id: 'f:4',
  media: {
    kind: 'video',
    provider: 'file',
    src: 'https://mm.example/v.mp4',
    type: 'video/mp4',
    durationSec: 90
  }
}

const bracketed = (text: string): void => {
  expect(text).toContain('[')
}

beforeEach(async () => {
  // The audio player's slider measures itself; jsdom has no ResizeObserver.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  ;(window as unknown as { api: unknown }).api = undefined
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

const allAttributes = (root: Element): string[] =>
  [root, ...root.querySelectorAll('*')].flatMap((el) =>
    ['aria-label', 'title'].map((a) => el.getAttribute(a) ?? '').filter(Boolean)
  )

describe('the reading pane in a pseudo-language', () => {
  it('leaves no English in the toolbar', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })
    const text = w.text()
    for (const word of ['Full article', 'Share', 'Open in browser', 'Aa']) {
      expect(text).not.toContain(word)
    }
    bracketed(text)
    const labels = allAttributes(w.element)
    expect(labels.length).toBeGreaterThan(2)
    for (const label of labels) expect(label, label).toMatch(/^\[/)
    expect(w.get('button[data-action="favourite"]').attributes('aria-label')).toMatch(/^\[/)
  })

  it('translates the toolbar of a media article (no full article button)', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ReaderToolbar, {
      props: { article: audio },
      global: { stubs: { teleport: true } }
    })
    expect(w.find('[data-action="full-article"]').exists()).toBe(false)
  })

  it('leaves no English in the empty state', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    expect(w.text()).not.toMatch(/Pick an article|unread across|caught up/)
    bracketed(w.text())
    expect(w.get('main').attributes('aria-label')).toMatch(/^\[/)
  })

  it('translates the sentence around a failing feed’s reason', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ArticleView, { props: { article, feed: failing } })
    const notice = w.get('[role="status"]').text()
    expect(notice).not.toContain('Last refresh failed')
    expect(notice).not.toContain('Check feed settings')
    expect(notice).not.toContain('took too long')
    bracketed(notice)
    expect(w.text()).not.toMatch(/min read/)
    expect(w.text()).not.toContain('Read on')
  })

  it('translates the full-article failure and its link', async () => {
    await setSessionLanguage('en-XA')
    fetchFullArticle.mockResolvedValue({ ok: false, error: { code: 'timeout' } })
    const w = mount(ArticleView, { props: { article, feed: failing } })
    void useFullArticleStore().request(article)
    await flushPromises()
    const alert = w.get('[role="alert"]').text()
    expect(alert).not.toContain('Couldn’t fetch')
    expect(alert).not.toContain('Try again')
    expect(alert).not.toContain('Open in browser')
    expect(alert).not.toContain('took too long')
    bracketed(alert)
  })

  it('translates the loading placeholder label', async () => {
    await setSessionLanguage('en-XA')
    fetchFullArticle.mockReturnValue(new Promise(() => {}))
    const w = mount(ArticleView, { props: { article, feed } })
    void useFullArticleStore().request(article)
    await flushPromises()
    expect(w.get('[role="status"]').attributes('aria-label')).toMatch(/^\[/)
  })

  it('translates the audio player', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(AudioPlayer, {
      props: { src: 'https://x.example/a.mp3', type: 'audio/mpeg', title: 'Ep 1', durationSec: 60 }
    })
    for (const label of allAttributes(w.element)) {
      expect(label, label).toMatch(/^\[/)
    }
    expect(allAttributes(w.element).length).toBeGreaterThan(4)
  })

  it('translates the video players', async () => {
    await setSessionLanguage('en-XA')
    const yt = mount(ArticleView, { props: { article: youtube, feed } })
    for (const label of allAttributes(yt.get('button[aria-label]').element.parentElement!)) {
      expect(label, label).toMatch(/^\[/)
    }
    const embed = mount(VideoEmbed, {
      props: {
        media: { kind: 'video', provider: 'youtube', videoId: 'x', durationSec: 60 },
        title: 'Clip',
        durationSec: 60
      }
    })
    expect(embed.get('button').attributes('aria-label')).toMatch(/^\[/)
    const file = mount(FileVideoPlayer, {
      props: { src: 'https://x.example/v.mp4', type: 'video/mp4', title: 'Clip', durationSec: 5 }
    })
    await file.get('video').trigger('error')
    expect(file.get('[role="alert"]').text()).toMatch(/^\[/)
    const full = mount(ArticleView, { props: { article: fileVideo, feed } })
    expect(full.find('video').exists()).toBe(true)
  })
})

describe('the Bionic button', () => {
  it('keeps the bold part in a pseudo-language', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })
    const button = w.get('button[data-action="bionic"]')
    expect(button.text()).not.toMatch(/[{}#]/)
    expect(button.find('b').exists()).toBe(true)
  })

  it('renders the first letters bold through Trans', () => {
    const w = mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })
    const button = w.get('button[data-action="bionic"]')
    expect(button.find('b').text()).toBe('Bi')
    expect(button.text()).toBe('Bionic')
  })
})

describe('the date, duration and counts follow the language', () => {
  it('writes the long date in the interface language', async () => {
    await setSessionLanguage('de')
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.get('time').text()).toBe('Samstag, 28. November 2026')
  })

  it('writes the duration in the language’s digits', async () => {
    await initI18n(['ar-EG'])
    await setSessionLanguage('ar')
    const w = mount(ArticleView, { props: { article: audio, feed } })
    expect(w.text()).toContain('١:٠٢:٠٥')
    expect(w.text()).not.toContain('1:02:05')
  })

  it('counts the reading time with a plural message', () => {
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.text()).toMatch(/\d+ min read/)
  })

  it('re-renders on a language switch without remounting', async () => {
    const w = mount(ArticleView, { props: { article, feed: failing } })
    expect(w.text()).toContain('Last refresh failed.')
    expect(w.get('time').text()).toBe('Saturday, November 28, 2026')
    await setSessionLanguage('en-XA')
    await nextTick()
    expect(w.text()).not.toContain('Last refresh failed.')
    expect(w.text()).not.toMatch(/min read/)
    await setSessionLanguage('de')
    await nextTick()
    expect(w.get('time').text()).toBe('Samstag, 28. November 2026')
    await setSessionLanguage('en')
    await nextTick()
    expect(w.text()).toContain('Last refresh failed.')
    expect(w.get('time').text()).toBe('Saturday, November 28, 2026')
  })
})

describe('media controls stay left to right', () => {
  it('marks the audio controls and scrubber', () => {
    const w = mount(AudioPlayer, {
      props: { src: 'https://x.example/a.mp3', type: 'audio/mpeg', title: 'Ep 1', durationSec: 60 }
    })
    expect(w.findAll('[dir="ltr"]').length).toBeGreaterThanOrEqual(2)
    expect(w.get('[role="slider"], [aria-label]').element.closest('[dir="ltr"]')).not.toBeNull()
  })

  it('marks the video controls', () => {
    const w = mount(FileVideoPlayer, {
      props: { src: 'https://x.example/v.mp4', type: 'video/mp4', title: 'Clip', durationSec: 5 }
    })
    expect(w.get('video').element.closest('[dir="ltr"]')).not.toBeNull()
    const embed = mount(VideoEmbed, {
      props: {
        media: { kind: 'video', provider: 'vimeo', videoId: '76979871', durationSec: 60 },
        title: 'Clip',
        durationSec: 60
      }
    })
    expect(embed.get('button').element.closest('[dir="ltr"]')).not.toBeNull()
  })
})
