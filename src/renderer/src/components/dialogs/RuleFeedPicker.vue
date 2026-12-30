<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, Search } from '@lucide/vue'
import type { Feed } from '@shared/types'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { buttonVariants } from '@/components/ui/button'
import { useAccounts } from '@/composables/useAccounts'
import { useI18n } from '@/composables/useI18n'
import { scopeLibrary } from '@/lib/accounts'
import { normalizeText } from '@/lib/search'
import { useLibraryStore } from '@/stores/library'

// Which feeds a rule applies to, in every account. A folder's box ticks the feeds in it now: the
// rule keeps the feeds, not the folder.
const chosen = defineModel<string[]>({ required: true })
defineProps<{ invalid?: boolean; describedby?: string }>()

const library = useLibraryStore()
const { accounts, hasSyncAccounts } = useAccounts()
const { t, format } = useI18n()
const filter = ref('')
const ids = computed(() => new Set(chosen.value))

interface Group {
  key: string
  name: string
  feeds: Feed[]
}

const sections = computed(() => {
  const q = normalizeText(filter.value.trim())
  const { collator } = format.value
  return accounts.value
    .map((account) => {
      const { folders, feeds } = scopeLibrary(library.lib, account.id)
      const inFolder = (id: string | null): Feed[] =>
        feeds
          .filter((f) => f.folderId === id && !f.hidden)
          .filter((f) => !q || normalizeText(`${f.title} ${f.url}`).includes(q))
          .sort((a, b) => collator.compare(a.title, b.title))
      const groups: Group[] = [
        ...[...folders]
          .sort((a, b) => collator.compare(a.name, b.name))
          .map((f) => ({ key: f.id, name: f.name, feeds: inFolder(f.id) })),
        { key: `${account.id}:`, name: t('shell.sidebar.unfiled'), feeds: inFolder(null) }
      ]
      return { account, groups: groups.filter((g) => g.feeds.length > 0) }
    })
    .filter((s) => s.groups.length > 0)
})

function stateOf(feeds: Feed[]): boolean | 'indeterminate' {
  const count = feeds.filter((f) => ids.value.has(f.id)).length
  return count === feeds.length ? true : count > 0 ? 'indeterminate' : false
}

function set(feeds: Feed[], on: boolean): void {
  const next = new Set(ids.value)
  for (const { id } of feeds) {
    if (on) next.add(id)
    else next.delete(id)
  }
  chosen.value = [...next]
}
</script>

<template>
  <Popover @update:open="(on) => on && (filter = '')">
    <PopoverTrigger
      type="button"
      data-pick-feeds
      :aria-invalid="invalid"
      :aria-describedby="describedby"
      :class="buttonVariants({ variant: 'outline', class: 'font-normal' })"
    >
      {{
        chosen.length
          ? t('dialogs.addFeed.feedCount', { count: chosen.length })
          : t('settings.rules.editor.pickFeeds')
      }}
      <ChevronDown class="opacity-50" />
    </PopoverTrigger>
    <PopoverContent
      align="start"
      class="flex max-h-[min(360px,var(--reka-popover-content-available-height))] w-80 flex-col p-0"
      :aria-label="t('settings.rules.editor.pickFeeds')"
    >
      <div class="relative shrink-0 border-b border-border p-2">
        <Search
          class="pointer-events-none absolute top-1/2 start-4.5 size-[15px] -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          v-model="filter"
          type="search"
          dir="auto"
          class="h-8 w-full rounded-md border border-input bg-transparent ps-8 pe-2 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring"
          :placeholder="t('settings.rules.editor.filterFeeds')"
          :aria-label="t('settings.rules.editor.filterFeeds')"
        />
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto p-2">
        <section
          v-for="{ account, groups } in sections"
          :key="account.id"
          :aria-label="account.name"
        >
          <h3
            v-if="hasSyncAccounts"
            dir="auto"
            class="px-1.5 pt-2 pb-1 text-[12px] font-medium text-muted-foreground"
          >
            {{ account.name }}
          </h3>
          <div v-for="g in groups" :key="g.key" class="pb-1">
            <label
              class="flex min-h-8 items-center gap-2 rounded-md px-1.5 text-[13px] font-medium hover:bg-hover"
            >
              <Checkbox
                :model-value="stateOf(g.feeds)"
                :data-pick-folder="g.key"
                @update:model-value="set(g.feeds, stateOf(g.feeds) !== true)"
              />
              <span dir="auto" class="truncate">{{ g.name }}</span>
            </label>
            <label
              v-for="feed in g.feeds"
              :key="feed.id"
              class="flex min-h-8 items-center gap-2 rounded-md ps-7 pe-1.5 text-[13px] hover:bg-hover"
            >
              <Checkbox
                :model-value="ids.has(feed.id)"
                :data-pick-feed="feed.id"
                @update:model-value="set([feed], !ids.has(feed.id))"
              />
              <FeedIcon :feed="feed" :size="16" />
              <span dir="auto" class="truncate">{{ feed.title }}</span>
            </label>
          </div>
        </section>
        <p v-if="!sections.length" class="py-6 text-center text-[13px] text-muted-foreground">
          {{ t('settings.rules.editor.noFeeds') }}
        </p>
      </div>
    </PopoverContent>
  </Popover>
</template>
