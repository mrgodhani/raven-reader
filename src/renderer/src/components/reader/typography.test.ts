import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Article, Feed } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { useI18nTestReset } from '@/test/i18nSetup'
import { useSettingsStore } from '@/stores/settings'
import ArticleView from './ArticleView.vue'

useI18nTestReset()

beforeEach(async () => {
  await useSettingsStore().init(createMemoryBackend())
})
afterEach(() => {
  document.body.innerHTML = ''
})

const feed: Feed = {
  id: 'f1',
  title: 'Margins',
  url: 'https://margins.example/feed',
  siteUrl: 'https://margins.example/',
  folderId: null,
  color: '#2F5D8A',
  kind: 'article',
  status: 'ok'
}
const article: Article = {
  id: 'f1:1',
  feedId: 'f1',
  title: 'A title',
  url: 'https://margins.example/a',
  publishedAt: '2026-11-29T07:00:00.000Z',
  summary: 'Summary',
  author: 'Ines',
  contentHtml: '<p>Body text that may be hyphenated.</p>'
} as Article

describe('the reading column', () => {
  it('keeps lang="en", so the interface language never changes how an article hyphenates', () => {
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.get('.article-body').attributes('lang')).toBe('en')
  })

  it('leaves the interface text around it in the interface language', () => {
    const w = mount(ArticleView, { props: { article, feed } })
    // The byline carries a date and a reading time in the interface language, so no lang here.
    const byline = w.find('time')?.element.closest('p')
    expect(byline?.getAttribute('lang')).toBeNull()
    expect(w.get('article').attributes('lang')).toBeUndefined()
  })
})
