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
import { saveOpmlFile, showSavedFile } from '@/lib/backend'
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

const folderName = (id: string | null): string =>
  id ? (library.lib.folders.find((f) => f.id === id)?.name ?? 'Unfiled') : 'Unfiled'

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
  toast(`Moved ${ids.length} ${ids.length === 1 ? 'feed' : 'feeds'} to ${folderName(folderId)}`)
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
      title: `Delete ${c.name}?`,
      description: 'The folder is removed. Its feeds stay subscribed and move to Unfiled.',
      label: 'Delete folder'
    }
  }
  const n = c.ids.length
  return {
    title: `Delete ${n} ${n === 1 ? 'feed' : 'feeds'}?`,
    description: `You’ll stop following ${n === 1 ? 'it' : 'them'}, and ${n === 1 ? 'its' : 'their'} articles, favourites included, are removed from this computer.`,
    label: n === 1 ? 'Delete feed' : `Delete ${n} feeds`
  }
})

function runConfirm(): void {
  const c = confirm.value
  if (!c) return
  if (c.kind === 'feeds') {
    library.deleteSelected(c.ids)
    c.ids.forEach((id) => selected.delete(id))
    toast(`Deleted ${c.ids.length} ${c.ids.length === 1 ? 'feed' : 'feeds'}`)
  } else {
    library.deleteFolder(c.id)
    if (folderFilter.value === c.id) folderFilter.value = ALL
    toast(`Deleted ${c.name}`, { description: 'Its feeds are now unfiled.' })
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
  const result = await saveOpmlFile(xml, `Raven Reader subscriptions ${today}.opml`)
  if (result.ok) {
    toast.success(`Exported ${ids.length} ${ids.length === 1 ? 'feed' : 'feeds'}`, {
      description: result.path,
      action: {
        label: isMac() ? 'Show in Finder' : 'Show in folder',
        onClick: () => void showSavedFile()
      }
    })
  } else if (result.error === 'unwritable') {
    toast.error('Couldn’t save the file', { description: 'Choose another folder and try again.' })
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
      title="Feeds & folders"
      :description="`${library.view.feeds.length} feeds in ${library.view.folders.length} folders. Select several to move or delete them together.`"
    >
      <Select
        v-if="hasSyncAccounts"
        :model-value="settings.state.account"
        @update:model-value="(id) => ui.switchAccount(String(id))"
      >
        <SelectTrigger size="sm" class="w-40" aria-label="Account" data-feeds-account>
          <span class="flex min-w-0 items-center gap-2">
            <AccountMark :entry="current" :size="16" />
            <span class="truncate">{{ current.name }}</span>
          </span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="a in accounts" :key="a.id" :value="a.id">
            <AccountMark :entry="a" :size="16" />
            <span class="flex min-w-0 flex-col">
              <span class="truncate">{{ a.name }}</span>
              <span class="truncate text-[12px] text-muted-foreground">{{
                localize(t, accountSubtitleMessage(a))
              }}</span>
            </span>
          </SelectItem>
        </SelectContent>
      </Select>
      <template v-if="canAddFeeds">
        <Button variant="outline" size="sm" @click="openFolderDialog(null)"
          ><FolderPlus /> New folder</Button
        >
        <Button size="sm" @click="ui.addFeedOpen = true"><Plus /> Add feed</Button>
      </template>
    </SettingsHeader>

    <div class="flex items-center gap-2 pb-3">
      <div class="relative flex-1">
        <Search
          class="pointer-events-none absolute top-1/2 left-2.5 size-[15px] -translate-y-1/2 text-muted-foreground"
        />
        <input
          v-model="filter"
          type="search"
          aria-label="Filter feeds"
          placeholder="Filter by name or address"
          class="h-8 w-full rounded-md border border-input bg-transparent pr-3 pl-8 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring"
        />
      </div>
      <Select v-model="folderFilter">
        <SelectTrigger size="sm" class="w-44" aria-label="Show folder"
          ><SelectValue
        /></SelectTrigger>
        <SelectContent>
          <SelectItem :value="ALL">All folders</SelectItem>
          <SelectItem v-for="f in library.folders" :key="f.id" :value="f.id">{{
            f.name
          }}</SelectItem>
          <SelectItem :value="UNFILED">Unfiled</SelectItem>
          <SelectItem :value="FAILING">Can’t reach</SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div class="overflow-hidden rounded-lg border border-border">
      <div
        v-if="selected.size"
        data-bulk-bar
        class="flex h-10 items-center gap-1 border-b border-border bg-selected px-3 text-[13px]"
        role="region"
        aria-label="Bulk actions"
      >
        <span class="mr-2 font-medium tabular-nums">{{ selected.size }} selected</span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="sm" class="h-7"><FolderInput /> Move to…</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="w-48">
            <DropdownMenuLabel class="text-[12px] font-medium text-muted-foreground"
              >Move to folder</DropdownMenuLabel
            >
            <DropdownMenuItem
              v-for="f in library.folders"
              :key="f.id"
              :data-move-to="f.id"
              @select="moveTo(f.id)"
              >{{ f.name }}</DropdownMenuItem
            >
            <DropdownMenuSeparator />
            <DropdownMenuItem @select="moveTo(null)">Unfiled</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="sm"
          class="h-7"
          data-action="bulk-export"
          @click="exportSelected"
        >
          <Download /> Export…
        </Button>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 text-destructive hover:text-destructive"
          data-action="bulk-delete"
          @click="askDeleteFeeds()"
        >
          <Trash2 /> Delete…
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          class="ml-auto size-7"
          aria-label="Clear selection"
          @click="selected.clear()"
          ><X
        /></Button>
      </div>

      <table class="w-full table-fixed text-left text-[13px]">
        <thead class="text-[12px] text-muted-foreground">
          <tr class="h-9 border-b border-border">
            <th class="w-10 pl-3">
              <Checkbox
                :model-value="allSelected"
                data-action="select-all"
                aria-label="Select all feeds"
                @update:model-value="toggleAll"
              />
            </th>
            <th class="font-medium">Feed</th>
            <th class="w-36 font-medium">Folder</th>
            <th class="w-16 text-right font-medium">Unread</th>
            <th class="w-32 pl-5 font-medium">Status</th>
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
            <td class="pl-3">
              <Checkbox
                :model-value="selected.has(feed.id)"
                :data-select-feed="feed.id"
                :aria-label="`Select ${feed.title}`"
                @update:model-value="toggle(feed.id)"
              />
            </td>
            <td class="pr-3">
              <div class="flex min-w-0 items-center gap-2.5">
                <FeedIcon :feed="feed" :size="18" />
                <div class="min-w-0">
                  <p class="truncate font-medium">{{ feed.title }}</p>
                  <p class="truncate text-[12px] text-muted-foreground">
                    {{ hostnameOf(feed.url) }}
                  </p>
                </div>
              </div>
            </td>
            <td class="truncate pr-3 text-muted-foreground">{{ folderName(feed.folderId) }}</td>
            <td class="text-right text-muted-foreground tabular-nums">
              {{ unreadByFeed[feed.id] ?? 0 }}
            </td>
            <td class="pl-5">
              <span
                v-if="feed.status === 'ok'"
                class="inline-flex items-center gap-1.5 text-muted-foreground"
              >
                <span class="size-1.5 rounded-full bg-success" aria-hidden="true" /> OK
              </span>
              <span
                v-else
                class="inline-flex items-center gap-1.5 text-warning"
                :title="describeStoredError(feed.lastError, t) || undefined"
              >
                <AlertCircle class="size-3.5" /> Can’t reach
              </span>
            </td>
            <td>
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    class="size-7 text-muted-foreground"
                    :aria-label="`${feed.title} actions`"
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-44">
                  <DropdownMenuItem @select="editFeed(feed.id)"><Pencil /> Edit…</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" @select="askDeleteFeeds([feed.id])"
                    ><Trash2 /> Delete…</DropdownMenuItem
                  >
                </DropdownMenuContent>
              </DropdownMenu>
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td colspan="6" class="py-10 text-center text-muted-foreground">
              {{
                library.view.feeds.length
                  ? 'No feeds match this filter.'
                  : current.kind === 'sync'
                    ? `${current.name} isn’t connected yet. Its feeds appear here once sync is connected.`
                    : 'You don’t follow any feeds yet. Add one to get started.'
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <SettingsGroup
      v-if="canAddFeeds || library.folders.length"
      title="Folders"
      description="Deleting a folder never unsubscribes you: its feeds move to Unfiled."
      class="mt-8"
    >
      <ul class="overflow-hidden rounded-lg border border-border">
        <li
          v-for="folder in library.folders"
          :key="folder.id"
          class="group flex h-11 items-center gap-3 border-b border-border/70 px-3 text-[13px] last:border-0 hover:bg-hover"
        >
          <span class="font-medium">{{ folder.name }}</span>
          <span class="text-muted-foreground tabular-nums">
            {{ library.feedsIn(folder.id).length }}
            {{ library.feedsIn(folder.id).length === 1 ? 'feed' : 'feeds' }}
          </span>
          <div class="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              class="h-7 text-muted-foreground"
              @click="openFolderDialog(folder.id)"
              ><Pencil /> Rename</Button
            >
            <Button
              variant="ghost"
              size="sm"
              class="h-7 text-muted-foreground hover:text-destructive"
              @click="confirm = { kind: 'folder', id: folder.id, name: folder.name }"
            >
              <Trash2 /> Delete
            </Button>
          </div>
        </li>
        <li
          v-if="!library.folders.length"
          class="px-3 py-6 text-center text-[13px] text-muted-foreground"
        >
          No folders yet.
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
