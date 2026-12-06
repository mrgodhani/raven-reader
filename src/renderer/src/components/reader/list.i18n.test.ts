import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import type { ArticleSummary, Feed, ListDisplay } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { setSessionLanguage } from '@/composables/useI18n'
import { useI18nTestReset } from '@/test/i18nSetup'
import { useArticleListStore } from '@/stores/articleList'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ArticleList from './ArticleList.vue'
import ArticleRow from './ArticleRow.vue'
import ListDisplayMenu from './ListDisplayMenu.vue'

useI18nTestReset()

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
  publishedAt: new Date(2026, 10, 28, 9, 14).toISOString(),
  summary: 'People started writing at home again.',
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

const row = (extra: Partial<ArticleSummary> = {}) =>
  mount(ArticleRow, {
    props: {
      article: { ...article, ...extra },
      feed,
      read: false,
      favourite: true,
      selected: false,
      display: all,
      now: new Date(2026, 10, 28, 10, 30)
    }
  })

beforeEach(async () => {
  Element.prototype.scrollTo = (): void => {}
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

describe('the article list in a pseudo-language', () => {
  it('leaves no English in the header, search field or empty state', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    const group = w.get('[role="group"]').text()
    expect(group).not.toMatch(/Unread|All/)
    expect(group).toContain('[')
    expect(w.text()).not.toMatch(/\d+ unread/)
    const search = w.get('input[type="search"]')
    expect(search.attributes('placeholder')).toMatch(/^\[/)
    expect(search.attributes('aria-label')).toMatch(/^\[/)
    expect(w.get('section').attributes('aria-label')).toMatch(/^\[/)
    expect(w.get('[role="group"]').attributes('aria-label')).toMatch(/^\[/)
    expect(w.find('button[aria-label="Mark all as read"]').exists()).toBe(false)
    useUiStore().query = 'zzzqqq'
    await flushPromises()
    expect(w.text()).not.toContain('Search looks at')
    expect(w.text()).not.toContain('Clear search')
  })

  it('translates the header title for every kind of source and keeps real names as they are', async () => {
    await setSessionLanguage('en-XA')
    const ui = useUiStore()
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    const title = async (source: typeof ui.source): Promise<string> => {
      ui.source = source
      await flushPromises()
      return w.get('h1').text()
    }
    for (const kind of ['all', 'today', 'favourites'] as const) {
      expect(await title({ kind }), kind).toMatch(/^\[.*\]$/)
    }
    // A folder or feed that is no longer there still gets a title, in the interface language.
    expect(await title({ kind: 'folder', id: 'no-such-folder' })).toMatch(/^\[.*\]$/)
    expect(await title({ kind: 'feed', id: 'no-such-feed' })).toMatch(/^\[.*\]$/)
    // A folder's own name is the reader's data and is never translated.
    const folder = useLibraryStore().folders[0]
    expect(await title({ kind: 'folder', id: folder.id })).toBe(folder.name)
  })

  it('brackets the row label and the reading time', async () => {
    await setSessionLanguage('en-XA')
    const w = row()
    expect(w.attributes('aria-label')).not.toContain('Unread.')
    expect(w.attributes('aria-label')).not.toContain('Favourite.')
    expect(w.text()).not.toMatch(/\bmin\b/)
    expect(w.text()).toContain('[')
  })

  it('brackets the display menu', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ListDisplayMenu, { attachTo: document.body })
    useUiStore().displayMenuOpen = true
    await flushPromises()
    const body = document.body.textContent ?? ''
    for (const word of ['Show in list', 'Summary', 'Thumbnail', 'Reading time', 'Appearance']) {
      expect(body).not.toContain(word)
    }
    expect(w.get('button').attributes('aria-label')).toMatch(/^\[/)
    w.unmount()
  })
})

describe('the article row in other languages', () => {
  it('pluralises the reading time and keeps English unchanged', async () => {
    expect(row({ readingMinutes: 1 }).text()).toContain('1 min')
    expect(row({ readingMinutes: 3 }).text()).toContain('3 min')
  })

  it('re-renders on a language switch without remounting', async () => {
    const w = row()
    expect(w.get('time').text()).toBe('1h ago')
    expect(w.text()).toContain('3 min')
    await setSessionLanguage('en-XA')
    await nextTick()
    expect(w.get('time').text()).not.toBe('1h ago')
    expect(w.text()).toContain('3 ṁîñ')
    expect(w.text()).not.toContain('3 min')
    await setSessionLanguage('en')
    await nextTick()
    expect(w.get('time').text()).toBe('1h ago')
    expect(w.text()).toContain('3 min')
  })

  it('counts unread articles through the plural message', async () => {
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    expect(w.text()).toMatch(/\d+ unread/)
    expect(useArticleListStore().loaded).toBe(true)
  })
})
