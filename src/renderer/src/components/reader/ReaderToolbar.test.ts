import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article } from '@shared/types'
import type { FullArticleResult } from '@/lib/fullArticle'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ReaderToolbar from './ReaderToolbar.vue'

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))
vi.mock('vue-sonner', () => ({ toast }))
const { fetchFullArticle } = vi.hoisted(() => ({ fetchFullArticle: vi.fn() }))
vi.mock('@/lib/fullArticle', () => ({ fetchFullArticle }))

let article: Article
let mediaArticle: Article
const openExternal = vi.fn().mockResolvedValue(true)

beforeEach(async () => {
  setActivePinia(createPinia())
  ;(window as unknown as { api: unknown }).api = {
    platform: 'linux',
    openExternal,
    share: vi.fn().mockResolvedValue('unsupported'),
    store: createMemoryBackend(),
    secrets: { set: vi.fn(), has: vi.fn(), delete: vi.fn() }
  }
  await useSettingsStore().init(createMemoryBackend())
  const library = useLibraryStore()
  const backend = await sampleLibraryBackend()
  await library.init(backend)
  const rows = (
    await backend.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 200 })
  ).items
  article = (await library.getArticle(rows[0].id))!
  mediaArticle = (await library.getArticle(rows.find((a) => a.media)!.id))!
})

const mountBar = () =>
  mount(ReaderToolbar, { props: { article }, global: { stubs: { teleport: true } } })

describe('ReaderToolbar', () => {
  it('labels the share, full article and open in browser actions', () => {
    const w = mountBar()
    expect(w.find('button[aria-label="Share"]').exists()).toBe(true)
    expect(w.text()).toContain('Full article')
    expect(w.text()).toContain('Open in browser')
  })

  it('opens the original in the system browser', async () => {
    const w = mountBar()
    await w.get('button[data-action="open-original"]').trigger('click')
    await flushPromises()
    expect(openExternal).toHaveBeenCalledWith(article.url)
  })

  it('toggles favourite on the article', async () => {
    const w = mountBar()
    const library = useLibraryStore()
    const before = library.stateFor(article.id).favourite
    await w.get('button[data-action="favourite"]').trigger('click')
    expect(library.stateFor(article.id).favourite).toBe(!before)
  })

  it('toggles bionic reading for this article only', async () => {
    const w = mountBar()
    const ui = useUiStore()
    await w.get('button[data-action="bionic"]').trigger('click')
    expect(ui.isBionic(article.id)).toBe(true)
    expect(ui.isBionic('another-article')).toBe(false)
  })

  it('hides Full article on podcast and video items, where there is no article to fetch', () => {
    const w = mount(ReaderToolbar, { props: { article: mediaArticle } })
    expect(w.find('[data-action="full-article"]').exists()).toBe(false)
    expect(w.text()).toContain('Open in browser')
  })
})

describe('ReaderToolbar full article button', () => {
  const plain = (): Article => ({ ...article, fullContentHtml: undefined })
  const button = (w: ReturnType<typeof mountBar>) => w.get('[data-action="full-article"]')

  beforeEach(() => {
    toast.mockClear()
    toast.error.mockClear()
    fetchFullArticle.mockReset()
  })

  it('is offered with long feed text and after a failed refresh, and is idle at first', () => {
    const long = { ...plain(), contentHtml: `<p>${'word '.repeat(800)}</p>` }
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) =>
        f.id === article.feedId ? { ...f, status: 'error' as const, lastError: 'timeout' } : f
      )
    }
    const w = mount(ReaderToolbar, {
      props: { article: long },
      global: { stubs: { teleport: true } }
    })
    expect(button(w).attributes('aria-pressed')).toBe('false')
    expect(button(w).attributes('aria-busy')).toBe('false')
  })

  it('is not offered without a web address', () => {
    const w = mount(ReaderToolbar, {
      props: { article: { ...plain(), url: '' } },
      global: { stubs: { teleport: true } }
    })
    expect(w.find('[data-action="full-article"]').exists()).toBe(false)
  })

  it('starts a fetch, shows loading, then on, with no toast', async () => {
    let finish!: (r: FullArticleResult) => void
    fetchFullArticle.mockReturnValue(new Promise<FullArticleResult>((r) => (finish = r)))
    const a = plain()
    const w = mount(ReaderToolbar, { props: { article: a }, global: { stubs: { teleport: true } } })
    await button(w).trigger('click')
    expect(fetchFullArticle).toHaveBeenCalledTimes(1)
    expect(button(w).attributes('aria-busy')).toBe('true')
    expect(button(w).attributes('aria-pressed')).toBe('false')
    finish({ ok: true, html: '<p>Whole thing</p>' })
    await flushPromises()
    expect(button(w).attributes('aria-busy')).toBe('false')
    expect(button(w).attributes('aria-pressed')).toBe('true')
    expect(toast).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('opens on for an article with saved full text and toggles without fetching', async () => {
    const a = { ...article, fullContentHtml: '<p>Saved</p>' }
    const w = mount(ReaderToolbar, { props: { article: a }, global: { stubs: { teleport: true } } })
    expect(button(w).attributes('aria-pressed')).toBe('true')
    await button(w).trigger('click')
    expect(button(w).attributes('aria-pressed')).toBe('false')
    await button(w).trigger('click')
    expect(button(w).attributes('aria-pressed')).toBe('true')
    expect(fetchFullArticle).not.toHaveBeenCalled()
  })

  it('goes back to idle after a failure, without a toast', async () => {
    fetchFullArticle.mockResolvedValue({ ok: false, error: { code: 'timeout' } })
    const w = mount(ReaderToolbar, {
      props: { article: plain() },
      global: { stubs: { teleport: true } }
    })
    await button(w).trigger('click')
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('false')
    expect(button(w).attributes('aria-busy')).toBe('false')
    expect(toast.error).not.toHaveBeenCalled()
  })
})
