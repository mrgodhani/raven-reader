import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import ArticleList from './ArticleList.vue'

beforeEach(async () => {
  // jsdom has no scrolling; the list scrolls to the top when its source changes.
  Element.prototype.scrollTo = (): void => {}
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(createMemoryBackend())
})

describe('ArticleList across accounts', () => {
  it('lists only the open account’s articles', async () => {
    const w = mount(ArticleList, { global: { stubs: { teleport: true } } })
    expect(w.findAll('[data-article-id]').length).toBeGreaterThan(0)
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'feedbin-1',
      service: 'feedbin',
      serverUrl: 'https://api.feedbin.com',
      username: 'me@example.com',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    settings.state.account = 'feedbin-1'
    await flushPromises()
    expect(w.findAll('[data-article-id]')).toHaveLength(0)
    expect(w.text()).toContain('Feedbin isn’t connected yet')
    expect(w.text()).toContain('feedbin.com')
    await w.get('[data-action="open-local"]').trigger('click')
    expect(settings.state.account).toBe('local')
  })
})
