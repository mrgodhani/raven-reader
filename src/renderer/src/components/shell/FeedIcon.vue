<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Feed } from '@shared/types'
import { cn } from '@/lib/utils'

const props = withDefaults(
  defineProps<{
    feed: Pick<Feed, 'title' | 'color' | 'iconUrl' | 'status'>
    size?: number
    class?: string
  }>(),
  { size: 16, class: '' }
)

// The site's favicon once it has loaded; until then (or if it fails) the feed's initial on its colour.
const failed = ref(false)
const loaded = ref(false)
watch(
  () => props.feed.iconUrl,
  () => {
    failed.value = false
    loaded.value = false
  }
)
const tryImage = computed(() => Boolean(props.feed.iconUrl) && !failed.value)
const showLetter = computed(() => !tryImage.value || !loaded.value)
const letter = computed(() => (props.feed.title.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase())
</script>

<template>
  <span
    aria-hidden="true"
    :class="
      cn(
        'relative inline-grid shrink-0 place-items-center overflow-hidden rounded-[4px] leading-none font-semibold text-white select-none',
        feed.status !== 'ok' && 'opacity-60 grayscale',
        props.class
      )
    "
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      fontSize: `${Math.round(size * 0.58)}px`,
      background: showLetter ? feed.color : 'transparent'
    }"
  >
    <template v-if="showLetter">{{ letter }}</template>
    <img
      v-if="tryImage"
      :src="feed.iconUrl"
      alt=""
      decoding="async"
      referrerpolicy="no-referrer"
      class="absolute inset-0 size-full object-cover transition-opacity duration-150"
      :class="loaded ? 'opacity-100' : 'opacity-0'"
      @load="loaded = true"
      @error="failed = true"
    />
  </span>
</template>
