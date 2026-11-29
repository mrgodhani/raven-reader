<script setup lang="ts">
import { watchEffect } from 'vue'
import { useEventListener } from '@vueuse/core'
import { ConfigProvider } from 'reka-ui'
import AddFeedDialog from '@/components/dialogs/AddFeedDialog.vue'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import AppShell from '@/components/shell/AppShell.vue'
import { Toaster } from '@/components/ui/sonner'
import { isMac, useIsDark } from '@/composables/useApp'
import { useI18n } from '@/composables/useI18n'
import { platform } from '@/lib/backend'
import { useLibraryStore } from '@/stores/library'
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()
const library = useLibraryStore()
const dark = useIsDark()
const { dir } = useI18n()

watchEffect(() => {
  document.documentElement.classList.toggle('dark', dark.value)
  document.documentElement.dataset.platform = platform()
})

// Coming back to the window after midnight moves Today to the new day.
useEventListener(window, 'focus', () => void library.checkDay())

// Platform convention: Cmd/Ctrl+, opens Settings.
useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if ((isMac() ? e.metaKey : e.ctrlKey) && e.key === ',') {
    e.preventDefault()
    ui.openSettings()
  }
})
</script>

<template>
  <ConfigProvider :dir="dir">
    <AppShell v-if="ui.view === 'reader'" />
    <SettingsPage v-else />
    <AddFeedDialog />
    <Toaster
      position="bottom-center"
      :theme="dark ? 'dark' : 'light'"
      :dir="dir"
      :duration="4000"
    />
  </ConfigProvider>
</template>
