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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useI18n } from '@/composables/useI18n'
import { useLibraryStore } from '@/stores/library'

const UNFILED = '__unfiled'
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ feedId: string | null }>()

const library = useLibraryStore()
const { t } = useI18n()
const feed = computed(() => (props.feedId ? library.feedsById.get(props.feedId) : undefined))
const title = ref('')
const url = ref('')
const folder = ref(UNFILED)
const error = ref<{ field: 'title' | 'url'; message: string } | null>(null)

watch(open, (isOpen) => {
  if (!isOpen || !feed.value) return
  title.value = feed.value.title
  url.value = feed.value.url
  folder.value = feed.value.folderId ?? UNFILED
  error.value = null
})

function save(): void {
  if (!feed.value) return
  const result = library.updateFeed(feed.value.id, {
    title: title.value,
    url: url.value,
    folderId: folder.value === UNFILED ? null : folder.value
  })
  if (!result.ok) {
    error.value =
      result.error === 'empty'
        ? { field: 'title', message: t('dialogs.editFeed.emptyName') }
        : result.error === 'duplicate'
          ? { field: 'url', message: t('dialogs.editFeed.duplicate') }
          : { field: 'url', message: t('dialogs.editFeed.invalidUrl') }
    return
  }
  toast.success(t('dialogs.editFeed.updated'))
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-[460px]">
      <DialogHeader>
        <DialogTitle class="text-[15px]">{{ t('dialogs.editFeed.title') }}</DialogTitle>
        <DialogDescription class="text-[13px]">{{
          t('dialogs.editFeed.description')
        }}</DialogDescription>
      </DialogHeader>
      <form class="grid gap-4" @submit.prevent="save">
        <div class="grid gap-2">
          <Label for="edit-title" class="text-[13px]">{{ t('dialogs.name') }}</Label>
          <Input
            id="edit-title"
            v-model="title"
            dir="auto"
            :aria-invalid="error?.field === 'title'"
            @input="error = null"
          />
          <p v-if="error?.field === 'title'" class="text-[12px] text-destructive" role="alert">
            {{ error.message }}
          </p>
        </div>
        <div class="grid gap-2">
          <Label for="edit-url" class="text-[13px]">{{ t('dialogs.editFeed.address') }}</Label>
          <Input
            id="edit-url"
            v-model="url"
            spellcheck="false"
            dir="ltr"
            :aria-invalid="error?.field === 'url'"
            @input="error = null"
          />
          <p v-if="error?.field === 'url'" class="text-[12px] text-destructive" role="alert">
            {{ error.message }}
          </p>
        </div>
        <div class="grid gap-2">
          <Label class="text-[13px]">{{ t('dialogs.folder.label') }}</Label>
          <Select v-model="folder">
            <SelectTrigger class="w-full" :aria-label="t('dialogs.folder.label')"
              ><SelectValue
            /></SelectTrigger>
            <SelectContent>
              <SelectItem :value="UNFILED">{{ t('shell.sidebar.unfiled') }}</SelectItem>
              <SelectItem v-for="f in library.folders" :key="f.id" :value="f.id"
                ><span dir="auto">{{ f.name }}</span></SelectItem
              >
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" @click="open = false">{{
            t('dialogs.cancel')
          }}</Button>
          <Button type="submit" size="sm">{{ t('dialogs.editFeed.save') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
