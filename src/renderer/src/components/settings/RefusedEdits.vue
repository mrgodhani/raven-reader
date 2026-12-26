<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { AlertCircle } from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { FolderChoice, ManagedEdit } from '@shared/sync/manage'
import ChooseFolderDialog from '@/components/dialogs/ChooseFolderDialog.vue'
import DeleteFolderDialog from '@/components/dialogs/DeleteFolderDialog.vue'
import FolderDialog from '@/components/dialogs/FolderDialog.vue'
import { Button } from '@/components/ui/button'
import { useChanges, type ChangeOutcome } from '@/composables/useChanges'
import { useEdits } from '@/composables/useEdits'
import { useI18n } from '@/composables/useI18n'
import { useManage } from '@/composables/useManage'
import { useManageMessages } from '@/composables/useManageMessages'
import { changeMessage, refusalMessage } from '@/lib/manageText'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'

// The changes a service didn't make, until the reader tries each again or lets it go.
const SHOWN = 5
/** There is no next button in the box for the focus to go to. */
const emit = defineEmits<{ leave: [] }>()

const settings = useSettingsStore()
const library = useLibraryStore()
const sync = useSyncStore()
const { t } = useI18n()
const { rules } = useManage()
const { refused } = useEdits()
const { retry } = useChanges()
const { problem } = useManageMessages()

const box = ref<HTMLElement | null>(null)
const showsAll = ref(false)
const isBusy = ref(false)
watch(
  () => settings.state.account,
  () => (showsAll.value = false)
)
const listed = computed(() => (showsAll.value ? refused.value : refused.value.slice(0, SHOWN)))

const reason = (edit: ManagedEdit): string =>
  t(refusalMessage(edit.subject, edit.code ?? 'sync-not-applied'))
/** A server's default folder can't be renamed or deleted, so asking again can't help. */
const canRetry = (edit: ManagedEdit): boolean =>
  !(edit.code === 'sync-folder-kept' && rules.value.deletedFolderFeeds === 'default-folder')

/** The change whose dialog is open for another answer. */
const answering = ref<ManagedEdit | null>(null)
const dialog = ref<'name' | 'delete' | 'folder' | null>(null)
const setOpen = (isOpen: boolean): void => {
  if (!isOpen) dialog.value = null
}
/** Its place in the list, which the next change moves up to once it is answered. */
let place = 0
const again = async (answer: Parameters<typeof retry>[1]): Promise<ChangeOutcome> =>
  answering.value ? retry(answering.value, answer) : 'cancelled'
function moveFocus(event: Event): void {
  event.preventDefault()
  focusNext('retry-edit', place)
}

/** The folder a move was to, when a feed can still go there. */
function sameFolder(edit: ManagedEdit): FolderChoice | undefined {
  if (edit.subject !== 'feed' || edit.code !== 'sync-folders-changed') return undefined
  if (!edit.folder) return edit.folder
  const { id } = edit.folder
  return id !== undefined && library.folders.some((f) => f.id === id) ? { id } : undefined
}

async function tryAgain(edit: ManagedEdit, index: number): Promise<void> {
  if (isBusy.value) return
  isBusy.value = true
  const folder = sameFolder(edit)
  const outcome = await retry(edit, folder === undefined ? undefined : { folder })
  isBusy.value = false
  if (outcome === 'saved') focusNext('retry-edit', index)
  else if (outcome === 'needs-answer') {
    answering.value = edit
    place = index
    dialog.value = edit.subject === 'feed' ? 'folder' : edit.change === 'delete' ? 'delete' : 'name'
  } else if (outcome !== 'cancelled') toast.error(problem(outcome))
}

async function discard(edits: readonly ManagedEdit[], index: number): Promise<void> {
  if (isBusy.value) return
  isBusy.value = true
  for (const { id } of [...edits]) {
    const reply = await sync.discardEdit(settings.state.account, id)
    if (reply.ok) continue
    toast.error(problem(reply.why))
    break
  }
  isBusy.value = false
  focusNext('discard-edit', index)
}

function focusNext(action: string, index: number): void {
  void nextTick(() => {
    const rows = [...(box.value?.querySelectorAll('[data-refused-edit]') ?? [])]
    const next = rows[Math.min(index, rows.length - 1)]
    const button =
      next?.querySelector<HTMLElement>(`[data-action="${action}"]`) ??
      next?.querySelector<HTMLElement>('[data-action="discard-edit"]')
    if (button) button.focus()
    else emit('leave')
  })
}
</script>

<template>
  <div>
    <section
      v-if="refused.length"
      ref="box"
      data-refused-edits
      class="mb-4 rounded-lg border border-border px-3 py-2.5"
      aria-labelledby="refused-edits-title"
    >
      <div class="flex min-h-7 items-center gap-2">
        <AlertCircle class="size-4 shrink-0 text-warning" aria-hidden="true" />
        <h3 id="refused-edits-title" class="text-[13px] tabular-nums">
          {{ t('shell.sidebar.changesRefused', { count: refused.length }) }}
        </h3>
        <Button
          v-if="refused.length > 1"
          variant="ghost"
          size="sm"
          class="ms-auto h-7 text-muted-foreground"
          data-action="discard-all"
          @click="discard(refused, 0)"
          >{{ t('manage.discardAll') }}</Button
        >
      </div>
      <ul class="mt-1 grid gap-2.5 ps-6 text-[13px]">
        <li
          v-for="(edit, i) in listed"
          :key="edit.id"
          data-refused-edit
          class="flex items-start gap-3"
        >
          <div class="min-w-0 flex-1 pt-1">
            <p dir="auto" class="break-words">
              {{ t(changeMessage(edit, t('shell.sidebar.unfiled'))) }}
            </p>
            <p class="mt-0.5 text-[12px] text-pretty text-muted-foreground">{{ reason(edit) }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <Button
              v-if="canRetry(edit)"
              variant="outline"
              size="sm"
              class="h-7"
              data-action="retry-edit"
              @click="tryAgain(edit, i)"
              >{{ t('manage.tryAgain') }}</Button
            >
            <Button
              variant="ghost"
              size="sm"
              class="h-7 text-muted-foreground"
              data-action="discard-edit"
              @click="discard([edit], i)"
              >{{ t('manage.discard') }}</Button
            >
          </div>
        </li>
      </ul>
      <button
        v-if="refused.length > listed.length"
        type="button"
        data-action="show-all-refused"
        class="ms-6 mt-2 rounded-sm text-[12px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
        @click="showsAll = true"
      >
        {{ t('settings.import.andMore', { count: refused.length - listed.length }) }}
      </button>
    </section>

    <FolderDialog
      :open="dialog === 'name'"
      :folder-id="answering?.subject === 'folder' ? answering.folderId : undefined"
      :start-with="
        answering?.subject === 'folder' ? (answering.newName ?? answering.name) : undefined
      "
      :submit="(name) => again({ name })"
      @update:open="setOpen"
      @close-auto-focus="moveFocus"
    />
    <DeleteFolderDialog
      :open="dialog === 'delete'"
      :folder-id="answering?.subject === 'folder' ? (answering.folderId ?? null) : null"
      :submit="(to) => again({ to })"
      @update:open="setOpen"
      @close-auto-focus="moveFocus"
    />
    <ChooseFolderDialog
      :open="dialog === 'folder'"
      :submit="(folder) => again({ folder })"
      @update:open="setOpen"
      @close-auto-focus="moveFocus"
    />
  </div>
</template>
