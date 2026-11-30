<script setup lang="ts">
import { computed } from 'vue'
import { AlertCircle, ExternalLink } from '@lucide/vue'
import type { Article, Feed } from '@shared/types'
import { hostnameOf } from '@shared/url'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { useI18n } from '@/composables/useI18n'
import { resolveAsset } from '@/lib/assets'
import { openExternal } from '@/lib/backend'
import { toBionicHtml } from '@/lib/bionic'
import { describeStoredError } from '@/lib/errorText'
import { sanitizeArticleHtml } from '@/lib/sanitize'
import { formatDuration, formatLongDate, readingMinutes } from '@/lib/time'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AudioPlayer from './AudioPlayer.vue'
import FileVideoPlayer from './FileVideoPlayer.vue'
import VideoEmbed from './VideoEmbed.vue'

const props = defineProps<{ article: Article; feed: Feed }>()

const ui = useUiStore()
const settings = useSettingsStore()
const { t, locale, format } = useI18n()

const full = computed(() => ui.fullContent[props.article.id])
const showFull = computed(() => full.value === 'shown' && Boolean(props.article.fullContentHtml))
const sourceHtml = computed(() =>
  showFull.value ? props.article.fullContentHtml! : props.article.contentHtml
)
const safeHtml = computed(() => sanitizeArticleHtml(sourceHtml.value))
const bodyHtml = computed(() =>
  ui.isBionic(props.article.id) ? toBionicHtml(safeHtml.value) : safeHtml.value
)

const cover = computed(() => resolveAsset(props.article.thumbnail))
// Feeds often take the thumbnail from the article's own first image; show it once, not twice.
const leadImage = computed(() =>
  cover.value && !sourceHtml.value.includes(cover.value) ? cover.value : undefined
)
const audioSrc = computed(() =>
  props.article.media?.kind === 'audio' ? resolveAsset(props.article.media.src) : undefined
)
const length = computed(() =>
  props.article.media
    ? props.article.media.durationSec > 0
      ? formatDuration(props.article.media.durationSec, { format: format.value })
      : ''
    : t('reader.article.minRead', {
        count: readingMinutes(props.article.fullContentHtml ?? props.article.contentHtml)
      })
)

// Links inside articles always leave for the system browser, never navigate the app.
function onBodyClick(event: MouseEvent): void {
  const link = (event.target as HTMLElement).closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href')
  if (href) void openExternal(new URL(href, props.article.url).toString())
}
</script>

<template>
  <article
    class="mx-auto px-10 pt-9 pb-24"
    :style="{ fontSize: `${settings.state.reader.fontSize}px`, maxWidth: 'calc(68ch + 5rem)' }"
    :aria-label="article.title"
  >
    <button
      type="button"
      class="inline-flex items-center gap-2 rounded text-[13px] text-muted-foreground transition-colors hover:text-foreground"
      @click="ui.selectSource({ kind: 'feed', id: feed.id })"
    >
      <FeedIcon :feed="feed" :size="16" />
      <span dir="auto">{{ feed.title }}</span>
    </button>

    <h1
      dir="auto"
      class="selectable mt-3 text-[1.75em] leading-[1.18] font-semibold tracking-[-0.022em] text-balance text-foreground"
    >
      {{ article.title }}
    </h1>
    <p class="mt-3 text-[13px] text-muted-foreground">
      <span v-if="article.author"
        ><span dir="auto">{{ article.author }}</span> ·
      </span>
      <time :datetime="article.publishedAt">{{ formatLongDate(article.publishedAt, locale) }}</time>
      <template v-if="length">
        · <span class="tabular-nums">{{ length }}</span></template
      >
    </p>
    <p
      v-if="feed.status === 'error'"
      class="mt-3 flex items-start gap-2 text-[13px] text-muted-foreground"
      role="status"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        {{ t('reader.article.refreshFailed', { reason: describeStoredError(feed.lastError, t) }) }}
        <button
          type="button"
          class="ms-0.5 font-medium text-foreground underline underline-offset-2"
          @click="ui.openSettings('feeds')"
        >
          {{ t('reader.article.checkFeedSettings') }}
        </button>
      </span>
    </p>

    <div class="mt-7">
      <VideoEmbed
        v-if="article.media?.kind === 'video' && article.media.provider === 'youtube'"
        :key="article.id"
        :video-id="article.media.videoId"
        :title="article.title"
        :poster="cover"
        :duration-sec="article.media.durationSec"
      />
      <FileVideoPlayer
        v-else-if="article.media?.kind === 'video' && article.media.provider === 'file'"
        :key="article.id"
        :src="article.media.src"
        :type="article.media.type"
        :title="article.title"
        :poster="cover"
        :duration-sec="article.media.durationSec"
      />
      <AudioPlayer
        v-else-if="article.media?.kind === 'audio' && audioSrc"
        :key="article.id"
        :src="audioSrc"
        :type="article.media.type"
        :title="article.title"
        :duration-sec="article.media.durationSec"
        :cover="cover"
      />
      <figure v-else-if="leadImage">
        <img
          :src="leadImage"
          alt=""
          class="aspect-[2/1] max-h-[320px] w-full rounded-md bg-muted object-cover"
        />
        <figcaption v-if="article.thumbnailCredit" class="mt-2 text-[12px] text-muted-foreground">
          {{ article.thumbnailCredit }}
        </figcaption>
      </figure>
      <p
        v-if="article.media && article.thumbnailCredit"
        class="mt-2 text-[12px] text-muted-foreground"
      >
        {{ article.thumbnailCredit }}
      </p>
    </div>

    <!-- bodyHtml always passes through sanitizeArticleHtml (DOMPurify) before it reaches v-html. -->
    <!-- eslint-disable vue/no-v-html -->
    <div
      dir="auto"
      lang="en"
      class="article-body mt-7"
      :style="{ '--reader-size': `${settings.state.reader.fontSize}px` }"
      @click="onBodyClick"
      v-html="bodyHtml"
    />
    <!-- eslint-enable vue/no-v-html -->

    <div
      v-if="full === 'loading'"
      class="mt-5 grid gap-3"
      :aria-label="t('reader.article.fetching')"
      role="status"
    >
      <span
        v-for="w in ['100%', '96%', '88%', '93%', '60%']"
        :key="w"
        class="h-3.5 animate-pulse rounded bg-muted"
        :style="{ width: w }"
      />
    </div>
    <p
      v-else-if="full === 'error'"
      class="mt-6 flex items-start gap-2 rounded-lg border border-border p-3 text-[13px] text-muted-foreground"
      role="alert"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0 text-warning" />
      <span>
        {{ t('reader.article.fullFailed', { reason: describeStoredError(feed.lastError, t) }) }}
        <button
          type="button"
          class="ms-1 font-medium text-foreground underline underline-offset-2"
          @click="openExternal(article.url)"
        >
          {{ t('reader.article.openInstead') }}
        </button>
      </span>
    </p>

    <div class="mt-12 border-t border-border pt-5">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        @click="openExternal(article.url)"
      >
        {{ t('reader.article.readOn', { host: hostnameOf(article.url) }) }}
        <ExternalLink class="size-3.5 rtl:-scale-x-100" />
      </button>
    </div>
  </article>
</template>
