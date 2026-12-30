<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, RefreshCw } from '@lucide/vue'
import { errorMessage, type CodedError } from '@shared/errors'
import { foldName } from '@shared/i18n/format'
import type { AiModel } from '@shared/ai/types'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger
} from '@/components/ui/combobox'
import { useI18n } from '@/composables/useI18n'

const props = defineProps<{
  models: AiModel[]
  phase: 'idle' | 'loading' | 'ready' | 'failed'
  error: CodedError | null
  /** The error is already on the page, so only the open list repeats it. */
  errorShown?: boolean
  /** The chosen model id. */
  modelValue: string | null
  /** The id Raven suggests, shown with a pill. */
  suggested: string | null
  /** The chosen model is no longer offered. */
  gone: boolean
  /** What to say when the provider has no models Raven can use. */
  emptyText: string
}>()
const emit = defineEmits<{ 'update:modelValue': [id: string]; refresh: [] }>()

const { t, format } = useI18n()
const query = ref('')
const open = ref(false)

const shown = computed(() => {
  const q = foldName(query.value.trim())
  if (!q) return props.models
  return props.models.filter((m) => foldName(m.name).includes(q) || foldName(m.id).includes(q))
})

const chosen = computed(() => props.models.find((m) => m.id === props.modelValue) ?? null)
// What the field shows while closed: the model's name, or the stored id when no list is held yet.
const label = computed(() => chosen.value?.name ?? props.modelValue ?? '')

function context(tokens: number): string {
  return t('settings.ai.model.context', {
    tokens: format.value.number(tokens, { notation: 'compact', maximumFractionDigits: 1 })
  })
}

function choose(id: unknown): void {
  if (typeof id === 'string') emit('update:modelValue', id)
  query.value = ''
}
</script>

<template>
  <div>
    <div class="flex items-center gap-2">
      <Combobox
        v-model:open="open"
        :model-value="modelValue ?? undefined"
        ignore-filter
        class="min-w-0 flex-1"
        @update:model-value="choose"
      >
        <ComboboxAnchor class="flex-1" :class="gone ? 'border-destructive' : ''">
          <ComboboxInput
            data-action="model-input"
            :aria-label="t('settings.ai.model.search')"
            :placeholder="t('settings.ai.model.placeholder')"
            :display-value="() => label"
            :disabled="phase === 'loading'"
            :aria-invalid="gone || undefined"
            dir="auto"
            @update:model-value="query = $event"
          />
          <ComboboxTrigger :aria-label="t('settings.ai.model.title')" />
        </ComboboxAnchor>
        <ComboboxList>
          <ComboboxEmpty class="px-2 py-3 text-[13px] text-muted-foreground">
            <template v-if="phase === 'loading'">{{ t('settings.ai.model.loading') }}</template>
            <template v-else-if="phase === 'failed' && error">{{
              t(errorMessage(error))
            }}</template>
            <template v-else-if="models.length === 0">{{ emptyText }}</template>
            <template v-else>{{
              t('settings.ai.model.noMatch', { query: query.trim() })
            }}</template>
          </ComboboxEmpty>
          <ComboboxItem
            v-for="m in shown"
            :key="m.id"
            :value="m.id"
            :text-value="m.name"
            class="items-start"
          >
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2">
                <span dir="auto" class="truncate text-[13px]">{{ m.name }}</span>
                <span
                  v-if="m.id === suggested"
                  class="shrink-0 rounded-full bg-accent px-1.5 py-px text-[12px] text-accent-foreground"
                  >{{ t('settings.ai.model.suggested') }}</span
                >
              </span>
              <span class="flex items-center gap-2 text-[12px] text-muted-foreground">
                <span dir="ltr" class="truncate">{{ m.id }}</span>
                <span v-if="m.contextTokens" class="shrink-0 tabular-nums">{{
                  context(m.contextTokens)
                }}</span>
              </span>
            </span>
            <ComboboxItemIndicator class="mt-0.5"><Check class="size-4" /></ComboboxItemIndicator>
          </ComboboxItem>
        </ComboboxList>
      </Combobox>
      <Button
        type="button"
        variant="outline"
        size="icon"
        data-action="refresh-models"
        :aria-label="t('settings.ai.model.refresh')"
        :title="t('settings.ai.model.refresh')"
        :disabled="phase === 'loading'"
        @click="emit('refresh')"
      >
        <RefreshCw class="size-4" :class="phase === 'loading' ? 'animate-spin' : ''" />
      </Button>
    </div>
    <p v-if="phase === 'loading'" class="mt-2 text-[12px] text-muted-foreground" role="status">
      {{ t('settings.ai.model.loading') }}
    </p>
    <p
      v-else-if="phase === 'failed' && error && !errorShown"
      class="mt-2 text-[12px] text-destructive"
      role="alert"
      data-state="models-failed"
    >
      {{ t(errorMessage(error)) }}
      <button type="button" class="underline underline-offset-2" @click="emit('refresh')">
        {{ t('reader.article.tryAgain') }}
      </button>
    </p>
    <p
      v-else-if="gone && modelValue"
      class="mt-2 text-[12px] text-destructive"
      role="alert"
      data-state="model-gone"
    >
      {{ t('settings.ai.model.gone', { model: modelValue }) }}
    </p>
  </div>
</template>
