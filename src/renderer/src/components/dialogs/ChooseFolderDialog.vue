<script setup lang="ts">
import { ref, watch } from 'vue'
import type { FolderChoice } from '@shared/sync/manage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { ChangeOutcome } from '@/composables/useChanges'
import { useI18n } from '@/composables/useI18n'
import { useManage } from '@/composables/useManage'
import { useManageMessages } from '@/composables/useManageMessages'
import { useSaving } from '@/composables/useSaving'
import { firstChoice, isChosen } from '@/lib/manage'
import { useLibraryStore } from '@/stores/library'
import FolderPicker from './FolderPicker.vue'

// For a refused change that can only work with another folder.
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  submit: (folder: FolderChoice | undefined) => Promise<ChangeOutcome>
}>()
const emit = defineEmits<{
  /** Prevent it to put the focus somewhere other than where it was before the dialog. */
  closeAutoFocus: [event: Event]
}>()

const library = useLibraryStore()
const { t } = useI18n()
const { rules } = useManage()
const { problem } = useManageMessages()
const folder = ref<FolderChoice | undefined>()
const error = ref('')
const { isSaving, save } = useSaving(open)
const picker = ref<InstanceType<typeof FolderPicker> | null>(null)

watch(open, (isOpen) => {
  if (!isOpen) return
  folder.value = firstChoice(rules.value, library.folders)
  error.value = ''
})

async function onSubmit(): Promise<void> {
  if (isSaving.value || !isChosen(folder.value)) return
  error.value = ''
  if (!(await picker.value?.commit())) return
  const outcome = await save(() => props.submit(folder.value))
  if (outcome === 'saved') open.value = false
  else if (outcome !== 'cancelled') error.value = problem(outcome)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="sm:max-w-[460px]"
      @close-auto-focus="(event) => emit('closeAutoFocus', event)"
    >
      <DialogHeader>
        <DialogTitle class="text-[15px]">{{ t('manage.chooseFolder.title') }}</DialogTitle>
        <DialogDescription class="text-[13px]">{{
          t('manage.chooseFolder.description')
        }}</DialogDescription>
      </DialogHeader>
      <form class="grid gap-4" @submit.prevent="onSubmit">
        <FolderPicker
          ref="picker"
          v-model="folder"
          :error="error"
          :disabled="isSaving"
          select-class="min-w-0 flex-1"
        />
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" @click="open = false">{{
            t('dialogs.cancel')
          }}</Button>
          <Button type="submit" size="sm" :disabled="isSaving || !isChosen(folder)">{{
            t('manage.tryAgain')
          }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
