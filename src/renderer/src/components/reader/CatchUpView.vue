<script setup lang="ts">
import {
  computed,
  h,
  nextTick,
  onMounted,
  reactive,
  ref,
  watch,
  type FunctionalComponent
} from 'vue'
import { useIntervalFn, useNow, useResizeObserver } from '@vueuse/core'
import { AlertCircle, Copy, RotateCw, Square } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { MAX_CHIPS_SHOWN } from '@shared/ai/digest'
import { cited, digestPlainText, type DigestPart } from '@shared/ai/digestFormat'
import { errorMessage, type ErrorCode } from '@shared/errors'
import { isLocaleCode } from '@shared/i18n/locales'
import type { Feed, SourceView } from '@shared/types'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSourceTitle } from '@/composables/useApp'
import { useI18n } from '@/composables/useI18n'
import { useWindowControls } from '@/composables/useWindowControls'
import { modelLabel } from '@/lib/modelLabel'
import { formatAgo, formatDateTime } from '@/lib/time'
import { useAiStore } from '@/stores/ai'
import { useAiDigestStore, type DigestItems } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { readerColumnStyle } from '@/lib/readerColumn'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import CatchUpChip from './CatchUpChip.vue'

// The Catch-up briefing in the reading pane: its toolbar and the document. The model's text only
// ever reaches the page as text nodes built from the parsed tree, never as markup.

// `briefingKey` is the briefing ReaderPane was told to show; never recomputed here from the clock.
const props = defineProps<{ source: SourceView; briefingKey: string }>()

const ai = useAiStore()
const aiDigest = useAiDigestStore()
const library = useLibraryStore()
const settings = useSettingsStore()
const ui = useUiStore()
const { t, locale, uiLocale } = useI18n()
// Room at the bar's end for the window's own buttons. Focus needs an open article, so it never
// shows with Catch up and the start inset (Focus only) does not apply here.
const windowControls = useWindowControls()

const key = computed(() => props.briefingKey)
const state = computed(() => aiDigest.stateByKey(key.value))
const phase = computed(() => state.value.phase)
const running = computed(() => phase.value === 'loading' || phase.value === 'streaming')
const settled = computed(
  () => phase.value === 'done' || phase.value === 'stopped' || phase.value === 'error'
)
const tree = computed(() => aiDigest.treeFor(key.value))
const hasText = computed(() => state.value.text.trim() !== '')
const sourceTitle = useSourceTitle(() => props.source)

// ---- The meta line ----

const model = computed(() => modelLabel(ai.lists, state.value.provider, state.value.model))
// Times say how long ago, so the clock they read moves once a minute, as the list's does.
const now = useNow({ scheduler: (tick) => useIntervalFn(tick, 60_000) })
const createdAt = computed(() => {
  const at = state.value.createdAt
  return at && Number.isFinite(Date.parse(at)) ? at : null
})
const ago = computed(() =>
  createdAt.value ? formatAgo(new Date(createdAt.value), now.value, locale.value, { t }) : ''
)
const exactTime = computed(() =>
  createdAt.value ? formatDateTime(createdAt.value, locale.value) : ''
)
type MetaPart = 'articles' | 'model' | 'time' | 'stopped'
const metaParts = computed(() => {
  const parts: MetaPart[] = []
  if (state.value.sent > 0) parts.push('articles')
  if (model.value) parts.push('model')
  if (createdAt.value) parts.push('time')
  if (phase.value === 'stopped') parts.push('stopped')
  return parts
})

// The language the briefing was written in: one locale, or each article's own (no lang). Before
// main says (a new build), the setting it was asked with.
const briefingLang = computed(() => {
  const language =
    state.value.language ??
    (ai.outputLanguage === 'article'
      ? 'article'
      : isLocaleCode(uiLocale.value)
        ? uiLocale.value
        : 'en')
  return language === 'article' ? undefined : language
})

// ---- The briefing text ----

type ShownItem = DigestItems[number]
interface ShownPoint {
  id: string
  parts: DigestPart[]
  chips: ShownItem[]
}
type ShownBlock =
  | { type: 'topic'; key: string; title: string; points: ShownPoint[] }
  | { type: 'text'; key: string; parts: DigestPart[] }

const blocks = computed<ShownBlock[]>(() => {
  const byNumber = new Map(state.value.items.map((item) => [item.n, item]))
  return tree.value.blocks.map((block, b) =>
    block.type === 'text'
      ? { type: 'text', key: `b${b}`, parts: block.parts }
      : {
          type: 'topic',
          key: `b${b}`,
          title: block.title,
          points: block.points.map((point, p) => ({
            id: `${b}:${p}`,
            parts: point.parts,
            // A number outside the table gets no chip.
            chips: point.cites.flatMap((n) => byNumber.get(n) ?? [])
          }))
        }
  )
})
const showText = computed(() => blocks.value.length > 0 || phase.value === 'streaming')

// The line being written, already in the shape it is about to take, so nothing jumps when its line
// ends: a point joins the list it belongs to and a topic line is a heading. It stays plain text.
// The markers match parseDigest's.
type TailLine = { kind: 'point' | 'topic' | 'text'; text: string }
const BULLET_START = /^ *[-*•] /
const TOPIC_START = /^ {0,3}## /
const tailLine = computed<TailLine | null>(() => {
  if (phase.value !== 'streaming') return null
  const raw = tree.value.tail
  const bullet = BULLET_START.exec(raw)
  if (bullet) return { kind: 'point', text: raw.slice(bullet[0].length) }
  const topic = TOPIC_START.exec(raw)
  if (topic) return { kind: 'topic', text: raw.slice(topic[0].length) }
  return { kind: 'text', text: raw }
})
/** A point being written goes into the last topic's list, when the briefing so far ends with one. */
const tailInLastTopic = computed(
  () => tailLine.value?.kind === 'point' && blocks.value.at(-1)?.type === 'topic'
)
const isLast = (b: number): boolean => b === blocks.value.length - 1
const Caret: FunctionalComponent = () =>
  h('span', {
    'data-caret': '',
    'aria-hidden': 'true',
    class:
      'ms-px inline-block h-[1.05em] w-0.5 animate-pulse bg-muted-foreground align-[-0.15em] motion-reduce:hidden'
  })

const expanded = reactive(new Set<string>())
const shownChips = (point: ShownPoint): ShownItem[] =>
  expanded.has(point.id) ? point.chips : point.chips.slice(0, MAX_CHIPS_SHOWN)
const hiddenChips = (point: ShownPoint): number => point.chips.length - shownChips(point).length

const documentEl = ref<HTMLElement | null>(null)
async function showAllChips(point: ShownPoint): Promise<void> {
  expanded.add(point.id)
  await nextTick()
  // The "+n" chip is gone: hand focus to the first chip it revealed.
  documentEl.value
    ?.querySelector(`[data-chips="${point.id}"]`)
    ?.querySelectorAll<HTMLElement>('button')
    [MAX_CHIPS_SHOWN]?.focus()
}

function openItem(id: string): void {
  // ReaderPane keeps the briefing's scroll position for Back.
  ui.openArticle(id, { fromCatchUp: true })
}

// ---- After the briefing ----

// Not covered and Mark covered as read: only for a finished briefing. A stopped or failed one
// covers part of the list at best, so neither the leftovers nor "covered" mean anything yet.
const closing = computed(() => phase.value === 'done')
const notCovered = computed(() => (closing.value ? aiDigest.uncoveredItems(key.value) : []))
const coveredUnread = computed(() =>
  closing.value ? aiDigest.coveredUnreadIds(key.value).length : 0
)
const noCitations = computed(
  () => phase.value === 'done' && state.value.items.length > 0 && cited(tree.value).length === 0
)

const feedOf = (feedId: string): Feed | undefined => library.feedsById.get(feedId)
const rowTime = (iso: string): string =>
  Number.isFinite(Date.parse(iso)) ? formatAgo(new Date(iso), now.value, locale.value, { t }) : ''
const rowExactTime = (iso: string): string =>
  Number.isFinite(Date.parse(iso)) ? formatDateTime(iso, locale.value) : ''

const region = ref<HTMLElement | null>(null)
async function markRead(): Promise<void> {
  const { count, undo } = aiDigest.markCoveredRead(key.value)
  if (!count) return
  toast(t('list.markedRead', { count }), { action: { label: t('list.undo'), onClick: undo } })
  // The button is gone now; keep focus in the briefing rather than dropping it to the page.
  await nextTick()
  region.value?.focus({ preventScroll: true })
}

// Codes the reader fixes in Settings › AI; anything else is worth another attempt.
const SETTINGS_CODES: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'ai-no-key',
  'ai-auth',
  'ai-quota',
  'ai-model-unavailable'
])
const fixInSettings = computed(() => {
  const error = state.value.error
  return error !== null && SETTINGS_CODES.has(error.code)
})

// ---- Accessibility: one announcement when the briefing is ready ----

const announcement = ref('')
watch(phase, (now, before) => {
  if (now === 'done' && before !== 'done') announcement.value = t('catchUp.ready')
  else if (now !== 'done') announcement.value = ''
})

// ---- The toolbar ----

const showStop = running
const showCopy = computed(() => settled.value && hasText.value)
const showAgain = settled
// Nothing to stop, copy or send again (nothing unread): a plain drag bar, not an empty toolbar.
const hasActions = computed(() => showStop.value || showCopy.value || showAgain.value)

// The bar fits itself by measuring, as the Reader Toolbar does: words first, then icons only.
const bar = ref<HTMLElement | null>(null)
const labels = ref(true)
const actionClass =
  'h-8 shrink-0 whitespace-nowrap text-[13px] text-muted-foreground hover:text-foreground'

let fitting = false
let refit = false
async function fit(): Promise<void> {
  if (fitting) {
    refit = true
    return
  }
  fitting = true
  try {
    do {
      refit = false
      labels.value = true
      await nextTick()
      const el = bar.value
      if (el && el.scrollWidth > el.clientWidth) {
        labels.value = false
        await nextTick()
      }
    } while (refit)
  } finally {
    fitting = false
  }
}
onMounted(() => void fit())
useResizeObserver(bar, () => void fit())
watch([uiLocale, showStop, showCopy, showAgain], () => void fit(), { flush: 'post' })

async function focusAction(name: string): Promise<void> {
  await nextTick()
  bar.value?.querySelector<HTMLElement>(`[data-action="${name}"]`)?.focus()
}

function stop(): void {
  aiDigest.stop(key.value)
  void focusAction('again')
}

function again(): void {
  // The new build starts at once, so Stop replaces the button that was pressed.
  void aiDigest.again(key.value)
  void focusAction('stop')
}

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(digestPlainText(tree.value, state.value.items))
    toast.success(t('catchUp.copied'))
  } catch {
    toast.error(t('list.copyFailedDescription'))
  }
}

const scroller = ref<HTMLElement | null>(null)
defineExpose({ scroller })
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div
      ref="bar"
      class="app-drag flex h-[52px] min-w-0 shrink-0 items-center gap-1 overflow-hidden border-b border-border px-3"
      :style="{ paddingInlineEnd: windowControls.end }"
      :role="hasActions ? 'toolbar' : undefined"
      :aria-label="hasActions ? t('catchUp.label') : undefined"
    >
      <div class="app-no-drag ms-auto flex shrink-0 items-center gap-1">
        <Tooltip v-if="showStop" :disabled="labels">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="sm"
              data-action="stop"
              :class="[actionClass, labels ? 'gap-1.5 px-2.5' : 'size-8 px-0']"
              :aria-label="t('catchUp.stop')"
              @click="stop"
            >
              <Square class="size-3.5 fill-current" />
              <template v-if="labels">{{ t('catchUp.stop') }}</template>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('catchUp.stop') }}</TooltipContent>
        </Tooltip>

        <Tooltip v-if="showCopy" :disabled="labels">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="sm"
              data-action="copy"
              :class="[actionClass, labels ? 'gap-1.5 px-2.5' : 'size-8 px-0']"
              :aria-label="t('catchUp.copy')"
              @click="copy"
            >
              <Copy class="size-4" />
              <template v-if="labels">{{ t('catchUp.copy') }}</template>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('catchUp.copy') }}</TooltipContent>
        </Tooltip>

        <Tooltip v-if="showAgain" :disabled="labels">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="sm"
              data-action="again"
              :class="[actionClass, labels ? 'gap-1.5 px-2.5' : 'size-8 px-0']"
              :aria-label="t('catchUp.again')"
              @click="again"
            >
              <RotateCw class="size-4" />
              <template v-if="labels">{{ t('catchUp.again') }}</template>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('catchUp.again') }}</TooltipContent>
        </Tooltip>
      </div>
    </div>

    <div ref="scroller" data-catch-up-scroller class="min-h-0 flex-1 overflow-y-auto">
      <section
        ref="region"
        tabindex="-1"
        class="mx-auto px-10 pt-9 pb-24 outline-none"
        :style="readerColumnStyle(settings.state.reader)"
        :aria-label="t('catchUp.label')"
      >
        <h1
          class="selectable text-[1.75em] leading-[1.18] font-semibold tracking-[-0.022em] text-balance text-foreground"
        >
          {{ t('catchUp.title', { source: sourceTitle }) }}
        </h1>

        <p
          v-if="phase !== 'empty'"
          data-meta
          class="mt-3 flex min-h-[1lh] flex-wrap items-center gap-x-1.5 text-[12px] text-muted-foreground tabular-nums"
        >
          <template v-for="(part, i) in metaParts" :key="part">
            <span v-if="i > 0" aria-hidden="true">·</span>
            <span v-if="part === 'articles'">{{
              t('catchUp.articles', { count: state.sent })
            }}</span>
            <span v-else-if="part === 'model' && model" data-model :dir="model.dir">{{
              model.text
            }}</span>
            <time
              v-else-if="part === 'time'"
              :datetime="createdAt ?? undefined"
              :title="exactTime"
              >{{ ago }}</time
            >
            <span v-else-if="part === 'stopped'">{{ t('catchUp.stopped') }}</span>
          </template>
        </p>
        <p
          v-if="state.sent < state.total"
          class="mt-1 text-[12px] text-muted-foreground tabular-nums"
        >
          {{ t('catchUp.capped', { sent: state.sent, total: state.total }) }}
        </p>
        <p v-if="state.newer > 0" class="mt-1 text-[12px] text-muted-foreground tabular-nums">
          {{ t('catchUp.newer', { count: state.newer }) }}
        </p>

        <p
          v-if="phase === 'loading'"
          data-reading
          role="status"
          class="mt-7 min-h-[1lh] text-[13px] text-muted-foreground tabular-nums"
        >
          <template v-if="state.sent > 0">{{
            t('catchUp.reading', { count: state.sent })
          }}</template>
        </p>
        <p v-else-if="phase === 'empty'" class="mt-7 text-[13px] text-muted-foreground">
          {{ t('catchUp.nothingUnread') }}
        </p>

        <div
          v-if="showText"
          ref="documentEl"
          data-briefing
          dir="auto"
          :lang="briefingLang"
          aria-live="off"
          class="article-body mt-7"
          :style="{ '--reader-size': `${settings.state.reader.fontSize}px` }"
        >
          <template v-for="(block, b) in blocks" :key="block.key">
            <template v-if="block.type === 'topic'">
              <!-- The first topic sits under the meta line, not a section break below it. -->
              <h2 v-if="block.title" dir="auto" :style="b === 0 ? { marginTop: 0 } : undefined">
                {{ block.title }}
              </h2>
              <ul v-if="block.points.length || (tailInLastTopic && isLast(b))">
                <li
                  v-for="point in block.points"
                  :key="point.id"
                  dir="auto"
                  :class="{ 'pb-1.5': point.chips.length > 0 }"
                >
                  <template v-for="(part, i) in point.parts" :key="i"
                    ><strong v-if="part.bold">{{ part.text }}</strong
                    ><template v-else>{{ part.text }}</template></template
                  >
                  <div
                    v-if="point.chips.length"
                    :data-chips="point.id"
                    class="mt-1.5 flex max-w-full flex-wrap gap-1"
                  >
                    <CatchUpChip
                      v-for="item in shownChips(point)"
                      :key="item.n"
                      :item="item"
                      @open="openItem(item.id)"
                    />
                    <button
                      v-if="hiddenChips(point) > 0"
                      type="button"
                      data-more
                      class="inline-flex h-[22px] shrink-0 items-center rounded-md border border-border bg-muted px-2 text-[12px] leading-none font-medium text-muted-foreground tabular-nums outline-none select-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      :aria-label="t('catchUp.moreLabel', { count: hiddenChips(point) })"
                      @click="showAllChips(point)"
                    >
                      {{ t('catchUp.more', { count: hiddenChips(point) }) }}
                    </button>
                  </div>
                </li>
                <li v-if="tailInLastTopic && isLast(b)" data-tail dir="auto">
                  {{ tailLine?.text }}<Caret />
                </li>
              </ul>
            </template>
            <p v-else dir="auto">
              <template v-for="(part, i) in block.parts" :key="i"
                ><strong v-if="part.bold">{{ part.text }}</strong
                ><template v-else>{{ part.text }}</template></template
              >
            </p>
          </template>
          <template v-if="tailLine && !tailInLastTopic">
            <ul v-if="tailLine.kind === 'point'">
              <li data-tail dir="auto">{{ tailLine.text }}<Caret /></li>
            </ul>
            <h2
              v-else-if="tailLine.kind === 'topic'"
              data-tail
              dir="auto"
              :style="blocks.length === 0 ? { marginTop: 0 } : undefined"
            >
              {{ tailLine.text }}<Caret />
            </h2>
            <p v-else data-tail dir="auto">{{ tailLine.text }}<Caret /></p>
          </template>
        </div>

        <p
          v-if="phase === 'done' && state.truncated"
          data-truncated
          class="mt-6 text-[13px] text-muted-foreground"
        >
          {{ t('catchUp.truncated') }}
        </p>
        <p v-if="noCitations" data-no-citations class="mt-6 text-[13px] text-muted-foreground">
          {{ t('catchUp.noCitations') }}
        </p>
        <p
          v-if="phase === 'error' && state.error"
          class="mt-6 flex items-start gap-2 rounded-lg border border-border p-3 text-[13px] text-muted-foreground"
          role="alert"
        >
          <AlertCircle class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            {{ t('catchUp.failed', { reason: t(errorMessage(state.error)) }) }}
            <button
              v-if="fixInSettings"
              type="button"
              class="ms-1 font-medium text-foreground underline underline-offset-2"
              @click="ui.openSettings('ai')"
            >
              {{ t('catchUp.openSettings') }}
            </button>
            <button
              v-else
              type="button"
              class="ms-1 font-medium text-foreground underline underline-offset-2"
              @click="again"
            >
              {{ t('reader.article.tryAgain') }}
            </button>
          </span>
        </p>

        <div v-if="notCovered.length || coveredUnread" class="mt-12 border-t border-border pt-6">
          <div v-if="notCovered.length" data-not-covered>
            <h2 class="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
              <span>{{ t('catchUp.notCovered') }}</span>
              <span aria-hidden="true" class="font-normal text-muted-foreground">·</span>
              <span data-count class="font-normal text-muted-foreground tabular-nums">{{
                notCovered.length
              }}</span>
            </h2>
            <ul class="-mx-2 mt-2 grid">
              <li v-for="item in notCovered" :key="item.n">
                <Tooltip :disabled="!item.missing">
                  <TooltipTrigger as-child>
                    <button
                      type="button"
                      :data-article-id="item.id"
                      :aria-disabled="item.missing ? 'true' : undefined"
                      class="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-start outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2"
                      :class="item.missing ? 'opacity-50' : 'hover:bg-hover focus-visible:bg-hover'"
                      @click="item.missing || openItem(item.id)"
                    >
                      <FeedIcon
                        v-if="feedOf(item.feedId)"
                        :feed="feedOf(item.feedId)!"
                        :size="14"
                        class="mt-[2.5px]"
                      />
                      <span
                        v-else
                        class="mt-[2.5px] size-3.5 shrink-0 rounded-[4px] bg-border"
                        aria-hidden="true"
                      />
                      <span
                        data-row-title
                        dir="auto"
                        class="line-clamp-2 min-w-0 flex-1 text-[14px] leading-[19px]"
                        :class="
                          library.stateFor(item.id).read
                            ? 'font-normal text-muted-foreground'
                            : 'font-semibold text-foreground'
                        "
                        >{{ item.title }}</span
                      >
                      <time
                        v-if="rowTime(item.publishedAt)"
                        class="shrink-0 text-[12px] leading-[19px] text-muted-foreground tabular-nums"
                        :datetime="item.publishedAt"
                        :title="rowExactTime(item.publishedAt)"
                        >{{ rowTime(item.publishedAt) }}</time
                      >
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{{ t('catchUp.missingArticle') }}</TooltipContent>
                </Tooltip>
              </li>
            </ul>
          </div>
          <Button
            v-if="coveredUnread"
            variant="outline"
            size="sm"
            data-mark-read
            :class="notCovered.length ? 'mt-6' : ''"
            @click="markRead"
          >
            {{ t('catchUp.markRead', { count: coveredUnread }) }}
          </Button>
        </div>

        <span data-ready class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{
          announcement
        }}</span>
      </section>
    </div>
  </div>
</template>
