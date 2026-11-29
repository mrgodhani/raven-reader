import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SyncAccount } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'

const miniflux: SyncAccount = {
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(createMemoryBackend())
})

describe('the library store across accounts', () => {
  it('shows the sample library as the Local account', () => {
    const library = useLibraryStore()
    expect(library.view.feeds.length).toBe(library.lib.feeds.length)
    expect(library.unreadCount({ kind: 'all' })).toBeGreaterThan(0)
  })

  it('shows only the open account’s feeds, folders and counts', () => {
    const settings = useSettingsStore()
    const library = useLibraryStore()
    settings.state.accounts.push(miniflux)
    settings.state.account = 'miniflux-1'
    expect(library.view.feeds).toEqual([])
    expect(library.folders).toEqual([])
    expect(library.unreadCount({ kind: 'all' })).toBe(0)
    expect(library.accountSummary('local').feeds).toBe(library.lib.feeds.length)
    expect(library.accountSummary('local').unread).toBeGreaterThan(0)
  })

  it('marks only the open account’s articles read', () => {
    const settings = useSettingsStore()
    const library = useLibraryStore()
    const unread = library.unreadCount({ kind: 'all' })
    settings.state.accounts.push(miniflux)
    settings.state.account = 'miniflux-1'
    library.markAllRead({ kind: 'all' })
    settings.state.account = 'local'
    expect(library.unreadCount({ kind: 'all' })).toBe(unread)
  })

  it('forgets an account’s library when the account is removed', () => {
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: [
        ...library.lib.feeds,
        { ...library.lib.feeds[0], id: 'synced', accountId: 'miniflux-1' }
      ]
    }
    library.removeAccount('miniflux-1')
    expect(library.lib.feeds.some((f) => f.id === 'synced')).toBe(false)
    expect(library.lib.feeds.length).toBeGreaterThan(0)
  })
})
