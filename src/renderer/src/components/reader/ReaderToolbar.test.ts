import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article } from '@shared/types'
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

describe('ReaderToolbar on a failing feed', () => {
  const failFeed = (lastError: string): void => {
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) =>
        f.id === article.feedId ? { ...f, status: 'error' as const, lastError } : f
      )
    }
  }

  beforeEach(() => {
    toast.error.mockClear()
  })

  it('says in words why the full article can’t be fetched', async () => {
    failFeed('timeout')
    const w = mountBar()
    await w.get('[data-action="full-article"]').trigger('click')
    expect(toast.error).toHaveBeenCalledWith('Couldn’t fetch the full article', {
      description: 'The site took too long to respond.'
    })
  })

  it('shows an error stored as a sentence, from before codes, as it is', async () => {
    failFeed('The site answered with HTTP 500.')
    const w = mountBar()
    await w.get('[data-action="full-article"]').trigger('click')
    expect(toast.error).toHaveBeenCalledWith('Couldn’t fetch the full article', {
      description: 'The site answered with HTTP 500.'
    })
  })
})
