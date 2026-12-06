<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { Pause, Play, RotateCcw, RotateCw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { useI18n } from '@/composables/useI18n'
import { formatDuration } from '@/lib/time'

const props = defineProps<{
  src: string
  type: string
  title: string
  durationSec: number
  cover?: string
}>()

const { t, format } = useI18n()
const audio = ref<HTMLAudioElement | null>(null)
const playing = ref(false)
const current = ref(0)
const duration = ref(props.durationSec)
const error = ref(false)
const rates = [1, 1.25, 1.5, 2]
const rate = ref(1)

const position = computed({
  get: () => [current.value],
  set: ([v]) => {
    if (audio.value) audio.value.currentTime = v
    current.value = v
  }
})

async function toggle(): Promise<void> {
  const el = audio.value
  if (!el) return
  if (el.paused) {
    try {
      await el.play()
      error.value = false
    } catch {
      error.value = true
    }
  } else el.pause()
}

function skip(seconds: number): void {
  if (audio.value)
    audio.value.currentTime = Math.min(
      duration.value,
      Math.max(0, audio.value.currentTime + seconds)
    )
}

function cycleRate(): void {
  rate.value = rates[(rates.indexOf(rate.value) + 1) % rates.length]
  if (audio.value) audio.value.playbackRate = rate.value
}

// Leaving the episode stops the audio: it never keeps playing in the background.
onBeforeUnmount(() => audio.value?.pause())
</script>

<template>
  <div class="flex items-center gap-4 rounded-md border border-border bg-card p-3.5">
    <img v-if="cover" :src="cover" alt="" class="size-16 shrink-0 rounded-md object-cover" />
    <div class="min-w-0 flex-1">
      <!-- Playback runs left to right in every language: the controls and scrubber never mirror. -->
      <div dir="ltr" class="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          :aria-label="t('reader.player.back')"
          @click="skip(-15)"
          ><RotateCcw class="size-4"
        /></Button>
        <Button
          size="icon"
          class="size-9 rounded-full"
          :aria-label="
            playing ? t('reader.player.pause', { title }) : t('reader.player.play', { title })
          "
          @click="toggle"
        >
          <Pause v-if="playing" class="size-4 fill-current" />
          <Play v-else class="ms-0.5 size-4 fill-current" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          :aria-label="t('reader.player.forward')"
          @click="skip(30)"
          ><RotateCw class="size-4"
        /></Button>
        <button
          type="button"
          class="ms-auto h-7 min-w-12 rounded-md px-2 text-[12px] font-medium text-muted-foreground tabular-nums hover:bg-hover hover:text-foreground"
          :aria-label="t('reader.player.speed', { rate })"
          @click="cycleRate"
        >
          {{ t('reader.player.speedValue', { rate }) }}
        </button>
      </div>
      <div
        dir="ltr"
        class="mt-2 flex items-center gap-3 text-[12px] text-muted-foreground tabular-nums"
      >
        <span class="w-10">{{ formatDuration(current, { format }) }}</span>
        <Slider
          v-model="position"
          :min="0"
          :max="duration || 1"
          :step="1"
          :aria-label="t('reader.player.position')"
        />
        <span class="w-10 text-end">{{ formatDuration(duration, { format }) }}</span>
      </div>
      <p v-if="error" class="mt-1.5 text-[12px] text-destructive" role="alert">
        {{ t('reader.player.audioError') }}
      </p>
    </div>
    <audio
      ref="audio"
      preload="metadata"
      @play="playing = true"
      @pause="playing = false"
      @ended="playing = false"
      @timeupdate="current = audio?.currentTime ?? 0"
      @loadedmetadata="duration = audio?.duration || durationSec"
      @error="error = true"
    >
      <source :src="src" :type="type" />
    </audio>
  </div>
</template>
