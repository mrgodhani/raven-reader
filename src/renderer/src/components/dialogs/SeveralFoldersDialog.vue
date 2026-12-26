<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from '@/composables/useI18n'
import { useFolderQuestionStore, type FolderQuestion } from '@/stores/folderQuestion'
import ConfirmDialog from './ConfirmDialog.vue'

// Asked before a move takes feeds out of folders Raven doesn't show. App mounts it once, over
// whichever dialog or menu the move was made in.
const question = useFolderQuestionStore()
const { t, format } = useI18n()

/** Kept while the dialog closes, so its words don't go before it does. */
const shown = ref<FolderQuestion | null>(question.open)
watch(
  () => question.open,
  (next) => {
    if (next) shown.value = next
  }
)

const copy = computed(() => {
  if (!shown.value) return { title: '', description: '', confirm: '' }
  const { name, count, to: folder, service } = shown.value
  const folders = format.value.list(shown.value.folders)
  const confirm = t('manage.severalFolders.confirm', { folder })
  if (name !== undefined)
    return {
      title: t('manage.severalFolders.title', { name }),
      description: t('manage.severalFolders.description', { name, folders, service, folder }),
      confirm
    }
  return {
    title: t('manage.severalFolders.titleMany'),
    description: t('manage.severalFolders.descriptionMany', { count, folders, service, folder }),
    confirm
  }
})
</script>

<template>
  <ConfirmDialog
    :open="question.open !== null"
    :title="copy.title"
    :description="copy.description"
    :confirm-label="copy.confirm"
    @update:open="(open) => !open && question.answer(false)"
    @confirm="question.answer(true)"
  />
</template>
