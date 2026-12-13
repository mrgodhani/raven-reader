import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { CodedError } from '@shared/errors'
import type { AccountSyncStatus, SyncAccountRef, VerifyInput } from '@shared/sync/types'
import { syncBridge } from '@/lib/backend'
import { mirrorSetting, type MirroredSetting } from '@/lib/mirrorSetting'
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
  let mirror: MirroredSetting | null = null

  const statusOf = (accountId: string): AccountSyncStatus | undefined => statuses.value[accountId]

  /** Plain data only: Pinia state is a Proxy, which Electron's IPC can't clone. */
  const refs = (): SyncAccountRef[] =>
    settings.state.accounts.map((a) => ({
      id: a.id,
      service: a.service,
      serverUrl: a.serverUrl,
      username: a.username
    }))

  /** Sends the list now and rejects if that fails (before `init`, it sends directly). */
  async function pushAccounts(): Promise<void> {
    if (mirror) await mirror.push()
    else await syncBridge().setAccounts(refs())
  }

  function receive(next: AccountSyncStatus): void {
    const before = statuses.value[next.accountId]
    statuses.value = { ...statuses.value, [next.accountId]: { ...next } }
    if (next.phase === 'synced' && next.lastSyncAt !== (before?.lastSyncAt ?? null)) {
      void library.reloadAccount(next.accountId)
    }
  }

  function stopMirror(): void {
    mirror?.stop()
    mirror = null
  }

  /** Never throws: the app mounts after it, so a bridge failure is logged and the reader still opens. */
  async function init(): Promise<void> {
    stopListening?.()
    stopMirror()
    const bridge = syncBridge()
    stopListening = bridge.onStatus(receive)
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
    // Another init may have finished while this one waited: keep only one helper.
    stopMirror()
    mirror = mirrorSetting({
      label: 'sync accounts',
      source: refs,
      send: (list) => syncBridge().setAccounts(list)
    })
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
