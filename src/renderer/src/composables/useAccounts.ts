import { computed, type ComputedRef } from 'vue'
import { LOCAL_ACCOUNT, listAccounts, type AccountEntry } from '@/lib/accounts'
import { useSettingsStore } from '@/stores/settings'

/** Every account, the one open in the reader, and what that account allows right now. */
export function useAccounts(): {
  accounts: ComputedRef<AccountEntry[]>
  current: ComputedRef<AccountEntry>
  hasSyncAccounts: ComputedRef<boolean>
  canAddFeeds: ComputedRef<boolean>
} {
  const settings = useSettingsStore()
  const accounts = computed(() => listAccounts(settings.state.accounts))
  const current = computed(
    () => accounts.value.find((a) => a.id === settings.state.account) ?? accounts.value[0]
  )
  return {
    accounts,
    current,
    hasSyncAccounts: computed(() => accounts.value.length > 1),
    // Sync isn't connected yet, so new feeds can only go to Local.
    canAddFeeds: computed(() => current.value.id === LOCAL_ACCOUNT)
  }
}
