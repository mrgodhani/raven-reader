<script setup lang="ts">
import { ref } from 'vue'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import ArticleList from '@/components/reader/ArticleList.vue'
import ReaderPane from '@/components/reader/ReaderPane.vue'
import { useFocusEscape } from '@/composables/useFocusEscape'
import { useI18n } from '@/composables/useI18n'
import { useWindowControlsPaint } from '@/composables/useWindowControlsPaint'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import Sidebar from './Sidebar.vue'

const settings = useSettingsStore()
const ui = useUiStore()
const { t } = useI18n()
// While the reader is on screen, Windows' caption buttons take the colours of what is under them.
useWindowControlsPaint()

// Esc leaves Focus. AppShell owns the hidden panes and is mounted only in the reader view.
useFocusEscape()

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
  // Never write pane widths while Focus hides the panes, whatever reka reports.
  if (ui.focus) return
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

<!--
  Focus hides the sidebar, the list and both handles with v-show and changes nothing else: no
  `collapsible`, no `order`, no keys, no prop that reacts to Focus. reka then never re-lays out the
  group (so the saved widths and the 17/28 minimums stay as they are) and every pane keeps its
  instance; the reader panel is the only flex item left and fills the row. The handles are disabled
  too, because reka hit-tests them by their rect and a hidden one reports 0×0 at the top-left
  corner. See plan decisions 1 and 2 in tasks/plan-reading-layout.md.
-->
<template>
  <ResizablePanelGroup
    direction="horizontal"
    class="h-full"
    :data-resizing="resizing || undefined"
    @layout="onLayout"
  >
    <ResizablePanel
      v-show="!ui.focus"
      :default-size="initial.sidebar"
      :min-size="17"
      :max-size="32"
    >
      <Sidebar />
    </ResizablePanel>
    <ResizableHandle
      v-show="!ui.focus"
      :disabled="ui.focus"
      :class="handleClass"
      :aria-label="t('shell.resizeSidebar')"
      @dragging="onDragging"
    />
    <ResizablePanel v-show="!ui.focus" :default-size="initial.list" :min-size="28" :max-size="45">
      <ArticleList />
    </ResizablePanel>
    <ResizableHandle
      v-show="!ui.focus"
      :disabled="ui.focus"
      :class="handleClass"
      :aria-label="t('shell.resizeList')"
      @dragging="onDragging"
    />
    <ResizablePanel :min-size="30">
      <ReaderPane />
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
