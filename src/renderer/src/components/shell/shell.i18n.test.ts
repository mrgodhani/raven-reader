import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SyncAccount } from '@shared/types'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { createMemoryBackend } from '@/lib/persist'
import { setSessionLanguage } from '@/composables/useI18n'
import { useI18nTestReset } from '@/test/i18nSetup'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import Sidebar from './Sidebar.vue'

useI18nTestReset()

const work = {
  id: 'miniflux-1',
  service: 'miniflux',
  name: 'Work',
  serverUrl: 'https://reader.example.com',
  username: 'me'
} as SyncAccount

beforeEach(async () => {
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

describe('the shell in a pseudo-language', () => {
  it('shows the sidebar labels bracketed in en-XA, leaving feed names alone', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(Sidebar, { global: { stubs: { teleport: true } } })
    const text = w.text()
    expect(text).not.toContain('All articles')
    expect(text).not.toContain('Favourites')
    expect(text).not.toContain('Folders')
    expect(text).toContain('[')
    const open = w.get('button[data-action="open-settings"]')
    expect(open.text()).toMatch(/^\[.*\]$/)
    expect(open.text()).not.toContain('Settings')
    expect(w.find('[aria-label^="["]').exists()).toBe(true)
    for (const folder of useLibraryStore().lib.folders) expect(text).toContain(folder.name)
  })

  it('has no English left in the account switcher or the status line', async () => {
    useSettingsStore().state.accounts.push(work)
    await setSessionLanguage('en-XA')
    const w = mount(Sidebar, { attachTo: document.body })
    await flushPromises()
    const trigger = w.get('[data-account-switcher]')
    expect(trigger.attributes('aria-label')).not.toContain('Switch account')
    expect(w.get('[data-sync-status]').text()).not.toContain('not connected')
    await trigger.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const menu = document.body.textContent ?? ''
    expect(menu).not.toContain('On this computer')
    expect(menu).not.toContain('Add account')
    expect(menu).not.toContain('Manage accounts')
    expect(menu).not.toMatch(/\d+ unread/)
    w.unmount()
  })

  it('has no English left in the Settings navigation', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(SettingsPage, { global: { stubs: { teleport: true } } })
    const nav = w.get('nav')
    expect(nav.attributes('aria-label')).toMatch(/^\[/)
    for (const word of [
      'Back to reading',
      'Feeds & folders',
      'Import & export',
      'Appearance',
      'Proxy'
    ]) {
      expect(nav.text()).not.toContain(word)
    }
    expect(nav.text()).toContain('[')
  })

  it('mirrors the document in ar-XB, which keeps the English words', async () => {
    await setSessionLanguage('ar-XB')
    expect(document.documentElement.dir).toBe('rtl')
    const w = mount(Sidebar, { global: { stubs: { teleport: true } } })
    expect(w.text()).toContain('All articles')
    expect(w.html()).not.toMatch(/\b(pl|pr|ml|mr)-\d|text-left/)
  })
})
