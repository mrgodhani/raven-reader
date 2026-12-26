import { computed, type ComputedRef } from 'vue'
import { listAccounts, type AccountEntry } from '@/lib/accounts'
import { managementOf, type Management } from '@/lib/manage'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'

/** Every account, the one open in the reader, and what that account allows right now. */
export function useAccounts(): {
  accounts: ComputedRef<AccountEntry[]>
  current: ComputedRef<AccountEntry>
  hasSyncAccounts: ComputedRef<boolean>
  /** What may be done with the open account's feeds and folders. */
  management: ComputedRef<Management>
  canManage: ComputedRef<boolean>
} {
  const settings = useSettingsStore()
  const sync = useSyncStore()
  const accounts = computed(() => listAccounts(settings.state.accounts))
  const current = computed(
    () => accounts.value.find((a) => a.id === settings.state.account) ?? accounts.value[0]
  )
  const management = computed(() => managementOf(current.value, sync.statusOf(current.value.id)))
  return {
    accounts,
    current,
    hasSyncAccounts: computed(() => accounts.value.length > 1),
    management,
    canManage: computed(() => management.value.state === 'ready')
  }
}
