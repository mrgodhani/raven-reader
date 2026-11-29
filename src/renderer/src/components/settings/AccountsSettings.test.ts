import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncAccount } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AccountsSettings from './AccountsSettings.vue'

const secrets = {
  set: vi.fn(async () => ({ ok: true })),
  has: vi.fn(async () => true),
  delete: vi.fn(async () => undefined)
}

const work: SyncAccount = {
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

beforeEach(async () => {
  setActivePinia(createPinia())
  secrets.set.mockClear()
  secrets.delete.mockClear()
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin', secrets }
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

afterEach(() => {
  document.body.innerHTML = ''
})

const mountPage = () => mount(AccountsSettings, { attachTo: document.body })

async function addMiniflux(w: ReturnType<typeof mountPage>, server: string): Promise<void> {
  await w.get('[data-action="add-account"]').trigger('click')
  await w.get('#sync-server').setValue(server)
  await w.get('#sync-secret').setValue('key-123')
  await w.get('[data-add-account-form]').trigger('submit')
  await flushPromises()
}

describe('AccountsSettings', () => {
  it('lists Local first, always there, with no way to remove it', async () => {
    useSettingsStore().state.accounts.push(work)
    const w = mountPage()
    const rows = w.findAll('[data-account-row]')
    expect(rows.map((r) => r.attributes('data-account-row'))).toEqual(['local', 'miniflux-1'])
    await rows[0].trigger('click')
    expect(w.get('[data-account-details]').text()).toContain('On this computer')
    expect(w.find('[data-action="remove-account"]').exists()).toBe(false)
    w.unmount()
  })

  it('keeps sync optional: the add form waits until asked for', async () => {
    const w = mountPage()
    expect(w.find('[data-add-account-form]').exists()).toBe(false)
    await w.get('[data-action="add-account"]').trigger('click')
    expect(w.find('[data-add-account-form]').exists()).toBe(true)
    w.unmount()
  })

  it('adds several accounts of one service, numbering their names, but not the same one twice', async () => {
    const w = mountPage()
    await addMiniflux(w, 'home.example.com')
    // Miniflux signs in with a key alone, so a second account on the same server is allowed.
    await addMiniflux(w, 'home.example.com')
    const settings = useSettingsStore()
    expect(settings.state.accounts.map((a) => a.serverUrl)).toEqual([
      'https://home.example.com',
      'https://home.example.com'
    ])
    expect(settings.state.accounts.map((a) => a.name)).toEqual([undefined, 'Miniflux 2'])
    expect(secrets.set).toHaveBeenCalledTimes(2)

    const addFeedbin = async (): Promise<void> => {
      await w.get('[data-action="add-account"]').trigger('click')
      await w.findAll('[role="radio"]')[2].trigger('click')
      await flushPromises()
      await w.get('#sync-user').setValue('me@example.com')
      await w.get('#sync-secret').setValue('pw')
      await w.get('[data-add-account-form]').trigger('submit')
      await flushPromises()
    }
    await addFeedbin()
    expect(settings.state.accounts).toHaveLength(3)
    await addFeedbin()
    expect(settings.state.accounts).toHaveLength(3)
    expect(w.text()).toContain('This account is already in Raven.')
    w.unmount()
  })

  it('renames an account, falling back to the service name when cleared', async () => {
    useSettingsStore().state.accounts.push({ ...work })
    const w = mountPage()
    await w.get('[data-account-row="miniflux-1"]').trigger('click')
    const name = w.get('#account-name')
    await name.setValue('Work')
    await name.trigger('change')
    expect(useSettingsStore().state.accounts[0].name).toBe('Work')
    expect(w.get('[data-account-row="miniflux-1"]').text()).toContain('Work')
    await name.setValue('   ')
    await name.trigger('change')
    expect(useSettingsStore().state.accounts[0].name).toBeUndefined()
    expect(w.get('[data-account-row="miniflux-1"]').text()).toContain('Miniflux')
    w.unmount()
  })

  it('removes an account, its key and its library, and returns the reader to Local', async () => {
    const settings = useSettingsStore()
    const library = useLibraryStore()
    settings.state.accounts.push({ ...work })
    settings.state.account = 'miniflux-1'
    library.lib = {
      ...library.lib,
      feeds: [
        ...library.lib.feeds,
        { ...library.lib.feeds[0], id: 'synced', accountId: 'miniflux-1' }
      ]
    }
    const w = mountPage()
    await w.get('[data-account-row="miniflux-1"]').trigger('click')
    await w.get('[data-action="remove-account"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Nothing changes on reader.example.com')
    )
    const confirm = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Remove account'
    )!
    confirm.click()
    await flushPromises()
    expect(secrets.delete).toHaveBeenCalledWith('account.miniflux-1')
    expect(settings.state.accounts).toEqual([])
    expect(settings.state.account).toBe('local')
    expect(library.lib.feeds.some((f) => f.id === 'synced')).toBe(false)
    w.unmount()
  })

  it('opens straight to the add form when the switcher asked for it', () => {
    useUiStore().addAccountRequested = true
    const w = mountPage()
    expect(w.find('[data-add-account-form]').exists()).toBe(true)
    expect(useUiStore().addAccountRequested).toBe(false)
    w.unmount()
  })
})
