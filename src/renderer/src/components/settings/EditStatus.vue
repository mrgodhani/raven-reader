<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { Clock } from '@lucide/vue'
import type { ManagedEdit } from '@shared/sync/manage'
import ConfirmDialog from '@/components/dialogs/ConfirmDialog.vue'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n } from '@/composables/useI18n'
import { useManageMessages } from '@/composables/useManageMessages'
import { statusKey } from '@/lib/manageText'
import { useSettingsStore } from '@/stores/settings'

// What a feed's or folder's waiting change will do, and the way to take it back.
const props = defineProps<{
  edit: ManagedEdit
  /**
   * `place` is where this Undo was among the others, for the focus to go to the next one. A prop and
   * not an event: the row is gone by then, and Vue drops what an unmounted component emits.
   */
  afterUndo: (place: number) => void
  /** The change was settled while its Undo had the focus. */
  afterSettle: () => void
}>()

const settings = useSettingsStore()
const { t } = useI18n()
const messages = useManageMessages()
const isAsking = ref(false)
const isUndoing = ref(false)
const button = ref<HTMLButtonElement | null>(null)
const name = computed(() =>
  props.edit.subject === 'folder' ? (props.edit.newName ?? props.edit.name) : props.edit.title
)

function ask(): void {
  if (!props.edit.canUndo || isUndoing.value) return
  if (props.edit.undoAffects > 0) isAsking.value = true
  else void undo()
}

async function undo(): Promise<void> {
  const all = [...document.querySelectorAll('[data-action="undo-edit"]')]
  const place = button.value ? all.indexOf(button.value) : -1
  isUndoing.value = true
  const isUndone = await messages.undo(settings.state.account, props.edit.id)
  isUndoing.value = false
  if (isUndone) props.afterUndo(place)
}

onBeforeUnmount(() => {
  if (!isUndoing.value && button.value === document.activeElement) props.afterSettle()
})
</script>

<template>
  <span class="flex min-w-0 items-start gap-1.5 text-[13px] leading-snug text-muted-foreground">
    <Clock class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
    <span class="min-w-0 text-pretty"
      >{{ t(statusKey(edit)) }}{{ '\u00a0· '
      }}<Tooltip :disabled="edit.canUndo">
        <TooltipTrigger as-child>
          <button
            ref="button"
            type="button"
            data-action="undo-edit"
            class="rounded-sm text-foreground underline underline-offset-2 hover:text-foreground/80 aria-disabled:no-underline aria-disabled:opacity-60"
            :aria-disabled="edit.canUndo ? undefined : 'true'"
            @click="ask"
          >
            {{ t('shell.sidebar.undo') }}
          </button>
        </TooltipTrigger>
        <TooltipContent class="max-w-64">{{ t('manage.status.cantUndo') }}</TooltipContent>
      </Tooltip></span
    >
    <ConfirmDialog
      v-model:open="isAsking"
      :title="t('manage.undoTitle', { name })"
      :description="t('manage.undoDescription', { count: edit.undoAffects })"
      :confirm-label="t('shell.sidebar.undo')"
      @confirm="undo"
    />
  </span>
</template>
