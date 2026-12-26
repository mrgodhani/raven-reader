<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { FolderPlus } from '@lucide/vue'
import { foldName } from '@shared/i18n/format'
import { unusableName } from '@shared/sync/edits/names'
import type { FolderChoice } from '@shared/sync/manage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useI18n } from '@/composables/useI18n'
import { useManage } from '@/composables/useManage'
import { useManageMessages } from '@/composables/useManageMessages'
import { useLibraryStore } from '@/stores/library'

// The folder a feed goes in, for the open account. Local makes a new folder there and then. On a
// sync account the name is only kept here: the folder is made with the change that uses it.
const UNFILED = '__unfiled'
const DEFAULT = '__default'
const NEW = '__new'

const choice = defineModel<FolderChoice | undefined>()
const props = defineProps<{
  size?: 'sm' | 'default'
  disabled?: boolean
  /** Why the name couldn't be used, found out when the change was sent. */
  error?: string
  selectClass?: string
  /** Lines the name field up with the select. */
  fieldClass?: string
}>()

const library = useLibraryStore()
const { t } = useI18n()
const { rules, isLocal, make } = useManage()
const { problem } = useManageMessages()

const isNaming = ref(false)
const name = ref('')
const nameError = ref('')
const field = ref<InstanceType<typeof Input> | null>(null)
const pending = ref(choice.value && 'name' in choice.value ? choice.value.name : '')
/** There is no folder to choose, and the service needs one. */
const mustName = computed(
  () => rules.value.deletedFolderFeeds === 'ask' && library.folders.length === 0
)
const hasDefault = computed(
  () => rules.value.deletedFolderFeeds === 'default-folder' && library.folders.length === 0
)

/** The new folder is listed by its name only until there is one. */
const listsPending = computed(
  () =>
    pending.value !== '' &&
    (selected.value === NEW ||
      !library.folders.some((f) => foldName(f.name) === foldName(pending.value)))
)

const selected = computed<string>({
  get() {
    if (choice.value === undefined) return DEFAULT
    if (choice.value === null) return UNFILED
    return 'id' in choice.value ? choice.value.id : NEW
  },
  set(value) {
    if (value === DEFAULT) choice.value = undefined
    else if (value === UNFILED) choice.value = null
    else choice.value = value === NEW ? { name: pending.value } : { id: value }
  }
})

const typed = computed({
  get: () => (choice.value && 'name' in choice.value ? choice.value.name : ''),
  set: (value: string) => (choice.value = { name: value })
})

const focusField = (): void =>
  void nextTick(() => (field.value?.$el as HTMLInputElement | undefined)?.focus())

function start(): void {
  isNaming.value = true
  name.value = ''
  nameError.value = ''
  focusField()
}

function cancel(): void {
  isNaming.value = false
  nameError.value = ''
}

/** Returns whether the name can be used. */
async function create(): Promise<boolean> {
  const label = name.value.trim()
  if (isLocal.value) {
    const started = await make([{ kind: 'new-folder', name: label }])
    if (started.kind === 'failed') {
      nameError.value = problem(started.why)
      return false
    }
    const made = library.folders.find((f) => f.name === label)
    if (made) choice.value = { id: made.id }
  } else {
    const isTaken = library.folders.some((f) => foldName(f.name) === foldName(label))
    const why = unusableName(rules.value, label) ?? (isTaken ? 'name-taken' : null)
    if (why) {
      nameError.value = problem(why)
      return false
    }
    pending.value = label
    choice.value = { name: label }
  }
  cancel()
  return true
}

/**
 * Takes a name that was typed but not confirmed, which the dialog calls before it saves: what is
 * on screen is what is sent. Returns false when the name can't be used, so nothing should be.
 */
async function commit(): Promise<boolean> {
  if (!isNaming.value) return true
  if (name.value.trim() === '') {
    cancel()
    return true
  }
  const isUsable = await create()
  if (!isUsable) focusField()
  return isUsable
}
defineExpose({ commit })

const shownError = computed(() => nameError.value || props.error || '')
</script>

<template>
  <div class="grid gap-2">
    <div class="flex flex-wrap items-center gap-3">
      <slot />
      <Input
        v-if="mustName"
        id="new-folder-name"
        v-model="typed"
        dir="auto"
        class="h-8 w-52"
        :disabled="disabled"
        :placeholder="t('dialogs.folder.placeholder')"
        :aria-label="t('dialogs.addFeed.newFolderName')"
        :aria-invalid="Boolean(shownError)"
        aria-describedby="new-folder-error"
      />
      <template v-else>
        <Select v-model="selected" :disabled="disabled">
          <SelectTrigger
            :size="size"
            :class="selectClass"
            data-folder-select
            :aria-label="t('dialogs.folder.label')"
            ><SelectValue
          /></SelectTrigger>
          <SelectContent>
            <SelectItem v-if="rules.unfiled" :value="UNFILED">{{
              t('shell.sidebar.unfiled')
            }}</SelectItem>
            <SelectItem v-if="hasDefault || choice === undefined" :value="DEFAULT">{{
              t('dialogs.addFeed.defaultFolder')
            }}</SelectItem>
            <SelectItem v-for="f in library.folders" :key="f.id" :value="f.id">
              <span dir="auto">{{ f.name }}</span>
            </SelectItem>
            <SelectItem v-if="listsPending" :value="NEW">
              <span dir="auto">{{ pending }}</span>
            </SelectItem>
          </SelectContent>
        </Select>
        <Button
          v-if="!isNaming"
          type="button"
          variant="ghost"
          size="sm"
          class="h-8 text-muted-foreground"
          data-action="new-folder"
          :disabled="disabled"
          @click="start"
        >
          <FolderPlus /> {{ t('shell.sidebar.newFolder') }}
        </Button>
      </template>
    </div>
    <div v-if="isNaming || shownError" class="grid gap-1.5" :class="fieldClass">
      <div v-if="isNaming" class="flex items-center gap-2">
        <Input
          id="new-folder-name"
          ref="field"
          v-model="name"
          dir="auto"
          class="h-8 w-52"
          :disabled="disabled"
          :placeholder="t('dialogs.folder.placeholder')"
          :aria-label="t('dialogs.addFeed.newFolderName')"
          :aria-invalid="Boolean(shownError)"
          aria-describedby="new-folder-error"
          @input="nameError = ''"
          @keydown.enter.prevent="create"
          @keydown.esc.stop.prevent="cancel"
        />
        <Button
          type="button"
          size="sm"
          class="h-8"
          data-action="create-folder"
          :disabled="disabled"
          @click="create"
        >
          {{ t('dialogs.addFeed.createFolder') }}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="h-8"
          data-action="cancel-folder"
          @click="cancel"
        >
          {{ t('dialogs.cancel') }}
        </Button>
      </div>
      <p id="new-folder-error" class="min-h-4 text-[12px] text-destructive" role="alert">
        {{ shownError }}
      </p>
    </div>
  </div>
</template>
