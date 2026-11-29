import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article, Feed } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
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
