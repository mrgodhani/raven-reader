<script setup lang="ts">
import { computed } from 'vue'
import { Clock } from '@lucide/vue'
import type { ManagedEdit } from '@shared/sync/manage'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n } from '@/composables/useI18n'
import { statusKey } from '@/lib/manageText'

// A feed or folder in the sidebar with a change its service hasn't confirmed yet. Muted: waiting is
// not a warning. The tooltip has no element of its own, so the caller's classes go on the icon.
defineOptions({ inheritAttrs: false })
const props = defineProps<{ edit: ManagedEdit }>()
const { t, dir } = useI18n()
const label = computed(() => t(statusKey(props.edit)))
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <Clock
        v-bind="$attrs"
        role="img"
        class="size-3.5 shrink-0 text-muted-foreground"
        :aria-label="label"
        data-waiting-mark
      />
    </TooltipTrigger>
    <TooltipContent :side="dir === 'rtl' ? 'left' : 'right'">{{ label }}</TooltipContent>
  </Tooltip>
</template>
