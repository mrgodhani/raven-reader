import { computed, type ComputedRef } from 'vue'
import type { ManageAnswer, ManageChange, ManageReply } from '@shared/sync/manage'
import type { ManageRules } from '@shared/sync/services'
import { LOCAL_ACCOUNT } from '@/lib/accounts'
import { LOCAL_RULES, type LocalChange, type Started } from '@/lib/manage'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useAccounts } from './useAccounts'

/**
 * The one way to change feeds and folders: to Local or to the open sync account, whichever is open.
 * Menus and dialogs go by `rules`, never by which service it is.
 */
export function useManage(): {
  rules: ComputedRef<ManageRules>
  isLocal: ComputedRef<boolean>
  make(changes: LocalChange[]): Promise<Started>
  retry(id: string, answer?: ManageAnswer): Promise<Started>
} {
  const settings = useSettingsStore()
  const library = useLibraryStore()
  const sync = useSyncStore()
  const { management } = useAccounts()
  const isLocal = computed(() => settings.state.account === LOCAL_ACCOUNT)

  const answered = (reply: ManageReply): Started =>
    reply.kind === 'made' ? { kind: 'saved', reply: Promise.resolve(reply) } : reply

  return {
    // Nothing is offered while an account can't be managed, so its rules don't matter then.
    rules: computed(() =>
      management.value.state === 'ready' ? management.value.rules : LOCAL_RULES
    ),
    isLocal,
    async make(changes) {
      if (isLocal.value) return answered(library.manage(changes))
      return sync.edit(settings.state.account, changes satisfies ManageChange[])
    },
    retry: (id, answer) => sync.retryEdit(settings.state.account, id, answer)
  }
}
