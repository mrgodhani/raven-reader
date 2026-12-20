import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { RavenApi } from '@shared/types'
import { initI18n, setSessionLanguage } from '@/composables/useI18n'
import { useWindowControlsPaint } from '@/composables/useWindowControlsPaint'
import { createMemoryBackend } from '@/lib/persist'
import { useAiStore } from '@/stores/ai'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import { bandHeight, WIN32_BAND, WINDOW_CASES } from '@/test/windowInset'
import SettingsPage from './SettingsPage.vue'

// Which views own the colour of the window's buttons (the real composable still runs).
vi.mock('@/composables/useWindowControlsPaint', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/composables/useWindowControlsPaint')>()
  return { ...real, useWindowControlsPaint: vi.fn(real.useWindowControlsPaint) }
})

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

describe('SettingsPage and the window buttons', () => {
  it('owns their colour while Settings is on screen', () => {
    vi.mocked(useWindowControlsPaint).mockClear()
    wrapper = mount(SettingsPage, { attachTo: document.body })
    expect(useWindowControlsPaint).toHaveBeenCalledTimes(1)
  })
})

describe('SettingsPage window-controls band', () => {
  afterEach(() => {
    fakePlatform.value = null
  })

  // The navigation is at the start edge, so the macOS traffic lights (physical top-left) are over
  // it in left to right only, and Windows' caption buttons (physical top-right) in right to left.
  const expected = (c: (typeof WINDOW_CASES)[number]): string | null => {
    if (c.platform === 'darwin' && c.dir === 'ltr') return '38px'
    if (c.platform === 'win32' && c.dir === 'rtl') return WIN32_BAND
    return null
  }
  // The content column's header is at the end edge: under Windows' buttons in left to right, where
  // it grows to their height so the first line of the page starts below them.
  const header = (c: (typeof WINDOW_CASES)[number]): string =>
    c.platform === 'win32' && c.dir === 'ltr' ? WIN32_BAND : ''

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
    const strip = wrapper.get('.overflow-y-auto > .app-drag').element as HTMLElement
    expect(strip.classList.contains('h-[38px]')).toBe(true)
    expect(strip.style.minHeight).toBe(header(c))
  })
})
