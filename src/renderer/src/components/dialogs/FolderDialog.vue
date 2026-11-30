<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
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
import type { MessageKey } from '@shared/i18n/translate'
import { folderNameProblem } from '@/lib/library'
import { useI18n } from '@/composables/useI18n'
import { useLibraryStore } from '@/stores/library'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ folderId?: string | null }>()
const emit = defineEmits<{ saved: [id: string] }>()

const library = useLibraryStore()
const { t } = useI18n()
const name = ref('')
const error = ref<MessageKey | ''>('')
const editing = computed(() => library.lib.folders.find((f) => f.id === props.folderId) ?? null)

watch(open, (isOpen) => {
  if (!isOpen) return
  name.value = editing.value?.name ?? ''
  error.value = ''
})

function submit(): void {
  const result = editing.value
    ? library.renameFolder(editing.value.id, name.value)
    : library.addFolder(name.value)
  if (!result.ok) {
    error.value = folderNameProblem(result.error)
    return
  }
  const label = name.value.trim()
  toast.success(
    editing.value
      ? t('dialogs.folder.renamed', { name: label })
      : t('dialogs.folder.created', { name: label })
  )
  emit('saved', result.id)
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-[400px]">
      <DialogHeader>
        <DialogTitle class="text-[15px]">{{
          editing ? t('dialogs.folder.renameTitle') : t('dialogs.folder.newTitle')
        }}</DialogTitle>
        <DialogDescription class="text-[13px]">
          {{ editing ? t('dialogs.folder.renameDescription') : t('dialogs.folder.newDescription') }}
        </DialogDescription>
      </DialogHeader>
      <form class="grid gap-2" @submit.prevent="submit">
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
          {{ error ? t(error) : '' }}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" @click="open = false">{{
            t('dialogs.cancel')
          }}</Button>
          <Button type="submit" size="sm">{{
            editing ? t('dialogs.folder.rename') : t('dialogs.folder.create')
          }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
