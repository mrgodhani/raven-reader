<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import {
  AlertCircle,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  FolderPlus,
  Inbox,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Star,
  Trash2
} from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { Feed, SourceView } from '@shared/types'
import ravenMark from '@/assets/brand/raven-mark.svg'
import ConfirmDialog from '@/components/dialogs/ConfirmDialog.vue'
import FolderDialog from '@/components/dialogs/FolderDialog.vue'
import AccountSwitcher from '@/components/shell/AccountSwitcher.vue'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAccounts } from '@/composables/useAccounts'
import { isMac } from '@/composables/useApp'
import { describeSchedule } from '@/lib/cron'
import { stateOf } from '@/lib/library'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useOpmlImportStore } from '@/stores/opmlImport'

const ui = useUiStore()
const library = useLibraryStore()
const settings = useSettingsStore()
const mac = isMac()
const { current, hasSyncAccounts, canAddFeeds } = useAccounts()
const addFeedTip = computed(() =>
  canAddFeeds.value
    ? 'Add feed'
    : `Adding feeds to ${current.value.name} needs sync, which isn’t connected yet`
)
function addFeed(): void {
  if (canAddFeeds.value) ui.addFeedOpen = true
}

const collapsed = reactive(new Set<string>())
const folderDialog = ref(false)
const folderDialogId = ref<string | null>(null)
const confirmDelete = ref<{ id: string; name: string } | null>(null)

// One pass over the library for every count in the sidebar.
const counts = computed(() => {
  const byFeed: Record<string, number> = {}
  const now = new Date()
  let all = 0
  let today = 0
  let favourites = 0
  // Only the open account's feeds count.
  const inView = new Set(library.view.feeds.map((f) => f.id))
  for (const a of library.lib.articles) {
    const st = stateOf(library.lib, a.id)
    if (st.read || !inView.has(a.feedId)) continue
    if (st.favourite) favourites++
    byFeed[a.feedId] = (byFeed[a.feedId] ?? 0) + 1
    all++
    const d = new Date(a.publishedAt)
    if (d.toDateString() === now.toDateString()) today++
  }
  return { byFeed, all, today, favourites }
})

const folderCount = (folderId: string | null): number =>
  library.feedsIn(folderId).reduce((sum, f) => sum + (counts.value.byFeed[f.id] ?? 0), 0)

const smartViews = computed(() => [
  {
    view: { kind: 'all' } as SourceView,
    label: 'All articles',
    icon: Inbox,
    count: counts.value.all
  },
  {
    view: { kind: 'today' } as SourceView,
    label: 'Today',
    icon: CalendarDays,
    count: counts.value.today
  },
  {
    view: { kind: 'favourites' } as SourceView,
    label: 'Favourites',
    icon: Star,
    count: counts.value.favourites
  }
])

function isActive(view: SourceView): boolean {
  const s = ui.source
  if (s.kind !== view.kind) return false
  return 'id' in s && 'id' in view ? s.id === view.id : true
}

function select(view: SourceView): void {
  ui.view = 'reader'
  ui.selectSource(view)
}

function toggleFolder(id: string): void {
  if (collapsed.has(id)) collapsed.delete(id)
  else collapsed.add(id)
}

function openFolderDialog(id: string | null): void {
  folderDialogId.value = id
  folderDialog.value = true
}

function markFolderRead(id: string, name: string): void {
  const undo = library.markAllRead({ kind: 'folder', id })
  toast(`Marked ${name} as read`, { action: { label: 'Undo', onClick: undo } })
}

function deleteFolder(): void {
  if (!confirmDelete.value) return
  const { id, name } = confirmDelete.value
  library.deleteFolder(id)
  if (ui.source.kind === 'folder' && ui.source.id === id) ui.selectSource({ kind: 'all' })
  toast(`Deleted ${name}`, { description: 'Its feeds are now unfiled.' })
  confirmDelete.value = null
}

const importer = useOpmlImportStore()
const statusLine = computed(() => {
  if (importer.phase === 'importing') {
    // Imports always go to Local; from a sync account, say where they're landing.
    const into = current.value.kind === 'sync' ? 'Importing into Local' : 'Importing feeds'
    return `${into} · ${importer.progress.done} of ${importer.progress.total}`
  }
  if (current.value.kind === 'sync') return `${current.value.name} · sync not connected`
  // Nothing refreshes on a schedule yet, so the status never claims one.
  const own = library.view.feeds.some((f) => f.addedAt)
  return `${own ? 'Your library' : 'Sample library'} · refresh not connected`
})

const feedTip = (feed: Feed): string => feed.lastError ?? (feed.status === 'paused' ? 'Paused' : '')
</script>

<template>
  <aside
    class="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground"
    aria-label="Sources"
  >
    <div v-if="mac" class="app-drag h-[38px] shrink-0" />
    <div
      class="app-drag flex h-11 shrink-0 items-center gap-2 pr-2 pl-3.5"
      :class="mac ? '' : 'mt-2'"
    >
      <AccountSwitcher v-if="hasSyncAccounts" />
      <template v-else>
        <img :src="ravenMark" alt="" class="size-[22px]" draggable="false" />
        <span class="text-[15px] font-semibold tracking-[-0.01em]">Raven</span>
      </template>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            variant="ghost"
            size="icon-sm"
            class="app-no-drag ml-auto size-7 shrink-0 text-muted-foreground hover:text-foreground aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
            aria-label="Add feed"
            :aria-disabled="canAddFeeds ? undefined : 'true'"
            data-action="add-feed"
            @click="addFeed"
          >
            <Plus class="size-[17px]" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" class="max-w-64">{{ addFeedTip }}</TooltipContent>
      </Tooltip>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Library">
      <ul class="grid gap-px">
        <li v-for="item in smartViews" :key="item.label">
          <button
            type="button"
            class="flex h-[30px] w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] transition-colors duration-150 hover:bg-hover"
            :class="
              isActive(item.view)
                ? 'bg-accent font-medium text-foreground'
                : 'text-sidebar-foreground/85'
            "
            :aria-current="isActive(item.view) ? 'page' : undefined"
            @click="select(item.view)"
          >
            <component
              :is="item.icon"
              class="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span class="truncate">{{ item.label }}</span>
            <span
              v-if="item.count"
              class="ml-auto text-[12px] text-muted-foreground tabular-nums"
              >{{ item.count }}</span
            >
          </button>
        </li>
      </ul>

      <div
        v-if="canAddFeeds || library.folders.length"
        class="mt-5 mb-1 flex h-6 items-center pr-1 pl-2"
      >
        <h2 class="text-[12px] font-medium text-muted-foreground">Folders</h2>
        <Tooltip v-if="canAddFeeds">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon-xs"
              class="ml-auto text-muted-foreground hover:text-foreground"
              aria-label="New folder"
              @click="openFolderDialog(null)"
            >
              <FolderPlus class="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">New folder</TooltipContent>
        </Tooltip>
      </div>

      <ul class="grid gap-px">
        <li v-for="folder in library.folders" :key="folder.id">
          <div
            class="group/folder flex h-[30px] items-center rounded-md transition-colors duration-150 hover:bg-hover"
            :class="isActive({ kind: 'folder', id: folder.id }) ? 'bg-accent' : ''"
          >
            <button
              type="button"
              class="grid size-[26px] shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
              :aria-label="
                collapsed.has(folder.id) ? `Expand ${folder.name}` : `Collapse ${folder.name}`
              "
              :aria-expanded="!collapsed.has(folder.id)"
              @click="toggleFolder(folder.id)"
            >
              <ChevronRight
                class="size-3.5 transition-transform duration-150"
                :class="collapsed.has(folder.id) ? '' : 'rotate-90'"
              />
            </button>
            <button
              type="button"
              :data-folder-id="folder.id"
              class="flex h-full min-w-0 flex-1 items-center text-left text-[14px] font-medium"
              :class="
                isActive({ kind: 'folder', id: folder.id })
                  ? 'text-foreground'
                  : 'text-sidebar-foreground/90'
              "
              :aria-current="isActive({ kind: 'folder', id: folder.id }) ? 'page' : undefined"
              @click="select({ kind: 'folder', id: folder.id })"
            >
              <span class="truncate">{{ folder.name }}</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <button
                  type="button"
                  class="grid size-6 place-items-center rounded text-muted-foreground opacity-0 group-hover/folder:opacity-100 hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100"
                  :aria-label="`${folder.name} options`"
                >
                  <MoreHorizontal class="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" class="w-48">
                <DropdownMenuItem @select="markFolderRead(folder.id, folder.name)">
                  <CheckCheck /> Mark all as read
                </DropdownMenuItem>
                <DropdownMenuItem @select="openFolderDialog(folder.id)"
                  ><Pencil /> Rename…</DropdownMenuItem
                >
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  @select="confirmDelete = { id: folder.id, name: folder.name }"
                >
                  <Trash2 /> Delete folder…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span
              v-if="folderCount(folder.id)"
              class="w-8 shrink-0 pr-2 text-right text-[12px] text-muted-foreground tabular-nums group-hover/folder:hidden"
            >
              {{ folderCount(folder.id) }}
            </span>
          </div>

          <ul v-if="!collapsed.has(folder.id)" class="grid gap-px">
            <li v-for="feed in library.feedsIn(folder.id)" :key="feed.id">
              <button
                type="button"
                :data-feed-id="feed.id"
                class="flex h-[30px] w-full items-center gap-2.5 rounded-md pr-2 pl-[30px] text-left text-[14px] transition-colors duration-150 hover:bg-hover"
                :class="
                  isActive({ kind: 'feed', id: feed.id })
                    ? 'bg-accent text-foreground'
                    : 'text-sidebar-foreground/85'
                "
                :aria-current="isActive({ kind: 'feed', id: feed.id }) ? 'page' : undefined"
                @click="select({ kind: 'feed', id: feed.id })"
              >
                <FeedIcon :feed="feed" />
                <span
                  class="truncate"
                  :class="feed.status === 'error' ? 'text-muted-foreground' : ''"
                  >{{ feed.title }}</span
                >
                <Tooltip v-if="feed.status !== 'ok'">
                  <TooltipTrigger as-child>
                    <AlertCircle
                      class="ml-auto size-3.5 shrink-0 text-warning"
                      :aria-label="feedTip(feed)"
                    />
                  </TooltipTrigger>
                  <TooltipContent side="right" class="max-w-64">{{ feedTip(feed) }}</TooltipContent>
                </Tooltip>
                <span
                  v-if="counts.byFeed[feed.id]"
                  class="text-[12px] text-muted-foreground tabular-nums"
                  :class="feed.status === 'ok' ? 'ml-auto' : 'ml-1.5'"
                >
                  {{ counts.byFeed[feed.id] }}
                </span>
              </button>
            </li>
          </ul>
        </li>
      </ul>

      <template v-if="library.unfiledFeeds.length">
        <h2
          class="mt-5 mb-1 flex h-6 items-center px-2 text-[12px] font-medium text-muted-foreground"
        >
          Unfiled
        </h2>
        <ul class="grid gap-px">
          <li v-for="feed in library.feedsIn(null)" :key="feed.id">
            <button
              type="button"
              :data-feed-id="feed.id"
              class="flex h-[30px] w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] transition-colors duration-150 hover:bg-hover"
              :class="
                isActive({ kind: 'feed', id: feed.id })
                  ? 'bg-accent text-foreground'
                  : 'text-sidebar-foreground/85'
              "
              @click="select({ kind: 'feed', id: feed.id })"
            >
              <FeedIcon :feed="feed" />
              <span class="truncate">{{ feed.title }}</span>
              <span
                v-if="counts.byFeed[feed.id]"
                class="ml-auto text-[12px] text-muted-foreground tabular-nums"
              >
                {{ counts.byFeed[feed.id] }}
              </span>
            </button>
          </li>
        </ul>
      </template>
    </nav>

    <footer class="shrink-0 border-t border-border px-2 pt-2 pb-2.5">
      <button
        v-if="importer.phase === 'importing'"
        type="button"
        data-sync-status
        data-action="show-import"
        class="flex w-full items-start gap-2 rounded-md px-2 pt-1 pb-1.5 text-left text-[12px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
        @click="ui.openSettings('import')"
      >
        <span class="mt-[5px] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span class="leading-snug tabular-nums">{{ statusLine }}</span>
      </button>
      <p
        v-else
        data-sync-status
        class="flex items-start gap-2 px-2 pb-1.5 text-[12px] text-muted-foreground"
        :title="`Refresh schedule saved: ${describeSchedule(settings.state.refresh)}`"
      >
        <span
          class="mt-[5px] size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
          aria-hidden="true"
        />
        <span class="leading-snug">{{ statusLine }}</span>
      </p>
      <p class="sr-only" aria-live="polite">{{ importer.announcement }}</p>
      <div class="flex items-center">
        <button
          type="button"
          data-action="open-settings"
          class="flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[14px] font-medium transition-colors duration-150 hover:bg-hover"
          :class="ui.view === 'settings' ? 'bg-accent' : ''"
          @click="ui.openSettings()"
        >
          <Settings class="size-4 text-muted-foreground" aria-hidden="true" />
          Settings
        </button>
        <Tooltip>
          <TooltipTrigger as-child>
            <span class="ml-auto" tabindex="0">
              <Button
                variant="ghost"
                size="icon-sm"
                class="size-7"
                disabled
                aria-label="Refresh feeds"
              >
                <RefreshCw class="size-3.5" />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">Feed fetching isn’t connected in this build</TooltipContent>
        </Tooltip>
      </div>
    </footer>

    <FolderDialog v-model:open="folderDialog" :folder-id="folderDialogId" />
    <ConfirmDialog
      :open="Boolean(confirmDelete)"
      :title="`Delete ${confirmDelete?.name}?`"
      description="The folder is removed. Its feeds stay subscribed and move to Unfiled."
      confirm-label="Delete folder"
      destructive
      @update:open="(v) => !v && (confirmDelete = null)"
      @confirm="deleteFolder"
    />
  </aside>
</template>
