<script setup lang="ts">
import { ref } from 'vue'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import ArticleList from '@/components/reader/ArticleList.vue'
import ReaderPane from '@/components/reader/ReaderPane.vue'
import { useI18n } from '@/composables/useI18n'
import { useSettingsStore } from '@/stores/settings'
import Sidebar from './Sidebar.vue'

const settings = useSettingsStore()
const { t } = useI18n()

// Pane widths are a setting like any other: remembered across launches. Writing one makes the
// settings store (and this shell) react, so a drag only keeps the latest sizes and saves them
// when the handle is let go. The panels start from the sizes they had at mount.
const initial = { ...settings.state.layout }
const resizing = ref(false)
let latest: number[] | null = null

function commitLayout(): void {
  const [sidebar, list] = latest ?? []
  latest = null
  if (sidebar && list) {
    settings.state.layout.sidebar = Math.round(sidebar * 10) / 10
    settings.state.layout.list = Math.round(list * 10) / 10
  }
}

function onLayout(sizes: number[]): void {
  latest = sizes
  if (!resizing.value) commitLayout()
}

function onDragging(dragging: boolean): void {
  resizing.value = dragging
  if (!dragging) commitLayout()
}

const handleClass =
  'w-px bg-border transition-colors duration-150 after:w-2 hover:bg-primary/60 data-[state=drag]:bg-primary focus-visible:bg-primary'
</script>

<template>
  <ResizablePanelGroup
    direction="horizontal"
    class="h-full"
    :data-resizing="resizing || undefined"
    @layout="onLayout"
  >
    <ResizablePanel :default-size="initial.sidebar" :min-size="17" :max-size="32">
      <Sidebar />
    </ResizablePanel>
    <ResizableHandle
      :class="handleClass"
      :aria-label="t('shell.resizeSidebar')"
      @dragging="onDragging"
    />
    <ResizablePanel :default-size="initial.list" :min-size="28" :max-size="45">
      <ArticleList />
    </ResizablePanel>
    <ResizableHandle
      :class="handleClass"
      :aria-label="t('shell.resizeList')"
      @dragging="onDragging"
    />
    <ResizablePanel :min-size="30">
      <ReaderPane />
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
