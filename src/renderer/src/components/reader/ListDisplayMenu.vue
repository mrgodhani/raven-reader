<script setup lang="ts">
import { SlidersHorizontal } from '@lucide/vue'
import type { ListDisplay } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

const settings = useSettingsStore()
const ui = useUiStore()

const options: { key: keyof ListDisplay; label: string }[] = [
  { key: 'showSummary', label: 'Summary' },
  { key: 'showThumbnail', label: 'Thumbnail' },
  { key: 'showFeed', label: 'Feed name & icon' },
  { key: 'showReadingTime', label: 'Reading time' }
]
</script>

<template>
  <Popover v-model:open="ui.displayMenuOpen">
    <Tooltip>
      <TooltipTrigger as-child>
        <PopoverTrigger as-child>
          <Button
            variant="ghost"
            size="icon-sm"
            class="app-no-drag size-7 text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
            aria-label="Display options"
          >
            <SlidersHorizontal class="size-[15px]" />
          </Button>
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="bottom">Display options</TooltipContent>
    </Tooltip>
    <PopoverContent align="end" class="w-60 p-1.5">
      <p class="px-2 pt-1.5 pb-1 text-[12px] font-medium text-muted-foreground">Show in list</p>
      <label
        v-for="opt in options"
        :key="opt.key"
        class="flex h-8 items-center justify-between gap-3 rounded-md px-2 text-[13px] hover:bg-hover"
      >
        {{ opt.label }}
        <Switch v-model="settings.state.list[opt.key]" :aria-label="opt.label" />
      </label>
      <div class="mt-1 border-t border-border px-1 pt-1">
        <button
          type="button"
          class="flex h-8 w-full items-center rounded-md px-1 text-left text-[12px] text-muted-foreground hover:text-foreground"
          @click="ui.openSettings('appearance')"
        >
          More in Settings › Appearance
        </button>
      </div>
    </PopoverContent>
  </Popover>
</template>
