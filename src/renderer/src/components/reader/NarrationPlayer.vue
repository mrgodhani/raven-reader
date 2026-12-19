<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { AlertCircle, Loader2, Pause, Play, RotateCcw, RotateCw, X } from '@lucide/vue'
import { PROVIDER_INFO } from '@shared/ai/providers'
import { errorMessage, type ErrorCode } from '@shared/errors'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n } from '@/composables/useI18n'
import { modelLabel } from '@/lib/modelLabel'
import { formatDuration } from '@/lib/time'
import { useAiStore } from '@/stores/ai'
import { useNarrationStore } from '@/stores/narration'
import { readerColumnStyle } from '@/lib/readerColumn'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

// The Listen player: a 52px transport row docked under the article scroller. The narration store
// owns playback, so this only shows its state and sends presses back.

defineProps<{ title: string }>()

const { t, format } = useI18n()
const narration = useNarrationStore()
const ai = useAiStore()
const ui = useUiStore()
const settings = useSettingsStore()

const preparing = computed(() => narration.phase === 'preparing')
// Nothing has arrived yet: the scrubber has nothing to move through.
const inert = computed(() => narration.duration <= 0)

// ---- The label ----

// Left-to-right isolates keep a Latin provider and model name intact inside right-to-left text.
const isolate = (s: string): string => `\u2066${s}\u2069`
const voicedBy = computed(() => {
  const meta = narration.meta
  if (!meta) return ''
  const model = modelLabel(ai.lists, meta.provider, meta.model)?.text ?? meta.model
  return t('reader.listen.voicedBy', {
    provider: isolate(PROVIDER_INFO[meta.provider].name),
    model: isolate(model)
  })
})
const labelText = computed(() => {
  if (preparing.value || !voicedBy.value) return t('reader.listen.preparing')
  return narration.truncated
    ? `${voicedBy.value} · ${t('reader.listen.firstPartOnly')}`
    : voicedBy.value
})

// ---- Time ----

const elapsed = computed(() => {
  const now = formatDuration(narration.position, { format: format.value })
  return narration.done
    ? `${now} / ${formatDuration(narration.duration, { format: format.value })}`
    : now
})

// ---- Fit: measured, never a breakpoint ----

const TIERS = ['full', 'label-below', 'compact'] as const
const tier = ref<(typeof TIERS)[number]>('full')
const row = ref<HTMLElement | null>(null)
const labelEl = ref<HTMLElement | null>(null)
const labelCut = ref(false)
const labelBelow = computed(() => tier.value !== 'full')
const skipButtons = computed(() => tier.value !== 'compact')

// Only the inline label (tier 1) can spill; below, it owns a line and may end in an ellipsis.
function labelSpills(): boolean {
  const label = labelEl.value
  return tier.value === 'full' && !!label && label.scrollWidth > label.clientWidth
}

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
      const el = row.value
      let step = 0
      // The label sits in a shrinkable flex cell, so the row alone never reports it: a label wider
      // than its cell spills over its neighbours while the row still "fits". Ask the label too.
      while (el && (el.scrollWidth > el.clientWidth || labelSpills()) && step < TIERS.length - 1) {
        tier.value = TIERS[++step]
        await nextTick()
      }
      const label = labelEl.value
      labelCut.value = !!label && label.scrollWidth > label.clientWidth
    } while (refit)
  } finally {
    fitting = false
  }
}
onMounted(() => void fit())
useResizeObserver(row, () => void fit())
void document.fonts?.ready.then(() => void fit())
watch(
  [
    labelText,
    () => narration.done,
    elapsed,
    () => narration.speed,
    () => settings.state.reader.width
  ],
  () => void fit(),
  { flush: 'post' }
)

// ---- Scrubber ----

const SEEK_STEP = 5
const track = ref<HTMLElement | null>(null)
const shown = computed(() => Math.min(narration.position, narration.duration))
const fraction = computed(() => (narration.duration > 0 ? shown.value / narration.duration : 0))

function seekTo(seconds: number): void {
  if (inert.value) return
  narration.seek(Math.min(narration.duration, Math.max(0, seconds)))
}
function onTrackClick(event: MouseEvent): void {
  const el = track.value
  if (!el || inert.value) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  seekTo(((event.clientX - rect.left) / rect.width) * narration.duration)
}
function onSliderKey(event: KeyboardEvent): void {
  if (inert.value) return
  // The slider runs left to right in every language, so the arrows never swap.
  const keys: Record<string, () => number> = {
    ArrowRight: () => shown.value + SEEK_STEP,
    ArrowUp: () => shown.value + SEEK_STEP,
    ArrowLeft: () => shown.value - SEEK_STEP,
    ArrowDown: () => shown.value - SEEK_STEP,
    Home: () => 0,
    End: () => narration.duration
  }
  const next = keys[event.key]
  if (!next) return
  event.preventDefault()
  seekTo(next())
}

// ---- Errors ----

// Codes the reader fixes in Settings › AI; anything else is worth another attempt.
const SETTINGS_CODES: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'ai-auth',
  'ai-no-key',
  'ai-off',
  'speech-unsupported'
])
const fixInSettings = computed(
  () => narration.error !== null && SETTINGS_CODES.has(narration.error.code)
)

// ---- Announcements and focus ----

const announcement = ref('')
watch(
  () => narration.announceReady,
  (ready) => {
    announcement.value = ready ? t('reader.listen.ready') : ''
  },
  { immediate: true }
)

async function close(): Promise<void> {
  narration.close()
  await nextTick()
  document.querySelector<HTMLElement>('[data-action="listen"]')?.focus()
}

const labelClass = 'min-w-0 text-[12px] text-muted-foreground'
</script>

<template>
  <section
    role="region"
    data-narration-player
    :aria-label="t('reader.listen.region')"
    class="relative shrink-0 border-t border-border bg-background"
  >
    <!-- The scrubber rides the top hairline: an 8px hit area around a 2px track. -->
    <div dir="ltr" class="absolute inset-x-0 -top-1 z-10 h-2">
      <div
        ref="track"
        data-scrubber
        role="slider"
        tabindex="0"
        class="group relative size-full cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default"
        :aria-label="t('reader.player.position')"
        :aria-valuemin="0"
        :aria-valuemax="Math.round(narration.duration)"
        :aria-valuenow="Math.round(shown)"
        :aria-valuetext="formatDuration(shown, { format })"
        :aria-disabled="inert ? 'true' : undefined"
        @click="onTrackClick"
        @keydown="onSliderKey"
      >
        <div class="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-muted">
          <div
            data-played
            class="h-full bg-foreground"
            :style="{ width: `${Math.round(fraction * 100)}%` }"
          />
        </div>
      </div>
    </div>

    <div
      class="mx-auto w-full px-10"
      :class="labelBelow ? 'py-1.5' : ''"
      :style="readerColumnStyle(settings.state.reader)"
    >
      <div
        ref="row"
        data-row
        class="flex items-center gap-2 overflow-hidden"
        :class="labelBelow ? 'min-h-9' : 'h-[52px]'"
      >
        <!-- Playback runs left to right in every language: the controls never mirror. -->
        <div dir="ltr" data-transport class="flex shrink-0 items-center gap-1">
          <Button
            v-if="skipButtons"
            variant="ghost"
            size="icon-sm"
            data-action="back"
            :aria-label="t('reader.player.back')"
            @click="narration.skip(-15)"
          >
            <RotateCcw class="size-4" />
          </Button>
          <Button
            size="icon"
            data-action="play"
            class="size-9 rounded-full"
            :aria-busy="preparing ? 'true' : undefined"
            :aria-label="
              narration.playing
                ? t('reader.player.pause', { title })
                : t('reader.player.play', { title })
            "
            @click="narration.togglePlay()"
          >
            <Loader2 v-if="preparing" class="size-4 animate-spin" />
            <Pause v-else-if="narration.playing" class="size-4 fill-current" />
            <Play v-else class="ms-0.5 size-4 fill-current" />
          </Button>
          <Button
            v-if="skipButtons"
            variant="ghost"
            size="icon-sm"
            data-action="forward"
            :aria-label="t('reader.player.forward')"
            @click="narration.skip(15)"
          >
            <RotateCw class="size-4" />
          </Button>
        </div>

        <p
          v-if="!labelBelow"
          ref="labelEl"
          data-label
          :class="[labelClass, 'flex-1 whitespace-nowrap']"
          :title="labelCut ? labelText : undefined"
        >
          {{ labelText }}
        </p>
        <span v-else class="flex-1" />

        <div dir="ltr" class="flex shrink-0 items-center gap-1">
          <span data-elapsed class="text-[12px] text-muted-foreground tabular-nums">{{
            elapsed
          }}</span>
          <button
            type="button"
            data-action="speed"
            class="h-7 min-w-12 rounded-md px-2 text-[12px] font-medium text-muted-foreground tabular-nums hover:bg-hover hover:text-foreground"
            :aria-label="t('reader.player.speed', { rate: narration.speed })"
            @click="narration.cycleSpeed()"
          >
            {{ t('reader.player.speedValue', { rate: narration.speed }) }}
          </button>
        </div>

        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon-sm"
              data-action="close"
              class="shrink-0"
              :aria-label="t('reader.listen.close')"
              @click="close"
            >
              <X class="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{{ t('reader.listen.close') }}</TooltipContent>
        </Tooltip>
      </div>

      <p
        v-if="labelBelow"
        ref="labelEl"
        data-label
        :class="[labelClass, 'truncate pb-0.5']"
        :title="labelCut ? labelText : undefined"
      >
        {{ labelText }}
      </p>

      <p
        v-if="narration.phase === 'error' && narration.error"
        data-error
        role="alert"
        class="flex items-start gap-2 pb-2 text-[13px] text-muted-foreground"
      >
        <AlertCircle class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <span>
          {{ t(errorMessage(narration.error)) }}
          <button
            v-if="fixInSettings"
            type="button"
            data-action="open-settings"
            class="ms-1 font-medium text-foreground underline underline-offset-2"
            @click="ui.openSettings('ai')"
          >
            {{ t('reader.listen.openAiSettings') }}
          </button>
          <button
            v-else
            type="button"
            data-action="retry"
            class="ms-1 font-medium text-foreground underline underline-offset-2"
            @click="narration.retry()"
          >
            {{ t('reader.listen.retry') }}
          </button>
        </span>
      </p>
      <p
        v-else-if="narration.ended && narration.truncated"
        data-stopped
        class="pb-2 text-[12px] text-muted-foreground"
      >
        {{ t('reader.listen.stoppedAtLimit') }}
      </p>
    </div>

    <span data-ready class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{
      announcement
    }}</span>
  </section>
</template>
