<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { ArrowLeft, FolderPlus, Headphones, Loader2, PlaySquare, Rss, Search } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { errorMessage } from '@shared/errors'
import type { MessageKey } from '@shared/i18n/translate'
import { canonicalFeedKey, hostnameOf, normalizeFeedUrl } from '@shared/url'
import Trans from '@/components/i18n/Trans.vue'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useI18n } from '@/composables/useI18n'
import { bridge } from '@/lib/bridge/port'
import {
  discoverFeeds,
  type DiscoveredFeed,
  type DiscoveredSite,
  type DiscoveryResult
} from '@/lib/discovery'
import { colorFor, folderNameProblem } from '@/lib/library'
import { formatAgo } from '@/lib/time'
import { useLibraryStore } from '@/stores/library'
import { useUiStore } from '@/stores/ui'

const UNFILED = '__unfiled'
const EXAMPLE_ADDRESS = 'vox.com' // a site address, the same in every language
const ui = useUiStore()
const library = useLibraryStore()
const { t, format, locale } = useI18n()

const address = ref('')
const searching = ref(false)
const error = ref<{ message: string; detail?: string } | null>(null)
const site = ref<DiscoveredSite | null>(null)
const feeds = ref<DiscoveredFeed[]>([])
const chosen = reactive(new Set<string>())
const folder = ref(UNFILED)
// New feeds always go to Local, so these are Local's folders.
const localFolders = computed(() =>
  library.lib.folders
    .filter((f) => !f.accountId)
    .sort((a, b) => format.value.collator.compare(a.name, b.name))
)
const creatingFolder = ref(false)
const folderName = ref('')
const folderError = ref<MessageKey | ''>('')
let searchId = 0

const step = computed(() => (site.value ? 'choose' : 'address'))
const single = computed(() => feeds.value.length === 1)
const host = computed(
  () => hostnameOf(normalizeFeedUrl(address.value) ?? '') || address.value.trim()
)

const following = (feed: DiscoveredFeed): boolean => {
  const key = canonicalFeedKey(feed.url)
  // New feeds go to Local, so "already following" means followed in Local, over any scheme.
  return library.lib.feeds.some((f) => !f.accountId && canonicalFeedKey(f.url) === key)
}
const picked = computed(() =>
  feeds.value.filter((f) => !following(f) && (single.value || chosen.has(f.url)))
)
const subscribeLabel = computed(() => {
  if (single.value) {
    return t(
      following(feeds.value[0]) ? 'dialogs.addFeed.alreadyFollowing' : 'dialogs.addFeed.subscribe'
    )
  }
  return t('dialogs.addFeed.subscribeCount', { count: picked.value.length })
})

function startFolder(): void {
  creatingFolder.value = true
  folderName.value = ''
  folderError.value = ''
  void nextTick(() => document.querySelector<HTMLInputElement>('#new-folder-name')?.focus())
}

function cancelFolder(): void {
  creatingFolder.value = false
  folderError.value = ''
}

function createFolder(): void {
  const result = library.addFolder(folderName.value)
  if (!result.ok) {
    folderError.value = folderNameProblem(result.error)
    return
  }
  folder.value = result.id
  cancelFolder()
}

function reset(): void {
  searchId++
  searching.value = false
  error.value = null
  site.value = null
  feeds.value = []
  chosen.clear()
  folder.value = ui.source.kind === 'folder' ? ui.source.id : UNFILED
}

watch(
  () => ui.addFeedOpen,
  (open) => {
    if (!open) return
    reset()
    address.value = ui.addFeedPrefill
    ui.addFeedPrefill = ''
    if (address.value) void find()
  }
)

onMounted(() => {
  if (ui.addFeedOpen && ui.addFeedPrefill) {
    address.value = ui.addFeedPrefill
    ui.addFeedPrefill = ''
    void find()
  }
})

function focusAddress(): void {
  void nextTick(() => document.querySelector<HTMLInputElement>('#feed-url')?.focus())
}

function focusFirstChoice(): void {
  void nextTick(() =>
    document
      .querySelector<HTMLElement>(
        '[data-feed-option] button[role="checkbox"]:not([disabled]), [data-action="subscribe"]'
      )
      ?.focus()
  )
}

function errorFor(result: Exclude<DiscoveryResult, { ok: true }>): {
  message: string
  detail?: string
} {
  switch (result.error) {
    case 'invalid-url':
      return { message: t('dialogs.addFeed.errors.invalidUrl') }
    case 'unreachable':
      return {
        message: t('dialogs.addFeed.errors.unreachable', { host: host.value }),
        // The message already says the site couldn't be reached; a reason is worth adding.
        detail: result.cause.code === 'network' ? undefined : t(errorMessage(result.cause))
      }
    case 'refused':
      return {
        message: t('dialogs.addFeed.errors.refused', { host: host.value, detail: result.detail }),
        detail: t('dialogs.addFeed.errors.pasteFeed')
      }
    case 'site-error':
      return {
        message: t('dialogs.addFeed.errors.siteError', { host: host.value, detail: result.detail }),
        detail: t('dialogs.addFeed.errors.pasteFeed')
      }
    case 'timeout':
      return {
        message: t('dialogs.addFeed.errors.timeout', { host: host.value }),
        detail: t('dialogs.addFeed.errors.timeoutHint')
      }
    case 'unreadable':
      return {
        message: t('dialogs.addFeed.errors.unreadable', { host: host.value }),
        detail: t('dialogs.addFeed.errors.unreadableHint')
      }
    case 'no-feeds':
      return {
        message: t('dialogs.addFeed.errors.noFeeds', { host: host.value }),
        detail: t('dialogs.addFeed.errors.noFeedsHint')
      }
  }
}

async function find(): Promise<void> {
  const query = address.value.trim()
  if (!query || searching.value) return
  const id = ++searchId
  searching.value = true
  error.value = null
  const result = await discoverFeeds(query, (url, options) => bridge().net.fetchText(url, options))
  if (id !== searchId) return
  searching.value = false
  if (!result.ok) {
    error.value = errorFor(result)
    focusAddress()
    return
  }
  site.value = result.site
  feeds.value = result.feeds
  const first = result.feeds.find((f) => !following(f))
  if (first) chosen.add(first.url)
  focusFirstChoice()
}

function cancel(): void {
  searchId++
  searching.value = false
  focusAddress()
}

function back(): void {
  reset()
  focusAddress()
}

function toggle(feed: DiscoveredFeed): void {
  if (single.value || following(feed)) return
  if (chosen.has(feed.url)) chosen.delete(feed.url)
  else chosen.add(feed.url)
}

function kindLabel(feed: DiscoveredFeed): string {
  if (feed.kind === 'podcast') return t('dialogs.addFeed.kind.podcast')
  if (feed.kind === 'video') {
    return t(
      hostnameOf(feed.url).endsWith('youtube.com')
        ? 'dialogs.addFeed.kind.youtube'
        : 'dialogs.addFeed.kind.video'
    )
  }
  // Format names are technical, the same in every language.
  return { rss: 'RSS', atom: 'Atom', json: 'JSON Feed' }[feed.format]
}

function meta(feed: DiscoveredFeed): string {
  const parts = [kindLabel(feed), t('dialogs.addFeed.items', { count: feed.itemCount })]
  if (feed.lastUpdated) {
    const ago = formatAgo(new Date(feed.lastUpdated), new Date(), locale.value, {
      t,
      format: format.value
    })
    parts.push(t('dialogs.addFeed.updated', { ago }))
  }
  return parts.join(' · ')
}

function latestTitle(feed: DiscoveredFeed): string {
  const newest = [...feed.feed.items].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0]
  return newest?.title ?? ''
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
}

async function subscribe(): Promise<void> {
  if (!picked.value.length) return
  const folderId = folder.value === UNFILED ? null : folder.value
  const { feedIds, articles } = await library.subscribe(picked.value, folderId)
  if (!feedIds.length) return
  ui.addFeedOpen = false
  ui.view = 'reader'
  if (feedIds.length === 1) ui.selectSource({ kind: 'feed', id: feedIds[0] })
  else if (folderId) ui.selectSource({ kind: 'folder', id: folderId })
  else ui.selectSource({ kind: 'all' })
  const name =
    feedIds.length === 1
      ? library.feedsById.get(feedIds[0])?.title
      : t('dialogs.addFeed.feedCount', { count: feedIds.length })
  toast.success(t('dialogs.addFeed.following', { name: name ?? '' }), {
    description: t('dialogs.addFeed.imported', { count: articles })
  })
}
</script>

<template>
  <Dialog v-model:open="ui.addFeedOpen">
    <DialogContent
      class="grid-cols-1 gap-5 sm:max-w-[520px]"
      @open-auto-focus.prevent="focusAddress"
    >
      <DialogHeader>
        <DialogTitle class="text-[15px]">
          {{
            step === 'choose'
              ? single
                ? t('dialogs.addFeed.subscribeTitle')
                : t('dialogs.addFeed.chooseTitle')
              : t('dialogs.addFeed.title')
          }}
        </DialogTitle>
        <DialogDescription v-if="step === 'address'" class="text-[13px]">
          {{ t('dialogs.addFeed.description') }}
        </DialogDescription>
        <DialogDescription v-else-if="site" class="flex items-center gap-2 text-[13px]">
          <FeedIcon
            :feed="{
              title: site.title,
              color: colorFor(hostnameOf(site.url)),
              iconUrl: site.iconUrl,
              status: 'ok'
            }"
            :size="16"
          />
          <span class="tabular-nums">
            {{
              single
                ? t('dialogs.addFeed.foundOne', { host: hostnameOf(site.url) })
                : t('dialogs.addFeed.foundMany', {
                    count: feeds.length,
                    host: hostnameOf(site.url)
                  })
            }}
          </span>
        </DialogDescription>
      </DialogHeader>

      <Transition
        mode="out-in"
        enter-active-class="transition-opacity duration-[160ms]"
        leave-active-class="transition-opacity duration-100"
        enter-from-class="opacity-0"
        leave-to-class="opacity-0"
      >
        <form
          v-if="step === 'address'"
          key="address"
          data-step="address"
          class="grid gap-3"
          @submit.prevent="find"
        >
          <Label for="feed-url" class="sr-only">{{ t('dialogs.addFeed.addressLabel') }}</Label>
          <div class="flex gap-2">
            <div class="relative flex-1">
              <Search
                class="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="feed-url"
                v-model="address"
                inputmode="url"
                spellcheck="false"
                autocomplete="off"
                dir="ltr"
                :placeholder="EXAMPLE_ADDRESS"
                class="h-8 ps-8"
                :disabled="searching"
                :aria-invalid="Boolean(error)"
                aria-describedby="feed-url-error"
                @input="error = null"
              />
            </div>
            <Button
              type="submit"
              size="sm"
              :disabled="!address.trim() || searching"
              class="min-w-28"
            >
              <Loader2 v-if="searching" class="animate-spin" />
              {{ searching ? t('dialogs.addFeed.finding') : t('dialogs.addFeed.find') }}
            </Button>
          </div>

          <div v-if="error" id="feed-url-error" role="alert" class="grid gap-0.5">
            <p class="text-[12px] text-destructive">{{ error.message }}</p>
            <p v-if="error.detail" class="text-[12px] text-muted-foreground">{{ error.detail }}</p>
          </div>

          <div
            v-if="searching"
            class="grid gap-3"
            role="status"
            :aria-label="t('dialogs.addFeed.findingLabel', { host })"
          >
            <ul class="overflow-hidden rounded-lg border border-border" aria-hidden="true">
              <li
                v-for="n in 3"
                :key="n"
                class="flex items-start gap-3 border-b border-border/70 px-3 py-2.5 last:border-0"
              >
                <span class="mt-0.5 size-4 shrink-0 animate-pulse rounded-[4px] bg-muted" />
                <span class="grid flex-1 gap-1.5 py-0.5">
                  <span
                    class="h-3.5 animate-pulse rounded bg-muted"
                    :style="{ width: `${62 - n * 8}%` }"
                  />
                  <span class="h-3 w-2/5 animate-pulse rounded bg-muted/70" />
                  <span class="h-3 w-1/2 animate-pulse rounded bg-muted/70" />
                </span>
              </li>
            </ul>
            <div class="flex items-center justify-between text-[12px] text-muted-foreground">
              <span>{{ t('dialogs.addFeed.checking', { host }) }}</span>
              <Button type="button" variant="ghost" size="sm" class="h-7" @click="cancel">
                {{ t('dialogs.cancel') }}
              </Button>
            </div>
          </div>
        </form>

        <form
          v-else
          key="choose"
          data-step="choose"
          class="grid min-w-0 grid-cols-1 gap-4"
          @submit.prevent="subscribe"
        >
          <ul
            class="max-h-[320px] overflow-y-auto rounded-lg border border-border"
            :aria-label="single ? t('dialogs.addFeed.feedFound') : t('dialogs.addFeed.feedsFound')"
          >
            <li
              v-for="feed in feeds"
              :key="feed.url"
              data-feed-option
              class="flex items-start gap-3 border-b border-border/70 px-3 py-2.5 last:border-0"
              :class="following(feed) ? 'opacity-70' : single ? '' : 'hover:bg-hover'"
            >
              <Checkbox
                v-if="!single"
                class="mt-0.5"
                :model-value="following(feed) || chosen.has(feed.url)"
                :disabled="following(feed)"
                :aria-label="t('dialogs.addFeed.subscribeTo', { title: feed.title })"
                @update:model-value="toggle(feed)"
              />
              <component
                :is="
                  feed.kind === 'podcast' ? Headphones : feed.kind === 'video' ? PlaySquare : Rss
                "
                v-else
                class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div class="min-w-0 flex-1" @click="toggle(feed)">
                <p class="flex items-center gap-2">
                  <span dir="auto" class="truncate text-[14px] font-medium">{{ feed.title }}</span>
                  <span
                    v-if="following(feed)"
                    class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[12px] leading-none font-medium text-muted-foreground"
                  >
                    {{ t('dialogs.addFeed.followingBadge') }}
                  </span>
                </p>
                <p dir="ltr" class="truncate text-[12px] text-muted-foreground">
                  {{ shortUrl(feed.url) }}
                </p>
                <p class="mt-0.5 text-[12px] text-muted-foreground tabular-nums">
                  {{ meta(feed) }}
                </p>
                <p
                  v-if="latestTitle(feed)"
                  class="mt-0.5 truncate text-[12px] text-muted-foreground"
                >
                  <Trans k="dialogs.addFeed.latest" :params="{ title: latestTitle(feed) }">
                    <template #title="{ text }"
                      ><span dir="auto" class="text-foreground/80">{{ text }}</span></template
                    >
                  </Trans>
                </p>
              </div>
            </li>
          </ul>

          <div class="grid gap-2">
            <div class="flex flex-wrap items-center gap-3">
              <Label class="shrink-0 text-[13px]">{{ t('dialogs.addFeed.addTo') }}</Label>
              <Select v-model="folder">
                <SelectTrigger size="sm" class="w-52" :aria-label="t('dialogs.folder.label')"
                  ><SelectValue
                /></SelectTrigger>
                <SelectContent>
                  <SelectItem :value="UNFILED">{{ t('shell.sidebar.unfiled') }}</SelectItem>
                  <SelectItem v-for="f in localFolders" :key="f.id" :value="f.id">
                    <span dir="auto">{{ f.name }}</span>
                  </SelectItem>
                </SelectContent>
              </Select>
              <Button
                v-if="!creatingFolder"
                type="button"
                variant="ghost"
                size="sm"
                class="h-8 text-muted-foreground"
                data-action="new-folder"
                @click="startFolder"
              >
                <FolderPlus /> {{ t('shell.sidebar.newFolder') }}
              </Button>
            </div>
            <div v-if="creatingFolder" class="grid gap-1.5 ps-[3.25rem]">
              <div class="flex items-center gap-2">
                <Input
                  id="new-folder-name"
                  v-model="folderName"
                  dir="auto"
                  class="h-8 w-52"
                  :placeholder="t('dialogs.folder.placeholder')"
                  :aria-label="t('dialogs.addFeed.newFolderName')"
                  :aria-invalid="Boolean(folderError)"
                  aria-describedby="new-folder-error"
                  @input="folderError = ''"
                  @keydown.enter.prevent="createFolder"
                  @keydown.esc.stop.prevent="cancelFolder"
                />
                <Button
                  type="button"
                  size="sm"
                  class="h-8"
                  data-action="create-folder"
                  @click="createFolder"
                >
                  {{ t('dialogs.addFeed.createFolder') }}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="h-8"
                  data-action="cancel-folder"
                  @click="cancelFolder"
                >
                  {{ t('dialogs.cancel') }}
                </Button>
              </div>
              <p id="new-folder-error" class="min-h-4 text-[12px] text-destructive" role="alert">
                {{ folderError ? t(folderError) : '' }}
              </p>
            </div>
          </div>

          <DialogFooter class="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="text-muted-foreground"
              @click="back"
            >
              <ArrowLeft class="rtl:-scale-x-100" /> {{ t('dialogs.addFeed.differentAddress') }}
            </Button>
            <Button
              type="submit"
              size="sm"
              data-action="subscribe"
              class="tabular-nums"
              :disabled="!picked.length"
            >
              {{ subscribeLabel }}
            </Button>
          </DialogFooter>
        </form>
      </Transition>
    </DialogContent>
  </Dialog>
</template>
