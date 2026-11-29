import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { ArticleState, Feed, LibraryState, SourceView } from '@shared/types'
import { defaultBackend } from '@/lib/backend'
import * as ops from '@/lib/library'
import { createPersistence, type Persistence, type StorageBackend } from '@/lib/persist'
import { reportSaveError } from './saveNotice'
import { createSampleLibrary } from '@/data/sample'
import { removeAccountData, scopeLibrary } from '@/lib/accounts'
import type { DiscoveredFeed } from '@/lib/discovery'
import type { FeedCheck } from '@/lib/importRunner'
import { applyImport, type ImportPlan } from '@/lib/opml'
import { emptyLibrary } from './defaults'
import { useSettingsStore } from './settings'

/** Folders, feeds, articles and reading state, persisted locally. */
export const useLibraryStore = defineStore('library', () => {
  const settings = useSettingsStore()
  const lib = ref<LibraryState>(emptyLibrary())
  const ready = ref(false)
  let persistence: Persistence<LibraryState> | null = null
  let stopWatch: (() => void) | null = null

  async function init(
    backend: StorageBackend = defaultBackend(),
    now: Date = new Date()
  ): Promise<void> {
    persistence = createPersistence({
      key: 'library',
      defaults: emptyLibrary(),
      backend,
      onError: (e) => reportSaveError(e instanceof Error ? e : new Error(String(e)))
    })
    const loaded = await persistence.load()
    lib.value = loaded.seeded ? loaded : createSampleLibrary(now)
    ready.value = true
    stopWatch?.()
    stopWatch = watch(lib, (value) => persistence?.save(value), { deep: true })
    if (!loaded.seeded) persistence.save(lib.value)
  }

  const flush = async (): Promise<void> => persistence?.flush()

  /** The open account's slice of the library: what the sidebar, list and counts show. */
  const view = computed(() => scopeLibrary(lib.value, settings.state.account))

  const feedsById = computed(() => ops.feedMap(lib.value))
  const folders = computed(() =>
    [...view.value.folders].sort((a, b) => a.name.localeCompare(b.name))
  )
  const unfiledFeeds = computed(() => view.value.feeds.filter((f) => f.folderId === null))

  const stateFor = (id: string): ArticleState => ops.stateOf(lib.value, id)
  const unreadCount = (source: SourceView): number => ops.countUnread(view.value, source)
  const feedsIn = (folderId: string | null): Feed[] =>
    view.value.feeds
      .filter((f) => f.folderId === folderId)
      .sort((a, b) => a.title.localeCompare(b.title))

  /** Counts for one account, open or not, for the switcher and Settings › Accounts. */
  function accountSummary(accountId: string): { feeds: number; folders: number; unread: number } {
    const scoped = scopeLibrary(lib.value, accountId)
    return {
      feeds: scoped.feeds.length,
      folders: scoped.folders.length,
      unread: ops.countUnread(scoped, { kind: 'all' })
    }
  }

  function removeAccount(accountId: string): void {
    lib.value = removeAccountData(lib.value, accountId)
  }

  function setRead(id: string, read: boolean): void {
    if (stateFor(id).read !== read) lib.value = ops.setRead(lib.value, id, read)
  }

  function toggleFavourite(id: string): void {
    lib.value = ops.toggleFavourite(lib.value, id)
  }

  /** Marks a view read and returns an undo function. */
  function markAllRead(source: SourceView): () => void {
    const previous = lib.value.states
    // Only the open account's articles: its slice decides what "all" means.
    lib.value = { ...lib.value, states: ops.markAllRead(view.value, source).states }
    return () => {
      lib.value = { ...lib.value, states: previous }
    }
  }

  function apply<E extends string>(result: ops.LibraryResult<E>): ops.LibraryResult<E> {
    if (result.ok) lib.value = result.state
    return result
  }

  type NameResult = ops.LibraryResult<'empty' | 'duplicate'>
  const addFolder = (name: string): NameResult => apply(ops.addFolder(lib.value, name))
  const renameFolder = (id: string, name: string): NameResult =>
    apply(ops.renameFolder(lib.value, id, name))
  const deleteFolder = (id: string): void => {
    lib.value = ops.deleteFolder(lib.value, id)
  }
  const addFeed = (input: {
    url: string
    folderId: string | null
    title?: string
  }): ops.LibraryResult<'invalid-url' | 'duplicate'> => apply(ops.addFeed(lib.value, input))
  const updateFeed = (
    id: string,
    patch: { title?: string; url?: string; folderId?: string | null }
  ): ops.LibraryResult<'empty' | 'invalid-url' | 'duplicate'> =>
    apply(ops.updateFeed(lib.value, id, patch))
  /** Follows each discovered feed (skipping ones already followed) and imports its articles. */
  function subscribe(
    feeds: DiscoveredFeed[],
    folderId: string | null
  ): { feedIds: string[]; articles: number } {
    const before = lib.value.articles.length
    const feedIds: string[] = []
    let next = lib.value
    for (const found of feeds) {
      const result = ops.addFeed(next, {
        url: found.url,
        folderId,
        title: found.title,
        iconUrl: found.iconUrl,
        siteUrl: found.siteUrl,
        kind: found.kind
      })
      if (!result.ok) continue
      next = ops.importArticles(result.state, result.id, found.feed.items)
      feedIds.push(result.id)
    }
    lib.value = next
    return { feedIds, articles: next.articles.length - before }
  }

  /** Adds the chosen feeds from an OPML plan; returns what was added so it can be checked. */
  function importPlan(plan: ImportPlan, chosen: Set<string>): { feedId: string; url: string }[] {
    const { state, added } = applyImport(lib.value, plan, chosen)
    lib.value = state
    return added
  }

  function recordCheck(check: FeedCheck): number {
    const before = lib.value.articles.length
    lib.value = ops.applyFeedCheck(lib.value, check)
    return lib.value.articles.length - before
  }

  const moveSelected = (ids: string[], folderId: string | null): void => {
    lib.value = ops.moveFeeds(lib.value, ids, folderId)
  }
  const deleteSelected = (ids: string[]): void => {
    lib.value = ops.deleteFeeds(lib.value, ids)
  }

  return {
    lib,
    view,
    accountSummary,
    removeAccount,
    ready,
    init,
    flush,
    feedsById,
    folders,
    unfiledFeeds,
    stateFor,
    unreadCount,
    feedsIn,
    setRead,
    toggleFavourite,
    markAllRead,
    addFolder,
    renameFolder,
    deleteFolder,
    addFeed,
    updateFeed,
    subscribe,
    importPlan,
    recordCheck,
    moveSelected,
    deleteSelected
  }
})
