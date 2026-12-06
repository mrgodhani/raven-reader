<script setup lang="ts">
import type { ComboboxGroupProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { cn } from '@/lib/utils'
import { ComboboxGroup, ComboboxLabel, useForwardProps } from 'reka-ui'

const props = defineProps<
  ComboboxGroupProps & { class?: HTMLAttributes['class']; heading?: string }
>()

const delegatedProps = reactiveOmit(props, 'class', 'heading')
const forwarded = useForwardProps(delegatedProps)
</script>

<template>
  <ComboboxGroup
    data-slot="combobox-group"
    v-bind="forwarded"
    :class="cn('overflow-hidden', props.class)"
  >
    <ComboboxLabel v-if="heading" class="text-muted-foreground px-2 py-1.5 text-xs font-medium">
      {{ heading }}
    </ComboboxLabel>
    <slot />
  </ComboboxGroup>
</template>
