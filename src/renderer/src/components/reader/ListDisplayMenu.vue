<script setup lang="ts">
import { SlidersHorizontal } from '@lucide/vue'
import type { MessageKey } from '@shared/i18n/translate'
import type { ListDisplay } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { useI18n } from '@/composables/useI18n'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

const settings = useSettingsStore()
const ui = useUiStore()
const { t } = useI18n()

const options: { key: keyof ListDisplay; label: MessageKey }[] = [
  { key: 'showSummary', label: 'list.display.summary' },
  { key: 'showThumbnail', label: 'list.display.thumbnail' },
  { key: 'showFeed', label: 'list.display.feed' },
  { key: 'showReadingTime', label: 'list.display.readingTime' }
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
            :aria-label="t('list.display.label')"
          >
            <SlidersHorizontal class="size-[15px]" />
          </Button>
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="bottom">{{ t('list.display.label') }}</TooltipContent>
    </Tooltip>
    <PopoverContent align="end" class="w-60 p-1.5">
      <p class="px-2 pt-1.5 pb-1 text-[12px] font-medium text-muted-foreground">
        {{ t('list.display.heading') }}
      </p>
      <label
        v-for="opt in options"
        :key="opt.key"
        class="flex h-8 items-center justify-between gap-3 rounded-md px-2 text-[13px] hover:bg-hover"
      >
        {{ t(opt.label) }}
        <Switch v-model="settings.state.list[opt.key]" :aria-label="t(opt.label)" />
      </label>
      <div class="mt-1 border-t border-border px-1 pt-1">
        <button
          type="button"
          class="flex h-8 w-full items-center rounded-md px-1 text-start text-[12px] text-muted-foreground hover:text-foreground"
          @click="ui.openSettings('appearance')"
        >
          {{ t('list.display.more') }}
        </button>
      </div>
    </PopoverContent>
  </Popover>
</template>
