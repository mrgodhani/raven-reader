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
      'Rules',
      'Import & export',
      'Accounts',
      'Refresh schedule',
      'Appearance',
      'AI',
      'Proxy',
      'About'
    ])
    await wrapper.findAll('nav li button')[6].trigger('click')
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
  // The content column's header is at the end edge: under Windows' buttons in left to right.
  // Windows paints them as an opaque block, so there the header is a solid strip at their height
  // above the scroller, and neither the page nor its scrollbar runs under them.
  const underCaptionButtons = (c: (typeof WINDOW_CASES)[number]): boolean =>
    c.platform === 'win32' && c.dir === 'ltr'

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
    const column = nav.nextElementSibling as HTMLElement
    if (underCaptionButtons(c)) {
      // A fixed strip, then the scroller: the strip is a sibling before it, not inside it.
      expect(column.classList.contains('overflow-y-auto')).toBe(false)
      const [strip, scroller] = [...column.children] as HTMLElement[]
      expect([...strip.classList]).toEqual(
        expect.arrayContaining(['app-drag', 'shrink-0', 'bg-background'])
      )
      expect(strip.style.height).toBe(WIN32_BAND)
      // With the overlay off (full screen) it falls back to the 38 px strip, not an 8 px band.
      expect(strip.classList.contains('min-h-[38px]')).toBe(true)
      expect([...scroller.classList]).toEqual(
        expect.arrayContaining(['min-h-0', 'flex-1', 'overflow-y-auto'])
      )
      expect(scroller.querySelector(':scope > .app-drag')).toBeNull()
      // The strip is taller than the 38 px one, so the page's own top padding shrinks to match.
      expect(scroller.firstElementChild!.classList.contains('pt-1')).toBe(true)
    } else {
      // Everywhere else: today's transparent sticky strip inside the one scroller.
      expect(column.classList.contains('overflow-y-auto')).toBe(true)
      const strip = column.firstElementChild as HTMLElement
      expect([...strip.classList]).toEqual(
        expect.arrayContaining(['app-drag', 'sticky', 'top-0', 'h-[38px]', 'bg-background/0'])
      )
      expect(strip.getAttribute('style')).toBeNull()
      expect(strip.nextElementSibling!.classList.contains('pt-4')).toBe(true)
    }
  })
})
