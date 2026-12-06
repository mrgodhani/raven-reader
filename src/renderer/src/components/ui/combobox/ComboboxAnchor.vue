<script setup lang="ts">
import type { ComboboxAnchorProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { cn } from '@/lib/utils'
import { ComboboxAnchor, useForwardProps } from 'reka-ui'

const props = defineProps<ComboboxAnchorProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = reactiveOmit(props, 'class')
const forwarded = useForwardProps(delegatedProps)
</script>

<template>
  <ComboboxAnchor
    data-slot="combobox-anchor"
    v-bind="forwarded"
    :class="
      cn(
        'border-input focus-within:border-ring focus-within:ring-ring/50 dark:bg-input/30 relative flex h-9 w-full min-w-0 items-center rounded-md border bg-transparent text-sm shadow-xs transition-[color,box-shadow] focus-within:ring-3 has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-50',
        props.class
      )
    "
  >
    <slot />
  </ComboboxAnchor>
</template>
