<script setup lang="ts">
import type { ComboboxTriggerProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { ChevronDown } from '@lucide/vue'
import { reactiveOmit } from '@vueuse/core'
import { cn } from '@/lib/utils'
import { ComboboxTrigger, useForwardProps } from 'reka-ui'

const props = defineProps<ComboboxTriggerProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = reactiveOmit(props, 'class')
const forwarded = useForwardProps(delegatedProps)
</script>

<template>
  <ComboboxTrigger
    data-slot="combobox-trigger"
    v-bind="forwarded"
    :class="
      cn(
        'text-muted-foreground absolute inset-y-0 end-0 flex w-9 items-center justify-center outline-none disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-4',
        props.class
      )
    "
  >
    <slot>
      <ChevronDown class="opacity-50" />
    </slot>
  </ComboboxTrigger>
</template>
