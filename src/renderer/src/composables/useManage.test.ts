import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MANAGE_RULES, SERVICES } from '@shared/sync/services'
import { setBridge } from '@/lib/bridge/port'
import { WEB } from '@/lib/bridge/web'
import { LOCAL_RULES } from '@/lib/manage'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useAccounts } from './useAccounts'
import { useManage } from './useManage'

const { feedbin } = SERVICES
beforeEach(async () => {
  setActivePinia(createPinia())
  SERVICES.feedbin = { ...feedbin, manage: MANAGE_RULES.feedbin }
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend())
  settings.state.accounts.push({
    id: 'feedbin-1',
    service: 'feedbin',
    serverUrl: '',
    username: '',
    hasSecret: true,
    addedAt: '2026-11-29T10:00:00Z'
  })
  await useLibraryStore().init(await sampleLibraryBackend())
})
afterEach(() => {
  SERVICES.feedbin = feedbin
})

describe('useManage', () => {
  it('changes Local’s library while Local is open, and sends nothing', async () => {
    const edit = vi.fn(WEB.sync.edit)
    setBridge({ sync: { ...WEB.sync, edit } })
    const { make, rules } = useManage()
    expect(rules.value).toEqual(LOCAL_RULES)
    const started = await make([{ kind: 'new-folder', name: 'Fresh' }])
    expect(started.kind === 'saved' && (await started.reply)).toEqual({
      kind: 'made',
      results: [{ state: 'done' }]
    })
    expect(useLibraryStore().folders.map((f) => f.name)).toContain('Fresh')
    expect(await make([{ kind: 'new-folder', name: 'Fresh' }])).toEqual({
      kind: 'failed',
      why: 'name-taken'
    })
    expect(edit).not.toHaveBeenCalled()
  })

  it('sends the change to the account that is open, by its service’s rules', async () => {
    const edit = vi.fn(async () => ({ kind: 'made' as const, results: [] }))
    setBridge({ sync: { ...WEB.sync, edit } })
    useSettingsStore().state.account = 'feedbin-1'
    const { make, rules, isLocal } = useManage()
    const { canManage, management } = useAccounts()
    expect([canManage.value, management.value.state]).toEqual([false, 'after-sync'])
    useSyncStore().statuses = {
      'feedbin-1': {
        accountId: 'feedbin-1',
        phase: 'synced',
        lastSyncAt: null,
        error: null,
        pending: 0,
        waitingEdits: 0,
        refusedEdits: 0,
        canManage: true
      }
    }
    expect([isLocal.value, canManage.value, rules.value]).toEqual([
      false,
      true,
      MANAGE_RULES.feedbin
    ])
    const change = { kind: 'unsubscribe', feedId: 'feedbin-1:f:1' } as const
    const local = useLibraryStore().lib
    expect((await make([change])).kind).toBe('saved')
    expect(edit).toHaveBeenCalledWith('feedbin-1', [change])
    expect(useLibraryStore().lib.feeds).toEqual(local.feeds)
  })
})
