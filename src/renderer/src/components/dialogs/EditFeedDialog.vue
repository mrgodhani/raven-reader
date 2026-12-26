<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useChanges } from '@/composables/useChanges'
import { useI18n } from '@/composables/useI18n'
import { useManage } from '@/composables/useManage'
import { useManageMessages } from '@/composables/useManageMessages'
import { useSaving } from '@/composables/useSaving'
import { isNameProblem } from '@/lib/manageText'
import { useLibraryStore } from '@/stores/library'
import FolderPicker from './FolderPicker.vue'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ feedId: string | null }>()
const emit = defineEmits<{
  /** Prevent it to put the focus somewhere other than where it was before the dialog. */
  closeAutoFocus: [event: Event]
}>()

const library = useLibraryStore()
const { t } = useI18n()
const { rules, isLocal } = useManage()
const { change } = useChanges()
const { problem } = useManageMessages()
const feed = computed(() => (props.feedId ? library.feedsById.get(props.feedId) : undefined))
const title = ref('')
const url = ref('')
const folder = ref<FolderChoice | undefined>()
const error = ref<{ field: 'title' | 'url' | 'folder'; message: string } | null>(null)
const { isSaving, save } = useSaving(open)
const picker = ref<InstanceType<typeof FolderPicker> | null>(null)
/** What it was when the dialog opened: another app can change the feed while it is open. */
let opened: { title: string; folder: FolderChoice | undefined } = { title: '', folder: undefined }

/** Where the feed is now. In no folder means the server's own where every feed must be in one. */
const currentFolder = (): FolderChoice | undefined =>
  feed.value?.folderId ? { id: feed.value.folderId } : rules.value.unfiled ? null : undefined

watch(open, (isOpen) => {
  if (!isOpen || !feed.value) return
  opened = { title: feed.value.title, folder: currentFolder() }
  title.value = opened.title
  url.value = feed.value.url
  folder.value = opened.folder
  error.value = null
})

function saveLocal(id: string): void {
  const result = library.updateFeed(id, {
    title: title.value,
    url: url.value,
    folderId: folder.value && 'id' in folder.value ? folder.value.id : null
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

/** Sends only what the reader changed, so a rename never moves a feed someone moved elsewhere. */
async function saveSynced(id: string): Promise<void> {
  const name = title.value.trim()
  if (!name) {
    error.value = { field: 'title', message: t('dialogs.editFeed.emptyName') }
    return
  }
  const isRenamed = name !== opened.title
  const isMoved = JSON.stringify(folder.value) !== JSON.stringify(opened.folder)
  if (!isRenamed && !isMoved) {
    open.value = false
    return
  }
  const outcome = await save(() =>
    change({ kind: 'edit', name }, [
      {
        kind: 'edit-feed',
        feedId: id,
        ...(isRenamed && { title: name }),
        ...(isMoved && { folder: folder.value })
      }
    ])
  )
  if (outcome === 'saved') open.value = false
  else if (outcome !== 'cancelled')
    error.value = {
      field: isMoved || isNameProblem(outcome) ? 'folder' : 'title',
      message: problem(outcome)
    }
}

async function onSubmit(): Promise<void> {
  if (isSaving.value) return
  error.value = null
  if (!feed.value) {
    error.value = { field: 'title', message: problem('not-found') } // went while this was open
    return
  }
  const { id } = feed.value
  if (!(await picker.value?.commit())) return
  if (isLocal.value) saveLocal(id)
  else await saveSynced(id)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="sm:max-w-[460px]"
      @close-auto-focus="(event) => emit('closeAutoFocus', event)"
    >
      <DialogHeader>
        <DialogTitle class="text-[15px]">{{ t('dialogs.editFeed.title') }}</DialogTitle>
        <DialogDescription class="text-[13px]">{{
          isLocal ? t('dialogs.editFeed.description') : t('dialogs.editFeed.descriptionSynced')
        }}</DialogDescription>
      </DialogHeader>
      <form class="grid gap-4" @submit.prevent="onSubmit">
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
            :readonly="!isLocal"
            :class="isLocal ? '' : 'text-muted-foreground'"
            :aria-invalid="error?.field === 'url'"
            @input="error = null"
          />
          <p v-if="error?.field === 'url'" class="text-[12px] text-destructive" role="alert">
            {{ error.message }}
          </p>
        </div>
        <div class="grid gap-2">
          <Label class="text-[13px]">{{ t('dialogs.folder.label') }}</Label>
          <FolderPicker
            ref="picker"
            v-model="folder"
            :error="error?.field === 'folder' ? error.message : ''"
            :disabled="isSaving"
            select-class="min-w-0 flex-1"
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" @click="open = false">{{
            t('dialogs.cancel')
          }}</Button>
          <Button type="submit" size="sm" :disabled="isSaving">{{
            t('dialogs.editFeed.save')
          }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
