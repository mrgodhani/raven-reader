<script setup lang="ts">
import { computed } from 'vue'
import type { MessageKey, Params } from '@shared/i18n/translate'
import { useI18n } from '@/composables/useI18n'

// A sentence with elements inside: each `{#name}…{/name}` pair in the message goes through
// the slot called `name`, which gets the pair's text as `text`. Text is never parsed as HTML.
const props = defineProps<{ k: MessageKey; params?: Params }>()

const { segments } = useI18n()
const parts = computed(() => segments(props.k, props.params))
</script>

<template>
  <template v-for="(part, i) in parts" :key="i">
    <template v-if="part.kind === 'text'">{{ part.text }}</template>
    <slot v-else :name="part.name" :text="part.text">{{ part.text }}</slot>
  </template>
</template>
