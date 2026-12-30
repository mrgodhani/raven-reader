import { defineStore } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import type {
  Article,
  ArticlePage,
  ArticleQuery,
  ArticleState,
  Counts,
  Feed,
  FeedCheckResult,
  LibraryBackend,
  LibraryMeta,
  SourceView
} from '@shared/types'
import { mergeFeed } from '@shared/feedOwnership'
import type { Rule, RulePreview } from '@shared/rules'
import type { ManageReply } from '@shared/sync/manage'
import { useI18n } from '@/composables/useI18n'
import { defaultLibraryBackend } from '@/lib/backend'
import * as ops from '@/lib/library'
import { diffMeta, isEmptyChange } from '@/lib/metaDiff'
import { LOCAL_ACCOUNT, accountOf, withoutAccount, scopeLibrary } from '@/lib/accounts'
import { localDayRange } from '@/lib/time'
import type { DiscoveredFeed } from '@/lib/discovery'
import { applyLocally, type LocalChange } from '@/lib/manage'
import { applyImport, type ImportPlan } from '@/lib/opml'
import { reportSaveError } from './saveNotice'
import { useSettingsStore } from './settings'

const noCounts = (): Counts => ({ all: 0, today: 0, favourites: 0, byFeed: {} })

type Backend = LibraryBackend & { flush?: () => Promise<void> }

/**
 * Folders and feeds, unread counts and reading state. Articles themselves aren't held here:
 * lists read them page by page (see articleList) and the reader fetches one by id.
 *
 * `lib` carries only folders and feeds; its `articles` and `states` stay empty.
 */
export const useLibraryStore = defineStore('library', () => {
  const settings = useSettingsStore()
  const { format } = useI18n()
  const lib = ref<LibraryMeta>({ folders: [], feeds: [] })
  const counts = ref<Counts>(noCounts())
  const accountUnread = ref<Record<string, number>>({})
  const ready = ref(false)
  /** Goes up whenever articles were added or removed, so open lists know to reload. */
  const articlesVersion = ref(0)
  /** Read and favourite flags of every article seen so far, updated the moment the reader acts. */
  const flags = reactive(new Map<string, ArticleState>())

  let backend: Backend | null = null
  let queue: Promise<unknown> = Promise.resolve()
  let pendingWrites = 0
  let countsJob: Promise<void> | null = null
  /** Reloads of an account that haven't started, for later calls to join. */
  const reloads = new Map<string, Promise<void>>()
  /** Start of the day the counts were last read for, to notice when midnight has passed. */
  let dayFrom = ''
  let stopWatch: (() => void) | null = null

  /** Runs a backend call after every earlier one, so reads see the writes made before them. */
  function enqueue<T>(
    job: (b: Backend) => Promise<T>,
    isCountsJob = false
  ): Promise<T | undefined> {
    const b = backend
    if (!b) return Promise.resolve(undefined)
    // A counts job or reload already waiting would run before this write and miss it: ask for a
    // new one.
    if (!isCountsJob) {
      countsJob = null
      reloads.clear()
    }
    pendingWrites++
    const result = queue
      .then(() => job(b))
      .catch((error: unknown) => {
        reportSaveError(error instanceof Error ? error : new Error(String(error)))
        return undefined
      })
      .finally(() => {
        pendingWrites--
      })
    queue = result
    return result
  }

  /** Re-reads the unread counts for the open account and for each account in the switcher. */
  function refreshCounts(): Promise<void> {
    if (!backend) return Promise.resolve()
    if (countsJob) return countsJob
    const job: Promise<void> = enqueue(async (b) => {
      if (countsJob === job) countsJob = null
      const today = localDayRange(new Date())
      dayFrom = today.from
      const open = settings.state.account
      const ids = [...new Set([LOCAL_ACCOUNT, open, ...settings.state.accounts.map((a) => a.id)])]
      const results = await Promise.all(ids.map((account) => b.counts({ account, today })))
      accountUnread.value = Object.fromEntries(ids.map((id, i) => [id, results[i].all]))
      counts.value = results[ids.indexOf(open)]
    }, true).then(() => undefined)
    countsJob = job
    return job
  }

  /** Resolves once every change made so far has been saved and the counts are up to date. */
  async function settled(): Promise<void> {
    await refreshCounts()
    await queue
  }

  async function init(backendToUse?: Backend): Promise<void> {
    backend = backendToUse ?? (await defaultLibraryBackend())
    const meta = await backend.loadMeta()
    lib.value = { folders: meta.folders, feeds: meta.feeds }
    await refreshCounts()
    ready.value = true
    stopWatch?.()
    stopWatch = watch(
      () => [settings.state.account, settings.state.accounts.map((a) => a.id).join()],
      () => void refreshCounts()
    )
  }

  const flush = async (): Promise<void> => {
    await queue
    await backend?.flush?.()
  }

  /** The open account's slice of the library: what the sidebar, list and counts show. */
  const view = computed(() => scopeLibrary(lib.value, settings.state.account))

  const feedsById = computed(() => ops.feedMap(lib.value))
  const folders = computed(() =>
    [...view.value.folders].sort((a, b) => format.value.collator.compare(a.name, b.name))
  )
  const unfiledFeeds = computed(() => view.value.feeds.filter((f) => f.folderId === null))
  // Grouped and sorted once per change to the feeds or the language, not once per call: the
  // sidebar asks for each folder's feeds on every render.
  const feedsByFolder = computed(() => {
    const groups = new Map<string | null, Feed[]>()
    for (const feed of view.value.feeds) {
      const group = groups.get(feed.folderId)
      if (group) group.push(feed)
      else groups.set(feed.folderId, [feed])
    }
    const { collator } = format.value
    for (const group of groups.values()) group.sort((a, b) => collator.compare(a.title, b.title))
    return groups
  })
  const noFeeds: Feed[] = []
  const feedsIn = (folderId: string | null): Feed[] => feedsByFolder.value.get(folderId) ?? noFeeds

  const stateFor = (id: string): ArticleState => flags.get(id) ?? { read: false, favourite: false }

  /** Remembers the flags of articles a list just loaded, unless a change is still being saved. */
  function noteFlags(rows: { id: string; read: boolean; favourite: boolean }[]): void {
    for (const row of rows) {
      if (!flags.has(row.id) || pendingWrites === 0) {
        flags.set(row.id, { read: row.read, favourite: row.favourite })
      }
    }
  }

  function unreadCount(source: SourceView): number {
    switch (source.kind) {
      case 'all':
        return counts.value.all
      case 'today':
        return counts.value.today
      case 'favourites':
        return counts.value.favourites
      case 'feed':
        return counts.value.byFeed[source.id] ?? 0
      case 'folder':
        return feedsIn(source.id).reduce((sum, f) => sum + (counts.value.byFeed[f.id] ?? 0), 0)
      case 'hidden':
        return 0 // hidden articles count as unread nowhere
    }
  }

  /** Counts for one account, open or not, for the switcher and Settings › Accounts. */
  function accountSummary(accountId: string): { feeds: number; folders: number; unread: number } {
    const scoped = scopeLibrary(lib.value, accountId)
    return {
      feeds: scoped.feeds.length,
      folders: scoped.folders.length,
      unread: accountUnread.value[accountId] ?? 0
    }
  }

  function removeAccount(accountId: string): void {
    if (accountId === LOCAL_ACCOUNT) return
    lib.value = withoutAccount(lib.value, accountId)
    void enqueue((b) => b.removeAccountData(accountId)).then(articlesChanged)
  }

  /** Called once the backend has applied a change to articles, so a reload sees it. */
  function articlesChanged(): void {
    articlesVersion.value++
    void refreshCounts()
  }

  /** Call when the window comes back: after midnight, Today and its count move to the new day. */
  async function checkDay(): Promise<void> {
    if (!backend || localDayRange(new Date()).from === dayFrom) return
    articlesVersion.value++
    await refreshCounts()
  }

  function setReadMany(ids: string[], read: boolean): void {
    for (const id of ids) flags.set(id, { ...stateFor(id), read })
    void enqueue((b) => b.setRead(ids, read))
    void refreshCounts()
  }

  function setRead(id: string, read: boolean): void {
    if (flags.has(id) && stateFor(id).read === read) return
    setReadMany([id], read)
  }

  function toggleFavourite(id: string): void {
    const favourite = !stateFor(id).favourite
    flags.set(id, { ...stateFor(id), favourite })
    void enqueue((b) => b.toggleFavourite(id)).then((actual) => {
      if (actual !== undefined && actual !== favourite) {
        flags.set(id, { ...stateFor(id), favourite: actual })
      }
    })
    void refreshCounts()
  }

  /** Marks a view read and resolves to an undo function that restores exactly those articles. */
  async function markAllRead(source: SourceView): Promise<() => void> {
    const ids =
      (await enqueue((b) =>
        b.markAllRead({
          account: settings.state.account,
          source,
          unreadOnly: true,
          today: localDayRange(new Date())
        })
      )) ?? []
    for (const id of ids) flags.set(id, { ...stateFor(id), read: true })
    void refreshCounts()
    return () => setReadMany(ids, false)
  }

  /** One page of the article list for the open account. */
  async function page(query: ArticleQuery): Promise<ArticlePage> {
    return (await backend?.page(query)) ?? { items: [], next: null }
  }

  /** Not queued behind writes and not reported as one: the editor says when it fails. */
  async function previewRule(rule: Rule, since: string): Promise<RulePreview> {
    return (await backend?.previewRule(rule, since)) ?? { matched: 0, total: 0, samples: [] }
  }

  async function getArticle(id: string): Promise<Article | null> {
    return (await backend?.get(id)) ?? null
  }

  /**
   * Saves an article's full text. Resolves true once saved; false when it couldn't be, in which
   * case the save notice has already been shown.
   */
  async function setFullContent(id: string, html: string): Promise<boolean> {
    return (await enqueue((b) => b.setFullContent(id, html).then(() => true))) ?? false
  }

  /** The newest article id in a source, for opening straight to it. */
  async function newestIn(source: SourceView): Promise<string | null> {
    const page = await backend?.page({
      account: settings.state.account,
      source,
      unreadOnly: false,
      today: localDayRange(new Date()),
      limit: 1
    })
    return page?.items[0]?.id ?? null
  }

  /** Shows a folder or feed change at once and sends the backend the difference. */
  function commitMeta(next: LibraryMeta): void {
    const change = diffMeta(lib.value, next)
    lib.value = next
    if (isEmptyChange(change)) return
    const written = enqueue((b) => b.applyMetaChange(change))
    // Deleted feeds take their articles with them. Lists reload once that has happened: reading
    // sooner would still return them.
    if (change.deleteFeedIds.length) void written.then(articlesChanged)
  }

  function apply<E extends string>(result: ops.LibraryResult<E>): ops.LibraryResult<E> {
    if (result.ok) commitMeta(result.state)
    return result
  }

  /** Changes Local's feeds and folders: all of it, or none. */
  function manage(changes: readonly LocalChange[]): ManageReply {
    const { state, reply } = applyLocally(lib.value, changes)
    if (reply.kind === 'made') commitMeta(state)
    return reply
  }

  type NameResult = ops.LibraryResult<'empty' | 'duplicate'>
  const addFolder = (name: string): NameResult => apply(ops.addFolder(lib.value, name))
  const renameFolder = (id: string, name: string): NameResult =>
    apply(ops.renameFolder(lib.value, id, name))
  const deleteFolder = (id: string): void => commitMeta(ops.deleteFolder(lib.value, id))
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
  async function subscribe(
    feeds: DiscoveredFeed[],
    folderId: string | null
  ): Promise<{ feedIds: string[]; articles: number }> {
    const feedIds: string[] = []
    const imports: { feedId: string; items: DiscoveredFeed['feed']['items'] }[] = []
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
      next = result.state
      feedIds.push(result.id)
      imports.push({ feedId: result.id, items: found.feed.items })
    }
    commitMeta(next)
    let articles = 0
    for (const { feedId, items } of imports) {
      articles += (await enqueue((b) => b.importItems(feedId, items))) ?? 0
    }
    if (articles) articlesVersion.value++
    await refreshCounts()
    return { feedIds, articles }
  }

  /** Adds the chosen feeds from an OPML plan; returns what was added so it can be checked. */
  function importPlan(plan: ImportPlan, chosen: Set<string>): { feedId: string; url: string }[] {
    const { state, added } = applyImport(lib.value, plan, chosen)
    commitMeta(state)
    return added
  }

  /**
   * Shows what checks found. A feed the reader edited or deleted since keeps their change: the
   * library stores the two sides the same way (`mergeFeed`), so nothing is written back.
   */
  function takeFindings(checkedFeeds: Feed[]): void {
    const byId = new Map(checkedFeeds.map((f) => [f.id, f]))
    lib.value = {
      ...lib.value,
      feeds: lib.value.feeds.map((edited) => {
        const checked = byId.get(edited.id)
        return checked ? mergeFeed({ edited, checked }) : edited
      })
    }
  }

  /** Records a feed check: the feed's new state and any new articles. Returns how many were added. */
  async function recordCheck(check: FeedCheckResult): Promise<number> {
    const result = await enqueue((b) => b.applyFeedCheck(check))
    if (!result) return 0
    const { feed, added } = result
    if (feed) takeFindings([feed])
    if (added) {
      articlesVersion.value++
      void refreshCounts()
    }
    return added
  }

  /**
   * A refresh ran in the main process, which wrote new articles and each feed's new status. Reads them
   * in after every write made so far.
   */
  async function reloadAfterRefresh(): Promise<void> {
    const fresh = await enqueue((b) => b.loadMeta())
    if (!fresh) return
    takeFindings(fresh.feeds)
    articlesVersion.value++
    await refreshCounts()
  }

  /**
   * Takes one sync account's folders and feeds as the library now holds them, after a sync. Unlike
   * a refresh, feeds come and go here, so that account's slice is replaced whole. The reader's flags
   * for its articles are dropped so lists read the synced state, unless a change is still being
   * saved. Assigns `lib` directly, so no change is sent back to the backend.
   */
  function reloadAccount(accountId: string): Promise<void> {
    if (accountId === LOCAL_ACCOUNT) return Promise.resolve()
    const waiting = reloads.get(accountId)
    if (waiting) return waiting
    const fresh = enqueue((b) => {
      reloads.delete(accountId)
      return b.loadMeta()
    })
    const reload = takeAccount(accountId, fresh)
    if (backend) reloads.set(accountId, reload)
    return reload
  }

  async function takeAccount(
    accountId: string,
    loaded: Promise<LibraryMeta | undefined>
  ): Promise<void> {
    const fresh = await loaded
    if (!fresh) return
    const mine = (item: { accountId?: string }): boolean => accountOf(item) === accountId
    lib.value = {
      ...lib.value,
      folders: [...lib.value.folders.filter((f) => !mine(f)), ...fresh.folders.filter(mine)],
      feeds: [...lib.value.feeds.filter((f) => !mine(f)), ...fresh.feeds.filter(mine)]
    }
    if (pendingWrites === 0) {
      const prefix = `${accountId}:`
      for (const id of [...flags.keys()]) if (id.startsWith(prefix)) flags.delete(id)
    }
    articlesVersion.value++
    await refreshCounts()
  }

  /** Runs a call on the library after every write made so far; undefined when there is no library. */
  const run = enqueue

  const moveSelected = (ids: string[], folderId: string | null): void =>
    commitMeta(ops.moveFeeds(lib.value, ids, folderId))
  const deleteSelected = (ids: string[]): void => commitMeta(ops.deleteFeeds(lib.value, ids))

  return {
    lib,
    counts,
    view,
    accountSummary,
    removeAccount,
    checkDay,
    ready,
    articlesVersion,
    init,
    flush,
    settled,
    feedsById,
    folders,
    unfiledFeeds,
    stateFor,
    noteFlags,
    feedsIn,
    unreadCount,
    setRead,
    setReadMany,
    toggleFavourite,
    markAllRead,
    articlesChanged,
    page,
    previewRule,
    getArticle,
    setFullContent,
    newestIn,
    manage,
    addFolder,
    renameFolder,
    deleteFolder,
    addFeed,
    updateFeed,
    subscribe,
    importPlan,
    recordCheck,
    reloadAfterRefresh,
    reloadAccount,
    run,
    moveSelected,
    deleteSelected
  }
})
