import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { useI18nTestReset } from '@/test/i18nSetup'
import SettingsHeader from './SettingsHeader.vue'

useI18nTestReset()

const base = { title: 'About', description: 'Your version of Raven Reader.' }

describe('SettingsHeader', () => {
  it('says everything is saved when the page gives no notice', () => {
    const w = mount(SettingsHeader, { props: base })
    expect(w.text()).toContain('Everything here is saved.')
  })

  it('shows the page’s own notice in place of the default', () => {
    const w = mount(SettingsHeader, { props: { ...base, notice: 'Checking asks GitHub.' } })
    expect(w.text()).toContain('Checking asks GitHub.')
    expect(w.text()).not.toContain('Everything here is saved.')
  })

  it('shows no notice at all when the page passes null', () => {
    const w = mount(SettingsHeader, { props: { ...base, notice: null } })
    expect(w.text()).not.toContain('Everything here is saved.')
    expect(w.find('p.rounded-md').exists()).toBe(false)
  })
})
