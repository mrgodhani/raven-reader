import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ReaderPane from './ReaderPane.vue'

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

describe('ReaderPane with nothing selected', () => {
  it('counts unread across the open account', () => {
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    expect(w.text()).toMatch(/\d+ unread across your library/)
  })

  it('never calls an account that hasn’t synced “caught up”', () => {
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'miniflux-1',
      service: 'miniflux',
      serverUrl: 'https://reader.example.com',
      username: '',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    settings.state.account = 'miniflux-1'
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    expect(w.text()).not.toMatch(/caught up/i)
    expect(w.text()).toContain('Nothing to read in Miniflux yet')
  })
})

describe('ReaderPane when an article can’t be loaded', () => {
  it('stops showing the previous article instead of leaving it beside the new selection', async () => {
    // jsdom has no Element.scrollTo.
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
    const library = useLibraryStore()
    const ui = useUiStore()
    const first = (
      await library.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 2 })
    ).items
    const w = mount(ReaderPane, { global: { stubs: { teleport: true } } })
    ui.selectedId = first[0].id
    await flushPromises()
    expect(w.text()).toContain(first[0].title)

    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(library, 'getArticle').mockRejectedValueOnce(new Error('IPC failed'))
    ui.selectedId = first[1].id
    await flushPromises()
    expect(w.text()).not.toContain(first[0].title)
  })
})
