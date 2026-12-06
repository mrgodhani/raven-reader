import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { RefreshStatus } from '@shared/types'
import { isSyncable } from '@shared/sync/services'
import { LOCAL_ACCOUNT } from '@/lib/accounts'
import { ravenApi } from '@/lib/backend'
import { bridgeDriver, webDriver, type RefreshDriver } from '@/lib/refreshDriver'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
import { useSyncStore } from './sync'

const IDLE: RefreshStatus = { phase: 'idle', done: 0, total: 0, failed: 0, lastRunAt: null }

/**
 * Where refresh stands, and the way to ask for one. Under Electron the main process owns the schedule
 * and the run; this store tells it the schedule, shows its progress, and reloads the library when a
 * run ends.
 */
export const useRefreshStore = defineStore('refresh', () => {
  const settings = useSettingsStore()
  const library = useLibraryStore()
  const sync = useSyncStore()
  const status = ref<RefreshStatus>({ ...IDLE })
  let driver: RefreshDriver | null = null
  let stopListening: (() => void) | null = null
  let stopWatch: (() => void) | null = null

  /** The open sync account, when its service has an adapter. */
  const syncAccount = computed(() => {
    const account = settings.state.accounts.find((a) => a.id === settings.state.account)
    return account && isSyncable(account.service) ? account : null
  })
  const running = computed(() =>
    syncAccount.value
      ? sync.statusOf(syncAccount.value.id)?.phase === 'syncing'
      : status.value.phase === 'running'
  )
  /** Local, and any sync account whose service has an adapter. */
  const canRefresh = computed(
    () => settings.state.account === LOCAL_ACCOUNT || syncAccount.value !== null
  )
  /** Feeds in the open account whose last check failed. */
  const failingFeeds = computed(() => library.view.feeds.filter((f) => f.status === 'error').length)

  async function init(use?: RefreshDriver): Promise<void> {
    dispose()
    const api = ravenApi()?.refresh
    driver = use ?? (api ? bridgeDriver(api) : webDriver(library))
    status.value = { ...IDLE, ...(await driver.status()) }
    stopListening = driver.onStatus((next) => {
      const finished = status.value.phase === 'running' && next.phase === 'idle'
      status.value = next
      if (finished) void library.reloadAfterRefresh()
    })
    const push = (): void => {
      // Plain data: Pinia state is a Proxy, which Electron's IPC can't clone.
      void driver?.setPrefs({ ...settings.state.refresh })
    }
    push()
    stopWatch = watch(() => ({ ...settings.state.refresh }), push)
  }

  async function refreshNow(): Promise<void> {
    if (!canRefresh.value) return
    if (syncAccount.value) {
      await sync.syncNow(syncAccount.value.id)
      return
    }
    await driver?.now()
  }

  function dispose(): void {
    stopListening?.()
    stopWatch?.()
    stopListening = null
    stopWatch = null
  }

  return { status, running, canRefresh, failingFeeds, init, refreshNow, dispose }
})
