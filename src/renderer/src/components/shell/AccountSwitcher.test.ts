import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import AccountSwitcher from './AccountSwitcher.vue'

beforeEach(async () => {
  setActivePinia(createPinia())
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
  settings.state.accounts.push({
    id: 'feedbin-1',
    service: 'feedbin',
    serverUrl: 'https://api.feedbin.com',
    username: 'me@example.com',
    hasSecret: true,
    addedAt: '2026-11-29T10:00:00Z'
  })
})

async function openMenu(): Promise<ReturnType<typeof mount>> {
  const w = mount(AccountSwitcher, { attachTo: document.body })
  await w.get('[data-account-switcher]').trigger('keydown', { key: 'Enter' })
  await flushPromises()
  return w
}

describe('AccountSwitcher', () => {
  it('marks an account that needs signing in, and only that one', async () => {
    useSyncStore().statuses['feedbin-1'] = {
      accountId: 'feedbin-1',
      phase: 'needs-sign-in',
      lastSyncAt: null,
      error: null,
      pending: 0,
      waitingEdits: 0,
      refusedEdits: 0,
      canManage: true
    }
    const w = await openMenu()
    const badge = document.querySelector('[data-needs-sign-in="feedbin-1"]')
    expect(badge?.textContent).toContain('Needs sign-in')
    expect(document.querySelector('[data-needs-sign-in="local"]')).toBeNull()
    w.unmount()
  })

  it('shows no badge for an account that is syncing normally', async () => {
    useSyncStore().statuses['feedbin-1'] = {
      accountId: 'feedbin-1',
      phase: 'synced',
      lastSyncAt: '2026-12-01T10:00:00Z',
      error: null,
      pending: 0,
      waitingEdits: 0,
      refusedEdits: 0,
      canManage: true
    }
    const w = await openMenu()
    expect(document.querySelector('[data-needs-sign-in]')).toBeNull()
    w.unmount()
  })
})
