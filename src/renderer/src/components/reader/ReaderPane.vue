<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Article } from '@shared/types'
import ravenMark from '@/assets/brand/raven-mark.svg'
import { useAccounts } from '@/composables/useAccounts'
import { useI18n } from '@/composables/useI18n'
import { accountLabel, localize } from '@/lib/accounts'
import { useLibraryStore } from '@/stores/library'
import { useUiStore } from '@/stores/ui'
import ArticleView from './ArticleView.vue'
import ReaderToolbar from './ReaderToolbar.vue'

const { t } = useI18n()
const ui = useUiStore()
const library = useLibraryStore()
const scroller = ref<HTMLElement | null>(null)

// The list holds light rows; the open article's body is fetched when it is picked.
const article = ref<Article | null>(null)
watch(
  () => ui.selectedId,
  async (id) => {
    if (!id) {
      article.value = null
      return
    }
    try {
      const found = await library.getArticle(id)
      if (ui.selectedId === id) article.value = found
    } catch (error) {
      // Don't go on showing the previous article beside a different selection.
      console.error(error)
      if (ui.selectedId === id) article.value = null
    }
  },
  { immediate: true }
)
const feed = computed(() =>
  article.value ? library.feedsById.get(article.value.feedId) : undefined
)
const unreadTotal = computed(() => library.unreadCount({ kind: 'all' }))
const { current } = useAccounts()
// A sync account with nothing downloaded yet: "caught up" would be false comfort.
const awaitingSync = computed(() => current.value.kind === 'sync' && !library.view.feeds.length)

watch(
  () => ui.selectedId,
  () => scroller.value?.scrollTo({ top: 0 })
)
</script>

<template>
  <main class="flex h-full min-h-0 flex-col bg-background" :aria-label="t('reader.label')">
    <template v-if="article && feed">
      <ReaderToolbar :article="article" />
      <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto">
        <ArticleView :key="article.id" :article="article" :feed="feed" />
      </div>
    </template>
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
        </template>
      </div>
    </template>
  </main>
</template>
