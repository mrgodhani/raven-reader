// The library kept in memory, behind the same LibraryBackend contract as the SQLite repository.
// It saves through a StorageBackend (JSON in Electron until SQLite takes over, localStorage in
// dev:web) and is what renderer tests run against.
import { feedAfterCheck, newArticles, readingMinutes } from '@shared/articles'
import { mergeFeed } from '@shared/feedOwnership'
import {
  MAX_RULES,
  PREVIEW_SAMPLES,
  compileRules,
  ruleMatcher,
  withoutFeeds,
  type Rule,
  type RulePreview,
  type RuleRow
} from '@shared/rules'
import type {
  Article,
  ArticleState,
  ArticleFilter,
  ArticlePage,
  ArticleQuery,
  ArticleSummary,
  Counts,
  CountsQuery,
  Cursor,
  Feed,
  FeedCheckResult,
  LibraryBackend,
  LibraryMeta,
  LibraryState,
  MetaChange,
  ParsedItem,
  RefreshableFeed
} from '@shared/types'
import { emptyLibrary } from '@/stores/defaults'
import { accountOf, removeAccountData } from './accounts'
import { createPersistence, type StorageBackend } from './persist'
import { matchesQuery } from './search'

export interface MemoryLibraryOptions {
  storage: StorageBackend
  /** The library a first launch starts with. */
  seed: (now: Date) => LibraryState
  key?: string
  debounceMs?: number
  onError?: (error: unknown) => void
}

export type MemoryLibrary = LibraryBackend & {
  /** Waits for pending saves, so a test or a quit doesn't lose the last change. */
  flush(): Promise<void>
}

const MAX_PAGE = 200

const stateOf = (lib: LibraryState, id: string): ArticleState =>
  lib.states[id] ?? { read: false, favourite: false }

/** Newest first; articles that share an instant are ordered by id, descending. */
function newestFirst(a: Article, b: Article): number {
  return b.publishedAt.localeCompare(a.publishedAt) || b.id.localeCompare(a.id)
}

function isAfter(a: Article, cursor: Cursor): boolean {
  return (
    a.publishedAt < cursor.publishedAt || (a.publishedAt === cursor.publishedAt && a.id < cursor.id)
  )
}

function toSummary(lib: LibraryState, a: Article): ArticleSummary {
  const { contentHtml, fullContentHtml, ...rest } = a
  const state = stateOf(lib, a.id)
  return {
    ...rest,
    read: state.read,
    favourite: state.favourite,
    readingMinutes: readingMinutes(fullContentHtml ?? contentHtml)
  }
}

/** The rules once these feeds have gone. */
const rulesWithout = (lib: LibraryState, gone: ReadonlySet<string>): Rule[] =>
  (lib.rules ?? []).map((r) => withoutFeeds(r, gone))

const oldestFirst = (a: Rule, b: Rule): number =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

/** The library with new articles in it, as the rules leave them. Hiding is judged when listing. */
function withArrivals(lib: LibraryState, feed: Feed, added: Article[]): LibraryState {
  if (added.length === 0) return lib
  const states = { ...lib.states }
  // As in SQLite: only hiding applies to a feed's first import.
  if (!feed.accountId && lib.articles.some((a) => a.feedId === feed.id)) {
    const { arrival } = compileRules(lib.rules ?? [])
    for (const a of added) {
      const wanted = arrival(a)
      if (wanted.read || wanted.favourite) states[a.id] = wanted
    }
  }
  return { ...lib, articles: [...lib.articles, ...added], states }
}

/** The open account's articles that the filter matches, newest first. */
function select(lib: LibraryState, filter: ArticleFilter, useQuery: boolean): Article[] {
  const feeds = new Map(
    lib.feeds.filter((f) => accountOf(f) === filter.account && !f.hidden).map((f) => [f.id, f])
  )
  const { source, unreadOnly, keepId, today } = filter
  const query = useQuery ? (filter.query ?? '') : ''
  const { hiddenBy } = compileRules(lib.rules ?? [])
  return lib.articles
    .filter((a) => {
      const feed = feeds.get(a.feedId)
      if (!feed) return false
      // A favourite is never hidden.
      const rule = stateOf(lib, a.id).favourite ? null : hiddenBy(a)
      if (rule !== (source.kind === 'hidden' ? source.ruleId : null)) return false
      switch (source.kind) {
        case 'all':
          break
        case 'today':
          if (!today || a.publishedAt < today.from || a.publishedAt >= today.to) return false
          break
        case 'favourites':
          if (!stateOf(lib, a.id).favourite) return false
          break
        case 'feed':
          if (a.feedId !== source.id) return false
          break
        case 'folder':
          if (feed.folderId !== source.id) return false
          break
      }
      if (unreadOnly && stateOf(lib, a.id).read && a.id !== keepId) return false
      return matchesQuery(a, feed.title, query)
    })
    .sort(newestFirst)
}

export async function createMemoryLibrary(options: MemoryLibraryOptions): Promise<MemoryLibrary> {
  const persistence = createPersistence({
    key: options.key ?? 'library',
    defaults: emptyLibrary(),
    backend: options.storage,
    debounceMs: options.debounceMs,
    onError: options.onError
  })
  const loaded = await persistence.load()
  let state: LibraryState = loaded.seeded ? loaded : { ...options.seed(new Date()), seeded: true }
  if (!loaded.seeded) persistence.save(state)
  // Not saved: a restart makes the next dev:web check a full download, which is harmless.
  const validators = new Map<string, { etag?: string; lastModified?: string }>()
  let lastRefresh: string | null = null

  const commit = (next: LibraryState): void => {
    state = next
    persistence.save(next)
  }

  const withReadState = (ids: string[], read: boolean): LibraryState => {
    const states = { ...state.states }
    const known = new Set(state.articles.map((a) => a.id))
    for (const id of ids) if (known.has(id)) states[id] = { ...stateOf(state, id), read }
    return { ...state, states }
  }

  return {
    flush: () => persistence.flush(),

    async loadMeta(): Promise<LibraryMeta> {
      return structuredClone({ folders: state.folders, feeds: state.feeds })
    },

    async applyMetaChange(change: MetaChange): Promise<void> {
      const goneFeeds = new Set(change.deleteFeedIds)
      const goneFolders = new Set(change.deleteFolderIds)
      const articles = state.articles.filter((a) => !goneFeeds.has(a.feedId))
      const keep = new Set(articles.map((a) => a.id))
      const upsert = <T extends { id: string }>(list: T[], items: T[]): T[] => {
        const byId = new Map(items.map((i) => [i.id, i]))
        const merged = list.map((i) => byId.get(i.id) ?? i)
        const have = new Set(list.map((i) => i.id))
        return [...merged, ...items.filter((i) => !have.has(i.id))]
      }
      // An edit may come from an older copy, so a stored feed keeps what a check found, and stays
      // hidden while its unsubscribe waits.
      const stored = new Map(state.feeds.map((f) => [f.id, f]))
      const feeds = upsert(
        state.feeds
          .filter((f) => !goneFeeds.has(f.id))
          .map((f) => (f.folderId && goneFolders.has(f.folderId) ? { ...f, folderId: null } : f)),
        structuredClone(change.upsertFeeds).map((edited) => {
          const checked = stored.get(edited.id)
          if (!checked) return edited
          return {
            ...mergeFeed({ edited, checked }),
            ...(checked.hidden && { hidden: checked.hidden })
          }
        })
      )
      commit({
        ...state,
        folders: upsert(
          state.folders.filter((f) => !goneFolders.has(f.id)),
          structuredClone(change.upsertFolders)
        ),
        feeds,
        articles,
        rules: rulesWithout(state, goneFeeds),
        states: Object.fromEntries(Object.entries(state.states).filter(([id]) => keep.has(id)))
      })
    },

    async counts({ account, today }: CountsQuery): Promise<Counts> {
      const unread = select(state, { account, source: { kind: 'all' }, unreadOnly: true }, false)
      const counts: Counts = { all: unread.length, today: 0, favourites: 0, byFeed: {} }
      for (const a of unread) {
        counts.byFeed[a.feedId] = (counts.byFeed[a.feedId] ?? 0) + 1
        if (a.publishedAt >= today.from && a.publishedAt < today.to) counts.today++
        if (stateOf(state, a.id).favourite) counts.favourites++
      }
      return counts
    },

    async page(query: ArticleQuery): Promise<ArticlePage> {
      const limit = Math.min(Math.max(1, Math.floor(query.limit)), MAX_PAGE)
      let rows = select(state, query, true)
      if (query.cursor) {
        const cursor = query.cursor
        rows = rows.filter((a) => isAfter(a, cursor))
      }
      const items = rows.slice(0, limit).map((a) => toSummary(state, a))
      const last = items[items.length - 1]
      return {
        items,
        next: rows.length > limit && last ? { publishedAt: last.publishedAt, id: last.id } : null
      }
    },

    async get(id: string): Promise<Article | null> {
      const found = state.articles.find((a) => a.id === id)
      const isHidden = state.feeds.some((f) => f.id === found?.feedId && f.hidden)
      return found && !isHidden ? structuredClone(found) : null
    },

    async setRead(ids: string[], read: boolean): Promise<void> {
      commit(withReadState(ids, read))
    },

    async toggleFavourite(id: string): Promise<boolean> {
      if (!state.articles.some((a) => a.id === id)) return false
      const favourite = !stateOf(state, id).favourite
      commit({ ...state, states: { ...state.states, [id]: { ...stateOf(state, id), favourite } } })
      return favourite
    },

    async setFullContent(id: string, html: string): Promise<void> {
      if (!state.articles.some((a) => a.id === id)) return
      commit({
        ...state,
        articles: state.articles.map((a) => (a.id === id ? { ...a, fullContentHtml: html } : a))
      })
    },

    async markAllRead(filter: ArticleFilter): Promise<string[]> {
      // Like the unread count, "all" means everything the view holds: search and the open
      // article's exemption don't narrow it.
      const ids = select(
        state,
        { ...filter, unreadOnly: true, keepId: null, query: '' },
        false
      ).map((a) => a.id)
      if (ids.length) commit(withReadState(ids, true))
      return ids
    },

    async importItems(feedId: string, items: ParsedItem[], now?: string): Promise<number> {
      const feed = state.feeds.find((f) => f.id === feedId)
      if (!feed) return 0
      const added = newArticles({
        feedId,
        siteUrl: feed.siteUrl,
        items,
        existingIds: new Set(state.articles.map((a) => a.id)),
        now: now ? new Date(now) : new Date()
      })
      if (added.length) commit(withArrivals(state, feed, added))
      return added.length
    },

    async applyFeedCheck(
      check: FeedCheckResult,
      now?: string
    ): Promise<{ feed: Feed | null; added: number }> {
      const current = state.feeds.find((f) => f.id === check.feedId)
      if (!current) return { feed: null, added: 0 }
      const updated = feedAfterCheck(current, check, now ? new Date(now) : new Date())
      const feeds = state.feeds.map((f) => (f.id === check.feedId ? updated : f))
      const added =
        check.ok && !('notModified' in check)
          ? newArticles({
              feedId: check.feedId,
              siteUrl: updated.siteUrl,
              items: check.feed.items,
              existingIds: new Set(state.articles.map((a) => a.id)),
              now: now ? new Date(now) : new Date()
            })
          : []
      // A failed check or a 304 keeps what was learned last time; a good one replaces it.
      if (check.ok && !('notModified' in check)) {
        validators.set(check.feedId, {
          ...(check.etag ? { etag: check.etag } : {}),
          ...(check.lastModified ? { lastModified: check.lastModified } : {})
        })
      }
      commit({ ...withArrivals(state, updated, added), feeds })
      return { feed: structuredClone(updated), added: added.length }
    },

    async refreshableFeeds(): Promise<RefreshableFeed[]> {
      return state.feeds
        .filter((f) => !f.accountId && f.status !== 'paused')
        .map((f) => ({ id: f.id, url: f.url, ...validators.get(f.id) }))
    },

    async lastRefreshAt(): Promise<string | null> {
      return lastRefresh
    },

    async setLastRefreshAt(iso: string): Promise<void> {
      lastRefresh = iso
    },

    async removeAccountData(accountId: string): Promise<void> {
      const left = removeAccountData(state, accountId)
      const kept = new Set(left.feeds.map((f) => f.id))
      const gone = new Set(state.feeds.map((f) => f.id).filter((id) => !kept.has(id)))
      commit({ ...left, rules: rulesWithout(left, gone) })
    },

    async rules(): Promise<RuleRow[]> {
      const { hiddenBy } = compileRules(state.rules ?? [])
      const shown = new Set(state.feeds.filter((f) => !f.hidden).map((f) => f.id))
      const hidden = new Map<string, number>()
      for (const a of state.articles) {
        const by = shown.has(a.feedId) && !stateOf(state, a.id).favourite ? hiddenBy(a) : null
        if (by) hidden.set(by, (hidden.get(by) ?? 0) + 1)
      }
      return [...(state.rules ?? [])]
        .sort(oldestFirst)
        .map((rule) => ({ rule: structuredClone(rule), hidden: hidden.get(rule.id) ?? 0 }))
    },

    async saveRule(rule: Rule): Promise<void> {
      const rules = state.rules ?? []
      const before = rules.find((r) => r.id === rule.id)
      if (!before && rules.length >= MAX_RULES) throw new Error('Too many rules')
      const there = new Set(state.feeds.map((f) => f.id))
      const gone = new Set((rule.feedIds ?? []).filter((id) => !there.has(id)))
      const after = {
        ...withoutFeeds(structuredClone(rule), gone),
        createdAt: before?.createdAt ?? rule.createdAt
      }
      commit({ ...state, rules: [...rules.filter((r) => r.id !== rule.id), after] })
    },

    async deleteRule(id: string): Promise<void> {
      commit({ ...state, rules: (state.rules ?? []).filter((r) => r.id !== id) })
    },

    async previewRule(rule: Rule, since: string): Promise<RulePreview> {
      const matches = ruleMatcher(rule)
      const from = new Date(since).toISOString()
      const feeds = new Set(
        state.feeds
          .filter((f) => !f.hidden && (rule.feedIds?.includes(f.id) ?? true))
          .map((f) => f.id)
      )
      const recent = state.articles.filter((a) => feeds.has(a.feedId) && a.publishedAt >= from)
      const matched = recent.filter(matches).sort(newestFirst)
      return {
        matched: matched.length,
        total: recent.length,
        samples: matched
          .slice(0, PREVIEW_SAMPLES)
          .map(({ id, feedId, title }) => ({ id, feedId, title }))
      }
    }
  }
}
