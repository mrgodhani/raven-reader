<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from '@/composables/useI18n'

defineProps<{
  src: string
  type: string
  title: string
  durationSec: number
  poster?: string
}>()

const { t } = useI18n()
const video = ref<HTMLVideoElement | null>(null)
const error = ref(false)

// Leaving the episode stops the video: it never keeps playing in the background.
onBeforeUnmount(() => video.value?.pause())
</script>

<template>
  <div>
    <!-- The native controls run left to right in every language. -->
    <div
      dir="ltr"
      class="relative aspect-video overflow-hidden rounded-md border border-border bg-black"
    >
      <!-- preload="none": nothing is requested from the feed's server until the reader presses play. -->
      <video
        ref="video"
        class="absolute inset-0 size-full"
        controls
        preload="none"
        playsinline
        :poster="poster"
        :aria-label="title"
        @error="error = true"
      >
        <source :src="src" :type="type" @error="error = true" />
      </video>
    </div>
    <p v-if="error" class="mt-1.5 text-[12px] text-destructive" role="alert">
      {{ t('reader.player.videoError') }}
    </p>
  </div>
</template>
