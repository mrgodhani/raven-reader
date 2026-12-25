<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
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
import { SERVICES, isSyncable } from '@shared/sync/services'
import { useI18n } from '@/composables/useI18n'
import { describeStoredError } from '@/lib/errorText'
import { normalizeText } from '@/lib/search'
import { useLibraryStore } from '@/stores/library'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'
import { useUiStore } from '@/stores/ui'
import { useAccounts } from '@/composables/useAccounts'
import { accountSubtitleMessage, localize } from '@/lib/accounts'
import { isMac } from '@/composables/useApp'
import { useSettingsStore } from '@/stores/settings'
import { bridge } from '@/lib/bridge/port'
import { serializeOpml } from '@/lib/opml'

const ALL = '__all'
const UNFILED = '__unfiled'
const FAILING = '__failing'

const library = useLibraryStore()
const ui = useUiStore()
const { t, format } = useI18n()

const filter = ref('')
const folderFilter = ref(ALL)
const selected = reactive(new Set<string>())
const editFeedId = ref<string | null>(null)
const editOpen = ref(false)
const folderDialog = ref(false)
const folderDialogId = ref<string | null>(null)
const confirm = ref<
  null | { kind: 'feeds'; ids: string[] } | { kind: 'folder'; id: string; name: string }
>(null)

const settings = useSettingsStore()
const { accounts, current, hasSyncAccounts, canAddFeeds } = useAccounts()

// A syncable account's structure belongs to its service, and none can be managed from Raven yet
// (`manage` is null in every SERVICES row), so the table is for looking, not editing.
const service = computed(() =>
  current.value.kind === 'sync' && isSyncable(current.value.account.service)
    ? SERVICES[current.value.account.service]
    : null
)
const readOnly = computed(() => service.value !== null)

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

const rows = computed(() => {
  const q = normalizeText(filter.value.trim())
  return library.view.feeds
    .filter((f) =>
      folderFilter.value === ALL
        ? true
        : folderFilter.value === FAILING
          ? f.status === 'error'
          : folderFilter.value === UNFILED
            ? f.folderId === null
            : f.folderId === folderFilter.value
    )
    .filter((f) => !q || normalizeText(`${f.title} ${f.url}`).includes(q))
    .sort(
      (a, b) =>
        format.value.collator.compare(folderName(a.folderId), folderName(b.folderId)) ||
        format.value.collator.compare(a.title, b.title)
    )
})

const allSelected = computed<boolean | 'indeterminate'>(() => {
  if (!rows.value.length || !selected.size) return false
  const n = rows.value.filter((r) => selected.has(r.id)).length
  return n === rows.value.length ? true : n > 0 ? 'indeterminate' : false
})

function toggleAll(): void {
  if (allSelected.value === true) rows.value.forEach((r) => selected.delete(r.id))
  else rows.value.forEach((r) => selected.add(r.id))
}

function toggle(id: string): void {
  if (selected.has(id)) selected.delete(id)
  else selected.add(id)
}

function moveTo(folderId: string | null, ids = [...selected]): void {
  library.moveSelected(ids, folderId)
  toast(t('settings.feeds.moved', { count: ids.length, folder: folderName(folderId) }))
  selected.clear()
}

function askDeleteFeeds(ids = [...selected]): void {
  confirm.value = { kind: 'feeds', ids }
}

const confirmCopy = computed(() => {
  const c = confirm.value
  if (!c) return { title: '', description: '', label: '' }
  if (c.kind === 'folder') {
    return {
      title: t('shell.sidebar.deleteTitle', { name: c.name }),
      description: t('shell.sidebar.deleteDescription'),
      label: t('shell.sidebar.deleteConfirm')
    }
  }
  const count = c.ids.length
  return {
    title: t('settings.feeds.deleteTitle', { count }),
    description: t('settings.feeds.deleteDescription', { count }),
    label: count === 1 ? t('settings.feeds.deleteFeed') : t('settings.feeds.deleteFeeds', { count })
  }
})

function runConfirm(): void {
  const c = confirm.value
  if (!c) return
  if (c.kind === 'feeds') {
    library.deleteSelected(c.ids)
    c.ids.forEach((id) => selected.delete(id))
    toast(t('settings.feeds.deleted', { count: c.ids.length }))
  } else {
    library.deleteFolder(c.id)
    if (folderFilter.value === c.id) folderFilter.value = ALL
    toast(t('shell.sidebar.deleted', { name: c.name }), {
      description: t('shell.sidebar.deletedDescription')
    })
  }
  confirm.value = null
}

// "Show failing feeds" from an import summary opens this table already filtered.
onMounted(() => {
  if (ui.feedsFilter === 'failing') folderFilter.value = FAILING
  ui.feedsFilter = 'all'
})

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
  editFeedId.value = id
  editOpen.value = true
}

function openFolderDialog(id: string | null): void {
  folderDialogId.value = id
  folderDialog.value = true
}
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.nav.feeds')"
      :description="
        t('settings.feeds.description', {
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
      <template v-if="canAddFeeds">
        <Button variant="outline" size="sm" @click="openFolderDialog(null)"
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

    <div class="flex items-center gap-2 pb-3">
      <div class="relative flex-1">
        <Search
          class="pointer-events-none absolute start-2.5 top-1/2 size-[15px] -translate-y-1/2 text-muted-foreground"
        />
        <input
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
          <SelectItem :value="UNFILED">{{ unfiled }}</SelectItem>
          <SelectItem :value="FAILING">{{ t('settings.feeds.cantReach') }}</SelectItem>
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
              @select="moveTo(f.id)"
              ><span dir="auto">{{ f.name }}</span></DropdownMenuItem
            >
            <DropdownMenuSeparator />
            <DropdownMenuItem @select="moveTo(null)">{{ unfiled }}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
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
          @click="askDeleteFeeds()"
        >
          <Trash2 /> {{ t('settings.feeds.delete') }}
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
            <th class="w-32 ps-5 text-start font-medium">{{ t('settings.feeds.columnStatus') }}</th>
            <th class="w-14" />
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="feed in rows"
            :key="feed.id"
            class="h-12 border-b border-border/70 transition-colors last:border-0 hover:bg-hover"
            :class="selected.has(feed.id) ? 'bg-selected/60' : ''"
          >
            <td class="ps-3">
              <Checkbox
                :model-value="selected.has(feed.id)"
                :disabled="readOnly"
                :data-select-feed="feed.id"
                :aria-label="t('settings.feeds.selectFeed', { title: feed.title })"
                @update:model-value="toggle(feed.id)"
              />
            </td>
            <td class="pe-3">
              <div class="flex min-w-0 items-center gap-2.5">
                <FeedIcon :feed="feed" :size="18" />
                <div class="min-w-0">
                  <p dir="auto" class="truncate font-medium">{{ feed.title }}</p>
                  <p dir="ltr" class="truncate text-[12px] text-muted-foreground">
                    {{ hostnameOf(feed.url) }}
                  </p>
                </div>
              </div>
            </td>
            <td dir="auto" class="truncate pe-3 text-muted-foreground">
              {{ folderName(feed.folderId) }}
            </td>
            <td class="text-end text-muted-foreground tabular-nums">
              {{ unreadByFeed[feed.id] ?? 0 }}
            </td>
            <td class="ps-5">
              <span
                v-if="feed.status === 'ok'"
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
              <DropdownMenu v-if="!readOnly">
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
                  <DropdownMenuItem variant="destructive" @select="askDeleteFeeds([feed.id])"
                    ><Trash2 /> {{ t('settings.feeds.delete') }}</DropdownMenuItem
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
                  : current.kind === 'sync'
                    ? t('settings.feeds.notConnected', { name: current.name })
                    : t('settings.feeds.noFeeds')
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <SettingsGroup
      v-if="canAddFeeds || library.folders.length"
      :title="t('shell.sidebar.folders')"
      :description="t('settings.feeds.foldersDescription')"
      class="mt-8"
    >
      <ul class="overflow-hidden rounded-lg border border-border">
        <li
          v-for="folder in library.folders"
          :key="folder.id"
          class="group flex h-11 items-center gap-3 border-b border-border/70 px-3 text-[13px] last:border-0 hover:bg-hover"
        >
          <span dir="auto" class="font-medium">{{ folder.name }}</span>
          <span class="text-muted-foreground tabular-nums">
            {{ feedsText(library.feedsIn(folder.id).length) }}
          </span>
          <div class="ms-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              class="h-7 text-muted-foreground"
              :disabled="readOnly"
              @click="openFolderDialog(folder.id)"
              ><Pencil /> {{ t('dialogs.folder.rename') }}</Button
            >
            <Button
              variant="ghost"
              size="sm"
              class="h-7 text-muted-foreground hover:text-destructive"
              :disabled="readOnly"
              @click="confirm = { kind: 'folder', id: folder.id, name: folder.name }"
            >
              <Trash2 /> {{ t('settings.feeds.deleteFolder') }}
            </Button>
          </div>
        </li>
        <li
          v-if="!library.folders.length"
          class="px-3 py-6 text-center text-[13px] text-muted-foreground"
        >
          {{ t('settings.feeds.noFolders') }}
        </li>
      </ul>
    </SettingsGroup>

    <EditFeedDialog v-model:open="editOpen" :feed-id="editFeedId" />
    <FolderDialog v-model:open="folderDialog" :folder-id="folderDialogId" />
    <ConfirmDialog
      :open="Boolean(confirm)"
      :title="confirmCopy.title"
      :description="confirmCopy.description"
      :confirm-label="confirmCopy.label"
      destructive
      @update:open="(v) => !v && (confirm = null)"
      @confirm="runConfirm"
    />
  </div>
</template>
