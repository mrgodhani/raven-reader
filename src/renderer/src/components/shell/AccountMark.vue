<script setup lang="ts">
import ravenMark from '@/assets/brand/raven-mark.svg'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import type { AccountEntry } from '@/lib/accounts'
import { colorFor } from '@/lib/library'

// Local wears Raven's own mark; a sync account is its initial on a colour tile. Until sync is
// connected Raven never contacts an account's server, not even for a favicon, and a tile per
// account (not per service) keeps two accounts of one service apart.
withDefaults(defineProps<{ entry: AccountEntry; size?: number }>(), { size: 20 })
</script>

<template>
  <img
    v-if="entry.kind === 'local'"
    :src="ravenMark"
    alt=""
    aria-hidden="true"
    draggable="false"
    class="shrink-0"
    :style="{ width: `${size}px`, height: `${size}px` }"
  />
  <FeedIcon
    v-else
    :feed="{
      title: entry.name,
      color: colorFor(entry.id),
      status: 'ok'
    }"
    :size="size"
  />
</template>
