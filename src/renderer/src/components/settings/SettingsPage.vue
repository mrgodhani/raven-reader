<script setup lang="ts">
import { computed } from 'vue'
import { useEventListener } from '@vueuse/core'
import { ArrowDownUp, ArrowLeft, CircleUserRound, Clock, Network, Palette, Rss } from '@lucide/vue'
import { isMac } from '@/composables/useApp'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore, type SettingsSection } from '@/stores/ui'
import AccountsSettings from './AccountsSettings.vue'
import AppearanceSettings from './AppearanceSettings.vue'
import FeedsSettings from './FeedsSettings.vue'
import ImportExportSettings from './ImportExportSettings.vue'
import ProxySettings from './ProxySettings.vue'
import RefreshSettings from './RefreshSettings.vue'

const ui = useUiStore()
const settings = useSettingsStore()
const mac = isMac()

const sections: { id: SettingsSection; label: string; icon: typeof Rss }[] = [
  { id: 'feeds', label: 'Feeds & folders', icon: Rss },
  { id: 'import', label: 'Import & export', icon: ArrowDownUp },
  { id: 'sync', label: 'Accounts', icon: CircleUserRound },
  { id: 'refresh', label: 'Refresh schedule', icon: Clock },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'proxy', label: 'Proxy', icon: Network }
]

const views = {
  feeds: FeedsSettings,
  import: ImportExportSettings,
  sync: AccountsSettings,
  refresh: RefreshSettings,
  appearance: AppearanceSettings,
  proxy: ProxySettings
}
const current = computed(() => views[ui.settingsSection])

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if (
    e.key === 'Escape' &&
    !document.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
    )
  ) {
    ui.view = 'reader'
  }
})
</script>

<template>
  <div class="flex h-full min-h-0">
    <nav
      class="flex shrink-0 flex-col border-r border-border bg-sidebar px-2"
      :style="{ width: `${settings.state.layout.sidebar}%` }"
      aria-label="Settings"
    >
      <div v-if="mac" class="app-drag h-[38px] shrink-0" />
      <div class="app-drag flex h-11 shrink-0 items-center" :class="mac ? '' : 'mt-2'">
        <button
          type="button"
          class="app-no-drag flex h-[30px] items-center gap-2 rounded-md px-2 text-[14px] text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          data-action="close-settings"
          @click="ui.view = 'reader'"
        >
          <ArrowLeft class="size-4" /> Back to reading
        </button>
      </div>
      <h1 class="px-2 pt-3 pb-2 text-[12px] font-medium text-muted-foreground">Settings</h1>
      <ul class="grid gap-px">
        <li v-for="s in sections" :key="s.id">
          <button
            type="button"
            class="flex h-[30px] w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] transition-colors duration-150 hover:bg-hover"
            :class="
              ui.settingsSection === s.id
                ? 'bg-accent font-medium text-foreground'
                : 'text-sidebar-foreground/85'
            "
            :aria-current="ui.settingsSection === s.id ? 'page' : undefined"
            @click="ui.settingsSection = s.id"
          >
            <component :is="s.icon" class="size-4 text-muted-foreground" aria-hidden="true" />
            {{ s.label }}
          </button>
        </li>
      </ul>
    </nav>

    <div class="min-h-0 flex-1 overflow-y-auto bg-background">
      <div class="app-drag sticky top-0 z-10 h-[38px] bg-background/0" />
      <div class="mx-auto max-w-[800px] px-10 pt-4 pb-20">
        <component :is="current" />
      </div>
    </div>
  </div>
</template>
