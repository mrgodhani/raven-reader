<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import {
  AlertCircle,
  Download,
  FolderInput,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  X
} from '@lucide/vue'
import { toast } from 'vue-sonner'
import ConfirmDialog from '@/components/dialogs/ConfirmDialog.vue'
import EditFeedDialog from '@/components/dialogs/EditFeedDialog.vue'
import FolderDialog from '@/components/dialogs/FolderDialog.vue'
import type { ManagedEdit } from '@shared/sync/manage'
import AccountMark from '@/components/shell/AccountMark.vue'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { hostnameOf } from '@shared/url'
import { SERVICES } from '@shared/sync/services'
import type { Feed } from '@shared/types'
import { useI18n } from '@/composables/useI18n'
import { describeStoredError } from '@/lib/errorText'
import { normalizeText } from '@/lib/search'
import { useLibraryStore } from '@/stores/library'
import EditStatus from './EditStatus.vue'
import FolderList from './FolderList.vue'
import RefusedEdits from './RefusedEdits.vue'
import SettingsHeader from './SettingsHeader.vue'
import { useUiStore } from '@/stores/ui'
import { useAccounts } from '@/composables/useAccounts'
import { useChanges, type ChangeOutcome } from '@/composables/useChanges'
import { useEdits } from '@/composables/useEdits'
import { useManage } from '@/composables/useManage'
import { useManageMessages } from '@/composables/useManageMessages'
import { useReturnFocus } from '@/composables/useReturnFocus'
import { accountOf, accountSubtitleMessage, localize } from '@/lib/accounts'
import { shortAddress } from '@/lib/manageText'
import { colorFor } from '@/lib/library'
import { isMac } from '@/composables/useApp'
import { useSettingsStore } from '@/stores/settings'
import { bridge } from '@/lib/bridge/port'
import { serializeOpml } from '@/lib/opml'

const ALL = '__all'
const UNFILED = '__unfiled'
const FAILING = '__failing'
const WAITING = '__waiting'

const library = useLibraryStore()
const ui = useUiStore()
const { t, format } = useI18n()

const filter = ref('')
const folderFilter = ref(ALL)
const selected = reactive(new Set<string>())
const editFeedId = ref<string | null>(null)
const editOpen = ref(false)
const folderDialog = ref(false)
/** The new folder is for the selected feeds, rather than on its own. */
const isFolderForMove = ref(false)
const confirm = ref<string[] | null>(null)

const settings = useSettingsStore()
const { accounts, current, hasSyncAccounts, canManage, management } = useAccounts()
const { rules, isLocal } = useManage()
const { waiting, editOf } = useEdits()
const { change } = useChanges()
const messages = useManageMessages()

/** The service whose own pages are the only place to change this account's feeds and folders. */
const service = computed(() =>
  current.value.kind === 'sync' && management.value.state === 'on-service'
    ? SERVICES[current.value.account.service]
    : null
)
// The table is then for looking, not editing.
const descriptionKey = computed(() =>
  readOnly.value
    ? 'settings.feeds.descriptionPlain'
    : isLocal.value
      ? 'settings.feeds.description'
      : 'settings.feeds.descriptionSynced'
)
const readOnly = computed(() => ['on-service', 'after-sync'].includes(management.value.state))

const unfiled = computed(() => t('shell.sidebar.unfiled'))
const folderName = (id: string | null): string =>
  (id && library.lib.folders.find((f) => f.id === id)?.name) || unfiled.value
const feedsText = (count: number): string => t('dialogs.addFeed.feedCount', { count })

// Another account brings its own feeds and folders: start its table fresh.
watch(
  () => settings.state.account,
  () => {
    folderFilter.value = ALL
    filter.value = ''
    selected.clear()
  }
)

const unreadByFeed = computed(() => library.counts.byFeed)

interface Row {
  key: string
  title: string
  url: string
  icon: Pick<Feed, 'title' | 'color' | 'iconUrl' | 'status'>
  /** Empty when Raven can't say: a feed on its way out is in none of the folders shown. */
  folder: string
  folderId: string | null | undefined
  /** The feed, unless it is on its way in or out: then there is nothing to do with it but Undo. */
  feed?: Feed
  edit?: ManagedEdit
}

function rowOf(feed: Feed): Row {
  const { id, title, url, folderId, hidden } = feed
  return {
    key: id,
    title,
    url,
    icon: feed,
    folder: hidden ? '' : folderName(folderId),
    folderId: hidden ? undefined : folderId,
    edit: editOf(id),
    ...(!hidden && { feed })
  }
}

/** Feeds the service doesn't have yet. */
const coming = computed(() =>
  waiting.value.flatMap((edit): Row[] => {
    if (edit.subject !== 'feed' || edit.change !== 'follow' || edit.feedId !== undefined) return []
    const title = edit.newTitle || edit.title || shortAddress(edit.url)
    return [
      {
        key: edit.id,
        title,
        url: edit.url,
        icon: { title, color: colorFor(hostnameOf(edit.url)), status: 'ok' },
        folder:
          edit.folder?.name ??
          (rules.value.unfiled ? unfiled.value : t('dialogs.addFeed.defaultFolder')),
        folderId: edit.folder === null ? null : edit.folder?.id,
        edit
      }
    ]
  })
)

/** Feeds waiting to be unsubscribed are hidden everywhere else. */
const leaving = computed(() =>
  library.lib.feeds.filter((f) => f.hidden && accountOf(f) === settings.state.account)
)

function isInFilter(row: Row): boolean {
  switch (folderFilter.value) {
    case ALL:
      return true
    case FAILING:
      return row.feed?.status === 'error'
    case WAITING:
      return row.edit !== undefined
    case UNFILED:
      return row.folderId === null
    default:
      return row.folderId === folderFilter.value
  }
}

const rows = computed(() => {
  const q = normalizeText(filter.value.trim())
  const { collator } = format.value
  return [...library.view.feeds.map(rowOf), ...leaving.value.map(rowOf), ...coming.value]
    .filter(isInFilter)
    .filter((r) => !q || normalizeText(`${r.title} ${r.url}`).includes(q))
    .sort(
      (a, b) =>
        Number(!a.folder) - Number(!b.folder) ||
        collator.compare(a.folder, b.folder) ||
        collator.compare(a.title, b.title)
    )
})
/** The listed feeds that something can be done with. */
const selectable = computed(() => rows.value.flatMap((r) => (r.feed ? [r.feed.id] : [])))

// What went meanwhile can't stay selected, nor a folder that went stay the filter.
watch(
  () => library.view,
  ({ feeds, folders }) => {
    const there = new Set(feeds.map((f) => f.id))
    for (const id of [...selected]) if (!there.has(id)) selected.delete(id)
    const isFolder = !folderFilter.value.startsWith('__')
    if (isFolder && !folders.some((f) => f.id === folderFilter.value)) folderFilter.value = ALL
  }
)
watch(
  () => waiting.value.length,
  (count) => {
    if (count === 0 && folderFilter.value === WAITING) folderFilter.value = ALL
  }
)

const allSelected = computed<boolean | 'indeterminate'>(() => {
  if (!selectable.value.length || !selected.size) return false
  const n = selectable.value.filter((id) => selected.has(id)).length
  return n === selectable.value.length ? true : n > 0 ? 'indeterminate' : false
})

function toggleAll(): void {
  if (allSelected.value === true) selectable.value.forEach((id) => selected.delete(id))
  else selectable.value.forEach((id) => selected.add(id))
}

function toggle(id: string): void {
  if (selected.has(id)) selected.delete(id)
  else selected.add(id)
}

const filterField = ref<HTMLInputElement | null>(null)
const focusFilter = (): void => void nextTick(() => filterField.value?.focus())
const focus = useReturnFocus(focusFilter)
/** After an Undo, the next one takes its place. */
function focusUndo(place: number): void {
  void nextTick(() => {
    const undos = document.querySelectorAll<HTMLElement>('[data-action="undo-edit"]')
    if (place >= 0 && undos.length > 0) undos[Math.min(place, undos.length - 1)].focus()
    else focusFilter()
  })
}

/** The row in this place, by its menu, or its Undo when that is all it has. */
function focusRow(place: number): void {
  void nextTick(() => {
    const all = document.querySelectorAll('[data-feed-row]')
    const buttons = all[Math.min(place, all.length - 1)]?.querySelectorAll('button')
    const last = buttons?.[buttons.length - 1]
    if (last) last.focus()
    else focusFilter()
  })
}

/** Nothing changed: says why. */
function sayProblem(outcome: ChangeOutcome): void {
  if (outcome !== 'saved' && outcome !== 'cancelled') toast.error(messages.problem(outcome))
}

async function moveTo(folder: { id: string } | { name: string } | null): Promise<ChangeOutcome> {
  if (selected.size === 0) return 'not-found' // they went while the new folder was being named
  const name = folder && 'name' in folder ? folder.name : folderName(folder && folder.id)
  const outcome = await change(
    { kind: 'move', folder: name },
    [...selected].map((feedId) => ({ kind: 'edit-feed', feedId, folder }))
  )
  if (outcome === 'saved') {
    selected.clear()
    focusFilter()
  }
  return outcome
}

function askUnsubscribe(ids = [...selected]): void {
  focus.opens()
  confirm.value = ids
}

const confirmCopy = computed(() => {
  const ids = confirm.value ?? []
  const count = ids.length
  if (isLocal.value)
    return {
      title: t('settings.feeds.deleteTitle', { count }),
      description: t('settings.feeds.deleteDescription', { count }),
      label:
        count === 1 ? t('settings.feeds.deleteFeed') : t('settings.feeds.deleteFeeds', { count })
    }
  const { service } = messages.names(settings.state.account)
  const keeps = rules.value.keepsStarred
  if (count === 1) {
    const name = library.feedsById.get(ids[0])?.title ?? ''
    return {
      title: t('manage.unsubscribe.title', { name }),
      description: t(keeps ? 'manage.unsubscribe.keeps' : 'manage.unsubscribe.loses', {
        name,
        service
      }),
      label: t('manage.unsubscribe.confirm')
    }
  }
  return {
    title: t('manage.unsubscribe.titleMany', { count }),
    description: t(keeps ? 'manage.unsubscribe.keepsMany' : 'manage.unsubscribe.losesMany', {
      count,
      service
    }),
    label: t('manage.unsubscribe.confirmMany', { count })
  }
})

async function unsubscribe(): Promise<void> {
  const ids = confirm.value
  if (!ids) return
  focus.goTo(() => {}) // the row's menu goes with the feed, so the focus is put below
  const only = ids.length === 1 ? library.feedsById.get(ids[0]) : undefined
  const outcome = await change(
    { kind: 'unsubscribe', name: only?.title },
    ids.map((feedId) => ({ kind: 'unsubscribe', feedId }))
  )
  sayProblem(outcome)
  await nextTick()
  const undo =
    only &&
    document.querySelector<HTMLElement>(
      `[data-feed-row="${CSS.escape(only.id)}"] [data-action="undo-edit"]`
    )
  if (undo) undo.focus()
  else focusFilter()
}
// "Show" beside failing feeds or waiting changes opens this table filtered, also when it is open.
watch(
  () => ui.feedsFilter,
  (next) => {
    if (next === 'all') return
    folderFilter.value = next === 'failing' ? FAILING : WAITING
    ui.feedsFilter = 'all'
  },
  { immediate: true }
)

async function exportSelected(): Promise<void> {
  const ids = [...selected]
  const today = new Date().toISOString().slice(0, 10)
  const xml = serializeOpml(library.lib, { feedIds: ids })
  const result = await bridge().opml.save(xml, t('files.exportName', { date: today }))
  if (result.ok) {
    toast.success(t('settings.export.exported', { count: ids.length }), {
      description: result.path,
      action: {
        label: t(isMac() ? 'settings.export.showInFinder' : 'settings.export.showInFolder'),
        onClick: () => void bridge().opml.showSaved()
      }
    })
  } else if (result.error === 'unwritable') {
    toast.error(t('settings.export.saveFailed'), {
      description: t('settings.export.saveFailedHint')
    })
  }
}

function editFeed(id: string): void {
  focus.opens()
  editFeedId.value = id
  editOpen.value = true
}

function openFolderDialog(forMove: boolean): void {
  focus.opens()
  isFolderForMove.value = forMove
  folderDialog.value = true
}
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.nav.feeds')"
      :description="
        t(descriptionKey, {
          feeds: feedsText(library.view.feeds.length),
          folders: t('settings.feeds.folderCount', { count: library.view.folders.length })
        })
      "
    >
      <Select
        v-if="hasSyncAccounts"
        :model-value="settings.state.account"
        @update:model-value="(id) => ui.switchAccount(String(id))"
      >
        <SelectTrigger
          size="sm"
          class="w-40"
          :aria-label="t('settings.feeds.account')"
          data-feeds-account
        >
          <span class="flex min-w-0 items-center gap-2">
            <AccountMark :entry="current" :size="16" />
            <span class="truncate">{{ current.name }}</span>
          </span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="a in accounts" :key="a.id" :value="a.id">
            <AccountMark :entry="a" :size="16" />
            <span class="flex min-w-0 flex-col">
              <span dir="auto" class="truncate">{{ a.name }}</span>
              <span class="truncate text-[12px] text-muted-foreground">{{
                localize(t, accountSubtitleMessage(a))
              }}</span>
            </span>
          </SelectItem>
        </SelectContent>
      </Select>
      <template v-if="canManage">
        <Button
          v-if="rules.emptyFolders"
          variant="outline"
          size="sm"
          @click="openFolderDialog(false)"
          ><FolderPlus /> {{ t('shell.sidebar.newFolder') }}</Button
        >
        <Button size="sm" @click="ui.addFeedOpen = true"
          ><Plus /> {{ t('shell.sidebar.addFeed') }}</Button
        >
      </template>
    </SettingsHeader>

    <p
      v-if="service"
      data-managed-on-service
      class="pb-3 text-[13px] text-pretty text-muted-foreground"
    >
      {{ t('settings.feeds.managedOnService', { service: service.name }) }}
      <button
        v-if="service.helpUrl"
        type="button"
        data-action="open-service"
        class="rounded-sm text-foreground underline underline-offset-2 hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        @click="bridge().shell.openExternal(service.helpUrl)"
      >
        {{ t('settings.feeds.openService', { service: service.name }) }}
      </button>
    </p>

    <p
      v-else-if="management.state === 'after-sync' && library.view.feeds.length"
      data-after-sync
      class="pb-3 text-[13px] text-pretty text-muted-foreground"
    >
      {{ t('settings.feeds.afterSync') }}
    </p>

    <RefusedEdits @leave="focusFilter" />

    <div class="flex items-center gap-2 pb-3">
      <div class="relative flex-1">
        <Search
          class="pointer-events-none absolute start-2.5 top-1/2 size-[15px] -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref="filterField"
          v-model="filter"
          type="search"
          :aria-label="t('settings.feeds.filterLabel')"
          :placeholder="t('settings.feeds.filterPlaceholder')"
          class="h-8 w-full rounded-md border border-input bg-transparent pe-3 ps-8 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring"
        />
      </div>
      <Select v-model="folderFilter">
        <SelectTrigger size="sm" class="w-44" :aria-label="t('settings.feeds.showFolder')"
          ><SelectValue
        /></SelectTrigger>
        <SelectContent>
          <SelectItem :value="ALL">{{ t('settings.feeds.allFolders') }}</SelectItem>
          <SelectItem v-for="f in library.folders" :key="f.id" :value="f.id"
            ><span dir="auto">{{ f.name }}</span></SelectItem
          >
          <SelectItem v-if="rules.unfiled || library.unfiledFeeds.length" :value="UNFILED">{{
            unfiled
          }}</SelectItem>
          <SelectItem :value="FAILING">{{ t('settings.feeds.cantReach') }}</SelectItem>
          <SelectItem v-if="waiting.length" :value="WAITING">{{
            t('settings.feeds.waiting')
          }}</SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div class="overflow-hidden rounded-lg border border-border">
      <div
        v-if="selected.size"
        data-bulk-bar
        class="flex h-10 items-center gap-1 border-b border-border bg-selected px-3 text-[13px]"
        role="region"
        :aria-label="t('settings.feeds.bulkActions')"
      >
        <span class="me-2 font-medium tabular-nums">{{
          t('settings.feeds.selected', { count: selected.size })
        }}</span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="sm" class="h-7"
              ><FolderInput /> {{ t('settings.feeds.moveTo') }}</Button
            >
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="w-48">
            <DropdownMenuLabel class="text-[12px] font-medium text-muted-foreground">{{
              t('settings.feeds.moveToFolder')
            }}</DropdownMenuLabel>
            <DropdownMenuItem
              v-for="f in library.folders"
              :key="f.id"
              :data-move-to="f.id"
              @select="moveTo({ id: f.id }).then(sayProblem)"
              ><span dir="auto">{{ f.name }}</span></DropdownMenuItem
            >
            <DropdownMenuSeparator v-if="library.folders.length" />
            <DropdownMenuItem v-if="rules.unfiled" @select="moveTo(null).then(sayProblem)">{{
              unfiled
            }}</DropdownMenuItem>
            <DropdownMenuItem data-move-to="new" @select="openFolderDialog(true)">{{
              t('settings.feeds.newFolder')
            }}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          v-if="isLocal"
          variant="ghost"
          size="sm"
          class="h-7"
          data-action="bulk-export"
          @click="exportSelected"
        >
          <Download /> {{ t('settings.feeds.export') }}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 text-destructive hover:text-destructive"
          data-action="bulk-delete"
          @click="askUnsubscribe()"
        >
          <Trash2 /> {{ t(isLocal ? 'settings.feeds.delete' : 'settings.feeds.unsubscribe') }}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          class="ms-auto size-7"
          :aria-label="t('settings.feeds.clearSelection')"
          @click="selected.clear()"
          ><X
        /></Button>
      </div>

      <table class="w-full table-fixed text-start text-[13px]">
        <thead class="text-[12px] text-muted-foreground">
          <tr class="h-9 border-b border-border">
            <th class="w-10 ps-3">
              <Checkbox
                :model-value="allSelected"
                :disabled="readOnly"
                data-action="select-all"
                :aria-label="t('settings.feeds.selectAll')"
                @update:model-value="toggleAll"
              />
            </th>
            <th class="text-start font-medium">{{ t('settings.feeds.columnFeed') }}</th>
            <th class="w-36 text-start font-medium">{{ t('dialogs.folder.label') }}</th>
            <th class="w-16 text-end font-medium">{{ t('list.unreadFilter') }}</th>
            <th class="ps-5 text-start font-medium" :class="waiting.length ? 'w-44' : 'w-32'">
              {{ t('settings.feeds.columnStatus') }}
            </th>
            <th class="w-14" />
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="({ key, title, url, icon, folder, feed, edit }, i) in rows"
            :key="key"
            :data-feed-row="key"
            class="h-12 border-b border-border/70 transition-colors last:border-0 hover:bg-hover"
            :class="selected.has(key) ? 'bg-selected/60' : ''"
          >
            <td class="ps-3">
              <Checkbox
                v-if="feed"
                :model-value="selected.has(feed.id)"
                :disabled="readOnly"
                :data-select-feed="feed.id"
                :aria-label="t('settings.feeds.selectFeed', { title: feed.title })"
                @update:model-value="toggle(feed.id)"
              />
            </td>
            <td class="pe-3">
              <div class="flex min-w-0 items-center gap-2.5">
                <FeedIcon :feed="icon" :size="18" :class="feed ? '' : 'opacity-60'" />
                <div class="min-w-0">
                  <p
                    dir="auto"
                    class="truncate font-medium"
                    :class="feed ? '' : 'text-muted-foreground'"
                  >
                    {{ title }}
                  </p>
                  <p dir="ltr" class="truncate text-[12px] text-muted-foreground">
                    {{ hostnameOf(url) }}
                  </p>
                </div>
              </div>
            </td>
            <td dir="auto" class="truncate pe-3 text-muted-foreground">
              {{ folder }}
            </td>
            <td class="text-end text-muted-foreground tabular-nums">
              {{ feed ? (unreadByFeed[feed.id] ?? 0) : '' }}
            </td>
            <td class="py-1.5 ps-5">
              <EditStatus
                v-if="edit"
                :edit="edit"
                :after-undo="focusUndo"
                :after-settle="() => focusRow(i)"
              />
              <span
                v-else-if="!feed || feed.status === 'ok'"
                class="inline-flex items-center gap-1.5 text-muted-foreground"
              >
                <span class="size-1.5 rounded-full bg-success" aria-hidden="true" />
                {{ t('settings.feeds.ok') }}
              </span>
              <span
                v-else
                class="inline-flex items-center gap-1.5 text-warning"
                :title="describeStoredError(feed.lastError, t) || undefined"
              >
                <AlertCircle class="size-3.5" /> {{ t('settings.feeds.cantReach') }}
              </span>
            </td>
            <td>
              <DropdownMenu v-if="feed && !readOnly">
                <DropdownMenuTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    class="size-7 text-muted-foreground"
                    :aria-label="t('settings.feeds.rowActions', { title: feed.title })"
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-44">
                  <DropdownMenuItem @select="editFeed(feed.id)"
                    ><Pencil /> {{ t('settings.feeds.edit') }}</DropdownMenuItem
                  >
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" @select="askUnsubscribe([feed.id])"
                    ><Trash2 />
                    {{
                      t(isLocal ? 'settings.feeds.delete' : 'settings.feeds.unsubscribe')
                    }}</DropdownMenuItem
                  >
                </DropdownMenuContent>
              </DropdownMenu>
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td colspan="6" class="py-10 text-center text-muted-foreground">
              {{
                library.view.feeds.length
                  ? t('settings.feeds.noMatch')
                  : management.state === 'after-sync'
                    ? t('settings.feeds.afterSync')
                    : isLocal || canManage
                      ? t('settings.feeds.noFeeds')
                      : t('settings.feeds.notConnected', { name: current.name })
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <FolderList
      v-if="canManage || library.folders.length"
      class="mt-8"
      :read-only="readOnly"
      :only-waiting="folderFilter === WAITING"
      :after-undo="focusUndo"
      @leave="focusFilter"
    />

    <EditFeedDialog
      v-model:open="editOpen"
      :feed-id="editFeedId"
      @close-auto-focus="focus.onClose"
    />
    <FolderDialog
      v-model:open="folderDialog"
      :submit="isFolderForMove ? (name) => moveTo({ name }) : undefined"
      @saved="isFolderForMove && focus.goTo(focusFilter)"
      @close-auto-focus="focus.onClose"
    />
    <ConfirmDialog
      :open="Boolean(confirm)"
      :title="confirmCopy.title"
      :description="confirmCopy.description"
      :confirm-label="confirmCopy.label"
      destructive
      @update:open="(v) => !v && (confirm = null)"
      @confirm="unsubscribe"
      @close-auto-focus="focus.onClose"
    />
  </div>
</template>
