<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import {
  AudioLines,
  Check,
  Ellipsis,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Mail,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Share,
  Star,
  TextQuote,
  Type
} from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { Article } from '@shared/types'
import { summaryOffer } from '@shared/ai/articleText'
import { isSafeExternalUrl } from '@shared/url'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isMac } from '@/composables/useApp'
import SegmentedControl from './SegmentedControl.vue'
import Trans from '@/components/i18n/Trans.vue'
import { useI18n } from '@/composables/useI18n'
import { useWindowControls } from '@/composables/useWindowControls'
import { bridge } from '@/lib/bridge/port'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useFullArticleStore } from '@/stores/fullArticle'
import { useLibraryStore } from '@/stores/library'
import { useNarrationStore } from '@/stores/narration'
import { FONT_SIZE } from '@/stores/defaults'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ article: Article }>()

const ui = useUiStore()
const fullArticle = useFullArticleStore()
const ai = useAiStore()
const summary = useAiSummaryStore()
const narration = useNarrationStore()
const library = useLibraryStore()
const settings = useSettingsStore()
const { t, uiLocale } = useI18n()
const mac = isMac()
// Room at either end for the window's own buttons, when they sit over the toolbar.
const windowControls = useWindowControls()
const widthHeadingId = useId()
const widthOptions = computed(() => [
  { value: 'fixed' as const, label: t('reader.toolbar.widthFixed') },
  { value: 'fluid' as const, label: t('reader.toolbar.widthFluid') }
])

const favourite = computed(() => library.stateFor(props.article.id).favourite)
const bionic = computed(() => ui.isBionic(props.article.id))
const loading = computed(() => fullArticle.stateFor(props.article.id) === 'loading')
const showingFull = computed(() => fullArticle.showingFull(props.article))
// Podcasts and videos have no article page to fetch; anything else needs a web address.
const canFetchFull = computed(() => !props.article.media && isSafeExternalUrl(props.article.url))
// The text on screen, the same rule the article body uses.
const shownHtml = computed(() =>
  showingFull.value
    ? (fullArticle.fullHtmlFor(props.article) ?? props.article.contentHtml)
    : props.article.contentHtml
)
const summaryAvailable = computed(
  () => ai.ready && summaryOffer(props.article, shownHtml.value, canFetchFull.value) !== null
)
const summaryPhase = computed(() => summary.stateFor(props.article.id).phase)
const summaryPressed = computed(() => summary.visible(props.article.id))
const summaryBusy = computed(
  () =>
    summaryPhase.value === 'fetching' ||
    summaryPhase.value === 'loading' ||
    summaryPhase.value === 'streaming'
)
const listenOffer = computed(() => narration.available(props.article))
const listenUnsupported = computed(() => listenOffer.value === 'unsupported')
const listenPressed = computed(() => narration.isOpenFor(props.article.id))
const listenBusy = computed(() => listenPressed.value && narration.phase === 'preparing')
const fontSize = computed({
  get: () => [settings.state.reader.fontSize],
  set: ([v]) => (settings.state.reader.fontSize = v)
})

// The bar fits itself by measuring: try the full labels, then icon-only buttons, then move the
// two lowest-priority actions into a menu, and stop at the first tier whose content fits.
const TIERS = ['full', 'icons', 'overflow'] as const
const tier = ref<(typeof TIERS)[number]>('full')
const bar = ref<HTMLElement | null>(null)
const labels = computed(() => tier.value === 'full')
const actionClass =
  'h-8 shrink-0 whitespace-nowrap text-[13px] text-muted-foreground hover:text-foreground'
const overflowing = computed(() => tier.value === 'overflow')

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
      tier.value = 'full'
      await nextTick()
      const el = bar.value
      let step = 0
      while (el && el.scrollWidth > el.clientWidth && step < TIERS.length - 1) {
        tier.value = TIERS[++step]
        await nextTick()
      }
    } while (refit)
  } finally {
    fitting = false
  }
}
onMounted(() => void fit())
useResizeObserver(bar, () => void fit())
watch(
  [
    () => uiLocale.value,
    () => props.article.id,
    () => canFetchFull.value,
    () => loading.value,
    () => showingFull.value,
    () => summaryAvailable.value,
    () => summaryPhase.value,
    () => summaryPressed.value,
    () => listenOffer.value,
    () => listenBusy.value,
    () => listenPressed.value
  ],
  () => void fit(),
  { flush: 'post' }
)

function stepFont(delta: number): void {
  const next = settings.state.reader.fontSize + delta
  settings.state.reader.fontSize = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, next))
}

function toggleFavourite(): void {
  library.toggleFavourite(props.article.id)
}

function toggleFullArticle(): void {
  fullArticle.toggle(props.article)
}

function pressSummarise(): void {
  summary.press(props.article, shownHtml.value, canFetchFull.value)
}

function pressListen(): void {
  if (listenOffer.value !== 'ready') return
  narration.press(props.article)
}

async function openOriginal(): Promise<void> {
  const ok = await bridge().shell.openExternal(props.article.url)
  if (!ok)
    toast.error(t('reader.toast.openFailed'), {
      description: t('reader.toast.openFailedHint')
    })
}

async function copyLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.article.url)
    toast.success(t('list.linkCopied'))
  } catch {
    toast.error(t('list.copyFailed'), { description: t('list.copyFailedDescription') })
  }
}

function emailLink(): void {
  const subject = encodeURIComponent(props.article.title)
  const body = encodeURIComponent(`${props.article.title}\n${props.article.url}`)
  window.location.href = `mailto:?subject=${subject}&body=${body}`
}

async function nativeShare(): Promise<void> {
  const result = await bridge().shell.share({
    title: props.article.title,
    url: props.article.url
  })
  if (result !== 'shared') await copyLink()
}
</script>

<template>
  <div
    ref="bar"
    class="app-drag flex h-[52px] min-w-0 shrink-0 items-center gap-1 overflow-hidden border-b border-border px-3"
    :style="{ paddingInlineStart: windowControls.start, paddingInlineEnd: windowControls.end }"
    role="toolbar"
    :aria-label="t('reader.toolbar.label')"
  >
    <div class="app-no-drag flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            variant="ghost"
            size="icon-sm"
            data-action="focus"
            class="size-8 shrink-0 text-muted-foreground hover:text-foreground aria-pressed:bg-selected aria-pressed:text-foreground"
            :aria-pressed="ui.focus"
            :aria-label="t('reader.toolbar.focus')"
            @click="ui.toggleFocus()"
          >
            <Minimize2 v-if="ui.focus" class="size-4" />
            <Maximize2 v-else class="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{{
          ui.focus ? t('reader.toolbar.focusOff') : t('reader.toolbar.focusOn')
        }}</TooltipContent>
      </Tooltip>

      <Popover>
        <Tooltip>
          <TooltipTrigger as-child>
            <PopoverTrigger as-child>
              <Button
                variant="ghost"
                size="sm"
                class="h-8 gap-1.5 px-2 text-muted-foreground hover:text-foreground data-[state=open]:bg-accent"
                :aria-label="t('reader.toolbar.textSize')"
              >
                <Type class="size-4" />
                <span class="text-[13px] font-medium">{{ t('reader.toolbar.textSizeGlyph') }}</span>
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('reader.toolbar.textSize') }}</TooltipContent>
        </Tooltip>
        <PopoverContent align="start" class="w-64 p-3">
          <div class="flex items-center justify-between">
            <p class="text-[13px] font-medium">{{ t('reader.toolbar.sizeHeading') }}</p>
            <span class="text-[12px] text-muted-foreground tabular-nums">{{
              t('reader.toolbar.sizeValue', { size: settings.state.reader.fontSize })
            }}</span>
          </div>
          <div class="mt-3 flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-xs"
              :aria-label="t('reader.toolbar.smaller')"
              @click="stepFont(-1)"
              ><Minus
            /></Button>
            <Slider
              v-model="fontSize"
              :min="FONT_SIZE.min"
              :max="FONT_SIZE.max"
              :step="1"
              :aria-label="t('reader.toolbar.sizeHeading')"
            />
            <Button
              variant="ghost"
              size="icon-xs"
              :aria-label="t('reader.toolbar.larger')"
              @click="stepFont(1)"
              ><Plus
            /></Button>
          </div>
          <button
            type="button"
            class="mt-2.5 text-[12px] text-muted-foreground hover:text-foreground disabled:opacity-40"
            :disabled="settings.state.reader.fontSize === FONT_SIZE.default"
            @click="settings.state.reader.fontSize = FONT_SIZE.default"
          >
            {{ t('reader.toolbar.resetSize', { size: FONT_SIZE.default }) }}
          </button>
          <Separator class="my-3" />
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p :id="widthHeadingId" class="text-[13px] font-medium">
              {{ t('reader.toolbar.width') }}
            </p>
            <SegmentedControl
              v-model="settings.state.reader.width"
              :label="t('reader.toolbar.width')"
              :labelledby="widthHeadingId"
              :options="widthOptions"
            />
          </div>
        </PopoverContent>
      </Popover>

      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            variant="ghost"
            size="sm"
            data-action="bionic"
            class="h-8 px-2.5 text-[13px] text-muted-foreground hover:text-foreground aria-pressed:bg-selected aria-pressed:text-foreground"
            :aria-pressed="bionic"
            @click="ui.toggleBionic(article.id)"
          >
            <span
              ><Trans k="reader.toolbar.bionic"
                ><template #b="{ text }"
                  ><b class="font-bold">{{ text }}</b></template
                ></Trans
              ></span
            >
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{{ t('reader.toolbar.bionicTip') }}</TooltipContent>
      </Tooltip>
    </div>

    <div class="app-no-drag ms-auto flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            variant="ghost"
            size="icon-sm"
            data-action="favourite"
            class="size-8 shrink-0 text-muted-foreground hover:text-foreground aria-pressed:text-foreground"
            :aria-pressed="favourite"
            :aria-label="favourite ? t('list.menu.removeFavourite') : t('list.menu.addFavourite')"
            @click="toggleFavourite"
          >
            <Star
              class="size-4 transition-transform duration-150"
              :class="favourite ? 'scale-110 fill-current' : ''"
            />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{{
          favourite ? t('list.menu.removeFavourite') : t('list.menu.addFavourite')
        }}</TooltipContent>
      </Tooltip>

      <span class="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />

      <template v-if="canFetchFull && !overflowing">
        <Tooltip :disabled="labels">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="sm"
              data-action="full-article"
              :class="[
                actionClass,
                labels ? 'gap-1.5 px-2.5' : 'size-8 px-0',
                'aria-pressed:bg-selected aria-pressed:text-foreground'
              ]"
              :aria-label="t('reader.toolbar.fullArticle')"
              :aria-pressed="showingFull"
              :aria-busy="loading"
              @click="toggleFullArticle"
            >
              <Loader2 v-if="loading" class="size-4 animate-spin" />
              <Check v-else-if="showingFull" class="size-4" />
              <FileText v-else class="size-4" />
              <template v-if="labels">{{ t('reader.toolbar.fullArticle') }}</template>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('reader.toolbar.fullArticle') }}</TooltipContent>
        </Tooltip>
      </template>

      <Tooltip v-if="summaryAvailable && !overflowing" :disabled="labels">
        <TooltipTrigger as-child>
          <Button
            variant="ghost"
            size="sm"
            data-action="summarise"
            :class="[
              actionClass,
              labels ? 'gap-1.5 px-2.5' : 'size-8 px-0',
              'aria-pressed:bg-selected aria-pressed:text-foreground'
            ]"
            :aria-label="t('reader.toolbar.summarise')"
            :aria-pressed="summaryPressed"
            :aria-busy="summaryBusy"
            @click="pressSummarise"
          >
            <Loader2 v-if="summaryBusy" class="size-4 animate-spin" />
            <TextQuote v-else class="size-4" />
            <template v-if="labels">{{ t('reader.toolbar.summarise') }}</template>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{{ t('reader.toolbar.summarise') }}</TooltipContent>
      </Tooltip>

      <Tooltip
        v-if="listenOffer !== 'hidden' && !overflowing"
        :disabled="labels && !listenUnsupported"
      >
        <TooltipTrigger as-child>
          <Button
            variant="ghost"
            size="sm"
            data-action="listen"
            :class="[
              actionClass,
              labels ? 'gap-1.5 px-2.5' : 'size-8 px-0',
              'aria-pressed:bg-selected aria-pressed:text-foreground aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground'
            ]"
            :aria-label="t('reader.toolbar.listen')"
            :aria-pressed="listenPressed"
            :aria-busy="listenBusy"
            :aria-disabled="listenUnsupported ? 'true' : undefined"
            @click="pressListen"
          >
            <Loader2 v-if="listenBusy" class="size-4 animate-spin" />
            <AudioLines v-else class="size-4" />
            <template v-if="labels">{{ t('reader.toolbar.listen') }}</template>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" class="max-w-64">{{
          listenUnsupported ? t('reader.toolbar.listenUnavailable') : t('reader.toolbar.listen')
        }}</TooltipContent>
      </Tooltip>

      <DropdownMenu>
        <Tooltip :disabled="labels">
          <TooltipTrigger as-child>
            <DropdownMenuTrigger as-child>
              <Button
                variant="ghost"
                size="sm"
                :class="[
                  actionClass,
                  labels ? 'gap-1.5 px-2.5' : 'size-8 px-0',
                  'data-[state=open]:bg-accent'
                ]"
                :aria-label="t('reader.toolbar.share')"
              >
                <Share class="size-4" />
                <template v-if="labels">{{ t('reader.toolbar.share') }}</template>
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('reader.toolbar.share') }}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" class="w-48">
          <DropdownMenuItem @select="copyLink"
            ><Link2 /> {{ t('list.menu.copyLink') }}</DropdownMenuItem
          >
          <DropdownMenuItem @select="emailLink"
            ><Mail /> {{ t('reader.toolbar.emailLink') }}</DropdownMenuItem
          >
          <template v-if="mac">
            <DropdownMenuSeparator />
            <DropdownMenuItem @select="nativeShare"
              ><Share /> {{ t('reader.toolbar.more') }}</DropdownMenuItem
            >
          </template>
        </DropdownMenuContent>
      </DropdownMenu>

      <Tooltip v-if="!overflowing" :disabled="labels">
        <TooltipTrigger as-child>
          <Button
            variant="ghost"
            size="sm"
            data-action="open-original"
            :class="[actionClass, labels ? 'gap-1.5 px-2.5' : 'size-8 px-0']"
            :aria-label="t('list.menu.openInBrowser')"
            @click="openOriginal"
          >
            <ExternalLink class="size-4 rtl:-scale-x-100" />
            <template v-if="labels">{{ t('list.menu.openInBrowser') }}</template>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{{ t('list.menu.openInBrowser') }}</TooltipContent>
      </Tooltip>

      <DropdownMenu v-else>
        <Tooltip>
          <TooltipTrigger as-child>
            <DropdownMenuTrigger as-child>
              <Button
                variant="ghost"
                size="icon-sm"
                data-action="more-actions"
                class="size-8 shrink-0 text-muted-foreground hover:text-foreground data-[state=open]:bg-accent"
                :aria-label="t('reader.toolbar.moreActions')"
              >
                <Ellipsis class="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ t('reader.toolbar.moreActions') }}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" class="w-48">
          <DropdownMenuCheckboxItem
            v-if="canFetchFull"
            data-action="full-article"
            :model-value="showingFull"
            :aria-busy="loading"
            @select="toggleFullArticle"
          >
            <Loader2 v-if="loading" class="animate-spin" />
            <FileText v-else />
            {{ t('reader.toolbar.fullArticle') }}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            v-if="summaryAvailable"
            data-action="summarise"
            :model-value="summaryPressed"
            :aria-busy="summaryBusy"
            @select="pressSummarise"
          >
            <Loader2 v-if="summaryBusy" class="animate-spin" />
            <TextQuote v-else />
            {{ t('reader.toolbar.summarise') }}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            v-if="listenOffer !== 'hidden'"
            data-action="listen"
            :model-value="listenPressed"
            :aria-busy="listenBusy"
            :disabled="listenUnsupported"
            @select="pressListen"
          >
            <Loader2 v-if="listenBusy" class="animate-spin" />
            <AudioLines v-else />
            {{ t('reader.toolbar.listen') }}
          </DropdownMenuCheckboxItem>
          <DropdownMenuItem data-action="open-original" @select="openOriginal"
            ><ExternalLink class="rtl:-scale-x-100" />
            {{ t('list.menu.openInBrowser') }}</DropdownMenuItem
          >
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>
</template>
