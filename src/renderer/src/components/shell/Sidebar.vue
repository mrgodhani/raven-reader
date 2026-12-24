<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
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
import { errorMessage } from '@shared/errors'
import { isSyncable } from '@shared/sync/services'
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
import { useI18n } from '@/composables/useI18n'
import { useWindowControls } from '@/composables/useWindowControls'
import { SERVICE_NAMES, accountLabel, localize } from '@/lib/accounts'
import { describeSchedule } from '@/lib/cron'
import { describeStoredError } from '@/lib/errorText'
import { formatAgo } from '@/lib/time'
import { truncTitle as vTruncTitle } from '@/lib/truncTitle'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useOpmlImportStore } from '@/stores/opmlImport'
import { useRefreshStore } from '@/stores/refresh'
import { useUpdateStore } from '@/stores/update'

const ui = useUiStore()
const library = useLibraryStore()
const settings = useSettingsStore()
const refresh = useRefreshStore()
const sync = useSyncStore()
// A title-bar band above the brand row when the window's buttons sit over the sidebar.
const windowControls = useWindowControls()
const { t, format, dir, locale } = useI18n()
const { current, hasSyncAccounts, canAddFeeds } = useAccounts()
const currentName = computed(() => localize(t, accountLabel(current.value)))
/** The open account when it is a sync account, with its service's name and whether it can sync. */
const syncAccount = computed(() => {
  const entry = current.value
  if (entry.kind !== 'sync') return null
  return {
    id: entry.id,
    service: SERVICE_NAMES[entry.account.service],
    syncable: isSyncable(entry.account.service)
  }
})
const addFeedTip = computed(() => {
  if (canAddFeeds.value) return t('shell.sidebar.addFeed')
  const account = syncAccount.value
  return account?.syncable
    ? t('shell.sidebar.addFeedOnService', {
        account: currentName.value,
        service: account.service
      })
    : t('shell.sidebar.addFeedNeedsSync', { account: currentName.value })
})
// Tooltips open on the side the content continues, which flips in a right-to-left language.
const endSide = computed(() => (dir.value === 'rtl' ? 'left' : 'right'))
function addFeed(): void {
  if (canAddFeeds.value) ui.addFeedOpen = true
}

const collapsed = reactive(new Set<string>())

// Focus hides the sidebar with `display: none`, which loses its scroll position in Chromium, so
// it is held while hidden and put back once the sidebar shows again. It is captured inside the
// setter: by a `pre` flush AppShell's render (lower uid) may already have hidden the sidebar, and a
// hidden scroller reads 0.
const scroller = ref<HTMLElement | null>(null)
let focusTop: number | null = null
watch(
  () => ui.focus,
  (on) => {
    if (on) focusTop = scroller.value?.scrollTop ?? null
  },
  { flush: 'sync' }
)
watch(
  () => ui.focus,
  (on) => {
    if (on) return
    void nextTick(() => {
      if (scroller.value && focusTop !== null) scroller.value.scrollTop = focusTop
      focusTop = null
    })
  }
)

const folderDialog = ref(false)
const folderDialogId = ref<string | null>(null)
const confirmDelete = ref<{ id: string; name: string } | null>(null)

// Unread counts for the open account, kept up to date by the library store.
const counts = computed(() => library.counts)

const folderCount = (folderId: string | null): number =>
  library.feedsIn(folderId).reduce((sum, f) => sum + (counts.value.byFeed[f.id] ?? 0), 0)

const smartViews = computed(() => [
  {
    view: { kind: 'all' } as SourceView,
    labelKey: 'shell.sidebar.allArticles' as const,
    icon: Inbox,
    count: counts.value.all
  },
  {
    view: { kind: 'today' } as SourceView,
    labelKey: 'shell.sidebar.today' as const,
    icon: CalendarDays,
    count: counts.value.today
  },
  {
    view: { kind: 'favourites' } as SourceView,
    labelKey: 'shell.sidebar.favourites' as const,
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
  toast(t('shell.sidebar.markedRead', { name }), {
    action: { label: t('shell.sidebar.undo'), onClick: undo }
  })
}

function deleteFolder(): void {
  if (!confirmDelete.value) return
  const { id, name } = confirmDelete.value
  library.deleteFolder(id)
  if (ui.source.kind === 'folder' && ui.source.id === id) ui.selectSource({ kind: 'all' })
  toast(t('shell.sidebar.deleted', { name }), {
    description: t('shell.sidebar.deletedDescription')
  })
  confirmDelete.value = null
}

const importer = useOpmlImportStore()
const update = useUpdateStore()

/** The update line's live region: said once for each new version, not on every re-check. */
const updateAnnouncement = ref('')
watch(
  () => update.offer?.version,
  (version) => {
    const offer = update.offer
    if (!version || !offer) return
    updateAnnouncement.value =
      offer.kind === 'ready'
        ? t('settings.about.ready', { version })
        : t('settings.about.available', { version })
  },
  { immediate: true }
)

/** What a sync account is doing, from the status the main process last reported. */
function syncLine(account: { id: string; service: string; syncable: boolean }): string {
  const name = currentName.value
  if (!account.syncable)
    return t('shell.sidebar.syncUnsupported', { account: name, service: account.service })
  const status = sync.statusOf(account.id)
  switch (status?.phase) {
    case 'syncing':
      return t('shell.sidebar.syncing', { account: name })
    case 'needs-sign-in':
      return t('shell.sidebar.syncSignIn', { account: name })
    case 'failed':
      return t('shell.sidebar.syncFailed', {
        account: name,
        problem: status.error ? t(errorMessage(status.error)) : ''
      }).trim()
    case 'unsupported':
      return t('shell.sidebar.syncUnsupported', { account: name, service: account.service })
  }
  if (status?.lastSyncAt) {
    const time = formatAgo(new Date(status.lastSyncAt), new Date(), locale.value, {
      t,
      format: format.value
    })
    return t('shell.sidebar.synced', { account: name, time })
  }
  return t('shell.sidebar.syncNever', { account: name })
}

/** A failed or signed-out account points to where it can be put right. */
const syncSettingsLink = computed(() => {
  const account = syncAccount.value
  if (!account?.syncable || importer.phase === 'importing') return false
  const phase = sync.statusOf(account.id)?.phase
  return phase === 'failed' || phase === 'needs-sign-in'
})

const statusLine = computed(() => {
  if (importer.phase === 'importing') {
    // Imports always go to Local; from a sync account, say where they're landing.
    const status =
      current.value.kind === 'sync'
        ? t('shell.sidebar.importingInto')
        : t('shell.sidebar.importingFeeds')
    return t('shell.sidebar.importProgress', {
      status,
      done: format.value.number(importer.progress.done),
      total: format.value.number(importer.progress.total)
    })
  }
  if (syncAccount.value) return syncLine(syncAccount.value)
  if (refresh.running) {
    const { done, total } = refresh.status
    const status = t('shell.sidebar.refreshing')
    return total > 0
      ? t('shell.sidebar.importProgress', {
          status,
          done: format.value.number(done),
          total: format.value.number(total)
        })
      : status
  }
  const { lastRunAt } = refresh.status
  if (lastRunAt) {
    const ago = formatAgo(new Date(lastRunAt), new Date(), locale.value, {
      t,
      format: format.value
    })
    return t('shell.sidebar.updatedAgo', { ago })
  }
  // Only the dev-only sample profile has feeds that the reader didn't add.
  const sample = library.view.feeds.length > 0 && !library.view.feeds.some((f) => f.addedAt)
  const libraryName = sample ? t('shell.sidebar.sampleLibrary') : t('shell.sidebar.yourLibrary')
  // Never claims a schedule: manual says so, and otherwise nothing has run yet.
  return settings.state.refresh.mode === 'manual'
    ? t('shell.sidebar.refreshManual', { library: libraryName })
    : t('shell.sidebar.refreshNever', { library: libraryName })
})

/** The feeds whose last check failed, shown beside the status once a run is not in progress. */
const failingNote = computed(() =>
  !refresh.running && current.value.kind !== 'sync' && refresh.failingFeeds > 0
    ? t('shell.sidebar.refreshFailed', { count: refresh.failingFeeds })
    : ''
)

function showFailing(): void {
  ui.feedsFilter = 'failing'
  ui.openSettings('feeds')
}

const refreshTip = computed(() => {
  if (!refresh.canRefresh) return t('shell.sidebar.refreshSyncAccount')
  return syncAccount.value
    ? t('shell.sidebar.syncAccount', { account: currentName.value })
    : t('shell.sidebar.refreshFeeds')
})

const feedTip = (feed: Feed): string =>
  feed.lastError !== undefined
    ? describeStoredError(feed.lastError, t)
    : feed.status === 'paused'
      ? t('shell.sidebar.paused')
      : ''
</script>

<template>
  <aside
    class="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground"
    :aria-label="t('shell.sidebar.sourcesLabel')"
  >
    <div
      v-if="windowControls.band"
      class="app-drag shrink-0"
      :style="{ height: windowControls.band }"
    />
    <div
      class="app-drag flex h-11 shrink-0 items-center gap-2 pe-2 ps-3.5"
      :class="windowControls.band ? '' : 'mt-2'"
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
            class="app-no-drag ms-auto size-7 shrink-0 text-muted-foreground hover:text-foreground aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
            :aria-label="t('shell.sidebar.addFeed')"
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

    <nav
      ref="scroller"
      class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3"
      :aria-label="t('shell.sidebar.libraryLabel')"
    >
      <ul class="grid grid-cols-[minmax(0,1fr)] gap-px">
        <li v-for="item in smartViews" :key="item.labelKey">
          <button
            type="button"
            class="flex h-[30px] w-full items-center gap-2.5 rounded-md px-2 text-start text-[14px] transition-colors duration-150 hover:bg-hover"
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
            <span v-trunc-title class="truncate">{{ t(item.labelKey) }}</span>
            <span
              v-if="item.count"
              class="ms-auto text-[12px] text-muted-foreground tabular-nums"
              >{{ format.number(item.count) }}</span
            >
          </button>
        </li>
      </ul>

      <div
        v-if="canAddFeeds || library.folders.length"
        class="mt-5 mb-1 flex h-6 items-center pe-1 ps-2"
      >
        <h2 class="text-[12px] font-medium text-muted-foreground">
          {{ t('shell.sidebar.folders') }}
        </h2>
        <Tooltip v-if="canAddFeeds">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon-xs"
              class="ms-auto text-muted-foreground hover:text-foreground"
              :aria-label="t('shell.sidebar.newFolder')"
              @click="openFolderDialog(null)"
            >
              <FolderPlus class="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent :side="endSide">{{ t('shell.sidebar.newFolder') }}</TooltipContent>
        </Tooltip>
      </div>

      <ul class="grid grid-cols-[minmax(0,1fr)] gap-px">
        <li v-for="folder in library.folders" :key="folder.id">
          <div
            class="group/folder flex h-[30px] items-center rounded-md transition-colors duration-150 hover:bg-hover"
            :class="isActive({ kind: 'folder', id: folder.id }) ? 'bg-accent' : ''"
          >
            <button
              type="button"
              class="grid size-[26px] shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
              :aria-label="
                collapsed.has(folder.id)
                  ? t('shell.sidebar.expandFolder', { name: folder.name })
                  : t('shell.sidebar.collapseFolder', { name: folder.name })
              "
              :aria-expanded="!collapsed.has(folder.id)"
              @click="toggleFolder(folder.id)"
            >
              <ChevronRight
                class="size-3.5 transition-transform duration-150"
                :class="collapsed.has(folder.id) ? 'rtl:-scale-x-100' : 'rotate-90'"
              />
            </button>
            <button
              type="button"
              :data-folder-id="folder.id"
              class="flex h-full min-w-0 flex-1 items-center text-start text-[14px] font-medium"
              :class="
                isActive({ kind: 'folder', id: folder.id })
                  ? 'text-foreground'
                  : 'text-sidebar-foreground/90'
              "
              :aria-current="isActive({ kind: 'folder', id: folder.id }) ? 'page' : undefined"
              @click="select({ kind: 'folder', id: folder.id })"
            >
              <span v-trunc-title dir="auto" class="truncate">{{ folder.name }}</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <button
                  type="button"
                  class="grid size-6 place-items-center rounded text-muted-foreground opacity-0 group-hover/folder:opacity-100 hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100"
                  :aria-label="t('shell.sidebar.folderOptions', { name: folder.name })"
                >
                  <MoreHorizontal class="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" class="w-48">
                <DropdownMenuItem @select="markFolderRead(folder.id, folder.name)">
                  <CheckCheck /> {{ t('shell.sidebar.markAllRead') }}
                </DropdownMenuItem>
                <!-- A synced folder is its service's: a change made here would never reach it. -->
                <template v-if="canAddFeeds">
                  <DropdownMenuItem @select="openFolderDialog(folder.id)"
                    ><Pencil /> {{ t('shell.sidebar.rename') }}</DropdownMenuItem
                  >
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    @select="confirmDelete = { id: folder.id, name: folder.name }"
                  >
                    <Trash2 /> {{ t('shell.sidebar.deleteFolder') }}
                  </DropdownMenuItem>
                </template>
              </DropdownMenuContent>
            </DropdownMenu>
            <span
              v-if="folderCount(folder.id)"
              class="w-8 shrink-0 pe-2 text-end text-[12px] text-muted-foreground tabular-nums group-hover/folder:hidden"
            >
              {{ format.number(folderCount(folder.id)) }}
            </span>
          </div>

          <ul v-if="!collapsed.has(folder.id)" class="grid grid-cols-[minmax(0,1fr)] gap-px">
            <li v-for="feed in library.feedsIn(folder.id)" :key="feed.id">
              <button
                type="button"
                :data-feed-id="feed.id"
                class="flex h-[30px] w-full items-center gap-2.5 rounded-md pe-2 ps-[30px] text-start text-[14px] transition-colors duration-150 hover:bg-hover"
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
                  v-trunc-title
                  dir="auto"
                  class="truncate"
                  :class="feed.status === 'error' ? 'text-muted-foreground' : ''"
                  >{{ feed.title }}</span
                >
                <Tooltip v-if="feed.status !== 'ok'">
                  <TooltipTrigger as-child>
                    <AlertCircle
                      class="ms-auto size-3.5 shrink-0 text-warning"
                      :aria-label="feedTip(feed)"
                    />
                  </TooltipTrigger>
                  <TooltipContent :side="endSide" class="max-w-64">{{
                    feedTip(feed)
                  }}</TooltipContent>
                </Tooltip>
                <span
                  v-if="counts.byFeed[feed.id]"
                  class="text-[12px] text-muted-foreground tabular-nums"
                  :class="feed.status === 'ok' ? 'ms-auto' : 'ms-1.5'"
                >
                  {{ format.number(counts.byFeed[feed.id]) }}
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
          {{ t('shell.sidebar.unfiled') }}
        </h2>
        <ul class="grid grid-cols-[minmax(0,1fr)] gap-px">
          <li v-for="feed in library.feedsIn(null)" :key="feed.id">
            <button
              type="button"
              :data-feed-id="feed.id"
              class="flex h-[30px] w-full items-center gap-2.5 rounded-md px-2 text-start text-[14px] transition-colors duration-150 hover:bg-hover"
              :class="
                isActive({ kind: 'feed', id: feed.id })
                  ? 'bg-accent text-foreground'
                  : 'text-sidebar-foreground/85'
              "
              @click="select({ kind: 'feed', id: feed.id })"
            >
              <FeedIcon :feed="feed" />
              <span v-trunc-title dir="auto" class="truncate">{{ feed.title }}</span>
              <span
                v-if="counts.byFeed[feed.id]"
                class="ms-auto text-[12px] text-muted-foreground tabular-nums"
              >
                {{ format.number(counts.byFeed[feed.id]) }}
              </span>
            </button>
          </li>
        </ul>
      </template>
    </nav>

    <footer class="shrink-0 border-t border-border px-2 pt-2 pb-2.5">
      <p
        v-if="update.offer"
        data-update-line
        class="flex items-start gap-2 px-2 pb-1.5 text-[12px] text-muted-foreground"
      >
        <span class="mt-[5px] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span class="leading-snug text-pretty"
          >{{
            update.offer.kind === 'ready'
              ? t('shell.sidebar.updateReady', { version: update.offer.version })
              : t('shell.sidebar.updateAvailable', { version: update.offer.version })
          }}{{ ' · '
          }}<button
            v-if="update.offer.kind === 'ready'"
            type="button"
            data-action="sidebar-restart-to-update"
            class="rounded-sm text-start font-medium text-foreground underline underline-offset-2 disabled:no-underline disabled:opacity-60"
            :disabled="update.installBlocked"
            @click="update.install()"
          >
            {{ t('shell.sidebar.updateRestart') }}</button
          ><button
            v-else
            type="button"
            data-action="sidebar-download-update"
            class="rounded-sm text-start font-medium text-foreground underline underline-offset-2"
            @click="update.openReleasePage()"
          >
            {{ t('shell.sidebar.updateDownload') }}
          </button></span
        >
      </p>
      <button
        v-if="importer.phase === 'importing'"
        type="button"
        data-sync-status
        data-action="show-import"
        class="flex w-full items-start gap-2 rounded-md px-2 pt-1 pb-1.5 text-start text-[12px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
        @click="ui.openSettings('import')"
      >
        <span class="mt-[5px] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span class="leading-snug tabular-nums">{{ statusLine }}</span>
      </button>
      <p
        v-else
        data-sync-status
        class="flex items-start gap-2 px-2 pb-1.5 text-[12px] text-muted-foreground"
        :title="
          t('shell.sidebar.refreshScheduleSaved', {
            schedule: describeSchedule(settings.state.refresh, t)
          })
        "
      >
        <span
          class="mt-[5px] size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
          aria-hidden="true"
        />
        <span class="leading-snug"
          >{{ statusLine
          }}<template v-if="failingNote"
            >{{ ' · '
            }}<button
              type="button"
              data-action="show-failing"
              class="rounded-sm text-start underline-offset-2 hover:text-foreground hover:underline"
              @click="showFailing"
            >
              {{ failingNote }}
            </button></template
          ><template v-if="syncSettingsLink"
            >{{ ' · '
            }}<button
              type="button"
              data-action="sync-settings"
              class="rounded-sm text-start underline-offset-2 hover:text-foreground hover:underline"
              @click="ui.openSettings('sync')"
            >
              {{ t('shell.sidebar.syncSettings') }}
            </button></template
          ></span
        >
      </p>
      <p class="sr-only" aria-live="polite">{{ importer.announcement }}</p>
      <p data-update-announcement class="sr-only" aria-live="polite">{{ updateAnnouncement }}</p>
      <div class="flex items-center">
        <button
          type="button"
          data-action="open-settings"
          class="flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[14px] font-medium transition-colors duration-150 hover:bg-hover"
          :class="ui.view === 'settings' ? 'bg-accent' : ''"
          @click="ui.openSettings()"
        >
          <Settings class="size-4 text-muted-foreground" aria-hidden="true" />
          {{ t('shell.sidebar.settings') }}
        </button>
        <Tooltip>
          <TooltipTrigger as-child>
            <span class="ms-auto" :tabindex="refresh.canRefresh ? undefined : 0">
              <Button
                variant="ghost"
                size="icon-sm"
                class="size-7"
                data-action="refresh"
                :disabled="!refresh.canRefresh"
                :aria-busy="refresh.running"
                :aria-label="refreshTip"
                @click="refresh.refreshNow()"
              >
                <RefreshCw class="size-3.5" :class="refresh.running ? 'animate-spin' : ''" />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">{{ refreshTip }}</TooltipContent>
        </Tooltip>
      </div>
    </footer>

    <FolderDialog v-model:open="folderDialog" :folder-id="folderDialogId" />
    <ConfirmDialog
      :open="Boolean(confirmDelete)"
      :title="t('shell.sidebar.deleteTitle', { name: confirmDelete?.name ?? '' })"
      :description="t('shell.sidebar.deleteDescription')"
      :confirm-label="t('shell.sidebar.deleteConfirm')"
      destructive
      @update:open="(v) => !v && (confirmDelete = null)"
      @confirm="deleteFolder"
    />
  </aside>
</template>
