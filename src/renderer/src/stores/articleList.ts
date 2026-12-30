import { defineStore } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'
import type { ArticleFilter, ArticleSummary, Cursor } from '@shared/types'
import { localDayRange } from '@/lib/time'
import { useLibraryStore } from './library'
import { reportLoadError } from './saveNotice'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

export const PAGE_SIZE = 100
/** How long typing pauses before a search runs. */
const SEARCH_DELAY_MS = 120

/** Whether two summaries of one article say the same thing. */
function sameSummary(a: ArticleSummary, b: ArticleSummary): boolean {
  const x = a as unknown as Record<string, unknown>
  const y = b as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(x), ...Object.keys(y)])
  for (const key of keys) {
    if (x[key] === y[key]) continue
    const left = x[key]
    const right = y[key]
    // The only nested value is `media`, a small plain object.
    if (typeof left === 'object' && typeof right === 'object' && left && right) {
      if (JSON.stringify(left) === JSON.stringify(right)) continue
    }
    return false
  }
  return true
}

/**
 * `fresh` with each row swapped for the one already showing when nothing about it changed, so
 * a re-read after a refresh run gives Vue the same objects and only the rows that moved or
 * changed render again.
 */
function reuseUnchanged(showing: ArticleSummary[], fresh: ArticleSummary[]): ArticleSummary[] {
  const byId = new Map(showing.map((a) => [a.id, a]))
  return fresh.map((row) => {
    const old = byId.get(row.id)
    return old && sameSummary(old, row) ? old : row
  })
}

/**
 * The articles of the open source, loaded a page at a time. The list starts over whenever the
 * source, account, unread-only setting or search changes, and picks up new or removed articles
 * without dropping the pages already scrolled to.
 */
export const useArticleListStore = defineStore('articleList', () => {
  const library = useLibraryStore()
  const ui = useUiStore()
  const settings = useSettingsStore()

  const items = ref<ArticleSummary[]>([])
  const next = ref<Cursor | null>(null)
  const loading = ref(false)
  /** True once the first page of the current list has arrived. */
  const loaded = ref(false)
  const pageSize = ref(PAGE_SIZE)

  /** Bumped on every restart, so an answer to an old request is thrown away. */
  let generation = 0
  let active: ArticleFilter | null = null
  let chain: Promise<void> = Promise.resolve()
  let more: Promise<void> | null = null
  let searchTimer: ReturnType<typeof setTimeout> | null = null

  /** The hidden list shows all its rule hides, so its length is the count that led to it. */
  const unreadOnly = computed(() => settings.state.unreadOnly && ui.source.kind !== 'hidden')

  const currentFilter = (): ArticleFilter => ({
    account: settings.state.account,
    source: ui.source,
    unreadOnly: unreadOnly.value,
    query: ui.query.trim() || undefined,
    keepId: ui.selectedId,
    today: localDayRange(new Date())
  })

  /** Runs one load after the previous one, tracking when the list is busy. */
  function run(job: () => Promise<void>): Promise<void> {
    loading.value = true
    // A failed load is reported and swallowed, so it can't break the chain for every later load.
    const result = chain
      .then(job)
      .catch(reportLoadError)
      .finally(() => {
        if (chain === result) loading.value = false
      })
    chain = result
    return result
  }

  /** Starts the list over from its first page. */
  function reload(): Promise<void> {
    if (!library.ready) return Promise.resolve()
    const gen = ++generation
    active = currentFilter()
    const filter = active
    items.value = []
    next.value = null
    loaded.value = false
    return run(async () => {
      const page = await library.page({ ...filter, limit: pageSize.value })
      if (gen !== generation) return
      library.noteFlags(page.items)
      items.value = page.items
      next.value = page.next
      loaded.value = true
    })
  }

  /**
   * Adds the next page, if there is one. A request made while a load is finishing waits for it,
   * and asking again before that page lands doesn't fetch it twice.
   */
  function loadMore(): Promise<void> {
    if (more) return more
    if (!next.value || !active) return chain
    const gen = generation
    more = run(async () => {
      try {
        const cursor = next.value
        const filter = active
        if (!cursor || !filter || gen !== generation) return
        const page = await library.page({ ...filter, cursor, limit: pageSize.value })
        if (gen !== generation) return
        library.noteFlags(page.items)
        const have = new Set(items.value.map((a) => a.id))
        items.value = [...items.value, ...page.items.filter((a) => !have.has(a.id))]
        next.value = page.next
      } finally {
        // Cleared here, in the same tick the rows land, so the watcher that asks for the next
        // page when the pane isn't full yet isn't told a load is still running.
        more = null
      }
    })
    return more
  }

  /** Re-reads as many rows as are showing, so new and removed articles appear in place. */
  function refresh(): Promise<void> {
    if (!library.ready || !loaded.value) return Promise.resolve()
    const gen = ++generation
    const target = items.value.length
    active = currentFilter()
    const filter = active
    return run(async () => {
      const rows: ArticleSummary[] = []
      let cursor: Cursor | null = null
      do {
        const page = await library.page({ ...filter, cursor, limit: pageSize.value })
        if (gen !== generation) return
        rows.push(...page.items)
        cursor = page.next
      } while (cursor && rows.length < target)
      library.noteFlags(rows)
      const merged = reuseUnchanged(items.value, rows)
      // The same rows in the same order: leave the list alone, so nothing re-renders.
      if (merged.length !== items.value.length || merged.some((a, i) => a !== items.value[i])) {
        items.value = merged
      }
      next.value = cursor
    })
  }

  /** Resolves when no load is running or waiting, including ones a change just scheduled. */
  async function whenIdle(): Promise<void> {
    let seen: Promise<void>
    do {
      await nextTick()
      seen = chain
      await seen
    } while (seen !== chain)
  }

  /** What the list shows: loaded rows, minus ones the reader has just changed out of this view. */
  const visible = computed(() =>
    items.value.filter((a) => {
      const state = library.stateFor(a.id)
      if (ui.source.kind === 'favourites' && !state.favourite) return false
      // A favourite isn't hidden any more.
      if (ui.source.kind === 'hidden' && state.favourite && a.id !== ui.selectedId) return false
      if (unreadOnly.value && state.read && a.id !== ui.selectedId) return false
      return true
    })
  )

  watch(
    [
      () => ui.source,
      () => settings.state.unreadOnly,
      () => settings.state.account,
      () => library.ready
    ],
    () => void reload(),
    { deep: true, immediate: true }
  )

  watch(
    () => ui.query,
    (query) => {
      if (searchTimer) clearTimeout(searchTimer)
      searchTimer = null
      if (!query.trim()) {
        void reload()
        return
      }
      searchTimer = setTimeout(() => void reload(), SEARCH_DELAY_MS)
    }
  )

  watch(
    () => library.articlesVersion,
    () => void refresh()
  )

  return {
    items,
    visible,
    next,
    loading,
    loaded,
    pageSize,
    reload,
    loadMore,
    refresh,
    whenIdle
  }
})
