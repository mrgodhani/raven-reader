<script setup lang="ts">
import { computed } from 'vue'
import { useEventListener } from '@vueuse/core'
import {
  ArrowDownUp,
  ArrowLeft,
  CircleUserRound,
  Clock,
  Info,
  ListFilter,
  Network,
  Palette,
  Rss,
  Sparkles
} from '@lucide/vue'
import { useI18n } from '@/composables/useI18n'
import { useWindowControls } from '@/composables/useWindowControls'
import { useWindowControlsPaint } from '@/composables/useWindowControlsPaint'
import { isPopupOpen } from '@/lib/popup'
import { truncTitle as vTruncTitle } from '@/lib/truncTitle'
import { useSettingsStore } from '@/stores/settings'
import type { MessageKey } from '@shared/i18n/translate'
import { useUiStore, type SettingsSection } from '@/stores/ui'
import AboutSettings from './AboutSettings.vue'
import AccountsSettings from './AccountsSettings.vue'
import AiSettings from './AiSettings.vue'
import AppearanceSettings from './AppearanceSettings.vue'
import FeedsSettings from './FeedsSettings.vue'
import ImportExportSettings from './ImportExportSettings.vue'
import ProxySettings from './ProxySettings.vue'
import RefreshSettings from './RefreshSettings.vue'
import RulesSettings from './RulesSettings.vue'

const ui = useUiStore()
const settings = useSettingsStore()
// A title-bar band above the Back row when the window's buttons sit over the navigation, or a
// solid content header when Windows' buttons sit over the content column.
const windowControls = useWindowControls()
// While Settings is on screen, Windows' caption buttons take the colours of what is under them.
useWindowControlsPaint()
const { t } = useI18n()

const sections: { id: SettingsSection; label: MessageKey; icon: typeof Rss }[] = [
  { id: 'feeds', label: 'settings.nav.feeds', icon: Rss },
  { id: 'rules', label: 'settings.nav.rules', icon: ListFilter },
  { id: 'import', label: 'settings.nav.import', icon: ArrowDownUp },
  { id: 'sync', label: 'settings.nav.accounts', icon: CircleUserRound },
  { id: 'refresh', label: 'settings.nav.refresh', icon: Clock },
  { id: 'appearance', label: 'settings.nav.appearance', icon: Palette },
  { id: 'ai', label: 'settings.nav.ai', icon: Sparkles },
  { id: 'proxy', label: 'settings.nav.proxy', icon: Network },
  { id: 'about', label: 'settings.nav.about', icon: Info }
]

const views = {
  feeds: FeedsSettings,
  rules: RulesSettings,
  import: ImportExportSettings,
  sync: AccountsSettings,
  refresh: RefreshSettings,
  appearance: AppearanceSettings,
  ai: AiSettings,
  proxy: ProxySettings,
  about: AboutSettings
}
const current = computed(() => views[ui.settingsSection])

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if (e.key === 'Escape' && !isPopupOpen()) {
    ui.view = 'reader'
  }
})
</script>

<template>
  <div class="flex h-full min-h-0">
    <nav
      class="flex shrink-0 flex-col border-e border-border bg-sidebar px-2"
      :style="{ width: `${settings.state.layout.sidebar}%` }"
      :aria-label="t('settings.nav.title')"
    >
      <div
        v-if="windowControls.band"
        class="app-drag shrink-0"
        :style="{ height: windowControls.band }"
      />
      <div
        class="app-drag flex min-h-11 shrink-0 items-center"
        :class="windowControls.band ? '' : 'mt-2'"
      >
        <button
          type="button"
          class="app-no-drag flex min-h-[30px] items-center gap-2 rounded-md px-2 py-1 text-[14px] text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          data-action="close-settings"
          @click="ui.view = 'reader'"
        >
          <ArrowLeft class="size-4 rtl:-scale-x-100" aria-hidden="true" />
          {{ t('settings.nav.backToReading') }}
        </button>
      </div>
      <h1 class="px-2 pt-3 pb-2 text-[12px] font-medium text-muted-foreground">
        {{ t('settings.nav.title') }}
      </h1>
      <ul class="grid grid-cols-[minmax(0,1fr)] gap-px">
        <li v-for="s in sections" :key="s.id">
          <button
            type="button"
            class="flex h-[30px] w-full items-center gap-2.5 rounded-md px-2 text-start text-[14px] transition-colors duration-150 hover:bg-hover"
            :class="
              ui.settingsSection === s.id
                ? 'bg-accent font-medium text-foreground'
                : 'text-sidebar-foreground/85'
            "
            :aria-current="ui.settingsSection === s.id ? 'page' : undefined"
            @click="ui.settingsSection = s.id"
          >
            <component
              :is="s.icon"
              class="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span v-trunc-title class="truncate">{{ t(s.label) }}</span>
          </button>
        </li>
      </ul>
    </nav>

    <!--
      Under Windows' caption buttons (left to right), which Windows paints as an opaque block: a
      solid header at their height above the scroller, so neither the page nor its scrollbar runs
      under them (never shorter than the 38 px strip it replaces). The page’s top padding shrinks
      so the heading lands where it does on macOS.
    -->
    <div v-if="windowControls.header" class="flex min-h-0 flex-1 flex-col bg-background">
      <div
        class="app-drag min-h-[38px] shrink-0 bg-background"
        :style="{ height: windowControls.header }"
      />
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto max-w-[800px] px-10 pt-1 pb-20">
          <component :is="current" />
        </div>
      </div>
    </div>
    <!-- Everywhere else the page scrolls under a transparent drag strip. -->
    <div v-else class="min-h-0 flex-1 overflow-y-auto bg-background">
      <div class="app-drag sticky top-0 z-10 h-[38px] bg-background/0" />
      <div class="mx-auto max-w-[800px] px-10 pt-4 pb-20">
        <component :is="current" />
      </div>
    </div>
  </div>
</template>
