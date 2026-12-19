<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import type { Article } from '@shared/types'
import ravenMark from '@/assets/brand/raven-mark.svg'
import { Button } from '@/components/ui/button'
import { useAccounts } from '@/composables/useAccounts'
import { useSourceTitle } from '@/composables/useApp'
import { useI18n } from '@/composables/useI18n'
import { useKeepPlace } from '@/composables/useKeepPlace'
import { accountLabel, localize } from '@/lib/accounts'
import { useAiStore } from '@/stores/ai'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { useNarrationStore } from '@/stores/narration'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import ArticleView from './ArticleView.vue'
import CatchUpView from './CatchUpView.vue'
import NarrationPlayer from './NarrationPlayer.vue'
import ReaderToolbar from './ReaderToolbar.vue'

const { t } = useI18n()
const ui = useUiStore()
const library = useLibraryStore()
const ai = useAiStore()
const aiDigest = useAiDigestStore()
const narration = useNarrationStore()
const settings = useSettingsStore()
const scroller = ref<HTMLElement | null>(null)
// Fixed or Fluid, Focus on or off: the article reflows, so put the block at the top back in place.
// The briefing needs none: its width can't change while it is on screen.
useKeepPlace(scroller, [() => settings.state.reader.width, () => ui.focus])

// The list holds light rows; the open article's body is fetched when it is picked.
const article = ref<Article | null>(null)
const loadFailed = ref(false)
watch(
  () => ui.selectedId,
  async (id) => {
    loadFailed.value = false
    if (!id) {
      article.value = null
      return
    }
    try {
      const found = await library.getArticle(id)
      if (ui.selectedId !== id) return
      article.value = found
      loadFailed.value = !found
    } catch (error) {
      // Don't go on showing the previous article beside a different selection.
      console.error(error)
      if (ui.selectedId === id) {
        article.value = null
        loadFailed.value = true
      }
    }
  },
  { immediate: true }
)
const feed = computed(() =>
  article.value ? library.feedsById.get(article.value.feedId) : undefined
)
// Focus needs an article on screen. The ui store can't see one that is selected but not shown
// (it failed to load, or a sync removed its feed), so leave Focus here. A null article with no
// failure is the normal loading state and keeps Focus.
watchEffect(() => {
  if (ui.focus && ui.selectedId && (loadFailed.value || (article.value && !feed.value)))
    ui.focus = false
})
const unreadTotal = computed(() => library.unreadCount({ kind: 'all' }))
const { current } = useAccounts()
// A sync account with nothing downloaded yet: "caught up" would be false comfort.
const awaitingSync = computed(() => current.value.kind === 'sync' && !library.view.feeds.length)

watch(
  () => ui.selectedId,
  () => scroller.value?.scrollTo({ top: 0 })
)

// ---- Catch-up ----

// The briefing that is open (an article opened from it keeps it open), and the one on screen.
const openKey = computed(() => (ui.catchUp ? ui.catchUpKey : null))
const briefingKey = computed(() => (ui.selectedId ? null : openKey.value))
const briefing = ref<InstanceType<typeof CatchUpView> | null>(null)

// Leaving the briefing for one of its articles: remember how far down it was, before it unmounts.
watch(
  briefingKey,
  (now, before) => {
    if (before && !now && ui.catchUp) ui.catchUpScroll = briefing.value?.scroller?.scrollTop ?? 0
  },
  { flush: 'pre' }
)
// Showing it again: back where it was (openCatchUp starts a briefing at the top).
function restoreScroll(): void {
  const el = briefing.value?.scroller
  if (briefingKey.value && el) el.scrollTop = ui.catchUpScroll
}
watch(briefingKey, restoreScroll, { flush: 'post' })
onMounted(restoreScroll)

// Closing it (another source, account, list article or Settings) lets a stopped or failed one go.
let shownKey: string | null = null
watch(
  openKey,
  (now, before) => {
    if (before && before !== now) aiDigest.release(before)
    shownKey = now
  },
  { immediate: true }
)
// Settings replaces the reader in the same tick that closes the briefing, before the watcher runs.
onUnmounted(() => {
  if (shownKey && !ui.catchUp) aiDigest.release(shownKey)
})

const sourceUnread = computed(() => library.unreadCount(ui.source))
const sourceTitle = useSourceTitle(() => ui.source)
const canCatchUp = computed(() => ai.ready && sourceUnread.value > 0 && !awaitingSync.value)
const catchUpLabel = computed(() =>
  ui.source.kind === 'all'
    ? t('reader.empty.catchUpAll', { count: sourceUnread.value })
    : t('reader.empty.catchUpSource', { count: sourceUnread.value, source: sourceTitle.value })
)
function catchUp(): void {
  void aiDigest.show(ui.source)
}
</script>

<template>
  <main class="flex h-full min-h-0 flex-col bg-background" :aria-label="t('reader.label')">
    <CatchUpView
      v-if="briefingKey && ui.catchUp"
      :key="briefingKey"
      ref="briefing"
      :source="ui.catchUp"
      :briefing-key="briefingKey"
    />
    <template v-else-if="article && feed">
      <ReaderToolbar :article="article" />
      <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto">
        <ArticleView :key="article.id" :article="article" :feed="feed" />
      </div>
      <NarrationPlayer v-if="narration.open" :title="article.title" />
    </template>
    <!-- An article is on its way: a quiet pane, not a flash of the empty state. -->
    <div v-else-if="ui.selectedId && !article && !loadFailed" class="app-drag h-[52px] shrink-0" />
    <template v-else>
      <div class="app-drag h-[52px] shrink-0" />
      <div class="flex flex-1 flex-col items-center justify-center pb-20 text-center">
        <img :src="ravenMark" alt="" class="size-12 opacity-80 grayscale-[0.3]" draggable="false" />
        <p v-if="awaitingSync" class="mt-4 text-[15px] font-medium">
          {{ t('reader.empty.awaitingSync', { name: localize(t, accountLabel(current)) }) }}
        </p>
        <template v-else>
          <p class="mt-4 text-[15px] font-medium">{{ t('reader.empty.title') }}</p>
          <p class="mt-1 text-[13px] text-muted-foreground">
            {{
              unreadTotal
                ? t('reader.empty.unread', { count: unreadTotal })
                : t('reader.empty.caughtUp')
            }}
          </p>
          <Button
            v-if="canCatchUp"
            variant="outline"
            size="sm"
            data-catch-up
            class="mt-5"
            @click="catchUp"
          >
            {{ catchUpLabel }}
          </Button>
        </template>
      </div>
    </template>
  </main>
</template>
