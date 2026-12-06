import { flushPromises, mount } from '@vue/test-utils'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSessionLanguage } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { describeSchedule, validateCron } from '@/lib/cron'
import { describeLibraryProblem, describeSaveError } from '@/lib/saveErrors'
import { useI18n } from '@/composables/useI18n'
import { useI18nTestReset } from '@/test/i18nSetup'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import AccountsSettings from './AccountsSettings.vue'
import AppearanceSettings from './AppearanceSettings.vue'
import ProxySettings from './ProxySettings.vue'
import RefreshSettings from './RefreshSettings.vue'

useI18nTestReset()

beforeAll(() => {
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

beforeEach(async () => {
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
  document.body.innerHTML = ''
})

function noEnglish(text: string, words: string[]): void {
  for (const word of words) expect(text, word).not.toContain(word)
}

describe('the remaining Settings pages in a pseudo-language', () => {
  it('brackets the header notice and the refresh page', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(RefreshSettings, { attachTo: document.body })
    await flushPromises()
    noEnglish(w.text(), [
      'Everything here is saved',
      'On an interval',
      'Manually',
      'Current schedule',
      'Every 30 minutes'
    ])
    w.unmount()
  })

  it('translates the cron validation message and keeps the field left to right', async () => {
    useSettingsStore().state.refresh.mode = 'cron'
    await setSessionLanguage('en-XA')
    const w = mount(RefreshSettings, { attachTo: document.body })
    await flushPromises()
    const field = w.get('input')
    expect(field.attributes('dir')).toBe('ltr')
    await field.setValue('* * *')
    await flushPromises()
    const alert = w.get('[role="alert"]').text()
    expect(alert).not.toContain('Use five fields')
    expect(alert).toMatch(/^\[/)
    w.unmount()
  })

  it('brackets the proxy page, with host and port left to right', async () => {
    useSettingsStore().state.proxy.mode = 'manual'
    await setSessionLanguage('en-XA')
    const w = mount(ProxySettings, { attachTo: document.body })
    await flushPromises()
    noEnglish(w.text(), [
      'No proxy',
      'Use system proxy',
      'Protocol',
      'Username',
      'Password',
      'Host'
    ])
    expect(w.get('#proxy-host').attributes('dir')).toBe('ltr')
    expect(w.get('#proxy-port').attributes('dir')).toBe('ltr')
    w.unmount()
  })

  it('brackets the appearance page', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(AppearanceSettings, { attachTo: document.body })
    await flushPromises()
    noEnglish(w.text(), [
      'Follows your computer',
      'Choose what each row shows',
      'Reading',
      'Midnight'
    ])
    w.unmount()
  })

  it('brackets the accounts page, Local’s name included', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(AccountsSettings, { attachTo: document.body })
    await flushPromises()
    noEnglish(w.text(), ['Add account', 'On this computer', 'Stored only on this computer'])
    expect(w.get('[data-account-row="local"]').text()).not.toMatch(/^Local/)
    w.unmount()
  })
})

describe('messages built outside components', () => {
  it('describes a schedule and a cron problem in the language it is given', async () => {
    await setSessionLanguage('en-XA')
    const { t } = useI18n()
    expect(
      describeSchedule({ mode: 'manual', intervalMinutes: 30, cron: '', keepRunning: true }, t)
    ).toMatch(/^\[/)
    const check = validateCron('* *', t)
    expect(check.ok === false && check.error).toMatch(/^\[/)
  })

  it('words save and library notices through the translator it is given', async () => {
    await setSessionLanguage('en-XA')
    const { t } = useI18n()
    expect(describeSaveError(new Error('x'), t).title).toMatch(/^\[/)
    const notice = describeLibraryProblem({ kind: 'corrupt', keptAs: '/d/raven.db.corrupt-1' }, t)
    expect(notice.title).toMatch(/^\[/)
    expect(notice.description).toContain('/d/raven.db.corrupt-1')
  })
})
