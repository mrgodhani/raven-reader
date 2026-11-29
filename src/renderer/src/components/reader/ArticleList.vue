<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  CheckCheck,
  CloudOff,
  Circle,
  CircleDot,
  ExternalLink,
  Inbox,
  Link2,
  Search,
  SearchX,
  Sparkles,
  Star,
  X
} from '@lucide/vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { openExternal } from '@/lib/backend'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAccounts } from '@/composables/useAccounts'
import { useSourceTitle } from '@/composables/useApp'
import { LOCAL_ACCOUNT, accountHost } from '@/lib/accounts'
import { useArticleListStore } from '@/stores/articleList'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ArticleRow from './ArticleRow.vue'
import ListDisplayMenu from './ListDisplayMenu.vue'

const ui = useUiStore()
const library = useLibraryStore()
const list = useArticleListStore()
const settings = useSettingsStore()

const title = useSourceTitle(() => ui.source)
const now = ref(new Date())
const searchInput = ref<HTMLInputElement | null>(null)
const scroller = ref<HTMLElement | null>(null)

const articles = computed(() => list.visible)

const unread = computed(() => library.unreadCount(ui.source))

watch(
  () => ui.source,
  () => {
    now.value = new Date()
    scroller.value?.scrollTo({ top: 0 })
  },
  { deep: true }
)

function open(id: string): void {
  ui.selectedId = id
  library.setRead(id, true)
}

async function copyLink(url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url)
    toast.success('Link copied')
  } catch {
    toast.error('Couldn’t copy the link', { description: 'Clipboard access was refused.' })
  }
}

// Pages load as the reader nears the bottom, and until the first ones fill the pane.
function loadMoreIfNear(): void {
  const el = scroller.value
  if (!el || !list.next) return
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 600) void list.loadMore()
}

// Also when rows leave the view (read in unread-only), so a pane left short still fills.
watch(
  () => [list.items.length, articles.value.length],
  () => void nextTick(loadMoreIfNear)
)

async function markAllRead(): Promise<void> {
  const count = unread.value
  if (!count) return
  const undo = await library.markAllRead(ui.source)
  toast(`Marked ${count} ${count === 1 ? 'article' : 'articles'} as read`, {
    action: { label: 'Undo', onClick: undo }
  })
}

function clearSearch(): void {
  ui.query = ''
  searchInput.value?.focus()
}

const { current } = useAccounts()

const empty = computed(() => {
  if (!list.loaded || articles.value.length) return null
  // A sync account stays empty until sync is connected, and says so rather than looking broken.
  if (current.value.kind === 'sync' && !library.view.feeds.length) return 'not-connected'
  if (ui.query.trim()) return 'search'
  if (settings.state.unreadOnly && library.view.feeds.length) return 'caught-up'
  return 'nothing'
})
</script>

<template>
  <section class="flex h-full min-h-0 flex-col bg-list" aria-label="Articles">
    <header class="app-drag shrink-0 px-3.5 pt-2.5 pb-2.5">
      <div class="flex h-8 items-center gap-2">
        <h1 class="truncate text-[15px] font-semibold tracking-[-0.01em]">{{ title }}</h1>
        <span v-if="unread" class="shrink-0 text-[12.5px] text-muted-foreground tabular-nums"
          >{{ unread }} unread</span
        >
        <div class="app-no-drag ml-auto flex items-center gap-1">
          <div class="flex rounded-md bg-muted p-0.5" role="group" aria-label="Show">
            <button
              v-for="opt in [
                { v: true, l: 'Unread' },
                { v: false, l: 'All' }
              ]"
              :key="opt.l"
              type="button"
              class="h-6 rounded-[5px] px-2.5 text-[12px] font-medium transition-colors duration-150"
              :class="
                settings.state.unreadOnly === opt.v
                  ? 'bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.12)] dark:bg-accent'
                  : 'text-muted-foreground hover:text-foreground'
              "
              :aria-pressed="settings.state.unreadOnly === opt.v"
              @click="settings.state.unreadOnly = opt.v"
            >
              {{ opt.l }}
            </button>
          </div>
          <ListDisplayMenu />
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                size="icon-sm"
                class="size-7 text-muted-foreground hover:text-foreground"
                aria-label="Mark all as read"
                :disabled="!unread"
                @click="markAllRead"
              >
                <CheckCheck class="size-[15px]" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Mark all as read</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <div class="app-no-drag relative mt-2">
        <Search
          class="pointer-events-none absolute top-1/2 left-2.5 size-[15px] -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref="searchInput"
          v-model="ui.query"
          type="search"
          placeholder="Search articles"
          aria-label="Search articles"
          class="h-8 w-full rounded-md border border-transparent bg-muted pr-8 pl-8 text-[13px] outline-none transition-colors placeholder:text-muted-foreground focus:border-ring/60 focus:bg-background [&::-webkit-search-cancel-button]:hidden"
          @keydown.esc="clearSearch"
        />
        <button
          v-if="ui.query"
          type="button"
          class="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
          aria-label="Clear search"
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
      <div v-if="articles.length" role="list">
        <ContextMenu v-for="a in articles" :key="a.id">
          <ContextMenuTrigger as-child>
            <div role="listitem">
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
          </ContextMenuTrigger>
          <ContextMenuContent class="w-56">
            <ContextMenuItem @select="library.setRead(a.id, !library.stateFor(a.id).read)">
              <component :is="library.stateFor(a.id).read ? CircleDot : Circle" />
              {{ library.stateFor(a.id).read ? 'Mark as unread' : 'Mark as read' }}
            </ContextMenuItem>
            <ContextMenuItem @select="library.toggleFavourite(a.id)">
              <Star />
              {{
                library.stateFor(a.id).favourite ? 'Remove from favourites' : 'Add to favourites'
              }}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem @select="openExternal(a.url)"
              ><ExternalLink /> Open in browser</ContextMenuItem
            >
            <ContextMenuItem @select="copyLink(a.url)"><Link2 /> Copy link</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </div>

      <p
        v-if="articles.length && list.loading"
        class="py-3 text-center text-[12px] text-muted-foreground"
        role="status"
      >
        Loading more…
      </p>

      <div
        v-else-if="list.loaded && !articles.length && !list.next"
        class="flex h-full flex-col items-center justify-center px-8 pb-16 text-center"
      >
        <template v-if="empty === 'not-connected' && current.kind === 'sync'">
          <CloudOff class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium text-balance">{{ current.name }} isn’t connected yet</p>
          <p class="mt-1 max-w-72 text-[13px] text-pretty text-muted-foreground">
            Raven saved this account. Once sync is connected, the feeds you follow on
            {{ accountHost(current.account) }} appear here.
          </p>
          <Button
            variant="outline"
            size="sm"
            class="mt-4"
            data-action="open-local"
            @click="ui.switchAccount(LOCAL_ACCOUNT)"
            >Open Local</Button
          >
        </template>
        <template v-else-if="empty === 'search'">
          <SearchX class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium">No articles match “{{ ui.query.trim() }}”</p>
          <p class="mt-1 text-[13px] text-muted-foreground">
            Search looks at titles, summaries and feed names.
          </p>
          <Button variant="outline" size="sm" class="mt-4" @click="clearSearch"
            >Clear search</Button
          >
        </template>
        <template v-else-if="empty === 'caught-up'">
          <Sparkles class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium">You’re all caught up</p>
          <p class="mt-1 text-[13px] text-muted-foreground">Nothing unread in {{ title }}.</p>
          <Button
            variant="outline"
            size="sm"
            class="mt-4"
            @click="settings.state.unreadOnly = false"
            >Show all articles</Button
          >
        </template>
        <template v-else>
          <Inbox class="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <p class="text-[14px] font-medium">Nothing here yet</p>
          <p class="mt-1 max-w-64 text-[13px] text-muted-foreground">
            {{
              ui.source.kind === 'favourites'
                ? 'Star an article while reading to keep it here.'
                : 'Articles from this source will appear here once they arrive.'
            }}
          </p>
        </template>
      </div>
    </div>
  </section>
</template>
