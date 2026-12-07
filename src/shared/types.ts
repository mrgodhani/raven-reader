// Types shared by the main process, the preload bridge and the renderer.

import type {
  AiJob,
  AiJobEvent,
  AiModel,
  AiPrefs,
  AiProvider,
  AiResult,
  AiStatus
} from './ai/types'
import type { DigestRecord, DigestRequest } from './ai/digest'
import type { SummaryRecord } from './ai/summary'
import type { CodedError } from './errors'
import type { LocaleCode } from './i18n/locales'
import type { UiLocale } from './i18n/pseudo'
import type { AccountSyncStatus, SyncAccountRef, VerifyInput } from './sync/types'
import type { UpdatePrefs, UpdateStatus } from './update'

export type ThemeMode = 'system' | 'light' | 'dark'

export interface ListDisplay {
  showSummary: boolean
  showThumbnail: boolean
  showFeed: boolean
  showReadingTime: boolean
}

export interface ReaderPrefs {
  /** Article body size in px. */
  fontSize: number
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
  /** When the feed was last checked, successfully or not (ISO 8601). Written only by a check. */
  lastCheckedAt?: string
}

export type ArticleMedia =
  | { kind: 'audio'; src: string; type: string; durationSec: number }
  | { kind: 'video'; provider: 'youtube'; videoId: string; durationSec: number }
  | { kind: 'video'; provider: 'file'; src: string; type: string; durationSec: number }
// durationSec is 0 when the feed doesn't say how long the media runs.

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
  /** Why nothing usable came back. An HTTP error status leaves it out: `status` says it. */
  error?: CodedError
}

export type OpenFileResult =
  | { ok: true; name: string; text: string }
  | { ok: false; error: 'canceled' | 'too-large' | 'unreadable' }

export type SaveFileResult =
  { ok: true; path: string } | { ok: false; error: 'canceled' | 'unwritable' }

export type SecretResult = { ok: true } | { ok: false; error: 'unavailable' | 'invalid-name' }

/** Surface the preload script exposes on window.api. */
export interface RavenApi {
  platform: 'darwin' | 'linux' | 'win32' | 'web' | (string & {})
  store: {
    read(key: string): Promise<unknown>
    write(key: string, value: unknown): Promise<void>
  }
  secrets: {
    set(name: string, value: string): Promise<SecretResult>
    has(name: string): Promise<boolean>
    delete(name: string): Promise<void>
  }
  /** The SQLite library in the main process, behind the same contract as the in-memory one. */
  library: LibraryBackend
  /** Why the library opened empty or fresh, or null when it opened normally. */
  libraryProblem(): Promise<LibraryProblem | null>
  /** Background refresh, owned by the main process. Absent under dev:web, which has none. */
  refresh: {
    /** Refreshes the Local library now, or joins the run already going. */
    now(): Promise<void>
    status(): Promise<RefreshStatus>
    /** Calls back on every change of a run's progress; returns the way to stop listening. */
    onStatus(listener: (status: RefreshStatus) => void): () => void
    /** Tells the main process the schedule, at startup and whenever the reader changes it. */
    setPrefs(prefs: RefreshPrefs): Promise<void>
  }
  /** The proxy, applied by the main process to every request. Absent under dev:web, which has none. */
  proxy: {
    /** Tells the main process the choice, at startup and whenever the reader changes it or its password. */
    setPrefs(prefs: ProxyPrefs): Promise<void>
  }
  /** Bring-your-own-key AI. The main process holds the keys; the renderer can write one only through saveKey. */
  ai: {
    status(): Promise<AiStatus>
    /** Tells the main process the AI preferences, at startup and whenever the reader changes them. */
    setPrefs(prefs: AiPrefs): Promise<void>
    /** Checks the key with the provider, and keeps it in the keychain only if accepted. */
    saveKey(provider: AiProvider, key: string): Promise<AiResult<{ models: AiModel[] }>>
    removeKey(provider: AiProvider): Promise<void>
    listModels(provider: AiProvider): Promise<AiResult<{ models: AiModel[] }>>
    /** Sends one tiny request to the active provider and model. */
    test(): Promise<AiResult<{ ms: number }>>
    start(job: AiJob): Promise<AiResult<{ jobId: string }>>
    cancel(jobId: string): Promise<void>
    /** The saved Catch-up digest for a source, or null when there is none. */
    digestLatest(request: DigestRequest): Promise<DigestRecord | null>
    /** The saved summary of an article, or null when there is none. */
    summaryFor(articleId: string): Promise<SummaryRecord | null>
    /** Calls back on every job event; returns the way to stop listening. */
    onJob(listener: (event: AiJobEvent) => void): () => void
  }
  /**
   * Application updates, owned by the main process. Absent under dev:web, which has none. No
   * call takes an address: the release page is built in main from the version it found.
   */
  update: {
    status(): Promise<UpdateStatus>
    /** Checks now, or joins the check already running. Works with automatic checks off. */
    check(): Promise<void>
    /** Restarts into a downloaded update; ignored unless one is ready. */
    install(): Promise<void>
    /** Tells the main process the update preferences, at startup and whenever they change. */
    setPrefs(prefs: UpdatePrefs): Promise<void>
    /** Opens the release page of the version on offer, or of the running version. */
    openReleasePage(): Promise<void>
    /** Calls back on every status change; returns the way to stop listening. */
    onStatus(listener: (status: UpdateStatus) => void): () => void
  }
  /** Account sync, owned by the main process. The secret goes out through verifyAndSave once and never comes back. */
  sync: {
    /** Checks the credentials with the service and keeps the secret in the keychain only if accepted. */
    verifyAndSave(input: VerifyInput): Promise<{ ok: true } | { ok: false; error: CodedError }>
    syncNow(accountId: string): Promise<void>
    status(): Promise<AccountSyncStatus[]>
    /** Tells the main process which sync accounts exist, at startup and whenever they change. */
    setAccounts(accounts: SyncAccountRef[]): Promise<void>
    /** Calls back on every status change; returns the way to stop listening. */
    onStatus(listener: (status: AccountSyncStatus) => void): () => void
  }
  openExternal(url: string): Promise<boolean>
  fetchText(url: string, options?: FetchOptions): Promise<FetchResult>
  share(payload: { title: string; url: string }): Promise<'shared' | 'unsupported'>
  openOpml(): Promise<OpenFileResult>
  saveOpml(text: string, suggestedName: string): Promise<SaveFileResult>
  /** Reveals the file most recently saved by saveOpml in Finder or the file manager. */
  showSavedFile(): Promise<void>
  /** The OS's preferred languages as BCP 47 tags, most preferred first. */
  preferredLanguages(): Promise<readonly string[]>
  /** Tells the main process which interface language the reader resolved to. */
  setLanguage(code: LocaleCode): Promise<void>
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
