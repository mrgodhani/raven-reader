import { flushPromises, mount as rawMount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Article, ArticleSummary, Feed, ListDisplay } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { sanitizeArticleHtml } from '@/lib/sanitize'
import { useI18nTestReset } from '@/test/i18nSetup'
import { bandHeight, inlineInset } from '@/test/windowInset'
import { useLibraryStore } from '@/stores/library'
import { useOpmlImportStore } from '@/stores/opmlImport'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AccountsSettings from '@/components/settings/AccountsSettings.vue'
import ArticleList from '@/components/reader/ArticleList.vue'
import ArticleRow from '@/components/reader/ArticleRow.vue'
import ArticleView from '@/components/reader/ArticleView.vue'
import ReaderToolbar from '@/components/reader/ReaderToolbar.vue'
import FeedsSettings from '@/components/settings/FeedsSettings.vue'
import ImportExportSettings from '@/components/settings/ImportExportSettings.vue'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import Sidebar from '@/components/shell/Sidebar.vue'

// Behaviour that matters in a right-to-left language (spec section 8), checked without needing
// the language itself: the attributes and classes are the same in every interface language.

useI18nTestReset()

// Every wrapper is unmounted after its test, so none renders into a cleared document.
const mounted: VueWrapper[] = []
const mount = ((...args: Parameters<typeof rawMount>) => {
  const w = rawMount(...args)
  mounted.push(w as VueWrapper)
  return w
}) as typeof rawMount

beforeEach(async () => {
  document.body.innerHTML = ''
  ;(window as unknown as { api?: unknown }).api = undefined
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  ;(window as unknown as { api?: unknown }).api = undefined
  document.documentElement.dir = 'ltr'
})

const feed: Feed = {
  id: 'f1',
  title: 'Margins & Measures',
  url: 'https://margins.example/feed',
  siteUrl: 'https://margins.example/',
  folderId: null,
  color: '#2F5D8A',
  kind: 'article',
  status: 'ok'
}
const summary: ArticleSummary = {
  id: 'f1:1',
  feedId: 'f1',
  title: 'The quiet return of the personal website',
  url: 'https://margins.example/a',
  publishedAt: '2026-11-29T07:00:00.000Z',
  summary: 'For a decade the personal website was something you apologised for.'
} as ArticleSummary
const article: Article = {
  ...summary,
  author: 'Ines Okafor',
  contentHtml: '<p>Body</p>'
} as Article
const display: ListDisplay = {
  showSummary: true,
  showThumbnail: true,
  showFeed: true,
  showReadingTime: true
} as ListDisplay

describe('user content follows its own direction (dir="auto")', () => {
  it('article rows: title, summary and feed name', () => {
    const w = mount(ArticleRow, {
      props: { article: summary, feed, read: false, favourite: false, selected: false, display }
    })
    const html = w.html()
    for (const text of [summary.title, summary.summary, feed.title]) {
      const el = w.findAll('span').find((s) => s.text() === text)
      expect(el, text).toBeDefined()
      expect(el!.attributes('dir'), text).toBe('auto')
    }
    expect(html).toContain('dir="auto"')
  })

  it('the search field', async () => {
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    await flushPromises()
    expect(w.get('input[type="search"]').attributes('dir')).toBe('auto')
  })

  it('the article’s feed name, title, author and body', () => {
    const w = mount(ArticleView, { props: { article, feed } })
    expect(w.get('h1').attributes('dir')).toBe('auto')
    expect(w.get('.article-body').attributes('dir')).toBe('auto')
    const author = w.findAll('span').find((s) => s.text() === 'Ines Okafor')
    expect(author?.attributes('dir')).toBe('auto')
    const name = w.findAll('button').find((b) => b.text().includes(feed.title))
    expect(name?.find('[dir="auto"]').exists()).toBe(true)
  })

  it('sidebar folder and feed names', () => {
    const w = mount(Sidebar, { global: { stubs: { teleport: true } } })
    const library = useLibraryStore()
    for (const text of [library.folders[0].name, library.lib.feeds[0].title]) {
      const el = w.findAll('span').find((s) => s.text() === text)
      expect(el, text).toBeDefined()
      expect(el!.attributes('dir'), text).toBe('auto')
    }
  })

  it('the feeds table: names follow their content, host names stay left to right', async () => {
    const w = mount(FeedsSettings, { attachTo: document.body })
    await flushPromises()
    const library = useLibraryStore()
    const row = w.get('tbody tr')
    const first = library.view.feeds.find((f) => row.text().includes(f.title))!
    const title = row.findAll('p').find((p) => p.text() === first.title)
    expect(title?.attributes('dir')).toBe('auto')
    const host = row
      .findAll('p')
      .find((p) => !p.text().includes(first.title) && p.text().includes('.'))
    expect(host?.attributes('dir')).toBe('ltr')
  })

  it('account names', () => {
    useSettingsStore().state.accounts.push({
      id: 'm1',
      service: 'miniflux',
      name: 'Work',
      serverUrl: 'https://reader.example.com',
      username: 'me'
    } as never)
    const w = mount(AccountsSettings, { attachTo: document.body })
    const name = w.findAll('span').find((s) => s.text() === 'Work')
    expect(name?.attributes('dir')).toBe('auto')
  })
})

describe('sanitized article bodies', () => {
  it('give every block its own direction, so a mixed-language article resolves paragraph by paragraph', () => {
    const out = sanitizeArticleHtml(
      '<h2>Title</h2><p>One</p><ul><li>Item</li></ul><blockquote>Quote</blockquote><p>Two <b>bold</b></p>'
    )
    const doc = new DOMParser().parseFromString(out, 'text/html')
    for (const el of doc.body.querySelectorAll('h2, p, ul, li, blockquote')) {
      expect(el.getAttribute('dir'), el.tagName).toBe('auto')
    }
    expect(doc.body.querySelector('b')?.hasAttribute('dir')).toBe(false)
  })

  it('keeps a direction the feed itself set', () => {
    const out = sanitizeArticleHtml('<p dir="rtl">مرحبا</p><p dir="ltr">Hello</p>')
    const doc = new DOMParser().parseFromString(out, 'text/html')
    expect([...doc.body.querySelectorAll('p')].map((p) => p.getAttribute('dir'))).toEqual([
      'rtl',
      'ltr'
    ])
  })

  it('keeps the language a feed set, which a font choice can depend on', () => {
    const out = sanitizeArticleHtml('<p lang="ar">مرحبا</p>')
    expect(out).toContain('lang="ar"')
  })

  it('still removes what it removed before', () => {
    const out = sanitizeArticleHtml('<p onclick="x()">a</p><script>alert(1)</script>')
    expect(out).not.toContain('script')
    expect(out).not.toContain('onclick')
    expect(sanitizeArticleHtml('<a href="javascript:alert(1)">x</a>')).not.toContain('javascript')
  })
})

describe('macOS traffic lights stay top-left, whatever the direction', () => {
  const mac = (): void => {
    ;(window as unknown as { api: unknown }).api = { platform: 'darwin' }
  }

  const toolbarInset = (w: VueWrapper, dir: 'ltr' | 'rtl') =>
    inlineInset(w.get('[role="toolbar"]').element, dir)

  it('the reader toolbar keeps its physical left edge clear in right-to-left on a Mac', async () => {
    mac()
    const { setSessionLanguage } = await import('@/composables/useI18n')
    await setSessionLanguage('ar')
    const w = mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })
    expect(toolbarInset(w, 'rtl').end).toBe('96px')
  })

  describe('Focus inset', () => {
    const bar = async (dir: 'ltr' | 'rtl' = 'ltr') => {
      const ui = useUiStore()
      ui.openArticle(article.id)
      ui.toggleFocus()
      const w = mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })
      return toolbarInset(w, dir)
    }

    it('left to right on a Mac with Focus on clears the traffic lights at the start', async () => {
      mac()
      expect((await bar()).start).toBe('96px')
    })

    it('does not add the start inset with Focus off', () => {
      mac()
      const w = mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })
      expect(toolbarInset(w, 'ltr').start).toBeNull()
    })

    it('right to left with Focus on has no start inset and keeps the end one', async () => {
      mac()
      document.documentElement.dir = 'rtl'
      const { setSessionLanguage } = await import('@/composables/useI18n')
      await setSessionLanguage('ar')
      const inset = await bar('rtl')
      expect(inset.start).toBeNull()
      expect(inset.end).toBe('96px')
    })

    it('on Linux with Focus on has no start inset', async () => {
      ;(window as unknown as { api: unknown }).api = { platform: 'linux' }
      expect((await bar()).start).toBeNull()
    })
  })

  it('and needs nothing extra elsewhere', async () => {
    const { setSessionLanguage } = await import('@/composables/useI18n')
    await setSessionLanguage('ar')
    const w = mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })
    expect(toolbarInset(w, 'rtl').end).toBeNull()
  })

  it('the sidebar and the settings navigation reserve the title-bar band only where the lights are', async () => {
    mac()
    // left to right: the lights sit over the sidebar, so it keeps its band
    const ltr = mount(Sidebar, { global: { stubs: { teleport: true } } })
    expect(bandHeight(ltr.get('aside').element)).toBe('38px')
    // right to left: the sidebar is on the right, away from them, and drops it
    document.documentElement.dir = 'rtl'
    const { setSessionLanguage } = await import('@/composables/useI18n')
    await setSessionLanguage('ar')
    const rtl = mount(Sidebar, { global: { stubs: { teleport: true } } })
    expect(bandHeight(rtl.get('aside').element)).toBeNull()
    const page = mount(SettingsPage, { global: { stubs: { teleport: true } } })
    expect(bandHeight(page.get('nav').element)).toBeNull()
  })
})

describe('the Raven wordmark and the search glyph do not mirror', () => {
  it('has no rtl: flip on them', () => {
    const w = mount(Sidebar, { global: { stubs: { teleport: true } } })
    expect(w.find('img[alt=""]').classes().join(' ')).not.toContain('rtl:')
    const list = mount(ArticleList, { global: { stubs: { teleport: true } } })
    const glyph = list.find('svg.lucide-search')
    expect(glyph.exists()).toBe(true)
    expect(glyph.classes().join(' ')).not.toContain('rtl:')
    void useUiStore
  })
})

describe('technical tokens inside a right-to-left sentence', () => {
  const FSI = String.fromCharCode(0x2068)
  const PDI = String.fromCharCode(0x2069)

  it('keeps each file extension as written, so ".opml" keeps its leading dot', async () => {
    const { setSessionLanguage } = await import('@/composables/useI18n')
    await setSessionLanguage('ar')
    const w = mount(ImportExportSettings, { attachTo: document.body })
    await flushPromises()
    const hint = w
      .findAll('p')
      .find((p) => p.text().includes('MB') || p.text().includes('ميغابايت'))
    expect(hint?.text()).toContain(`${FSI}.opml${PDI}`)
    expect(hint?.text()).toContain(`${FSI}.xml${PDI}`)
  })

  it('reads exactly as before in English', async () => {
    const w = mount(ImportExportSettings, { attachTo: document.body })
    await flushPromises()
    expect(w.text()).toContain('.opml or .xml, up to 5 MB')
  })
})

describe('a chevron that both mirrors and rotates', () => {
  it('the import disclosure points down when open in either direction', () => {
    // A mirrored chevron turned 90 degrees points up, so the mirror is cancelled while open.
    useOpmlImportStore().load(
      'bad.opml',
      '<opml version="2.0"><body><outline type="rss" text="Bad" xmlUrl="ftp://bad.example/feed"/></body></opml>'
    )
    const w = mount(ImportExportSettings, { attachTo: document.body })
    const icon = w.get('details summary svg')
    const classes = icon.classes()
    expect(classes).toContain('rtl:-scale-x-100')
    expect(classes).toContain('group-open:rotate-90')
    expect(classes).toContain('rtl:group-open:scale-x-100')
  })
})
