import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import type { CodedError } from '@shared/errors'
import type { AccountSyncStatus, SyncAccountRef, VerifyInput } from '@shared/sync/types'
import { syncBridge } from '@/lib/backend'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'

/**
 * What each sync account is doing, and the way to ask for a sync. The main process owns the run;
 * this store tells it which accounts exist, shows its progress, and reloads an account's library
 * when a sync has brought it new data.
 */
export const useSyncStore = defineStore('sync', () => {
  const settings = useSettingsStore()
  const library = useLibraryStore()
  const statuses = ref<Record<string, AccountSyncStatus>>({})
  let stopListening: (() => void) | null = null
  let stopWatch: (() => void) | null = null

  const statusOf = (accountId: string): AccountSyncStatus | undefined => statuses.value[accountId]

  /** Plain data only: Pinia state is a Proxy, which Electron's IPC can't clone. */
  const refs = (): SyncAccountRef[] =>
    settings.state.accounts.map((a) => ({
      id: a.id,
      service: a.service,
      serverUrl: a.serverUrl,
      username: a.username
    }))

  async function pushAccounts(): Promise<void> {
    await syncBridge().setAccounts(refs())
  }

  /** A push from the watcher or from init: a failure is logged, never thrown at the caller. */
  const pushQuietly = (): Promise<void> =>
    pushAccounts().catch((error) => console.error('Couldn’t send the sync accounts', error))

  function receive(next: AccountSyncStatus): void {
    const before = statuses.value[next.accountId]
    statuses.value = { ...statuses.value, [next.accountId]: { ...next } }
    if (next.phase === 'synced' && next.lastSyncAt !== (before?.lastSyncAt ?? null)) {
      void library.reloadAccount(next.accountId)
    }
  }

  /** Never throws: the app mounts after it, so a bridge failure is logged and the reader still opens. */
  async function init(): Promise<void> {
    stopListening?.()
    stopWatch?.()
    const bridge = syncBridge()
    stopListening = bridge.onStatus(receive)
    stopWatch = watch(
      () => JSON.stringify(refs()),
      () => void pushQuietly()
    )
    try {
      const all = await bridge.status()
      // A broadcast that arrived meanwhile is newer than this answer, so it is kept.
      statuses.value = {
        ...Object.fromEntries(all.map((s) => [s.accountId, { ...s }])),
        ...statuses.value
      }
    } catch (error) {
      console.error('Couldn’t read the sync status', error)
    }
    await pushQuietly()
  }

  async function syncNow(accountId: string): Promise<void> {
    await syncBridge().syncNow(accountId)
  }

  async function verifyAndSave(
    input: VerifyInput
  ): Promise<{ ok: true } | { ok: false; error: CodedError }> {
    return syncBridge().verifyAndSave({ ...input })
  }

  return { statuses, statusOf, init, pushAccounts, syncNow, verifyAndSave }
})
