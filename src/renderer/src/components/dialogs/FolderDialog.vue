<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useChanges, type ChangeOutcome } from '@/composables/useChanges'
import { useI18n } from '@/composables/useI18n'
import { useManageMessages } from '@/composables/useManageMessages'
import { useSaving } from '@/composables/useSaving'
import { useLibraryStore } from '@/stores/library'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  /** The folder to rename; without one the dialog names a new folder. */
  folderId?: string | null
  /** The name to start from, when it isn't the folder's own. */
  startWith?: string
  /** What to do with the name instead, such as moving feeds to the new folder. */
  submit?: (name: string) => Promise<ChangeOutcome>
}>()
const emit = defineEmits<{
  saved: [name: string]
  /** Prevent it to put the focus somewhere other than where it was before the dialog. */
  closeAutoFocus: [event: Event]
}>()

const library = useLibraryStore()
const { t } = useI18n()
const { change } = useChanges()
const { problem } = useManageMessages()
const name = ref('')
const error = ref('')
const { isSaving, save } = useSaving(open)
const folder = computed(() => library.lib.folders.find((f) => f.id === props.folderId) ?? null)
/** Kept from when it opened: a saved rename gives a synced folder another id. */
const isRename = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  isRename.value = Boolean(props.folderId)
  name.value = props.startWith ?? folder.value?.name ?? ''
  error.value = ''
})

function send(label: string): Promise<ChangeOutcome> {
  if (props.submit) return props.submit(label)
  return props.folderId
    ? change({ kind: 'rename', name: label }, [
        { kind: 'rename-folder', folderId: props.folderId, name: label }
      ])
    : change({ kind: 'create', name: label }, [{ kind: 'new-folder', name: label }])
}

async function onSubmit(): Promise<void> {
  if (isSaving.value) return
  const label = name.value.trim()
  const outcome = await save(() => send(label))
  if (outcome === 'saved') {
    emit('saved', label)
    open.value = false
  } else if (outcome !== 'cancelled') error.value = problem(outcome)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="sm:max-w-[400px]"
      @close-auto-focus="(event) => emit('closeAutoFocus', event)"
    >
      <DialogHeader>
        <DialogTitle class="text-[15px]">{{
          isRename ? t('dialogs.folder.renameTitle') : t('dialogs.folder.newTitle')
        }}</DialogTitle>
        <DialogDescription class="text-[13px]">
          {{
            isRename ? t('dialogs.folder.renameDescription') : t('dialogs.folder.newDescription')
          }}
        </DialogDescription>
      </DialogHeader>
      <form class="grid gap-2" @submit.prevent="onSubmit">
        <Label for="folder-name" class="text-[13px]">{{ t('dialogs.name') }}</Label>
        <Input
          id="folder-name"
          v-model="name"
          dir="auto"
          autofocus
          :placeholder="t('dialogs.folder.placeholder')"
          :aria-invalid="Boolean(error)"
          aria-describedby="folder-error"
          @input="error = ''"
        />
        <p id="folder-error" class="min-h-4 text-[12px] text-destructive" role="alert">
          {{ error }}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" @click="open = false">{{
            t('dialogs.cancel')
          }}</Button>
          <Button type="submit" size="sm" :disabled="isSaving">{{
            isRename ? t('dialogs.folder.rename') : t('dialogs.folder.create')
          }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
