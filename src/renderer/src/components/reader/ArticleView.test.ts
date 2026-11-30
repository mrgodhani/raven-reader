import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article, Feed } from '@shared/types'
import { initI18n, resetI18nForTests } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ArticleView from './ArticleView.vue'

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
