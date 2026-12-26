<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Pencil, Trash2 } from '@lucide/vue'
import type { MessageKey } from '@shared/i18n/translate'
import type { ManagedEdit } from '@shared/sync/manage'
import DeleteFolderDialog from '@/components/dialogs/DeleteFolderDialog.vue'
import FolderDialog from '@/components/dialogs/FolderDialog.vue'
import { Button } from '@/components/ui/button'
import { useEdits } from '@/composables/useEdits'
import { useI18n } from '@/composables/useI18n'
import { useManage } from '@/composables/useManage'
import { useReturnFocus } from '@/composables/useReturnFocus'
import { useLibraryStore } from '@/stores/library'
import EditStatus from './EditStatus.vue'
import SettingsGroup from './SettingsGroup.vue'

const props = defineProps<{
  readOnly: boolean
  onlyWaiting: boolean
  afterUndo: (place: number) => void
}>()
const emit = defineEmits<{ leave: [] }>()

const library = useLibraryStore()
const { t, format } = useI18n()
const { rules } = useManage()
const { waiting, editOf } = useEdits()

interface Row {
  key: string
  /** Left out for a folder waiting to be deleted: the library doesn't have it any more. */
  id?: string
  name: string
  edit?: ManagedEdit
}

const rows = computed<Row[]>(() => {
  const there = library.folders.map((f): Row => ({
    key: f.id,
    id: f.id,
    name: f.name,
    edit: editOf(f.id)
  }))
  const leaving = waiting.value.flatMap((edit): Row[] =>
    edit.subject === 'folder' && edit.change === 'delete'
      ? [{ key: edit.id, name: edit.name, edit }]
      : []
  )
  return [...there.filter((f) => f.edit?.change !== 'delete'), ...leaving]
    .filter((row) => !props.onlyWaiting || row.edit)
    .sort((a, b) => format.value.collator.compare(a.name, b.name))
})

const description = computed(
  (): MessageKey =>
    (
      ({
        unfiled: rules.value.severalFolders
          ? 'settings.feeds.foldersDescriptionSeveral'
          : 'settings.feeds.foldersDescription',
        ask: 'settings.feeds.foldersDescriptionAsk',
        'default-folder': 'settings.feeds.foldersDescriptionDefault'
      }) as const
    )[rules.value.deletedFolderFeeds]
)

const list = ref<HTMLElement | null>(null)
const target = ref<string | null>(null)
const isRenaming = ref(false)
const isDeleting = ref(false)
const focus = useReturnFocus(() => emit('leave'))
let deletedPlace = 0

function rename(id: string): void {
  focus.opens()
  target.value = id
  isRenaming.value = true
}
function askDelete({ key, id }: Row): void {
  focus.opens()
  target.value = id ?? null
  deletedPlace = rows.value.findIndex((r) => r.key === key)
  isDeleting.value = true
}

const buttonOf = (place: number, action: string): HTMLElement | null | undefined =>
  list.value?.children[place]?.querySelector<HTMLElement>(`[data-action="${action}"]`)
const focusOr = (button: HTMLElement | null | undefined): void =>
  button ? button.focus() : emit('leave')

/** A synced folder's new name gives it another id, so its row is another one too. */
function focusRenamed(name: string): void {
  focusOr(
    buttonOf(
      rows.value.findIndex((r) => r.id !== undefined && r.name === name),
      'rename-folder'
    )
  )
}
/** The folder in this place, or the last one: after a delete its own Undo, or the next folder. */
function focusRow(place: number): void {
  const row = Math.min(place, rows.value.length - 1)
  focusOr(buttonOf(row, 'delete-folder') ?? buttonOf(row, 'undo-edit'))
}
</script>

<template>
  <SettingsGroup :title="t('shell.sidebar.folders')" :description="t(description)">
    <ul ref="list" class="overflow-hidden rounded-lg border border-border">
      <li
        v-for="(row, i) in rows"
        :key="row.key"
        :data-folder-row="row.name"
        class="group flex min-h-11 items-center gap-3 border-b border-border/70 px-3 py-1.5 text-[13px] last:border-0 hover:bg-hover"
      >
        <span
          dir="auto"
          class="min-w-0 truncate font-medium"
          :class="row.id === undefined ? 'text-muted-foreground' : ''"
          >{{ row.name }}</span
        >
        <span v-if="row.id" class="shrink-0 text-muted-foreground tabular-nums">
          {{ t('dialogs.addFeed.feedCount', { count: library.feedsIn(row.id).length }) }}
        </span>
        <div class="ms-auto flex items-center gap-1">
          <EditStatus
            v-if="row.edit"
            class="me-2"
            :edit="row.edit"
            :after-undo="afterUndo"
            :after-settle="() => void nextTick(() => focusRow(i))"
          />
          <template v-if="row.id">
            <Button
              variant="ghost"
              size="sm"
              class="h-7 text-muted-foreground"
              data-action="rename-folder"
              :disabled="readOnly"
              @click="rename(row.id)"
              ><Pencil /> {{ t('dialogs.folder.rename') }}</Button
            >
            <Button
              variant="ghost"
              size="sm"
              class="h-7 text-muted-foreground hover:text-destructive"
              data-action="delete-folder"
              :disabled="readOnly"
              @click="askDelete(row)"
            >
              <Trash2 /> {{ t('settings.feeds.deleteFolder') }}
            </Button>
          </template>
        </div>
      </li>
      <li v-if="!rows.length" class="px-3 py-6 text-center text-[13px] text-muted-foreground">
        {{ t(onlyWaiting ? 'settings.feeds.noFoldersWaiting' : 'settings.feeds.noFolders') }}
      </li>
    </ul>
    <FolderDialog
      v-model:open="isRenaming"
      :folder-id="target"
      @saved="(name) => focus.goTo(() => focusRenamed(name))"
      @close-auto-focus="focus.onClose"
    />
    <DeleteFolderDialog
      v-model:open="isDeleting"
      :folder-id="target"
      @deleted="focus.goTo(() => focusRow(deletedPlace))"
      @close-auto-focus="focus.onClose"
    />
  </SettingsGroup>
</template>
