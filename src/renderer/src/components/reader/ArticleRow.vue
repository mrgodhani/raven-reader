<script setup lang="ts">
import { computed } from 'vue'
import { Headphones, Play, Star } from '@lucide/vue'
import type { ArticleSummary, Feed, ListDisplay } from '@shared/types'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { useI18n } from '@/composables/useI18n'
import { resolveAsset } from '@/lib/assets'
import { formatAgo, formatDateTime, formatDuration } from '@/lib/time'
import { truncTitle as vTruncTitle } from '@/lib/truncTitle'

const props = defineProps<{
  article: ArticleSummary
  feed: Feed
  read: boolean
  favourite: boolean
  selected: boolean
  display: ListDisplay
  now?: Date
}>()

const emit = defineEmits<{ select: [] }>()

const { t, locale, format } = useI18n()

const thumb = computed(() => resolveAsset(props.article.thumbnail))
const time = computed(() =>
  formatAgo(new Date(props.article.publishedAt), props.now, locale.value, { t })
)
const exactTime = computed(() => formatDateTime(props.article.publishedAt, locale.value))
const length = computed(() =>
  props.article.media
    ? props.article.media.durationSec > 0
      ? formatDuration(props.article.media.durationSec, { format: format.value })
      : ''
    : t('list.readingMinutes', { count: props.article.readingMinutes })
)
const label = computed(() =>
  t('list.row.label', {
    status: `${props.read ? '' : `${t('list.row.unread')} `}${props.favourite ? `${t('list.row.favourite')} ` : ''}`,
    title: props.article.title,
    feed: props.feed.title,
    time: time.value
  })
)
</script>

<template>
  <button
    type="button"
    :aria-label="label"
    :aria-current="selected ? 'true' : undefined"
    :data-selected="selected"
    :data-article-id="article.id"
    class="group relative flex w-full gap-2.5 border-b border-border/70 px-3.5 py-3 text-start outline-none transition-colors duration-150 hover:bg-hover focus-visible:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 data-[selected=true]:bg-selected"
    @click="emit('select')"
  >
    <span class="mt-[7px] grid size-2 shrink-0 place-items-center" aria-hidden="true">
      <Transition
        enter-active-class="transition-opacity duration-200"
        leave-active-class="transition-opacity duration-300"
        enter-from-class="opacity-0"
        leave-to-class="opacity-0"
      >
        <span v-if="!read" data-unread-dot class="size-2 rounded-full bg-unread" />
      </Transition>
    </span>

    <span class="min-w-0 flex-1">
      <span
        dir="auto"
        class="line-clamp-2 text-[14px] leading-[1.35] tracking-[-0.005em]"
        :class="
          !read
            ? 'font-semibold text-foreground'
            : selected
              ? 'font-medium text-foreground'
              : 'font-normal text-muted-foreground'
        "
      >
        {{ article.title }}
      </span>
      <span
        v-if="display.showSummary && article.summary"
        dir="auto"
        class="mt-1 line-clamp-2 text-[13px] leading-[1.45] text-muted-foreground"
      >
        {{ article.summary }}
      </span>
      <span
        class="mt-1.5 flex min-w-0 items-center gap-1.5 text-[12px] leading-none text-muted-foreground"
      >
        <template v-if="display.showFeed">
          <FeedIcon :feed="feed" :size="14" />
          <span v-trunc-title dir="auto" class="truncate">{{ feed.title }}</span>
          <span aria-hidden="true">·</span>
        </template>
        <time class="shrink-0 tabular-nums" :datetime="article.publishedAt" :title="exactTime">{{
          time
        }}</time>
        <template v-if="display.showReadingTime && length">
          <span aria-hidden="true">·</span>
          <span class="shrink-0 tabular-nums">{{ length }}</span>
        </template>
        <Star v-if="favourite" class="ms-1 size-3 shrink-0 fill-current" aria-hidden="true" />
      </span>
    </span>

    <span
      v-if="display.showThumbnail && thumb"
      class="relative mt-0.5 h-[44px] w-[56px] shrink-0 overflow-hidden rounded-md bg-muted"
    >
      <img
        data-thumbnail
        :src="thumb"
        alt=""
        loading="lazy"
        decoding="async"
        class="size-full object-cover"
      />
      <span
        v-if="article.media"
        class="absolute end-1 bottom-1 grid size-[18px] place-items-center rounded-full bg-black/65 text-white"
        aria-hidden="true"
      >
        <Play
          v-if="article.media.kind === 'video'"
          class="size-2.5 translate-x-px fill-current rtl:-translate-x-px"
        />
        <Headphones v-else class="size-2.5" />
      </span>
    </span>
  </button>
</template>
