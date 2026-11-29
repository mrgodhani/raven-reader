import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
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
