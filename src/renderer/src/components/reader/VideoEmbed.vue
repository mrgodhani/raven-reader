<script setup lang="ts">
import { computed, ref } from 'vue'
import { Play } from '@lucide/vue'
import type { EmbeddedVideo } from '@shared/types'
import { useI18n } from '@/composables/useI18n'
import { embedUrl } from '@/lib/embed'
import { formatDuration } from '@/lib/time'

const props = defineProps<{
  media: EmbeddedVideo
  title: string
  poster?: string
  durationSec: number
}>()

const { t, format } = useI18n()

// The player's chrome runs left to right in every language (dir="ltr" on the root).
// The player only loads after the reader asks for it: no YouTube or Vimeo requests until then.
const started = ref(false)
const src = computed(() => embedUrl(props.media))
</script>

<template>
  <div
    dir="ltr"
    class="relative aspect-video overflow-hidden rounded-md border border-border bg-black"
  >
    <iframe
      v-if="started"
      :src="src"
      :title="title"
      class="absolute inset-0 size-full"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      referrerpolicy="strict-origin-when-cross-origin"
      allowfullscreen
    />
    <button
      v-else
      type="button"
      class="group absolute inset-0 grid place-items-center"
      :aria-label="t('reader.player.play', { title })"
      @click="started = true"
    >
      <img
        v-if="poster"
        :src="poster"
        alt=""
        class="absolute inset-0 size-full object-cover opacity-90 transition-opacity duration-200 group-hover:opacity-100"
      />
      <span
        class="relative grid size-16 place-items-center rounded-full bg-black/70 text-white shadow-[0_8px_24px_rgb(0_0_0/0.35)] transition-transform duration-200 group-hover:scale-105"
      >
        <Play class="size-6 ms-1 fill-current" />
      </span>
      <span
        v-if="durationSec > 0"
        class="absolute end-3 bottom-3 rounded bg-black/75 px-1.5 py-0.5 text-[12px] font-medium text-white tabular-nums"
      >
        {{ formatDuration(durationSec, { format }) }}
      </span>
    </button>
  </div>
</template>
