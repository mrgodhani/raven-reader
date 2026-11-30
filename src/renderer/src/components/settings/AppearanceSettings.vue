<script setup lang="ts">
import { computed } from 'vue'
import { Monitor, Moon, Sun } from '@lucide/vue'
import type { ListDisplay, ThemeMode } from '@shared/types'
import ArticleRow from '@/components/reader/ArticleRow.vue'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { useArticleListStore } from '@/stores/articleList'
import { useLibraryStore } from '@/stores/library'
import { FONT_SIZE } from '@/stores/defaults'
import { useSettingsStore } from '@/stores/settings'
import LanguagePicker from './LanguagePicker.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

const settings = useSettingsStore()
const library = useLibraryStore()

const themes: { value: ThemeMode; label: string; icon: typeof Sun; hint: string }[] = [
  { value: 'system', label: 'System', icon: Monitor, hint: 'Follows your computer' },
  { value: 'light', label: 'Light', icon: Sun, hint: 'Always light' },
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Midnight black' }
]

const listOptions: { key: keyof ListDisplay; label: string; hint: string }[] = [
  { key: 'showSummary', label: 'Summary', hint: 'Two lines from the article under its title' },
  { key: 'showThumbnail', label: 'Thumbnail', hint: 'The article’s image, when it has one' },
  { key: 'showFeed', label: 'Feed name & icon', hint: 'Which feed the article came from' },
  { key: 'showReadingTime', label: 'Reading time', hint: 'Minutes to read, or episode length' }
]

// A real article from the library previews the row settings live.
const list = useArticleListStore()
const preview = computed(() => list.items.find((a) => a.thumbnail && !a.media) ?? list.items[0])
const previewFeed = computed(() =>
  preview.value ? library.feedsById.get(preview.value.feedId) : undefined
)
const fontSize = computed({
  get: () => [settings.state.reader.fontSize],
  set: ([v]) => (settings.state.reader.fontSize = v)
})
</script>

<template>
  <div>
    <SettingsHeader
      title="Appearance"
      description="Changes apply straight away and are remembered the next time you open Raven."
    />

    <LanguagePicker />

    <SettingsGroup title="Theme">
      <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
        <button
          v-for="t in themes"
          :key="t.value"
          type="button"
          role="radio"
          :aria-checked="settings.state.theme === t.value"
          class="flex flex-col items-start gap-2 rounded-lg border p-3 text-left transition-colors hover:bg-hover"
          :class="settings.state.theme === t.value ? 'border-primary bg-selected' : 'border-border'"
          @click="settings.state.theme = t.value"
        >
          <component :is="t.icon" class="size-4 text-muted-foreground" />
          <span>
            <span class="block text-[14px] font-medium">{{ t.label }}</span>
            <span class="block text-[12px] text-muted-foreground">{{ t.hint }}</span>
          </span>
        </button>
      </div>
    </SettingsGroup>

    <SettingsGroup title="Article list" description="Choose what each row shows.">
      <div class="grid gap-6 lg:grid-cols-[1fr_minmax(0,340px)]">
        <ul class="grid gap-1">
          <li v-for="opt in listOptions" :key="opt.key">
            <label class="flex items-center justify-between gap-4 rounded-md px-1 py-2">
              <span>
                <span class="block text-[14px] font-medium">{{ opt.label }}</span>
                <span class="block text-[12px] text-muted-foreground">{{ opt.hint }}</span>
              </span>
              <Switch v-model="settings.state.list[opt.key]" :aria-label="opt.label" />
            </label>
          </li>
        </ul>
        <div
          v-if="preview && previewFeed"
          class="self-start overflow-hidden rounded-lg border border-border bg-list"
          aria-label="Preview"
        >
          <p
            class="border-b border-border px-3.5 py-2 text-[12px] font-medium text-muted-foreground"
          >
            Preview
          </p>
          <div class="pointer-events-none" inert>
            <ArticleRow
              :article="preview"
              :feed="previewFeed"
              :read="false"
              :favourite="false"
              :selected="false"
              :display="settings.state.list"
            />
          </div>
        </div>
      </div>
    </SettingsGroup>

    <SettingsGroup
      title="Reading"
      description="Default text size for articles. You can also change it from the reader toolbar."
    >
      <div class="flex max-w-[420px] items-center gap-4">
        <span class="text-[13px] text-muted-foreground">A</span>
        <Slider
          v-model="fontSize"
          :min="FONT_SIZE.min"
          :max="FONT_SIZE.max"
          :step="1"
          aria-label="Text size"
        />
        <span class="text-[18px] text-muted-foreground">A</span>
        <span class="w-12 text-right text-[13px] tabular-nums"
          >{{ settings.state.reader.fontSize }} px</span
        >
      </div>
      <p
        class="mt-4 max-w-[60ch] leading-[1.7] text-foreground/90"
        :style="{ fontSize: `${settings.state.reader.fontSize}px` }"
      >
        For a decade the personal website was something you apologised for.
      </p>
      <Button
        variant="ghost"
        size="sm"
        class="mt-2 -ml-2 text-muted-foreground"
        :disabled="settings.state.reader.fontSize === FONT_SIZE.default"
        @click="settings.state.reader.fontSize = FONT_SIZE.default"
      >
        Reset to {{ FONT_SIZE.default }} px
      </Button>
    </SettingsGroup>
  </div>
</template>
