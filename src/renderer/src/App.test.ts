import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { initI18n } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useAiStore } from '@/stores/ai'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import App from './App.vue'

useI18nTestReset()

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  Element.prototype.scrollTo = vi.fn()
})

let wrapper: VueWrapper | undefined
beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await initI18n(['en'])
  await useAiStore().init({ desktop: false })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''
})

const mountApp = (): VueWrapper =>
  mount(App, { attachTo: document.body, global: { stubs: { AppShell: true } } })

describe('App', () => {
  it('shows the reader without loading Settings or the Add feed dialog', async () => {
    wrapper = mountApp()
    await flushPromises()
    expect(wrapper.find('nav li button').exists()).toBe(false)
    expect(document.body.textContent).not.toContain('Add a feed')
  })

  it('loads Settings when the reader opens it', async () => {
    wrapper = mountApp()
    useUiStore().openSettings()
    await vi.waitFor(() => expect(wrapper!.text()).toContain('Feeds & folders'))
  })

  it('loads the Add feed dialog when the reader opens it', async () => {
    wrapper = mountApp()
    useUiStore().addFeedOpen = true
    await vi.waitFor(() => expect(document.body.textContent).toContain('Add'))
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })
})
