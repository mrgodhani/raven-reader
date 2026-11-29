import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import ReaderPane from './ReaderPane.vue'

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(createMemoryBackend())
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
