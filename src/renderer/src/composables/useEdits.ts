import { computed, type ComputedRef } from 'vue'
import type { ManagedEdit } from '@shared/sync/manage'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'

/** The open account's feed and folder changes, for the rows they belong to. None in Local. */
export function useEdits(): {
  /** Not settled yet: waiting to be sent, or sent and not confirmed. */
  waiting: ComputedRef<ManagedEdit[]>
  refused: ComputedRef<ManagedEdit[]>
  /** The unsettled change of a feed or folder, by Raven's id for it. */
  editOf: (id: string) => ManagedEdit | undefined
} {
  const settings = useSettingsStore()
  const sync = useSyncStore()
  const edits = computed(() => sync.editsOf(settings.state.account))
  const waiting = computed(() => edits.value.filter((e) => e.state !== 'refused'))
  const byId = computed(() => {
    const map = new Map<string, ManagedEdit>()
    for (const edit of waiting.value) {
      const id = edit.subject === 'feed' ? edit.feedId : edit.folderId
      if (id !== undefined) map.set(id, edit)
    }
    return map
  })
  return {
    waiting,
    refused: computed(() => edits.value.filter((e) => e.state === 'refused')),
    editOf: (id) => byId.value.get(id)
  }
}
