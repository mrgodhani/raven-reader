<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  ArrowLeft,
  CheckCheck,
  CloudOff,
  Circle,
  CircleDot,
  ExternalLink,
  EyeOff,
  Inbox,
  Link2,
  Newspaper,
  Search,
  SearchX,
  Sparkles,
  Star,
  X
} from '@lucide/vue'
import { useIntervalFn, useNow } from '@vueuse/core'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { bridge } from '@/lib/bridge/port'
import { isSyncable } from '@shared/sync/services'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAccounts } from '@/composables/useAccounts'
import { useSourceTitle } from '@/composables/useApp'
import { useI18n } from '@/composables/useI18n'
import { LOCAL_ACCOUNT, accountHost } from '@/lib/accounts'
import { truncTitle as vTruncTitle } from '@/lib/truncTitle'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useAiStore } from '@/stores/ai'
import { useArticleListStore } from '@/stores/articleList'
import { useLibraryStore } from '@/stores/library'
import { useRulesStore } from '@/stores/rules'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import ArticleRow from './ArticleRow.vue'
import ListDisplayMenu from './ListDisplayMenu.vue'
import SegmentedControl from './SegmentedControl.vue'

const ui = useUiStore()
const { t } = useI18n()
const library = useLibraryStore()
const list = useArticleListStore()
const settings = useSettingsStore()
const ai = useAiStore()
const aiDigest = useAiDigestStore()

const title = useSourceTitle(() => ui.source)
// Rows say how long ago each article came out, so the clock they read moves once a minute.
const now = useNow({ scheduler: (tick) => useIntervalFn(tick, 60_000) })
const searchInput = ref<HTMLInputElement | null>(null)
const scroller = ref<HTMLElement | null>(null)

const articles = computed(() => list.visible)

// The row the shared menu is open for, set as the right-click arrives.
const menuId = ref<string | null>(null)
const menuArticle = computed(() => articles.value.find((a) => a.id === menuId.value) ?? null)
function aimMenu(event: MouseEvent): void {
  const row = (event.target as Element | null)?.closest<HTMLElement>('[data-article-id]')
  menuId.value = row?.dataset.articleId ?? null
}

const unread = computed(() => library.unreadCount(ui.source))

// The scroll position held while Focus hides the list: `display: none` loses it in Chromium.
let focusTop: number | null = null

watch(
  () => ui.source,
  () => {
    scroller.value?.scrollTo({ top: 0 })
    // A new source starts at the top, even when it is what ended Focus.
    focusTop = null
  },
  { deep: true }
)

function open(id: string): void {
  ui.openArticle(id)
}

function catchUp(): void {
  void aiDigest.show(ui.source)
}

async function copyLink(url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url)
    toast.success(t('list.linkCopied'))
  } catch {
    toast.error(t('list.copyFailed'), { description: t('list.copyFailedDescription') })
  }
}

// Pages load as the reader nears the bottom, and until the first ones fill the pane.
function loadMoreIfNear(): void {
  const el = scroller.value
  if (!el || !list.next) return
  // A list hidden by Focus measures 0 and would look near its bottom on every change, loading
  // page after page; it catches up when it is shown again.
  if (el.clientHeight === 0) return
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 600) void list.loadMore()
}

// Also when rows leave the view (read in unread-only), so a pane left short still fills.
watch(
  () => [list.items.length, articles.value.length],
  () => void nextTick(loadMoreIfNear)
)

// Captured inside the setter: by a `pre` flush AppShell's render (lower uid) may already have
// hidden the list, and a hidden scroller reads 0.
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
      const el = scroller.value
      if (el && focusTop !== null) el.scrollTop = focusTop
      focusTop = null
      loadMoreIfNear()
    })
  }
)

async function markAllRead(): Promise<void> {
  const count = unread.value
  if (!count) return
  const undo = await library.markAllRead(ui.source)
  toast(t('list.markedRead', { count }), {
    action: { label: t('list.undo'), onClick: undo }
  })
}

function clearSearch(): void {
  ui.query = ''
  searchInput.value?.focus()
}

const { current } = useAccounts()
const sync = useSyncStore()

const rules = useRulesStore()
/** The rule whose hidden articles are listed. */
const hiddenBy = computed(() => (ui.source.kind === 'hidden' ? ui.source.ruleId : null))
/** The rule hides articles, only none in the account that is open. */
const isHiddenElsewhere = computed(
  () => hiddenBy.value !== null && (rules.byId.get(hiddenBy.value)?.hidden ?? 0) > 0
)

const empty = computed(() => {
  if (!list.loaded || articles.value.length) return null
  // A sync account says why it is empty rather than looking broken: its first sync hasn't
  // run, or (no adapter yet) sync isn't connected.
  if (current.value.kind === 'sync') {
    if (!isSyncable(current.value.account.service)) {
      if (!library.view.feeds.length) return 'not-connected'
    } else if (!sync.statusOf(current.value.id)?.lastSyncAt) return 'sync-first'
  }
  if (ui.query.trim()) return 'search'
  if (hiddenBy.value) return 'hidden'
  if (settings.state.unreadOnly && library.view.feeds.length) return 'caught-up'
  return 'nothing'
})
// Favourites come back from being hidden, so the count that says why the list is empty can be old.
watch(empty, (why) => {
  if (why === 'hidden') void rules.load()
})
</script>

<template>
  <section class="flex h-full min-h-0 flex-col bg-list" :aria-label="t('list.label')">
    <header class="app-drag shrink-0 px-3.5 pt-2.5 pb-2.5">
      <div class="flex h-8 items-center gap-2">
        <Tooltip v-if="hiddenBy">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon-sm"
              class="app-no-drag -ms-1.5 size-7 shrink-0 text-muted-foreground hover:text-foreground"
              data-action="back-to-rules"
              :aria-label="t('settings.nav.rules')"
              @click="ui.openSettings('rules')"
            >
              <ArrowLeft class="size-4 rtl:-scale-x-100" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('settings.nav.rules') }}</TooltipContent>
        </Tooltip>
        <h1 v-trunc-title class="truncate text-[15px] font-semibold tracking-[-0.01em]">
          {{ title }}
        </h1>
        <span
          v-if="unread"
          v-trunc-title
          class="min-w-0 shrink-[100] truncate text-[12px] text-muted-foreground tabular-nums"
          >{{ t('list.unreadCount', { count: unread }) }}</span
        >
        <div class="app-no-drag ms-auto flex shrink-0 items-center gap-1">
          <SegmentedControl
            v-if="!hiddenBy"
            v-model="settings.state.unreadOnly"
            :label="t('list.showLabel')"
            :options="[
              { value: true, label: t('list.unreadFilter') },
              { value: false, label: t('list.allFilter') }
            ]"
          />
          <ListDisplayMenu />
          <Tooltip v-if="ai.ready && unread > 0">
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                size="icon-sm"
                class="size-7 text-muted-foreground hover:text-foreground"
                :aria-label="t('list.catchUp', { count: unread })"
                @click="catchUp"
              >
                <Newspaper class="size-[15px]" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{{
              t('list.catchUp', { count: unread })
            }}</TooltipContent>
          </Tooltip>
          <Tooltip v-if="!hiddenBy">
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                size="icon-sm"
                class="size-7 text-muted-foreground hover:text-foreground"
                :aria-label="t('list.markAllRead')"
                :disabled="!unread"
                @click="markAllRead"
              >
                <CheckCheck class="size-[15px]" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{{ t('list.markAllRead') }}</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <div class="app-no-drag relative mt-2">
        <Search
          class="pointer-events-none absolute top-1/2 start-2.5 size-[15px] -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref="searchInput"
          v-model="ui.query"
          type="search"
          dir="auto"
          :placeholder="t('list.searchPlaceholder')"
          :aria-label="t('list.searchLabel')"
          class="h-8 w-full rounded-md border border-transparent bg-muted px-8 text-[13px] outline-none transition-colors placeholder:text-muted-foreground focus:border-ring/60 focus:bg-background [&::-webkit-search-cancel-button]:hidden"
          @keydown.esc="clearSearch"
        />
        <button
          v-if="ui.query"
          type="button"
          class="absolute top-1/2 end-1 grid size-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
          :aria-label="t('list.clearSearch')"
          @click="clearSearch"
        >
          <X class="size-3.5" />
        </button>
      </div>
    </header>

    <div
      ref="scroller"
      class="min-h-0 flex-1 overflow-y-auto border-t border-border"
      @scroll.passive="loadMoreIfNear"
    >
      <ContextMenu v-if="articles.length">
        <!-- One menu for the whole list, aimed at the row that was right-clicked: a menu per
             row cost a few components each for every article scrolled through. -->
        <ContextMenuTrigger as-child>
          <div role="list" @contextmenu.capture="aimMenu">
            <!-- Rows off screen skip layout and paint until they are scrolled near. -->
            <div
              v-for="a in articles"
              :key="a.id"
              role="listitem"
              class="[contain-intrinsic-size:auto_76px] [content-visibility:auto]"
            >
              <ArticleRow
                :article="a"
                :feed="library.feedsById.get(a.feedId)!"
                :read="library.stateFor(a.id).read"
                :favourite="library.stateFor(a.id).favourite"
                :selected="ui.selectedId === a.id"
                :display="settings.state.list"
                :now="now"
                @select="open(a.id)"
              />
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent class="w-56">
          <template v-if="menuArticle">
            <ContextMenuItem
              @select="library.setRead(menuArticle.id, !library.stateFor(menuArticle.id).read)"
            >
              <component :is="library.stateFor(menuArticle.id).read ? CircleDot : Circle" />
              {{
                library.stateFor(menuArticle.id).read
                  ? t('list.menu.markUnread')
                  : t('list.menu.markRead')
              }}
            </ContextMenuItem>
            <ContextMenuItem @select="library.toggleFavourite(menuArticle.id)">
              <Star />
              {{
                library.stateFor(menuArticle.id).favourite
                  ? t('list.menu.removeFavourite')
                  : t('list.menu.addFavourite')
              }}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem @select="bridge().shell.openExternal(menuArticle.url)"
              ><ExternalLink class="rtl:-scale-x-100" />
              {{ t('list.menu.openInBrowser') }}</ContextMenuItem
            >
            <ContextMenuItem @select="copyLink(menuArticle.url)"
              ><Link2 /> {{ t('list.menu.copyLink') }}</ContextMenuItem
            >
          </template>
        </ContextMenuContent>
      </ContextMenu>

      <p
        v-if="articles.length && list.loading"
        class="py-3 text-center text-[12px] text-muted-foreground"
        role="status"
      >
        {{ t('list.loadingMore') }}
      </p>

      <div
        v-else-if="list.loaded && !articles.length && !list.next"
        class="flex h-full flex-col items-center justify-center px-8 pb-16 text-center"
      >
        <template v-if="empty === 'not-connected' && current.kind === 'sync'">
          <CloudOff class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium text-balance">
            {{ t('list.empty.notConnectedTitle', { name: current.name }) }}
          </p>
          <p class="mt-1 max-w-72 text-[13px] text-pretty text-muted-foreground">
            {{ t('list.empty.notConnectedBody', { host: accountHost(current.account) }) }}
          </p>
          <Button
            variant="outline"
            size="sm"
            class="mt-4"
            data-action="open-local"
            @click="ui.switchAccount(LOCAL_ACCOUNT)"
            >{{ t('list.empty.openLocal') }}</Button
          >
        </template>
        <template v-else-if="empty === 'sync-first' && current.kind === 'sync'">
          <CloudOff class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium text-balance">
            {{ t('list.empty.syncFirstTitle', { name: current.name }) }}
          </p>
          <p class="mt-1 max-w-72 text-[13px] text-pretty text-muted-foreground">
            {{ t('list.empty.syncFirstBody', { host: accountHost(current.account) }) }}
          </p>
          <Button
            variant="outline"
            size="sm"
            class="mt-4"
            data-action="open-local"
            @click="ui.switchAccount(LOCAL_ACCOUNT)"
            >{{ t('list.empty.openLocal') }}</Button
          >
        </template>
        <template v-else-if="empty === 'search'">
          <SearchX class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium">
            {{ t('list.empty.searchTitle', { query: ui.query.trim() }) }}
          </p>
          <p class="mt-1 text-[13px] text-muted-foreground">
            {{ t('list.empty.searchBody') }}
          </p>
          <Button variant="outline" size="sm" class="mt-4" @click="clearSearch">{{
            t('list.clearSearch')
          }}</Button>
        </template>
        <template v-else-if="empty === 'hidden'">
          <EyeOff class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium text-balance">
            {{ t(isHiddenElsewhere ? 'list.hidden.otherTitle' : 'list.hidden.noneTitle') }}
          </p>
          <p class="mt-1 max-w-72 text-[13px] text-pretty text-muted-foreground">
            {{ t(isHiddenElsewhere ? 'list.hidden.otherBody' : 'list.hidden.noneBody') }}
          </p>
        </template>
        <template v-else-if="empty === 'caught-up'">
          <Sparkles class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium">{{ t('list.empty.caughtUpTitle') }}</p>
          <p class="mt-1 text-[13px] text-muted-foreground">
            {{ t('list.empty.caughtUpBody', { title }) }}
          </p>
          <Button
            variant="outline"
            size="sm"
            class="mt-4"
            @click="settings.state.unreadOnly = false"
            >{{ t('list.empty.showAll') }}</Button
          >
        </template>
        <template v-else>
          <Inbox class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium">{{ t('list.empty.nothingTitle') }}</p>
          <p class="mt-1 max-w-64 text-[13px] text-muted-foreground">
            {{
              ui.source.kind === 'favourites'
                ? t('list.empty.nothingFavourites')
                : t('list.empty.nothingSource')
            }}
          </p>
        </template>
      </div>
    </div>
  </section>
</template>
