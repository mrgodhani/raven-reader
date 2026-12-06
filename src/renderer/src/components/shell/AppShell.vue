<script setup lang="ts">
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import ArticleList from '@/components/reader/ArticleList.vue'
import ReaderPane from '@/components/reader/ReaderPane.vue'
import { useI18n } from '@/composables/useI18n'
import { useSettingsStore } from '@/stores/settings'
import Sidebar from './Sidebar.vue'

const settings = useSettingsStore()
const { t } = useI18n()

// Pane widths are a setting like any other: remembered across launches.
function onLayout(sizes: number[]): void {
  const [sidebar, list] = sizes
  if (sidebar && list) {
    settings.state.layout.sidebar = Math.round(sidebar * 10) / 10
    settings.state.layout.list = Math.round(list * 10) / 10
  }
}

const handleClass =
  'w-px bg-border transition-colors duration-150 after:w-2 hover:bg-primary/60 data-[state=drag]:bg-primary focus-visible:bg-primary'
</script>

<template>
  <ResizablePanelGroup direction="horizontal" class="h-full" @layout="onLayout">
    <ResizablePanel :default-size="settings.state.layout.sidebar" :min-size="17" :max-size="32">
      <Sidebar />
    </ResizablePanel>
    <ResizableHandle :class="handleClass" :aria-label="t('shell.resizeSidebar')" />
    <ResizablePanel :default-size="settings.state.layout.list" :min-size="28" :max-size="45">
      <ArticleList />
    </ResizablePanel>
    <ResizableHandle :class="handleClass" :aria-label="t('shell.resizeList')" />
    <ResizablePanel :min-size="30">
      <ReaderPane />
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
