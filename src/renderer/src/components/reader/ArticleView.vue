<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { AlertCircle, ArrowLeft, ExternalLink, Info } from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { Article, Feed } from '@shared/types'
import { errorMessage } from '@shared/errors'
import { hostnameOf } from '@shared/url'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { useI18n } from '@/composables/useI18n'
import { resolveAsset } from '@/lib/assets'
import { bodyShowsImage } from '@/lib/leadImage'
import { bridge } from '@/lib/bridge/port'
import { renderArticleBody } from '@/lib/articleBody'
import { describeStoredError } from '@/lib/errorText'
import { colourCodeBlocks } from '@/lib/highlight'
import { formatDuration, formatLongDate, readingMinutes } from '@/lib/time'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useFullArticleStore } from '@/stores/fullArticle'
import { readerColumnStyle } from '@/lib/readerColumn'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AudioPlayer from './AudioPlayer.vue'
import FileVideoPlayer from './FileVideoPlayer.vue'
import SummaryBlock from './SummaryBlock.vue'
import VideoEmbed from './VideoEmbed.vue'

const props = defineProps<{ article: Article; feed: Feed }>()

const ui = useUiStore()
const settings = useSettingsStore()
const { t, locale, format } = useI18n()

const fullArticle = useFullArticleStore()
const loading = computed(() => fullArticle.stateFor(props.article.id) === 'loading')
const fullError = computed(() => fullArticle.errorFor(props.article.id))
const nothingMore = computed(() => fullArticle.stateFor(props.article.id) === 'nothing-more')
const showFull = computed(() => fullArticle.showingFull(props.article))
const sourceHtml = computed(() =>
  showFull.value
    ? (fullArticle.fullHtmlFor(props.article) ?? props.article.contentHtml)
    : props.article.contentHtml
)
// hints → sanitise → decorate → bionic; the labels make it follow a language switch.
const bodyHtml = computed(() =>
  renderArticleBody(sourceHtml.value, {
    bionic: ui.isBionic(props.article.id),
    labels: { copy: t('reader.article.copyCode') },
    base: props.article.url
  })
)

// The summary, saved or being written, shows only while AI is ready. Opening an article reads its
// saved summary from the database once per session: a local read, never a provider call.
const ai = useAiStore()
const summary = useAiSummaryStore()
const showSummary = computed(() => ai.ready && summary.visible(props.article.id))
watch(
  [() => ai.ready, () => props.article.id],
  ([ready, id]) => {
    if (ready) void summary.load(id)
  },
  { immediate: true }
)

const body = ref<HTMLElement | null>(null)

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return p
  }
  return null
}

// When the text swaps (full text arriving, or switching back) after the reader has scrolled
// into the body, return the pane to the start of the body. The title and byline stay put.
// Only the pane's own scroller moves: scrollIntoView also scrolls clipped ancestors, which
// shifts the toolbar above the scroller out of view.
watch(
  showFull,
  () => {
    const el = body.value
    const scroller = el && scrollerOf(el)
    if (!el || !scroller) return
    const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    if (offset < 0) scroller.scrollTop += offset
  },
  { flush: 'post' }
)

// The button is always on screen and the notice is not, so when a fetch ends without new text the
// pane goes to the notice. Only for a fetch that just ended: opening an article with an older
// notice leaves the pane where it is.
const notice = ref<HTMLElement | null>(null)
const NOTICE_ROOM = 16
watch(
  [() => props.article.id, () => fullArticle.stateFor(props.article.id)] as const,
  ([id, state], [oldId, oldState]) => {
    if (id !== oldId || oldState !== 'loading' || state === 'idle') return
    const el = notice.value
    const scroller = el && scrollerOf(el)
    if (!el || !scroller) return
    const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    if (offset < 0) scroller.scrollTop += offset - NOTICE_ROOM
  },
  { flush: 'post' }
)

const announcement = ref('')
let colouring: AbortController | null = null
let resizeWatch: ResizeObserver | null = null

const SCROLLABLE = '.code-block > pre, .table-scroll'

// A code block or table is only a tab stop (and a named region) while it actually scrolls sideways.
function syncScrollable(root: HTMLElement): void {
  for (const box of root.querySelectorAll<HTMLElement>(SCROLLABLE)) {
    if (box.scrollWidth > box.clientWidth) {
      box.setAttribute('tabindex', '0')
      box.setAttribute('role', 'region')
      box.setAttribute(
        'aria-label',
        box.tagName === 'PRE'
          ? t('reader.article.codeScrollable')
          : t('reader.article.tableScrollable')
      )
    } else {
      box.removeAttribute('tabindex')
      box.removeAttribute('role')
      box.removeAttribute('aria-label')
    }
  }
}

function watchScrollable(root: HTMLElement): void {
  resizeWatch?.disconnect()
  resizeWatch = null
  syncScrollable(root)
  if (typeof ResizeObserver === 'undefined') return
  resizeWatch = new ResizeObserver(() => syncScrollable(root))
  for (const box of root.querySelectorAll(SCROLLABLE)) resizeWatch.observe(box)
}

// After each render, make what scrolls focusable and colour the code blocks. A newer render, another
// article or unmounting aborts the run in flight; coloured results are cached by code text.
watch(
  bodyHtml,
  async () => {
    colouring?.abort()
    const controller = new AbortController()
    colouring = controller
    await nextTick()
    const root = body.value
    if (!root || controller.signal.aborted) return
    watchScrollable(root)
    await colourCodeBlocks(root, controller.signal)
    if (!controller.signal.aborted) watchScrollable(root)
  },
  { flush: 'post', immediate: true }
)

// Retrying swaps the failure notice for the loading skeleton, which unmounts the focused button.
// Hand focus to the toolbar's Full article button (it stays mounted and shows the busy state),
// or to the skeleton itself when the toolbar is not on screen.
const skeleton = ref<HTMLElement | null>(null)
async function retryFull(): Promise<void> {
  void fullArticle.request(props.article)
  await nextTick()
  const target =
    document.querySelector<HTMLElement>('button[data-action="full-article"]') ?? skeleton.value
  target?.focus({ preventScroll: true })
}

const COPIED_MS = 1500
const copyTimers = new WeakMap<HTMLElement, { timer: number; icon: Node[] }>()
let announceTimer: number | undefined

function checkIcon(doc: Document): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = doc.createElementNS(ns, 'svg')
  const attrs = {
    width: '16',
    height: '16',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  }
  for (const [name, value] of Object.entries(attrs)) svg.setAttribute(name, value)
  const path = doc.createElementNS(ns, 'path')
  path.setAttribute('d', 'M20 6 9 17l-5-5')
  svg.append(path)
  return svg
}

function showCopied(button: HTMLElement): void {
  const running = copyTimers.get(button)
  const icon = running ? running.icon : Array.from(button.childNodes)
  if (running) window.clearTimeout(running.timer)
  else button.replaceChildren(checkIcon(button.ownerDocument))
  button.setAttribute('data-copied', '')
  const timer = window.setTimeout(() => {
    button.replaceChildren(...icon)
    button.removeAttribute('data-copied')
    copyTimers.delete(button)
  }, COPIED_MS)
  copyTimers.set(button, { timer, icon })
  announcement.value = t('reader.article.copied')
  window.clearTimeout(announceTimer)
  announceTimer = window.setTimeout(() => (announcement.value = ''), COPIED_MS)
}

async function copyCode(button: HTMLElement): Promise<void> {
  const text = button.closest('.code-block')?.querySelector('pre')?.textContent ?? ''
  try {
    await navigator.clipboard.writeText(text)
    showCopied(button)
  } catch {
    toast.error(t('list.copyFailed'), { description: t('list.copyFailedDescription') })
  }
}

onBeforeUnmount(() => {
  colouring?.abort()
  resizeWatch?.disconnect()
  window.clearTimeout(announceTimer)
})

const cover = computed(() => resolveAsset(props.article.thumbnail))
// Feeds often take the thumbnail from the article's own first image; show it once, not twice.
const leadImage = computed(() =>
  cover.value && !bodyShowsImage(sourceHtml.value, cover.value, props.article.url)
    ? cover.value
    : undefined
)
// A picture smaller than the column shows at its own size, whole: stretched and cropped to fill the
// lead image's shape, a feed's 150px thumbnail is a blur.
const smallLead = ref(false)
watch(leadImage, () => (smallLead.value = false))
function sizeLead(event: Event): void {
  const img = event.target as HTMLImageElement
  if (!smallLead.value) smallLead.value = img.naturalWidth < img.clientWidth
}
const audioSrc = computed(() =>
  props.article.media?.kind === 'audio' ? resolveAsset(props.article.media.src) : undefined
)
const length = computed(() =>
  props.article.media
    ? props.article.media.durationSec > 0
      ? formatDuration(props.article.media.durationSec, { format: format.value })
      : ''
    : t('reader.article.minRead', {
        count: readingMinutes(sourceHtml.value)
      })
)

// Links inside articles always leave for the system browser, never navigate the app.
function onBodyClick(event: MouseEvent): void {
  const copy = (event.target as Element).closest<HTMLElement>('button[data-copy]')
  if (copy) {
    event.preventDefault()
    void copyCode(copy)
    return
  }
  const link = (event.target as HTMLElement).closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href')
  if (href) void bridge().shell.openExternal(new URL(href, props.article.url).toString())
}
</script>

<template>
  <article
    class="mx-auto px-10 pt-9 pb-24"
    :style="readerColumnStyle(settings.state.reader)"
    :aria-label="article.title"
  >
    <div v-if="ui.returnToCatchUp" class="mb-3">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        @click="ui.backToCatchUp()"
      >
        <ArrowLeft class="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
        {{ t('catchUp.back') }}
      </button>
    </div>

    <button
      type="button"
      class="inline-flex items-center gap-2 rounded text-[13px] text-muted-foreground transition-colors hover:text-foreground"
      @click="ui.selectSource({ kind: 'feed', id: feed.id })"
    >
      <FeedIcon :feed="feed" :size="16" />
      <span dir="auto">{{ feed.title }}</span>
    </button>

    <h1
      dir="auto"
      class="selectable mt-3 text-[1.75em] leading-[1.18] font-semibold tracking-[-0.022em] text-balance text-foreground"
    >
      {{ article.title }}
    </h1>
    <p class="mt-3 text-[13px] text-muted-foreground">
      <span v-if="article.author"
        ><span dir="auto">{{ article.author }}</span> ·
      </span>
      <time :datetime="article.publishedAt">{{ formatLongDate(article.publishedAt, locale) }}</time>
      <template v-if="length">
        · <span class="tabular-nums">{{ length }}</span></template
      >
    </p>
    <p
      v-if="feed.status === 'error'"
      class="mt-3 flex items-start gap-2 text-[13px] text-muted-foreground"
      role="status"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        {{ t('reader.article.refreshFailed', { reason: describeStoredError(feed.lastError, t) }) }}
        <button
          type="button"
          class="ms-0.5 font-medium text-foreground underline underline-offset-2"
          @click="ui.openSettings('feeds')"
        >
          {{ t('reader.article.checkFeedSettings') }}
        </button>
      </span>
    </p>

    <p
      v-if="fullError"
      ref="notice"
      class="mt-5 flex items-start gap-2 rounded-lg border border-border p-3 text-[13px] text-muted-foreground"
      role="alert"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        {{ t('reader.article.fullFailed', { reason: t(errorMessage(fullError)) }) }}
        <button
          type="button"
          class="ms-1 font-medium text-foreground underline underline-offset-2"
          @click="retryFull"
        >
          {{ t('reader.article.tryAgain') }}
        </button>
        <button
          type="button"
          class="ms-2 font-medium text-foreground underline underline-offset-2"
          @click="bridge().shell.openExternal(article.url)"
        >
          {{ t('list.menu.openInBrowser') }}
        </button>
      </span>
    </p>
    <p
      v-else-if="nothingMore"
      ref="notice"
      class="mt-5 flex items-start gap-2 rounded-lg border border-border p-3 text-[13px] text-muted-foreground"
      role="status"
    >
      <Info class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>
        {{ t('reader.article.nothingMore') }}
        <button
          type="button"
          class="ms-1 font-medium text-foreground underline underline-offset-2"
          @click="bridge().shell.openExternal(article.url)"
        >
          {{ t('list.menu.openInBrowser') }}
        </button>
      </span>
    </p>

    <SummaryBlock
      v-if="showSummary"
      :key="article.id"
      class="mt-6"
      :article="article"
      :shown-html="sourceHtml"
    />

    <div class="mt-7">
      <VideoEmbed
        v-if="
          article.media?.kind === 'video' &&
          (article.media.provider === 'youtube' || article.media.provider === 'vimeo')
        "
        :key="article.id"
        :media="article.media"
        :title="article.title"
        :poster="cover"
        :duration-sec="article.media.durationSec"
      />
      <FileVideoPlayer
        v-else-if="article.media?.kind === 'video' && article.media.provider === 'file'"
        :key="article.id"
        :src="article.media.src"
        :type="article.media.type"
        :title="article.title"
        :poster="cover"
        :duration-sec="article.media.durationSec"
      />
      <AudioPlayer
        v-else-if="article.media?.kind === 'audio' && audioSrc"
        :key="article.id"
        :src="audioSrc"
        :type="article.media.type"
        :title="article.title"
        :duration-sec="article.media.durationSec"
        :cover="cover"
      />
      <figure v-else-if="leadImage">
        <img
          :src="leadImage"
          alt=""
          class="max-h-[320px] rounded-md bg-muted"
          :class="smallLead ? 'mx-auto max-w-full' : 'aspect-[2/1] w-full object-cover'"
          @load="sizeLead"
        />
        <figcaption v-if="article.thumbnailCredit" class="mt-2 text-[12px] text-muted-foreground">
          {{ article.thumbnailCredit }}
        </figcaption>
      </figure>
      <p
        v-if="article.media && article.thumbnailCredit"
        class="mt-2 text-[12px] text-muted-foreground"
      >
        {{ article.thumbnailCredit }}
      </p>
    </div>

    <!-- bodyHtml always passes through sanitizeArticleHtml (DOMPurify) before it reaches v-html. -->
    <!-- eslint-disable vue/no-v-html -->
    <div
      ref="body"
      dir="auto"
      lang="en"
      class="article-body mt-7"
      :style="{ '--reader-size': `${settings.state.reader.fontSize}px` }"
      @click="onBodyClick"
      v-html="bodyHtml"
    />
    <!-- eslint-enable vue/no-v-html -->
    <span class="sr-only" aria-live="polite" aria-atomic="true">{{ announcement }}</span>

    <div
      v-if="loading"
      ref="skeleton"
      tabindex="-1"
      class="mt-5 grid gap-3 outline-none"
      :aria-label="t('reader.article.fetching')"
      role="status"
    >
      <span
        v-for="w in ['100%', '96%', '88%', '93%', '60%']"
        :key="w"
        class="h-3.5 animate-pulse rounded bg-muted"
        :style="{ width: w }"
      />
    </div>

    <div class="mt-12 border-t border-border pt-5">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        @click="bridge().shell.openExternal(article.url)"
      >
        {{ t('reader.article.readOn', { host: hostnameOf(article.url) }) }}
        <ExternalLink class="size-3.5 rtl:-scale-x-100" />
      </button>
    </div>
  </article>
</template>
