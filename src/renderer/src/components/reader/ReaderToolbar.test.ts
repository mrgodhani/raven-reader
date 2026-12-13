import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article } from '@shared/types'
import { setBridge } from '@/lib/bridge/port'
import type { FullArticleResult } from '@/lib/fullArticle'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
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
  ;(window as unknown as { api: unknown }).api = { platform: 'linux' }
  setBridge({
    shell: { openExternal, share: vi.fn().mockResolvedValue('unsupported') },
    store: createMemoryBackend(),
    secrets: { set: vi.fn(), has: vi.fn(), delete: vi.fn() }
  })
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

describe('ReaderToolbar Summarise button', () => {
  const longText = (): Article => ({
    ...article,
    fullContentHtml: undefined,
    contentHtml: `<p>${'word '.repeat(400)}</p>`
  })
  const shortText = (url: string): Article => ({
    ...article,
    fullContentHtml: undefined,
    contentHtml: '<p>Short.</p>',
    url
  })
  const mountWith = (a: Article) =>
    mount(ReaderToolbar, { props: { article: a }, global: { stubs: { teleport: true } } })
  const button = (w: ReturnType<typeof mountWith>) => w.find('[data-action="summarise"]')

  function aiReady(): void {
    const settings = useSettingsStore()
    settings.state.ai.enabled = true
    settings.state.ai.provider = 'anthropic'
    settings.state.ai.models.anthropic = 'demo-model'
    useAiStore().status = {
      enabled: true,
      provider: 'anthropic',
      model: 'demo-model',
      hasKey: { anthropic: true, gemini: false, openai: false, openrouter: false },
      keychain: 'ok'
    }
  }

  it('is absent with AI off', () => {
    expect(button(mountWith(longText())).exists()).toBe(false)
  })

  it('is absent with AI on but no key', () => {
    aiReady()
    useAiStore().status = {
      ...useAiStore().status!,
      hasKey: { anthropic: false, gemini: false, openai: false, openrouter: false }
    }
    expect(button(mountWith(longText())).exists()).toBe(false)
  })

  it('is absent for a podcast or video', () => {
    aiReady()
    const media = { ...mediaArticle, contentHtml: `<p>${'word '.repeat(400)}</p>` }
    expect(button(mountWith(media)).exists()).toBe(false)
  })

  it('is absent for short text with no page to fetch', () => {
    aiReady()
    expect(button(mountWith(shortText('feed:local'))).exists()).toBe(false)
  })

  it('is present for long text and for short text with a web address', () => {
    aiReady()
    expect(button(mountWith(longText())).exists()).toBe(true)
    expect(button(mountWith(shortText('https://example.com/a'))).exists()).toBe(true)
  })

  it('sits right after Full article, labelled, idle', () => {
    aiReady()
    const w = mountWith(longText())
    const order = w
      .findAll('[data-action]')
      .map((b) => b.attributes('data-action'))
      .filter((a) => a === 'full-article' || a === 'summarise')
    expect(order).toEqual(['full-article', 'summarise'])
    const share = w.get('button[aria-label="Share"]').element
    expect(
      button(w).element.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(button(w).text()).toBe('Summarise')
    expect(button(w).attributes('aria-label')).toBe('Summarise')
    expect(button(w).attributes('aria-pressed')).toBe('false')
    expect(button(w).attributes('aria-busy')).toBe('false')
  })

  it('follows the summary being on screen', async () => {
    aiReady()
    const a = longText()
    const w = mountWith(a)
    const summary = useAiSummaryStore()
    summary.seedPreview(a.id, 'done')
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('true')
    summary.seedPreview(a.id, 'hidden')
    await flushPromises()
    expect(button(w).attributes('aria-pressed')).toBe('false')
  })

  it.each(['fetching', 'loading', 'streaming'] as const)('reads busy while %s', async (phase) => {
    aiReady()
    const a = longText()
    const w = mountWith(a)
    useAiSummaryStore().seedPreview(a.id, phase)
    await flushPromises()
    expect(button(w).attributes('aria-busy')).toBe('true')
    expect(button(w).find('svg').classes()).toContain('animate-spin')
  })

  it('presses with the article, the shown text and whether a page can be fetched', async () => {
    aiReady()
    const a = longText()
    const w = mountWith(a)
    const press = vi.spyOn(useAiSummaryStore(), 'press').mockImplementation(() => {})
    await button(w).trigger('click')
    expect(press).toHaveBeenCalledWith(a, a.contentHtml, true)
  })
})
