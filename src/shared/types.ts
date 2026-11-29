// Types shared by the main process, the preload bridge and the renderer.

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
  list: ListDisplay
  reader: ReaderPrefs
  refresh: RefreshPrefs
  proxy: ProxyPrefs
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
}

export type ArticleMedia =
  | { kind: 'audio'; src: string; type: string; durationSec: number }
  | { kind: 'video'; provider: 'youtube'; videoId: string; durationSec: number }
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

export interface LibraryState {
  version: 1
  /** False until the first launch has loaded the sample library. */
  seeded?: boolean
  folders: Folder[]
  feeds: Feed[]
  articles: Article[]
  states: Record<string, ArticleState>
}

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
  error?: string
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
  openExternal(url: string): Promise<boolean>
  fetchText(url: string, options?: FetchOptions): Promise<FetchResult>
  share(payload: { title: string; url: string }): Promise<'shared' | 'unsupported'>
  openOpml(): Promise<OpenFileResult>
  saveOpml(text: string, suggestedName: string): Promise<SaveFileResult>
  /** Reveals the file most recently saved by saveOpml in Finder or the file manager. */
  showSavedFile(): Promise<void>
}
