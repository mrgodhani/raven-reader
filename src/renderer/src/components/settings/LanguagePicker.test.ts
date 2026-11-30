import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { Settings } from '@shared/types'
import { LOCALES } from '@shared/i18n/locales'
import { PSEUDO_LOCALES } from '@shared/i18n/pseudo'
import { createMemoryBackend } from '@/lib/persist'
import { initI18n } from '@/composables/useI18n'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import LanguagePicker from './LanguagePicker.vue'

beforeAll(() => {
  // jsdom lacks what the Select's trigger and list call when they open.
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.scrollIntoView ??= () => {}
})

useI18nTestReset()
afterEach(() => {
  vi.unstubAllEnvs()
  document.body.innerHTML = ''
})

async function mountPicker(
  language: Settings['language'] = 'en',
  preferred: readonly string[] = ['en']
): Promise<VueWrapper> {
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend({ settings: { language } }))
  await initI18n(preferred)
  return mount(LanguagePicker, { attachTo: document.body })
}

const trigger = (): HTMLElement => document.querySelector<HTMLElement>('[role="combobox"]')!

async function open(): Promise<void> {
  trigger().dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerType: 'mouse' }))
  await flushPromises()
}

const options = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="option"]')]

async function choose(text: string): Promise<void> {
  const item = options().find((o) => o.textContent?.includes(text))!
  item.click()
  await flushPromises()
}

describe('LanguagePicker', () => {
  it('shows the group title and description from the catalog', async () => {
    const w = await mountPicker()
    expect(w.get('h3').text()).toBe('Language')
    expect(w.text()).toContain('Menus, buttons and messages.')
    w.unmount()
  })

  it('names the trigger from the title and keeps it 36px, at most 20rem wide', async () => {
    const w = await mountPicker()
    expect(trigger().getAttribute('aria-label')).toBe('Language')
    expect(trigger().className).toMatch(/\bh-9\b/)
    expect(trigger().className).toMatch(/\bw-full\b/)
    expect(trigger().className).toMatch(/\bmax-w-80\b/)
    w.unmount()
  })

  it('lists System, then the 15 languages in the fixed order, each endonym with its own lang', async () => {
    const w = await mountPicker('en')
    await open()
    const items = options()
    expect(items).toHaveLength(1 + LOCALES.length + PSEUDO_LOCALES.length)
    expect(items[0].textContent).toContain('System (English)')
    LOCALES.forEach((locale, i) => {
      const span = items[i + 1].querySelector<HTMLElement>(`[lang="${locale.code}"]`)
      expect(span?.textContent, locale.code).toBe(locale.endonym)
      expect(span?.getAttribute('dir')).toBe(locale.dir)
    })
    expect(document.querySelector('[data-slot="select-separator"]')).not.toBeNull()
    w.unmount()
  })

  it('adds the name in the interface language, except where it equals the endonym', async () => {
    const w = await mountPicker('en')
    await open()
    const byCode = (code: string): string =>
      options()[LOCALES.findIndex((l) => l.code === code) + 1].textContent!
    expect(byCode('de')).toBe('DeutschGerman')
    expect(byCode('zh-TW')).toContain('Traditional Chinese')
    expect(byCode('en')).toBe('English')
    const secondary = options()[3].querySelectorAll('span')
    expect([...secondary].some((s) => s.className.includes('text-[12px]'))).toBe(false)
    w.unmount()
  })

  it('shows the resolved language on the System item, wherever System would land', async () => {
    const w = await mountPicker('system', ['de-AT', 'en'])
    expect(trigger().textContent?.trim()).toMatch(/\(Deutsch\)$/)
    await open()
    expect(options()[0].textContent?.trim()).toMatch(/\(Deutsch\)$/)
    w.unmount()
  })

  it('uses only logical spacing and placement on the items and their check', async () => {
    const w = await mountPicker('en')
    await open()
    const physical = /(^|[\s:])-?(p[lr]|m[lr]|left|right)-|text-(left|right)/
    for (const item of options()) {
      for (const el of [item, ...item.querySelectorAll('span')]) {
        expect(el.getAttribute('class') ?? '', item.textContent ?? '').not.toMatch(physical)
      }
    }
    w.unmount()
  })

  it('shows only the endonym of the chosen language on the trigger', async () => {
    const w = await mountPicker('de')
    expect(trigger().textContent?.trim()).toBe('Deutsch')
    w.unmount()
  })

  it('switches immediately on choosing: setting, <html lang>, title, same component', async () => {
    const w = await mountPicker('en')
    const settings = useSettingsStore()
    await open()
    await choose('Deutsch')
    await vi.waitFor(() => expect(settings.state.language).toBe('de'))
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('de'))
    await flushPromises()
    expect(w.get('h3').text()).toBe('Sprache')
    expect(trigger().getAttribute('aria-label')).toBe('Sprache')
    expect(w.exists()).toBe(true)
    expect(document.querySelector('[role="status"], [data-sonner-toast]')).toBeNull()
    w.unmount()
  })

  it('stays in step when the language changes elsewhere', async () => {
    const w = await mountPicker('en')
    useSettingsStore().state.language = 'fr'
    await vi.waitFor(() => expect(w.get('h3').text()).toBe('Langue'))
    expect(trigger().textContent?.trim()).toBe('Français')
    w.unmount()
  })

  it('lists the two pseudo-languages under "Development" in a development build', async () => {
    const w = await mountPicker('en')
    await open()
    expect(document.body.textContent).toContain('Development')
    const labels = options().map((o) => o.textContent)
    for (const p of PSEUDO_LOCALES) expect(labels).toContain(p.label)
    w.unmount()
  })

  it('has no Development group in a release build', async () => {
    vi.stubEnv('DEV', false)
    const w = await mountPicker('en')
    await open()
    expect(document.body.textContent).not.toContain('Development')
    expect(options()).toHaveLength(1 + LOCALES.length)
    w.unmount()
  })

  it('lets a pseudo-language be chosen', async () => {
    const w = await mountPicker('en')
    await open()
    await choose('Pseudo (RTL)')
    await vi.waitFor(() => expect(useSettingsStore().state.language).toBe('ar-XB'))
    w.unmount()
  })
})
