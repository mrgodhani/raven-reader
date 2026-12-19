import { beforeAll, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryBackend } from '@/lib/persist'
import { initI18n } from '@/composables/useI18n'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import AppearanceSettings from './AppearanceSettings.vue'

beforeAll(() => {
  // jsdom has no ResizeObserver, which the Slider uses.
  const none = (): undefined => undefined
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = none
      unobserve = none
      disconnect = none
    }
  )
})

useI18nTestReset()

describe('AppearanceSettings', () => {
  it('puts the Language group first, above Theme', async () => {
    await useSettingsStore().init(createMemoryBackend())
    await initI18n(['en'])
    const w = mount(AppearanceSettings, { attachTo: document.body })
    const titles = w.findAll('section h3').map((h) => h.text())
    expect(titles.slice(0, 2)).toEqual(['Language', 'Theme'])
    w.unmount()
  })

  it('labels the reading-size slider Text size', async () => {
    await useSettingsStore().init(createMemoryBackend())
    await initI18n(['en'])
    const w = mount(AppearanceSettings, { attachTo: document.body })
    expect(document.body.querySelector('[aria-label="Text size"]')).not.toBeNull()
    expect(document.body.querySelector('[aria-label="Text and width"]')).toBeNull()
    w.unmount()
  })
})
