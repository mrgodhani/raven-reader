// Types shared by the main process, the preload bridge and the renderer.

import type { AiPrefs } from './ai/types'
import type { CodedError } from './errors'
import type { UiLocale } from './i18n/pseudo'
import type { BRIDGE } from './bridge/capabilities'
import type { ApiOfAll } from './bridge/expose'
import type { UpdatePrefs } from './update'
import type { Rule, RulePreview, RuleRow } from './rules'

export type ThemeMode = 'system' | 'light' | 'dark'

export interface ListDisplay {
  showSummary: boolean
  showThumbnail: boolean
  showFeed: boolean
  showReadingTime: boolean
}

/** Reading column: a capped measure, or the full width of the pane. */
export type ReaderWidth = 'fixed' | 'fluid'

export interface ReaderPrefs {
  /** Article body size in px. */
  fontSize: number
  /** Fixed caps the column at a comfortable measure; fluid fills the pane. */
  width: ReaderWidth
}

export interface RefreshPrefs {
  mode: 'interval' | 'cron' | 'manual'
  intervalMinutes: number
  cron: string
  /** Keep Raven running (menu bar or tray) after the window closes, so scheduled refresh continues. */
  keepRunning: boolean
}

/** Where a refresh run stands, as the main process reports it to every window. */
export interface RefreshStatus {
  phase: 'idle' | 'running'
  done: number
  total: number
  failed: number
  /** End of the last finished run, ISO 8601; null before the first one. */
  lastRunAt: string | null
}

export type ProxyMode = 'none' | 'system' | 'manual'
export type ProxyProtocol = 'http' | 'https' | 'socks5'

export interface ProxyPrefs {
  mode: ProxyMode
  protocol: ProxyProtocol
  host: string
  port: number | null
  username: string
  /** The password itself lives in the encrypted secret store, never here. */
  hasPassword: boolean
  bypass: string
}

export type SyncService = 'miniflux' | 'freshrss' | 'feedbin'

export interface SyncAccount {
  id: string
  service: SyncService
  /** The reader's own name for the account; the service name is shown when it's empty. */
  name?: string
  serverUrl: string
  username: string
  /** The token or password lives in the encrypted secret store, never here. */
  hasSecret: boolean
  addedAt: string
}

export interface PaneLayout {
  /** Percentages of the window width, as the splitter reports them. */
  sidebar: number
  list: number
}

export interface Settings {
  version: 1
  theme: ThemeMode
  /** The interface language: 'system' follows the OS's preferred languages. */
  language: 'system' | UiLocale
  list: ListDisplay
  reader: ReaderPrefs
  refresh: RefreshPrefs
  ai: AiPrefs
  proxy: ProxyPrefs
  /** Application updates from GitHub Releases (spec/SPEC-auto-update.md). */
  updates: UpdatePrefs
  accounts: SyncAccount[]
  /** The account open in the reader: 'local' or a sync account's id. */
  account: string
  layout: PaneLayout
  unreadOnly: boolean
}

export type MediaKind = 'article' | 'podcast' | 'video'

export interface Folder {
  id: string
  name: string
  /** The sync account this folder belongs to; absent means Local. */
  accountId?: string
}

export interface Feed {
  id: string
  title: string
  url: string
  siteUrl: string
  folderId: string | null
  color: string
  kind: MediaKind
  status: 'ok' | 'error' | 'paused'
  iconUrl?: string
  lastError?: string
  /** Set when the reader added the feed; sample-library feeds have none. */
  addedAt?: string
  /** The sync account this feed belongs to; absent means Local. */
  accountId?: string
  /** Waiting to be unsubscribed on its service. Its articles are kept, and shown nowhere. */
  hidden?: true
  /** When the feed was last checked, successfully or not (ISO 8601). Written only by a check. */
  lastCheckedAt?: string
}

export type ArticleMedia =
  | { kind: 'audio'; src: string; type: string; durationSec: number }
  | { kind: 'video'; provider: 'youtube'; videoId: string; durationSec: number }
  | { kind: 'video'; provider: 'file'; src: string; type: string; durationSec: number }
  /** `videoId` is 1–15 digits; `hash` (unlisted videos) is 6–32 lowercase hex. See `vimeoFrom`. */
  | { kind: 'video'; provider: 'vimeo'; videoId: string; hash?: string; durationSec: number }
// durationSec is 0 when the feed doesn't say how long the media runs.

/** A video played in a provider's embedded player, built by Raven from a validated id. */
export type EmbeddedVideo = Extract<ArticleMedia, { provider: 'youtube' | 'vimeo' }>

export interface Article {
  id: string
  feedId: string
  title: string
  url: string
  publishedAt: string
  summary: string
  contentHtml: string
  author?: string
  fullContentHtml?: string
  thumbnail?: string
  thumbnailCredit?: string
  media?: ArticleMedia
}

export interface ArticleState {
  read: boolean
  favourite: boolean
}

/**
 * A whole library as one document: the sample library, the in-memory backend's saved copy
 * (`dev:web`, tests) and what the contract tests seed. The reader itself only holds
 * `LibraryMeta`; Electron stores articles in SQLite.
 */
export interface LibraryState {
  version: 1
  /** False until the first launch has loaded the sample library. */
  seeded?: boolean
  folders: Folder[]
  feeds: Feed[]
  articles: Article[]
  states: Record<string, ArticleState>
  rules?: Rule[]
}

/** One item read from a feed document. Its HTML stays untrusted: it is sanitised at render time. */
export interface ParsedItem {
  guid: string
  title: string
  url: string
  publishedAt: string
  summary: string
  contentHtml: string
  author?: string
  thumbnail?: string
  media?: ArticleMedia
}

/** A feed due for a refresh check, with what the server said about it last time. */
export interface RefreshableFeed {
  id: string
  url: string
  etag?: string
  lastModified?: string
}

/** The outcome of checking one feed, as the library records it. */
export type FeedCheckResult =
  | {
      feedId: string
      ok: true
      url: string
      feed: { siteUrl: string; kind: MediaKind; items: ParsedItem[] }
      /** The validators the server sent, kept for the next conditional request. */
      etag?: string
      lastModified?: string
    }
  | {
      /** The server answered 304: nothing changed, so there are no new articles. */
      feedId: string
      ok: true
      notModified: true
      url: string
      etag?: string
      lastModified?: string
    }
  | { feedId: string; ok: false; url: string; error: CodedError }

/** What the article list needs for one row: no bodies, with the flags and reading time. */
export interface ArticleSummary extends Omit<Article, 'contentHtml' | 'fullContentHtml'> {
  read: boolean
  favourite: boolean
  readingMinutes: number
}

/** Where the next page starts: just after this article in newest-first order. */
export interface Cursor {
  publishedAt: string
  id: string
}

/** Which articles a list shows. `today` is the local day as UTC instants, sent by the renderer. */
export interface ArticleFilter {
  /** 'local' or a sync account's id: only that account's feeds count. */
  account: string
  source: SourceView
  unreadOnly: boolean
  query?: string
  /** The open article stays in an unread-only list even once it is read. */
  keepId?: string | null
  today?: { from: string; to: string }
}

export interface ArticleQuery extends ArticleFilter {
  cursor?: Cursor | null
  /** 1–200. */
  limit: number
}

export interface ArticlePage {
  items: ArticleSummary[]
  /** Null when this was the last page. */
  next: Cursor | null
}

export interface CountsQuery {
  account: string
  today: { from: string; to: string }
}

/** Unread counts for the sidebar. */
export interface Counts {
  all: number
  today: number
  favourites: number
  byFeed: Record<string, number>
}

/** Folders and feeds of every account. Small enough to hold whole. */
export interface LibraryMeta {
  folders: Folder[]
  feeds: Feed[]
}

/** The difference between two LibraryMeta values, applied in one transaction. */
export interface MetaChange {
  upsertFolders: Folder[]
  deleteFolderIds: string[]
  upsertFeeds: Feed[]
  deleteFeedIds: string[]
}

/** What the renderer asks of the library. SQLite in Electron, memory in `dev:web` and tests. */
export interface LibraryBackend {
  loadMeta(): Promise<LibraryMeta>
  /**
   * Applies the reader's edit. A feed already stored keeps what a check found (`CHECK_OWNED` in
   * `feedOwnership.ts`), whatever older copy of it the edit carries.
   */
  applyMetaChange(change: MetaChange): Promise<void>
  counts(query: CountsQuery): Promise<Counts>
  page(query: ArticleQuery): Promise<ArticlePage>
  /** The full article, with its body, for the reading pane. */
  get(id: string): Promise<Article | null>
  setRead(ids: string[], read: boolean): Promise<void>
  /** Returns the new favourite value. */
  toggleFavourite(id: string): Promise<boolean>
  /** Saves the full article text fetched from the page; the feed's own text is never touched. */
  setFullContent(id: string, html: string): Promise<void>
  /** Marks every unread article the filter matches; returns the ids it changed, for Undo. */
  markAllRead(filter: ArticleFilter): Promise<string[]>
  /** Adds new articles from fetched items; returns how many were added. */
  importItems(feedId: string, items: ParsedItem[], now?: string): Promise<number>
  /** Records a feed check; returns the updated feed (null if it's gone) and articles added. */
  applyFeedCheck(
    check: FeedCheckResult,
    now?: string
  ): Promise<{ feed: Feed | null; added: number }>
  /** The Local feeds a refresh should check (not paused), with the validators of their last good check. */
  refreshableFeeds(): Promise<RefreshableFeed[]>
  /** When the last refresh run ended (ISO 8601), or null if none has. */
  lastRefreshAt(): Promise<string | null>
  setLastRefreshAt(iso: string): Promise<void>
  /** Forgets a sync account's folders, feeds and articles. Local is never removed. */
  removeAccountData(accountId: string): Promise<void>
  /** Every rule, oldest first, with how many articles each hides now. */
  rules(): Promise<RuleRow[]>
  /**
   * Adds the rule or replaces the one with its id, then judges stored articles again: a Hide rule
   * applies to them at once, the other actions only to articles that arrive later. Feeds that have
   * gone are left out of it.
   */
  saveRule(rule: Rule): Promise<void>
  /** Deletes a rule; what only it hid comes back as it was. */
  deleteRule(id: string): Promise<void>
  /** What a rule, saved or not, matches among articles published since `since`. Changes nothing. */
  previewRule(rule: Rule, since: string): Promise<RulePreview>
}

/**
 * Why the library couldn't be opened normally. Except for `corrupt`, nothing is saved this session.
 * - corrupt: the file was damaged; it was kept at `keptAs` and a new, empty library started
 *   (`unsaved` when even that couldn't be saved).
 * - locked: another process holds the file.
 * - unavailable: the folder or file can't be used.
 * - wrong-profile: the file belongs to the other (real or sample) profile.
 */
export type LibraryProblem =
  | { kind: 'corrupt'; keptAs: string; unsaved?: true }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  | { kind: 'wrong-profile' }

export type SourceView =
  | { kind: 'all' }
  | { kind: 'today' }
  | { kind: 'favourites' }
  | { kind: 'folder'; id: string }
  | { kind: 'feed'; id: string }
  /** What one rule hides, wherever it is in the account. The only list that shows hidden articles. */
  | { kind: 'hidden'; ruleId: string }

/** Per-request options the renderer may pass to the main-process fetcher. */
export interface FetchOptions {
  /** Milliseconds before giving up; clamped to 1–20 s by the main process. */
  timeoutMs?: number
  /** Allow local-network hosts. Only set when the reader typed such an address. */
  allowPrivate?: boolean
  /**
   * What the response is expected to be. `feed` (default) asks for feed XML or JSON;
   * `page` asks for an HTML article page, so the fetcher sends an HTML-first Accept header.
   */
  expect?: 'feed' | 'page'
  /** Sent as `If-None-Match`: the `ETag` from this feed's last good check. */
  ifNoneMatch?: string
  /** Sent as `If-Modified-Since`: the `Last-Modified` from this feed's last good check. */
  ifModifiedSince?: string
}

/** What the main process hands back for one GET request. */
export interface FetchResult {
  ok: boolean
  status: number
  /** Final address after redirects. */
  url: string
  contentType: string
  body: string
  truncated?: boolean
  /** The server answered 304 to a conditional request; `body` is empty. */
  notModified?: boolean
  etag?: string
  lastModified?: string
  /**
   * Why nothing usable came back. An HTTP error status leaves it out (`status` says it), except
   * for a page behind a human check, which carries both.
   */
  error?: CodedError
}

export type OpenFileResult =
  | { ok: true; name: string; text: string }
  | { ok: false; error: 'canceled' | 'too-large' | 'unreadable' }

export type SaveFileResult =
  { ok: true; path: string } | { ok: false; error: 'canceled' | 'unwritable' }

export type SecretResult = { ok: true } | { ok: false; error: 'unavailable' | 'invalid-name' }

/**
 * What the preload exposes. The capabilities declared in `bridge/capabilities.ts` derive from
 * their declarations; the platform and the library are still written out here.
 */
export type RavenApi = ApiOfAll<typeof BRIDGE> & {
  platform: 'darwin' | 'linux' | 'win32' | 'web' | (string & {})
  /** The SQLite library in the main process, behind the same contract as the in-memory one. */
  library: LibraryBackend
  /** Why the library opened empty or fresh, or null when it opened normally. */
  libraryProblem(): Promise<LibraryProblem | null>
}

/** What the hidden refresh-worker window's preload exposes to its page: nothing else. */
export interface RefreshWorkerApi {
  /** Registers the one handler that answers parse requests from the main process. */
  onParse(handler: (id: number, text: string, url: string) => void): void
  reply(id: number, result: { siteUrl: string; kind: MediaKind; items: ParsedItem[] } | null): void
  fail(id: number, message: string): void
  /** Tells the main process the page is listening. */
  ready(): void
}
