<script setup lang="ts">
import { Info } from '@lucide/vue'
import { useI18n } from '@/composables/useI18n'

defineProps<{ title: string; description: string; notice?: string }>()
const { t } = useI18n()
</script>

<template>
  <header class="pb-6">
    <div class="flex items-end gap-4">
      <div class="min-w-0 flex-1">
        <h2 class="text-[20px] font-semibold tracking-[-0.015em]">{{ title }}</h2>
        <p class="mt-1 max-w-[60ch] text-[14px] leading-relaxed text-pretty text-muted-foreground">
          {{ description }}
        </p>
      </div>
      <div v-if="$slots.default" class="flex shrink-0 items-center gap-2"><slot /></div>
    </div>
    <p
      class="mt-4 flex items-start gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground"
    >
      <Info class="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span>
        {{ notice ?? t('settings.header.notice') }}
      </span>
    </p>
  </header>
</template>
