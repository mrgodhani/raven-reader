<script setup lang="ts">
import { computed } from 'vue'
import type { DigestItem } from '@shared/ai/digest'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n } from '@/composables/useI18n'
import { truncTitle as vTruncTitle } from '@/lib/truncTitle'
import { cn } from '@/lib/utils'
import { useLibraryStore } from '@/stores/library'

// One cited article after a briefing point: the evidence for it. Its title and feed come from
// Raven's own item table, never from the model.
const props = defineProps<{
  item: Pick<DigestItem, 'n' | 'id' | 'feedId' | 'title'> & { missing: boolean }
}>()

const emit = defineEmits<{ open: [] }>()

const { t } = useI18n()
const library = useLibraryStore()

const feed = computed(() => library.feedsById.get(props.item.feedId))
// Weight Means Unread, at chip scale: the reader sees their progress through the briefing.
const read = computed(() => library.stateFor(props.item.id).read)

function press(): void {
  if (!props.item.missing) emit('open')
}
</script>

<template>
  <Tooltip :disabled="!item.missing">
    <TooltipTrigger as-child>
      <button
        type="button"
        :data-article-id="item.id"
        :aria-disabled="item.missing ? 'true' : undefined"
        :class="
          cn(
            'inline-flex h-[22px] max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-md border border-border bg-muted ps-1 pe-2 text-[12px] leading-none whitespace-nowrap outline-none select-none transition-colors duration-150 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
            item.missing ? 'opacity-50' : 'hover:bg-accent'
          )
        "
        @click="press"
      >
        <FeedIcon v-if="feed" :feed="feed" :size="14" />
        <span v-else class="size-3.5 shrink-0 rounded-[4px] bg-border" aria-hidden="true" />
        <span
          v-trunc-title
          data-chip-title
          dir="auto"
          class="min-w-0 truncate"
          :class="read ? 'font-normal text-muted-foreground' : 'font-medium text-foreground'"
          >{{ item.title }}</span
        >
      </button>
    </TooltipTrigger>
    <TooltipContent side="bottom">{{ t('catchUp.missingArticle') }}</TooltipContent>
  </Tooltip>
</template>
