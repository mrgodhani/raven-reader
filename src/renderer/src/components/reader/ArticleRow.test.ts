import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { ArticleSummary, Feed, ListDisplay } from '@shared/types'
import ArticleRow from './ArticleRow.vue'

const feed: Feed = {
  id: 'm',
  title: 'Margins & Measures',
  url: 'https://mm.example/feed',
  siteUrl: 'https://mm.example',
  folderId: null,
  color: '#B4462E',
  kind: 'article',
  status: 'ok'
}

const article: ArticleSummary = {
  id: 'a1',
  feedId: 'm',
  title: 'The quiet return of the personal website',
  url: 'https://mm.example/quiet-return',
  publishedAt: new Date().toISOString(),
  summary: 'People started writing at home again.',
  thumbnail: 'https://images.example/desk.webp',
  read: false,
  favourite: false,
  readingMinutes: 3
}

const all: ListDisplay = {
  showSummary: true,
  showThumbnail: true,
  showFeed: true,
  showReadingTime: true
}

function render(display: Partial<ListDisplay> = {}, extra: Record<string, unknown> = {}) {
  return mount(ArticleRow, {
    props: {
      article,
      feed,
      read: false,
      favourite: false,
      selected: false,
      display: { ...all, ...display },
      ...extra
    }
  })
}

describe('ArticleRow', () => {
  it('shows title, summary, feed, time, reading time and thumbnail by default', () => {
    const w = render()
    expect(w.text()).toContain('The quiet return of the personal website')
    expect(w.text()).toContain('People started writing at home again.')
    expect(w.text()).toContain('Margins & Measures')
    expect(w.text()).toContain('3 min')
    expect(w.find('img[data-thumbnail]').exists()).toBe(true)
  })

  it('says how long ago the article came out, with the exact time on hover', () => {
    const w = render(
      {},
      {
        article: { ...article, publishedAt: new Date(2026, 10, 28, 9, 14).toISOString() },
        now: new Date(2026, 10, 29, 0, 30)
      }
    )
    const time = w.get('time')
    expect(time.text()).toBe('15h ago')
    expect(time.attributes('title')).toContain('2026')
    expect(time.attributes('title')).toContain('09:14')
    expect(w.get('button').attributes('aria-label')).toContain('15h ago')
  })

  it('hides each part the reader switched off', () => {
    const w = render({
      showSummary: false,
      showThumbnail: false,
      showFeed: false,
      showReadingTime: false
    })
    expect(w.text()).not.toContain('People started writing')
    expect(w.text()).not.toContain('Margins & Measures')
    expect(w.text()).not.toContain('3 min')
    expect(w.find('img[data-thumbnail]').exists()).toBe(false)
  })

  it('marks unread rows and announces it to assistive tech', () => {
    const w = render()
    expect(w.find('[data-unread-dot]').exists()).toBe(true)
    expect(w.attributes('aria-label')).toMatch(/unread/i)
    expect(render({}, { read: true }).find('[data-unread-dot]').exists()).toBe(false)
  })

  it('emits select when clicked', async () => {
    const w = render()
    await w.trigger('click')
    expect(w.emitted('select')).toHaveLength(1)
  })
})
