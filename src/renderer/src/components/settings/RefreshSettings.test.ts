import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryBackend } from '@/lib/persist'
import { initI18n } from '@/composables/useI18n'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import RefreshSettings from './RefreshSettings.vue'

useI18nTestReset()

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await initI18n(['en'])
})

describe('RefreshSettings', () => {
  it('says what refresh does today, without claiming sync accounts refresh', () => {
    const w = mount(RefreshSettings, { attachTo: document.body })
    const text = w.text()
    expect(text).toContain('How often Raven checks your feeds for new articles.')
    expect(text).toContain('Sync accounts aren’t refreshed yet.')
    expect(text).not.toMatch(/while the app is open/i)
    w.unmount()
  })

  it('has a Keep refreshing switch that is on by default and saved when changed', async () => {
    const settings = useSettingsStore()
    const w = mount(RefreshSettings, { attachTo: document.body })
    const toggle = w.get('[data-action="keep-running"]')
    expect(toggle.attributes('aria-checked')).toBe('true')
    expect(w.text()).toContain('Keep refreshing when the window is closed')
    await toggle.trigger('click')
    expect(settings.state.refresh.keepRunning).toBe(false)
    expect(toggle.attributes('aria-checked')).toBe('false')
    w.unmount()
  })

  it('disables the switch when refresh is manual, since nothing runs by itself', async () => {
    const settings = useSettingsStore()
    settings.state.refresh.mode = 'manual'
    const w = mount(RefreshSettings, { attachTo: document.body })
    expect(w.get('[data-action="keep-running"]').attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('does not commit a schedule longer than main accepts, and says it is invalid', async () => {
    const settings = useSettingsStore()
    settings.state.refresh.mode = 'cron'
    const before = settings.state.refresh.cron
    const w = mount(RefreshSettings, { attachTo: document.body })
    await w.get('input[aria-invalid]').setValue(`${'0,'.repeat(55)}000 * * * *`)
    expect(settings.state.refresh.cron).toBe(before)
    expect(w.get('#cron-help').text()).toContain('isn’t valid cron syntax')
    w.unmount()
  })
})
