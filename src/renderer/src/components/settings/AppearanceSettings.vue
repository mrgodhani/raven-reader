<script setup lang="ts">
import { computed } from 'vue'
import { Monitor, Moon, Sun } from '@lucide/vue'
import type { MessageKey } from '@shared/i18n/translate'
import type { ListDisplay, ThemeMode } from '@shared/types'
import ArticleRow from '@/components/reader/ArticleRow.vue'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { useI18n } from '@/composables/useI18n'
import { useArticleListStore } from '@/stores/articleList'
import { useLibraryStore } from '@/stores/library'
import { FONT_SIZE } from '@/stores/defaults'
import { useSettingsStore } from '@/stores/settings'
import LanguagePicker from './LanguagePicker.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

const { t } = useI18n()
const settings = useSettingsStore()
const library = useLibraryStore()

const themes: { value: ThemeMode; label: MessageKey; icon: typeof Sun; hint: MessageKey }[] = [
  {
    value: 'system',
    label: 'settings.appearance.themeSystem',
    icon: Monitor,
    hint: 'settings.appearance.themeSystemHint'
  },
  {
    value: 'light',
    label: 'settings.appearance.themeLight',
    icon: Sun,
    hint: 'settings.appearance.themeLightHint'
  },
  {
    value: 'dark',
    label: 'settings.appearance.themeDark',
    icon: Moon,
    hint: 'settings.appearance.themeDarkHint'
  }
]

const listOptions: { key: keyof ListDisplay; label: MessageKey; hint: MessageKey }[] = [
  { key: 'showSummary', label: 'list.display.summary', hint: 'settings.appearance.summaryHint' },
  {
    key: 'showThumbnail',
    label: 'list.display.thumbnail',
    hint: 'settings.appearance.thumbnailHint'
  },
  { key: 'showFeed', label: 'list.display.feed', hint: 'settings.appearance.feedHint' },
  {
    key: 'showReadingTime',
    label: 'list.display.readingTime',
    hint: 'settings.appearance.readingTimeHint'
  }
]

// The sample is article text, not interface text: it stays English, like the reading column.
const SAMPLE_TEXT = 'For a decade the personal website was something you apologised for.'
const GLYPH = 'A'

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
      :title="t('settings.nav.appearance')"
      :description="t('settings.appearance.description')"
    />

    <LanguagePicker />

    <SettingsGroup :title="t('settings.appearance.theme')">
      <div
        class="grid grid-cols-3 gap-2"
        role="radiogroup"
        :aria-label="t('settings.appearance.theme')"
      >
        <button
          v-for="theme in themes"
          :key="theme.value"
          type="button"
          role="radio"
          :aria-checked="settings.state.theme === theme.value"
          class="flex flex-col items-start gap-2 rounded-lg border p-3 text-start transition-colors hover:bg-hover"
          :class="
            settings.state.theme === theme.value ? 'border-primary bg-selected' : 'border-border'
          "
          @click="settings.state.theme = theme.value"
        >
          <component :is="theme.icon" class="size-4 text-muted-foreground" />
          <span>
            <span class="block text-[14px] font-medium">{{ t(theme.label) }}</span>
            <span class="block text-[12px] text-muted-foreground">{{ t(theme.hint) }}</span>
          </span>
        </button>
      </div>
    </SettingsGroup>

    <SettingsGroup
      :title="t('settings.appearance.articleList')"
      :description="t('settings.appearance.articleListDescription')"
    >
      <div class="grid gap-6 lg:grid-cols-[1fr_minmax(0,340px)]">
        <ul class="grid gap-1">
          <li v-for="opt in listOptions" :key="opt.key">
            <label class="flex items-center justify-between gap-4 rounded-md px-1 py-2">
              <span>
                <span class="block text-[14px] font-medium">{{ t(opt.label) }}</span>
                <span class="block text-[12px] text-muted-foreground">{{ t(opt.hint) }}</span>
              </span>
              <Switch v-model="settings.state.list[opt.key]" :aria-label="t(opt.label)" />
            </label>
          </li>
        </ul>
        <div
          v-if="preview && previewFeed"
          class="self-start overflow-hidden rounded-lg border border-border bg-list"
          :aria-label="t('settings.appearance.preview')"
        >
          <p
            class="border-b border-border px-3.5 py-2 text-[12px] font-medium text-muted-foreground"
          >
            {{ t('settings.appearance.preview') }}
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
      :title="t('settings.appearance.reading')"
      :description="t('settings.appearance.readingDescription')"
    >
      <div class="flex max-w-[420px] items-center gap-4">
        <span class="text-[13px] text-muted-foreground">{{ GLYPH }}</span>
        <Slider
          v-model="fontSize"
          :min="FONT_SIZE.min"
          :max="FONT_SIZE.max"
          :step="1"
          :aria-label="t('reader.toolbar.sizeHeading')"
        />
        <span class="text-[18px] text-muted-foreground">{{ GLYPH }}</span>
        <span class="w-12 text-end text-[13px] tabular-nums">{{
          t('reader.toolbar.sizeValue', { size: settings.state.reader.fontSize })
        }}</span>
      </div>
      <p
        lang="en"
        dir="ltr"
        class="mt-4 max-w-[60ch] leading-[1.7] text-foreground/90"
        :style="{ fontSize: `${settings.state.reader.fontSize}px` }"
      >
        {{ SAMPLE_TEXT }}
      </p>
      <Button
        variant="ghost"
        size="sm"
        class="mt-2 -ms-2 text-muted-foreground"
        :disabled="settings.state.reader.fontSize === FONT_SIZE.default"
        @click="settings.state.reader.fontSize = FONT_SIZE.default"
      >
        {{ t('reader.toolbar.resetSize', { size: FONT_SIZE.default }) }}
      </Button>
    </SettingsGroup>
  </div>
</template>
