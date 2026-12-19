import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { initI18n } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useAiStore } from '@/stores/ai'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import SettingsPage from './SettingsPage.vue'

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
  await useAiStore().init()
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

describe('SettingsPage', () => {
  it('lists AI between Appearance and Proxy, and opens it', async () => {
    wrapper = mount(SettingsPage, { attachTo: document.body })
    const labels = wrapper.findAll('nav li button').map((b) => b.text())
    expect(labels).toEqual([
      'Feeds & folders',
      'Import & export',
      'Accounts',
      'Refresh schedule',
      'Appearance',
      'AI',
      'Proxy',
      'About'
    ])
    await wrapper.findAll('nav li button')[5].trigger('click')
    await flushPromises()
    expect(useUiStore().settingsSection).toBe('ai')
    expect(wrapper.text()).toContain('Summaries and catch-ups, written by a model you choose')
    expect(wrapper.text()).toContain('AI requests follow your proxy settings')
  })

  it('ends with About, which shows the version and updates', async () => {
    wrapper = mount(SettingsPage, { attachTo: document.body })
    const buttons = wrapper.findAll('nav li button')
    await buttons[buttons.length - 1].trigger('click')
    await flushPromises()
    expect(useUiStore().settingsSection).toBe('about')
    expect(wrapper.text()).toContain('Your version of Raven Reader, and how it stays up to date.')
  })

  it('returns to the reader on Escape', () => {
    wrapper = mount(SettingsPage, { attachTo: document.body })
    const ui = useUiStore()
    ui.view = 'settings'
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(ui.view).toBe('reader')
  })

  it('ignores Escape while a dialog is open', () => {
    wrapper = mount(SettingsPage, { attachTo: document.body })
    const ui = useUiStore()
    ui.view = 'settings'
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    dialog.remove()
    expect(ui.view).toBe('settings')
  })
})
