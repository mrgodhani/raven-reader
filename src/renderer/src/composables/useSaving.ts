import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { toast } from 'vue-sonner'
import { useSettingsStore } from '@/stores/settings'
import type { ChangeOutcome } from './useChanges'
import { useManageMessages } from './useManageMessages'

/**
 * One save at a time from a dialog. An answer that comes after it was closed isn't its own any
 * more, and must not touch it if it was opened again: a problem is then said in a message.
 */
export function useSaving(open: Ref<boolean>): {
  isSaving: Ref<boolean>
  save(send: () => Promise<ChangeOutcome>): Promise<ChangeOutcome>
} {
  const settings = useSettingsStore()
  const { problem, isThere } = useManageMessages()
  const isSaving = ref(false)
  let turn = 0
  watch(open, () => {
    turn++
    isSaving.value = false
  })
  onScopeDispose(() => turn++)

  async function save(send: () => Promise<ChangeOutcome>): Promise<ChangeOutcome> {
    const mine = turn
    const accountId = settings.state.account
    isSaving.value = true
    const outcome = await send()
    if (mine === turn) {
      isSaving.value = false
      return outcome
    }
    if (outcome !== 'saved' && outcome !== 'cancelled' && isThere(accountId))
      toast.error(problem(outcome, accountId))
    return 'cancelled'
  }
  return { isSaving, save }
}
