<script setup lang="ts">
import { defineAsyncComponent, ref, watchEffect } from 'vue'
import { useEventListener } from '@vueuse/core'
import { ConfigProvider } from 'reka-ui'
import AppShell from '@/components/shell/AppShell.vue'
import { Toaster } from '@/components/ui/sonner'
import { isMac, useIsDark } from '@/composables/useApp'
import { useI18n } from '@/composables/useI18n'
import { platform } from '@/lib/backend'
import { useLibraryStore } from '@/stores/library'
import { useUiStore } from '@/stores/ui'

// Not needed to draw the reader, so they load the first time they are asked for.
const SettingsPage = defineAsyncComponent(() => import('@/components/settings/SettingsPage.vue'))
const AddFeedDialog = defineAsyncComponent(() => import('@/components/dialogs/AddFeedDialog.vue'))

const ui = useUiStore()
const library = useLibraryStore()
const dark = useIsDark()
// Once opened the dialog stays mounted, so closing it can finish its animation.
const addFeedLoaded = ref(false)
watchEffect(() => {
  if (ui.addFeedOpen) addFeedLoaded.value = true
})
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
    <AddFeedDialog v-if="addFeedLoaded" />
    <Toaster
      position="bottom-center"
      :theme="dark ? 'dark' : 'light'"
      :dir="dir"
      :duration="4000"
    />
  </ConfigProvider>
</template>
