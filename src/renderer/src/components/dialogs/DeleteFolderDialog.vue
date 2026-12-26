<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FolderChoice } from '@shared/sync/manage'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useChanges, type ChangeOutcome } from '@/composables/useChanges'
import { useI18n } from '@/composables/useI18n'
import { useManage } from '@/composables/useManage'
import { useManageMessages } from '@/composables/useManageMessages'
import { useSaving } from '@/composables/useSaving'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  folderId: string | null
  /** Sends the delete another way: a refused one is tried again with the new destination. */
  submit?: (to: FolderChoice | undefined) => Promise<ChangeOutcome>
}>()
const emit = defineEmits<{
  deleted: []
  /** Prevent it to put the focus somewhere other than where it was before the dialog. */
  closeAutoFocus: [event: Event]
}>()

const library = useLibraryStore()
const settings = useSettingsStore()
const { t } = useI18n()
const { rules, isLocal } = useManage()
const { change } = useChanges()
const { names, problem } = useManageMessages()

const name = ref('')
const count = ref(0)
const others = ref<{ id: string; name: string }[]>([])
const to = ref('')
/** The service still has feeds in it that Raven no longer shows there. */
const mustChoose = ref(false)
const error = ref('')
const { isSaving, save } = useSaving(open)

// What it is about is fixed when it opens: the folder leaves the library as soon as the delete is
// saved, while the dialog is still closing.
watch(open, (isOpen) => {
  if (!isOpen) return
  name.value = library.folders.find((f) => f.id === props.folderId)?.name ?? ''
  count.value = props.folderId ? library.feedsIn(props.folderId).length : 0
  others.value = library.folders.filter((f) => f.id !== props.folderId)
  to.value = others.value[0]?.id ?? ''
  mustChoose.value = false
  error.value = ''
})

const asks = computed(() => rules.value.deletedFolderFeeds === 'ask')
const isOnlyFolder = computed(() => asks.value && others.value.length === 0)
const needsPlace = computed(
  () => asks.value && !isOnlyFolder.value && (count.value > 0 || mustChoose.value)
)
const service = computed(() => names(settings.state.account).service)

const description = computed(() => {
  if (isLocal.value) return t('shell.sidebar.deleteDescription')
  const params = { service: service.value }
  if (rules.value.deletedFolderFeeds === 'unfiled') return t('manage.deleteFolder.unfiled', params)
  if (!asks.value) return t('manage.deleteFolder.defaultFolder', params)
  return t(needsPlace.value ? 'manage.deleteFolder.ask' : 'manage.deleteFolder.empty', params)
})

async function confirm(): Promise<void> {
  const { folderId, submit } = props
  if (isSaving.value || isOnlyFolder.value || !folderId) return
  error.value = ''
  const place: FolderChoice | undefined = needsPlace.value ? { id: to.value } : undefined
  const outcome = await save(() =>
    submit
      ? submit(place)
      : change({ kind: 'delete', name: name.value }, [
          { kind: 'delete-folder', folderId, ...(place && { to: place }) }
        ])
  )
  if (outcome === 'saved') {
    emit('deleted')
    open.value = false
  } else if ((outcome === 'needs-folder' || outcome === 'needs-answer') && !needsPlace.value) {
    mustChoose.value = true
  } else if (outcome !== 'cancelled') error.value = problem(outcome)
}
</script>

<template>
  <AlertDialog v-model:open="open">
    <AlertDialogContent
      class="max-w-[420px]"
      @close-auto-focus="(event) => emit('closeAutoFocus', event)"
    >
      <AlertDialogHeader>
        <AlertDialogTitle class="text-[15px]">{{
          t('shell.sidebar.deleteTitle', { name })
        }}</AlertDialogTitle>
        <AlertDialogDescription class="text-[13px] leading-relaxed">{{
          description
        }}</AlertDialogDescription>
      </AlertDialogHeader>
      <div v-if="needsPlace" class="grid gap-2">
        <Label for="delete-folder-to" class="text-[13px]">{{
          count > 0 ? t('manage.deleteFolder.moveTo', { count }) : t('dialogs.folder.label')
        }}</Label>
        <Select v-model="to">
          <SelectTrigger id="delete-folder-to" class="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem v-for="f in others" :key="f.id" :value="f.id"
              ><span dir="auto">{{ f.name }}</span></SelectItem
            >
          </SelectContent>
        </Select>
      </div>
      <p v-if="error" class="text-[12px] text-destructive" role="alert">{{ error }}</p>
      <AlertDialogFooter>
        <AlertDialogCancel :class="buttonVariants({ variant: 'outline', size: 'sm' })">{{
          t('dialogs.cancel')
        }}</AlertDialogCancel>
        <Tooltip :disabled="!isOnlyFolder">
          <TooltipTrigger as-child>
            <button
              type="button"
              data-action="confirm"
              class="aria-disabled:opacity-50"
              :class="buttonVariants({ variant: 'destructive', size: 'sm' })"
              :aria-disabled="isOnlyFolder ? 'true' : undefined"
              :disabled="isSaving"
              @click="confirm"
            >
              {{ needsPlace ? t('manage.deleteFolder.confirm') : t('shell.sidebar.deleteConfirm') }}
            </button>
          </TooltipTrigger>
          <TooltipContent>{{ t('manage.problem.lastFolder', { service }) }}</TooltipContent>
        </Tooltip>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
