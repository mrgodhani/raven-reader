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
import { useLibraryStore } from '@/stores/library'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ folderId?: string | null }>()
const emit = defineEmits<{ saved: [id: string] }>()

const library = useLibraryStore()
const name = ref('')
const error = ref('')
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
    error.value =
      result.error === 'empty'
        ? 'Give the folder a name.'
        : 'You already have a folder with that name.'
    return
  }
  toast.success(editing.value ? `Renamed to ${name.value.trim()}` : `Created ${name.value.trim()}`)
  emit('saved', result.id)
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-[400px]">
      <DialogHeader>
        <DialogTitle class="text-[15px]">{{
          editing ? 'Rename folder' : 'New folder'
        }}</DialogTitle>
        <DialogDescription class="text-[13px]">
          {{
            editing ? 'Feeds in this folder stay where they are.' : 'Group feeds you read together.'
          }}
        </DialogDescription>
      </DialogHeader>
      <form class="grid gap-2" @submit.prevent="submit">
        <Label for="folder-name" class="text-[13px]">Name</Label>
        <Input
          id="folder-name"
          v-model="name"
          autofocus
          placeholder="e.g. Design"
          :aria-invalid="Boolean(error)"
          aria-describedby="folder-error"
          @input="error = ''"
        />
        <p id="folder-error" class="min-h-4 text-[12px] text-destructive" role="alert">
          {{ error }}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" @click="open = false">Cancel</Button>
          <Button type="submit" size="sm">{{ editing ? 'Rename' : 'Create folder' }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
