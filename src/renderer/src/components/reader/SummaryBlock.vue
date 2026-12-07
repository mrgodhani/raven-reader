<script setup lang="ts">
import { computed, h, nextTick, ref, watch, type FunctionalComponent } from 'vue'
import { AlertCircle } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { summaryPlainText } from '@shared/ai/summaryFormat'
import { errorMessage, type ErrorCode } from '@shared/errors'
import { isLocaleCode } from '@shared/i18n/locales'
import type { Article } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/composables/useI18n'
import { modelLabel } from '@/lib/modelLabel'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useUiStore } from '@/stores/ui'

// The article summary above the body: a hairline box with a label line and the model's text. The
// text only ever reaches the page as text nodes built from the parsed tree, never as markup.

const props = defineProps<{ article: Article; shownHtml: string }>()

const ai = useAiStore()
const summary = useAiSummaryStore()
const ui = useUiStore()
const { t } = useI18n()

const state = computed(() => summary.stateFor(props.article.id))
const phase = computed(() => state.value.phase)
const tree = computed(() => summary.treeFor(props.article.id))
const busy = computed(
  () => phase.value === 'fetching' || phase.value === 'loading' || phase.value === 'streaming'
)
const settled = computed(
  () => phase.value === 'done' || phase.value === 'stopped' || phase.value === 'error'
)
const showText = computed(
  () => phase.value === 'streaming' || (settled.value && state.value.output.trim() !== '')
)
const hasOutput = computed(() => summaryPlainText(tree.value) !== '')

// ---- The label line ----

const meta = computed(() => state.value.meta)
const model = computed(() =>
  phase.value === 'fetching' || !meta.value
    ? null
    : modelLabel(ai.lists, meta.value.provider, meta.value.model)
)
const lang = computed(() => {
  const language = meta.value?.language
  return language && language !== 'article' && isLocaleCode(language) ? language : undefined
})
type LabelPart = 'label' | 'model' | 'source' | 'trimmed' | 'stopped'
const labelParts = computed(() => {
  const parts: LabelPart[] = ['label']
  if (model.value) parts.push('model')
  if (meta.value && phase.value !== 'fetching') parts.push('source')
  if (meta.value?.trimmed) parts.push('trimmed')
  if (phase.value === 'stopped') parts.push('stopped')
  return parts
})

// ---- The line still being written ----
// It stays unparsed text, but goes where it will land: a point as the list's last item (its marker
// dropped, since the list draws one), anything else at the end of the lead in the lead's weight.
// Between lines the caret waits at the end of the last block, so nothing jumps when a line ends.

const BULLET = /^\s*[-*•](?:\s|$)/
const streaming = computed(() => phase.value === 'streaming')
const tailIsPoint = computed(() => streaming.value && BULLET.test(tree.value.tail))
const tailText = computed(() =>
  tailIsPoint.value ? tree.value.tail.replace(BULLET, '') : tree.value.tail
)
const tailInLead = computed(
  () => streaming.value && !tailIsPoint.value && tree.value.tail.trim() !== ''
)
/** Where the caret sits while no line is half-written. */
const caretAt = computed<'last-point' | 'last-lead' | 'alone' | null>(() => {
  if (!streaming.value || tailIsPoint.value || tailInLead.value) return null
  if (tree.value.points.length > 0) return 'last-point'
  if (tree.value.lead.length > 0) return 'last-lead'
  return 'alone'
})

const Caret: FunctionalComponent = () =>
  h('span', {
    'data-caret': '',
    'aria-hidden': 'true',
    class:
      'ms-px inline-block h-[1.05em] w-0.5 animate-pulse bg-muted-foreground align-[-0.15em] motion-reduce:hidden'
  })

// ---- Errors ----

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

// ---- Actions ----

const sectionEl = ref<HTMLElement | null>(null)

/**
 * The button that was pressed is gone now: hand focus to the toolbar's Summarise button, or to
 * More actions when Summarise has moved into that menu, or to the block itself.
 */
async function focusToolbar(): Promise<void> {
  await nextTick()
  const target =
    document.querySelector<HTMLElement>('button[data-action="summarise"]') ??
    document.querySelector<HTMLElement>('button[data-action="more-actions"]') ??
    sectionEl.value
  target?.focus()
}

function again(): void {
  summary.again(props.article, props.shownHtml)
  void focusToolbar()
}

function stop(): void {
  summary.stop(props.article.id)
  void focusToolbar()
}

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(summaryPlainText(tree.value))
    toast.success(t('summary.copied'))
  } catch {
    toast.error(t('list.copyFailed'), { description: t('list.copyFailedDescription') })
  }
}

// ---- Accessibility: one announcement when the summary is ready ----

const announcement = ref('')
watch(phase, (now, before) => {
  if (now === 'done' && before !== 'done') announcement.value = t('summary.ready')
  else if (now !== 'done') announcement.value = ''
})

const actionClass =
  'h-6 shrink-0 whitespace-nowrap px-2 text-[12px] text-muted-foreground hover:text-foreground'
</script>

<template>
  <section
    v-if="phase !== 'idle'"
    ref="sectionEl"
    data-summary
    tabindex="-1"
    :aria-label="t('summary.label')"
    :aria-live="phase === 'streaming' ? 'off' : undefined"
    class="mb-6 rounded-lg border border-border p-4 text-start outline-none"
  >
    <div class="flex min-h-6 flex-wrap items-center gap-x-1.5 text-[12px] text-muted-foreground">
      <p data-label class="flex min-w-0 flex-wrap items-center gap-x-1.5 tabular-nums">
        <template v-for="(part, i) in labelParts" :key="part">
          <span v-if="i > 0" aria-hidden="true">·</span>
          <span v-if="part === 'label'">{{ t('summary.label') }}</span>
          <span v-else-if="part === 'model' && model" data-model :dir="model.dir">{{
            model.text
          }}</span>
          <span v-else-if="part === 'source'">{{
            meta?.text === 'full' ? t('summary.fromFull') : t('summary.fromFeed')
          }}</span>
          <span v-else-if="part === 'trimmed'">{{ t('summary.trimmed') }}</span>
          <span v-else-if="part === 'stopped'">{{ t('summary.stopped') }}</span>
        </template>
      </p>
      <div class="ms-auto flex shrink-0 items-center gap-0.5">
        <Button
          v-if="busy"
          variant="ghost"
          size="xs"
          type="button"
          data-action="stop"
          :class="actionClass"
          @click="stop"
        >
          {{ t('summary.stop') }}
        </Button>
        <Button
          v-if="settled && hasOutput"
          variant="ghost"
          size="xs"
          type="button"
          data-action="copy"
          :class="actionClass"
          @click="copy"
        >
          {{ t('summary.copy') }}
        </Button>
        <Button
          v-if="settled"
          variant="ghost"
          size="xs"
          type="button"
          data-action="again"
          :class="actionClass"
          @click="again"
        >
          {{ t('summary.again') }}
        </Button>
      </div>
    </div>

    <p v-if="phase === 'fetching'" data-fetching class="mt-3 text-[13px] text-muted-foreground">
      {{ t('summary.fetching') }}
    </p>
    <p v-else-if="phase === 'loading'" data-reading class="mt-3 text-[13px] text-muted-foreground">
      {{ t('summary.reading') }}
    </p>
    <p v-else-if="phase === 'short'" data-short class="mt-3 text-[13px] text-muted-foreground">
      {{ t('summary.tooShort') }}
    </p>

    <!-- Only the model's text takes its own direction and language; the label line, actions and
         errors around it are interface text and follow the page. -->
    <div
      v-if="showText"
      data-summary-text
      dir="auto"
      :lang="lang"
      class="selectable mt-3 text-[1em]"
    >
      <p
        v-for="(runs, p) in tree.lead"
        :key="`l${p}`"
        dir="auto"
        class="font-medium text-foreground not-first:mt-2"
      >
        <template v-for="(run, i) in runs" :key="i"
          ><strong v-if="run.bold">{{ run.text }}</strong
          ><template v-else>{{ run.text }}</template></template
        ><Caret v-if="caretAt === 'last-lead' && p === tree.lead.length - 1" />
      </p>
      <p
        v-if="tailInLead || caretAt === 'alone'"
        data-tail
        dir="auto"
        class="font-medium text-foreground not-first:mt-2"
      >
        {{ tailText }}<Caret />
      </p>
      <ul
        v-if="tree.points.length || tailIsPoint"
        class="mt-3 list-disc ps-[1.3em] marker:text-muted-foreground [&>li+li]:mt-[0.35em]"
      >
        <li v-for="(runs, p) in tree.points" :key="`p${p}`" dir="auto" class="text-[1em]">
          <template v-for="(run, i) in runs" :key="i"
            ><strong v-if="run.bold">{{ run.text }}</strong
            ><template v-else>{{ run.text }}</template></template
          ><Caret v-if="caretAt === 'last-point' && p === tree.points.length - 1" />
        </li>
        <li v-if="tailIsPoint" data-tail dir="auto" class="text-[1em]">{{ tailText }}<Caret /></li>
      </ul>
    </div>

    <p
      v-if="phase === 'done' && state.truncated"
      data-truncated
      class="mt-3 text-[13px] text-muted-foreground"
    >
      {{ t('summary.truncated') }}
    </p>

    <p
      v-if="phase === 'error' && state.error"
      class="mt-3 flex items-start gap-2 text-[13px] text-muted-foreground"
      role="alert"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        {{ t('summary.failed', { reason: t(errorMessage(state.error)) }) }}
        <button
          v-if="fixInSettings"
          type="button"
          class="ms-1 font-medium text-foreground underline underline-offset-2"
          @click="ui.openSettings('ai')"
        >
          {{ t('summary.openSettings') }}
        </button>
        <button
          v-else
          type="button"
          class="ms-1 font-medium text-foreground underline underline-offset-2"
          @click="again"
        >
          {{ t('summary.tryAgain') }}
        </button>
      </span>
    </p>

    <span data-ready class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{
      announcement
    }}</span>
  </section>
</template>
