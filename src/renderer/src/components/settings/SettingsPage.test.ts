import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { RavenApi } from '@shared/types'
import { initI18n, setSessionLanguage } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useAiStore } from '@/stores/ai'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import { bandHeight, WINDOW_CASES } from '@/test/windowInset'
import SettingsPage from './SettingsPage.vue'

// The platform the window-controls tests run as; null leaves the real answer.
const fakePlatform = vi.hoisted(() => ({ value: null as RavenApi['platform'] | null }))
vi.mock('@/lib/backend', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/backend')>()
  return { ...real, platform: () => fakePlatform.value ?? real.platform() }
})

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

describe('SettingsPage window-controls band', () => {
  afterEach(() => {
    fakePlatform.value = null
  })

  // The navigation is at the start edge, so the macOS traffic lights (physical top-left) are over
  // it in left to right only.
  const expected = (c: (typeof WINDOW_CASES)[number]): string | null =>
    c.platform === 'darwin' && c.dir === 'ltr' ? '38px' : null

  it.each(WINDOW_CASES)('$platform $dir, Focus $focus', async (c) => {
    fakePlatform.value = c.platform
    if (c.dir === 'rtl') await setSessionLanguage('ar')
    useUiStore().focus = c.focus
    wrapper = mount(SettingsPage, { attachTo: document.body })
    const nav = wrapper.get('nav').element
    expect(bandHeight(nav)).toBe(expected(c))
    // Without the band, the Back row keeps a small gap from the window's top edge instead.
    const backRow = nav.querySelector(':scope > .min-h-11')!
    expect(backRow.classList.contains('mt-2')).toBe(expected(c) === null)
    // The content column's own drag strip is there on every platform.
    const strip = wrapper.get('.overflow-y-auto > .app-drag').element
    expect(strip.classList.contains('h-[38px]')).toBe(true)
  })
})
