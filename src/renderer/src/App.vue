<script setup lang="ts">
import { watchEffect } from 'vue'
import { useEventListener } from '@vueuse/core'
import AddFeedDialog from '@/components/dialogs/AddFeedDialog.vue'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import AppShell from '@/components/shell/AppShell.vue'
import { Toaster } from '@/components/ui/sonner'
import { isMac, useIsDark } from '@/composables/useApp'
import { platform } from '@/lib/backend'
import { useLibraryStore } from '@/stores/library'
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()
const library = useLibraryStore()
const dark = useIsDark()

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
  <AppShell v-if="ui.view === 'reader'" />
  <SettingsPage v-else />
  <AddFeedDialog />
  <Toaster position="bottom-center" :theme="dark ? 'dark' : 'light'" :duration="4000" />
</template>
