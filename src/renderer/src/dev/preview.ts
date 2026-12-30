// Development-only: lets screenshots and design reviews open the app in a given state, e.g.
// /?theme=dark&select=margins-quiet-return&bionic=1 or /?view=settings&section=appearance.
// Add &fetchdelay=<ms> (read in lib/backend.ts) to slow fetches and catch an import mid-run,
// &accounts=demo to add two sample sync accounts, &account=<id> to open one, and
// &menu=accounts to open the account switcher, and &lang=<code> to open in one of the 15
// languages or a pseudo-locale for this session only (nothing is saved), e.g.
// /?lang=ar-XB&theme=dark (en-XA is the long accented English).
// With &select=<articleId>, &full=loading opens the article with its full-article fetch under way,
// &full=shown shows a fixture of full text for this session, &full=same the note that the page has
// no more text than the feed, and &full=error opens a failed fetch
// with the error named by &fullerror=<code> (any error code except http; default no-article).
// Nothing is fetched or saved for these.
// &refresh=running shows the sidebar footer mid-refresh (12 of 40 feeds), &refresh=updated shows it
// five minutes after a clean run, and &refresh=failed shows it with two feeds that couldn't be checked.
// &ai=off|nokey|saved|testerror|keychain opens Settings > AI in one state, on a fake in-memory bridge
// (no key is stored and nothing is sent): AI off, on with no key, a key saved with models listed,
// a failed connection test, and an unusable system keychain. Add &view=settings&section=ai.
// &ai=ollama|ollama-new|ollama-down|ollama-empty|ollama-cloudonly does the same for Ollama on this
// computer: connected, not connected yet, not running, with no models, and with only cloud models.
// &catchup=loading|streaming|done|stopped|error|truncated|uncited|stale|nothing opens the Catch-up
// briefing for the open source in that state, on a fake in-memory bridge (nothing is stored or sent).
// &source=all|today|favourites|folder:<id>|feed:<id> picks the source first (unknown values are
// ignored), &catchuperror=<code> picks the error for catchup=error (any ai-* code, check-failed or
// save-failed; default ai-overloaded), and &catchupback=1 then opens the first cited article as a
// chip would, so it shows Back to catch-up. The table is the source's newest unread articles.
// &summary=fetching|loading|streaming|done|stopped|short|error|truncated|trimmed|hidden (with
// &select=<articleId>, which is required) opens that article with its AI summary in that state, on a
// fake in-memory bridge (nothing is stored, sent or fetched), and makes AI ready so the toolbar's
// Summarise button shows. &summaryerror=<code> picks the error for summary=error (any ai-* code,
// check-failed, save-failed, timeout or network; default ai-overloaded). Unknown values are ignored.
// &sync=syncing|synced|failed|signin|unsupported opens a demo Feedbin account as the open account
// in that sync state, on a fake sync bridge (nothing is stored or sent; Sync now does nothing, and
// any credentials are accepted without being kept): syncing now, synced five minutes ago, failed
// with three changes waiting (&syncerror=<sync-* code or any other error code except http>; default
// sync-server), needing sign-in, and, for unsupported, a demo Miniflux account as the open account,
// with Miniflux treated as a service with no adapter for the session (every real service has one).
// &edits=none|waiting|sent|refused|several|nofolders|aftersync opens the demo account of
// &service=miniflux|feedbin|freshrss (default miniflux) with managing its feeds and folders switched
// on for the session, on a fake bridge and with a small library of its own: nothing waiting, changes
// waiting to be sent, sent but not confirmed, or refused, a move that asks about a feed's other
// folders, an account with no folders, and one whose feeds haven't been read yet. A change made
// there is answered in that state after &editdelay=<ms> (default 700; try 12000 for Add feed's
// second line) and isn't made. &sync= picks what the last sync did (default synced). Add
// &view=settings&section=feeds for the table, and &filter=waiting to filter it.
// &update=uptodate|never|checking|downloading|ready|available|error|disabled|store opens Settings > About
// and the sidebar's update line in that state, on a fake update bridge (nothing is checked,
// downloaded, installed or opened; Check now walks through checking to up to date). The install
// updates itself (a Mac) except for available, which is a .deb install; &updatekind=deb|snap picks
// a .deb or snap install for any state, and &updateerror=<code> the error (any error code except
// http; default network). store is a Microsoft Store install, which the Store updates (no check).
// Add &view=settings&section=about.
// &narrate=preparing|playing|paused|buffering|error|truncated|done|unsupported (with &select=<articleId>,
// which is required, and an article that has text) opens that article with the Listen dock in that
// state, on a fake in-memory bridge with Gemini as the provider (nothing is sent, fetched or played:
// the dock shows seeded numbers and its buttons do nothing), and makes AI ready so the toolbar's
// Listen button shows. &narrateerror=<code> picks the error for narrate=error (any ai-* code,
// check-failed, timeout or network; default ai-rate-limit). unsupported sets the provider to
// Anthropic, which can't speak, so the toolbar's Listen button shows disabled with no dock.
// &width=fixed|fluid sets the reader's article width, and saves it like ?theme=. &focus=1 (with
// &select=<articleId>, which it needs) opens that article in Focus, with the sidebar and list
// hidden; it does nothing with view=settings. For example
// /?select=margins-quiet-return&focus=1&width=fluid.
// &rules=none|list|hidden opens a small library of its own (nothing is saved): with no rules, with
// one of each kind, or on the articles its first rule hides. Add &view=settings&section=rules for the
// first two, and &accounts=demo for what the editor says about sync accounts.
// &platform=win32 makes the app behave as on Windows: platform() reports win32, <html> gets
// data-platform="win32", --wco-x/--wco-width/--wco-height are defined (the title-bar area the caption
// buttons leave free, as Chromium's env(titlebar-area-*) reports it) and a stand-in for the three
// caption buttons (138 x 52 px, physical top-right) is drawn. It combines with &lang=ar, &theme=dark,
// &view=settings and &catchup=, e.g. /?platform=win32&lang=ar&view=settings.
// Unknown values are ignored.
// Loaded only when import.meta.env.DEV, so it never ships in a production build.
import type { Pinia } from 'pinia'
import type { RefreshStatus, SyncAccount } from '@shared/types'
import { isLocaleCode } from '@shared/i18n/locales'
import { isPseudoCode, type UiLocale } from '@shared/i18n/pseudo'
import { setSessionLanguage } from '@/composables/useI18n'
import { bridge, setBridge } from '@/lib/bridge/port'
import { discoverFeeds } from '@/lib/discovery'
import { isReaderWidth } from '@/stores/defaults'
import type { ReaderWidth } from '@shared/types'
import type { SettingsSection } from '@/stores/ui'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useOpmlImportStore } from '@/stores/opmlImport'
import { useFullArticleStore } from '@/stores/fullArticle'
import { useRefreshStore } from '@/stores/refresh'
import { isErrorCode, type CodedError, type ErrorCode } from '@shared/errors'
import type { AiModel, AiProvider } from '@shared/ai/types'
import type { RavenApi } from '@shared/types'
import { SERVICES } from '@shared/sync/services'
import type { AccountSyncStatus } from '@shared/sync/types'
import { useAiStore } from '@/stores/ai'
import { useNarrationStore, type NarrationPreviewState } from '@/stores/narration'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { applyCatchUpPreview } from './catchUpPreview'
import { applyEditsPreview, parseEditsParam } from './managePreview'
import { applyPlatformPreview } from './platformPreview'
import { applyRulesPreview } from './rulesPreview'
import { applyUpdatePreview } from './updatePreview'

const DEMO_ACCOUNTS: SyncAccount[] = [
  {
    id: 'miniflux-demo',
    service: 'miniflux',
    name: 'Work',
    serverUrl: 'https://news.example.com',
    username: '',
    hasSecret: true,
    addedAt: '2026-11-29T09:00:00Z'
  },
  {
    id: 'miniflux-demo-2',
    service: 'miniflux',
    name: 'Miniflux 2',
    serverUrl: 'https://news.example.com',
    username: '',
    hasSecret: true,
    addedAt: '2026-11-29T09:15:00Z'
  },
  {
    id: 'feedbin-demo',
    service: 'feedbin',
    serverUrl: 'https://api.feedbin.com',
    username: 'reader@example.com',
    hasSecret: true,
    addedAt: '2026-11-29T09:30:00Z'
  }
]

// Real public feeds, one stale address (404) and one invalid entry, shaped like a Feedly export.
const DEMO_OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="1.0"><head><title>Feedly subscriptions</title></head><body>
  <outline text="News">
    <outline type="rss" text="The Verge" xmlUrl="https://www.theverge.com/rss/index.xml" htmlUrl="https://www.theverge.com/"/>
    <outline type="rss" text="Vox" xmlUrl="https://www.vox.com/rss/index.xml" htmlUrl="https://www.vox.com/"/>
  </outline>
  <outline text="Blogs">
    <outline type="rss" text="Daring Fireball" xmlUrl="https://daringfireball.net/feeds/main"/>
    <outline type="rss" text="xkcd" xmlUrl="https://xkcd.com/atom.xml"/>
    <outline type="rss" text="kottke.org" xmlUrl="https://kottke.org/feed"/>
    <outline type="rss" text="Home server" xmlUrl="http://192.168.1.20/feed"/>
    <outline type="rss" text="Vox (again)" xmlUrl="https://www.vox.com/rss/index.xml"/>
  </outline>
  <outline text="Listen &amp; Watch">
    <outline type="rss" text="Planet Money" xmlUrl="https://feeds.npr.org/510289/podcast.xml"/>
    <outline type="rss" text="Blender" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UCSMOQeBJ2RAnuFungnQOxLg"/>
    <outline type="rss" text="Old podcast"/>
  </outline>
</body></opml>`

// Two paragraphs and a TypeScript block, for previewing full text (&full=shown).
const PREVIEW_FULL_HTML = `<p>The full article keeps the whole text of the page the feed only summarised, so a reader can stay in Raven without opening a browser.</p>
<p>Code in the article keeps its language, so a block like this one can be read and copied as it was written.</p>
<pre><code class="language-ts">const greeting: string = 'hello'
console.log(greeting)</code></pre>
<p>This fixture is shown for this session only and is never saved.</p>`

export type FullPreview =
  'loading' | 'nothing-more' | { html: string } | { code: Exclude<CodedError['code'], 'http'> }

/**
 * The full-article state asked for by &full=, or null. `fullerror` names an error code; `http`
 * needs a status the preview doesn't have, so it and anything unknown fall back to no-article.
 */
export function parseFullParam(search: string): FullPreview | null {
  const params = new URLSearchParams(search)
  switch (params.get('full')) {
    case 'loading':
      return 'loading'
    case 'same':
      return 'nothing-more'
    case 'shown':
      return { html: PREVIEW_FULL_HTML }
    case 'error': {
      const code = params.get('fullerror')
      return { code: isErrorCode(code) && code !== 'http' ? code : 'no-article' }
    }
    default:
      return null
  }
}

/** The `?lang=` value when it is one of the 15 languages or a pseudo-locale, else null. */
export function parseLangParam(search: string): UiLocale | null {
  const code = new URLSearchParams(search).get('lang')
  return isLocaleCode(code) || isPseudoCode(code) ? code : null
}

/** The refresh status a `?refresh=` value asks for, or null. `failed` also needs two failing feeds. */
export function parseRefreshParam(
  search: string,
  now: Date = new Date()
): { status: RefreshStatus; failing: number } | null {
  const idle = (failed: number): RefreshStatus => ({
    phase: 'idle',
    done: 40,
    total: 40,
    failed,
    lastRunAt: new Date(now.getTime() - 5 * 60_000).toISOString()
  })
  switch (new URLSearchParams(search).get('refresh')) {
    case 'running':
      return {
        status: { phase: 'running', done: 12, total: 40, failed: 0, lastRunAt: null },
        failing: 0
      }
    case 'updated':
      return { status: idle(0), failing: 0 }
    case 'failed':
      return { status: idle(2), failing: 2 }
    default:
      return null
  }
}

const AI_STATES = [
  'off',
  'nokey',
  'saved',
  'testerror',
  'keychain',
  'ollama',
  'ollama-new',
  'ollama-down',
  'ollama-empty',
  'ollama-cloudonly'
] as const
export type AiPreview = (typeof AI_STATES)[number]

/** The AI state a `?ai=` value asks for, or null. */
export function parseAiParam(search: string): AiPreview | null {
  const value = new URLSearchParams(search).get('ai')
  return AI_STATES.find((s) => s === value) ?? null
}

export type SummaryPreview =
  | 'fetching'
  | 'loading'
  | 'streaming'
  | 'done'
  | 'stopped'
  | 'short'
  | 'error'
  | 'truncated'
  | 'trimmed'
  | 'hidden'

const SUMMARY_STATES: readonly SummaryPreview[] = [
  'fetching',
  'loading',
  'streaming',
  'done',
  'stopped',
  'short',
  'error',
  'truncated',
  'trimmed',
  'hidden'
]

/** The summary state a `?summary=` value asks for, or null. */
export function parseSummaryParam(search: string): SummaryPreview | null {
  const value = new URLSearchParams(search).get('summary')
  return SUMMARY_STATES.find((s) => s === value) ?? null
}

const isAiCode = (code: ErrorCode): boolean => /^(ai|ollama)-/.test(code)
const SUMMARY_ERRORS = ['check-failed', 'save-failed', 'timeout', 'network']

/** The error `?summaryerror=` names (an `ai-*` or `ollama-*` code or one of a few others); else `ai-overloaded`. */
export function parseSummaryErrorParam(search: string): Exclude<ErrorCode, 'http'> {
  const value = new URLSearchParams(search).get('summaryerror')
  if (!isErrorCode(value) || value === 'http') return 'ai-overloaded'
  return isAiCode(value) || SUMMARY_ERRORS.includes(value) ? value : 'ai-overloaded'
}

const DEMO_OLLAMA_MODELS: AiModel[] = ['llama3.2:3b', 'qwen3:4b', 'gemma3:latest'].map((id) => ({
  id,
  name: id
}))

const DEMO_MODELS: AiModel[] = [
  { id: 'claude-sonnet-demo', name: 'Claude Sonnet (demo)', contextTokens: 200000 },
  { id: 'claude-haiku-demo', name: 'Claude Haiku (demo)', contextTokens: 200000 },
  { id: 'claude-opus-demo', name: 'Claude Opus (demo)', contextTokens: 1000000 }
]

const DEMO_GEMINI_MODELS: AiModel[] = [
  { id: 'gemini-demo-flash', name: 'Gemini Flash (demo)', contextTokens: 1000000 }
]

export type NarratePreview = NarrationPreviewState | 'unsupported'

const NARRATE_STATES: readonly NarratePreview[] = [
  'preparing',
  'playing',
  'paused',
  'buffering',
  'error',
  'truncated',
  'done',
  'unsupported'
]

/** The reader width a `?width=` value asks for, or null. */
export function parseWidthParam(search: string): ReaderWidth | null {
  const width = new URLSearchParams(search).get('width')
  return isReaderWidth(width) ? width : null
}

/** Whether `?focus=1` asks for Focus. */
export function parseFocusParam(search: string): boolean {
  return new URLSearchParams(search).get('focus') === '1'
}

/** The narration state a `?narrate=` value asks for, or null. */
export function parseNarrateParam(search: string): NarratePreview | null {
  const value = new URLSearchParams(search).get('narrate')
  return NARRATE_STATES.find((s) => s === value) ?? null
}

/** The error `?narrateerror=` names (an `ai-*` code, check-failed, timeout or network). */
export function parseNarrateErrorParam(search: string): Exclude<ErrorCode, 'http'> {
  const value = new URLSearchParams(search).get('narrateerror')
  if (!isErrorCode(value) || value === 'http') return 'ai-rate-limit'
  return isAiCode(value) || ['check-failed', 'timeout', 'network'].includes(value)
    ? value
    : 'ai-rate-limit'
}

/**
 * A bridge that keeps everything in memory, so the AI screens can be shown without a key. The
 * provider is Anthropic unless a preview needs another (Listen needs one that can speak).
 */
export function previewAiBridge(
  state: AiPreview,
  provider: AiProvider = 'anthropic',
  models: AiModel[] = DEMO_MODELS
): RavenApi['ai'] {
  let hasKey = state === 'saved' || state === 'testerror'
  const bridge: RavenApi['ai'] = {
    status: async () => ({
      enabled: state !== 'off',
      provider,
      model: hasKey ? models[0].id : null,
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false,
        [provider]: hasKey
      },
      keychain: state === 'keychain' ? 'unavailable' : 'ok'
    }),
    setPrefs: async () => undefined,
    saveKey: async () => {
      hasKey = true
      return { ok: true, models }
    },
    removeKey: async () => {
      hasKey = false
    },
    listModels: async () => {
      if (state === 'ollama-down') return { ok: false, error: { code: 'ollama-unreachable' } }
      if (state === 'ollama-empty') return { ok: true, models: [] }
      if (state === 'ollama-cloudonly') return { ok: true, models: [], cloudOnly: true }
      return { ok: true, models }
    },
    test: async () =>
      state === 'testerror' ? { ok: false, error: { code: 'ai-quota' } } : { ok: true, ms: 1400 },
    start: async () => ({ ok: true, jobId: 'preview' }),
    cancel: async () => undefined,
    digestLatest: async () => null,
    summaryFor: async () => null,
    onJob: () => () => undefined
  }
  return bridge
}

export type SyncPreview = 'syncing' | 'synced' | 'failed' | 'signin' | 'unsupported'

/** The sync state a `?sync=` value asks for, or null. */
export function parseSyncParam(search: string): SyncPreview | null {
  const value = new URLSearchParams(search).get('sync')
  return value === 'syncing' ||
    value === 'synced' ||
    value === 'failed' ||
    value === 'signin' ||
    value === 'unsupported'
    ? value
    : null
}

/** The error `?syncerror=` names (`http` needs a status, so it and unknown values fall back). */
export function parseSyncErrorParam(search: string): CodedError {
  const code = new URLSearchParams(search).get('syncerror')
  return isErrorCode(code) && code !== 'http' ? { code } : { code: 'sync-server' }
}

/** The account a sync preview opens: Miniflux for `unsupported`, otherwise Feedbin. */
export function syncPreviewAccountId(state: SyncPreview): string {
  return state === 'unsupported' ? 'miniflux-demo' : 'feedbin-demo'
}

/** What the demo accounts report in each sync state. */
export function previewSyncStatuses(
  state: SyncPreview,
  error: CodedError = { code: 'sync-server' },
  now: Date = new Date()
): AccountSyncStatus[] {
  const ago = new Date(now.getTime() - 5 * 60_000).toISOString()
  const status = (
    accountId: string,
    phase: AccountSyncStatus['phase'],
    extra: Partial<AccountSyncStatus> = {}
  ): AccountSyncStatus => ({
    accountId,
    phase,
    lastSyncAt: ago,
    error: null,
    pending: 0,
    waitingEdits: 0,
    refusedEdits: 0,
    canManage: true,
    ...extra
  })
  switch (state) {
    case 'syncing':
      return [status('feedbin-demo', 'syncing')]
    case 'synced':
      return [status('feedbin-demo', 'synced')]
    case 'failed':
      return [status('feedbin-demo', 'failed', { error, pending: 3 })]
    case 'signin':
      return [status('feedbin-demo', 'needs-sign-in', { lastSyncAt: null })]
    case 'unsupported':
      return [
        status('feedbin-demo', 'synced'),
        status('miniflux-demo', 'unsupported', { lastSyncAt: null })
      ]
  }
}

const REAL_SERVICES = { ...SERVICES }

/**
 * Treats a service as having no adapter, for this renderer session only, so the "sync isn't
 * available yet" states can still be seen once every real service syncs. The row is replaced with
 * a copy, never edited, and `restoreAdapters` puts the real rows back.
 */
function standInWithoutAdapter(id: SyncAccount['service']): void {
  SERVICES[id] = { ...REAL_SERVICES[id], protocol: null }
}

/** Undoes `standInWithoutAdapter`, and the rules `applyEditsPreview` switched on. */
export function restoreAdapters(): void {
  Object.assign(SERVICES, REAL_SERVICES)
}

/** A sync bridge that answers one state from memory: nothing is stored, sent or synced. */
export function previewSyncBridge(statuses: AccountSyncStatus[]): RavenApi['sync'] {
  return {
    verifyAndSave: async () => ({ ok: true }),
    syncNow: async () => undefined,
    status: async () => statuses.map((s) => ({ ...s })),
    setAccounts: async () => undefined,
    edit: async () => ({ kind: 'failed', why: 'needs-desktop' }),
    edits: async () => [],
    undoEdit: async () => ({ ok: false, why: 'needs-desktop' }),
    retryEdit: async () => ({ kind: 'failed', why: 'needs-desktop' }),
    discardEdit: async () => ({ ok: false, why: 'needs-desktop' }),
    online: async () => undefined,
    onStatus: (listener) => {
      for (const s of statuses) listener({ ...s })
      return () => undefined
    }
  }
}

export async function applyPreviewParams(pinia: Pinia, search: string): Promise<void> {
  const params = new URLSearchParams(search)
  if (![...params.keys()].length) return
  const settings = useSettingsStore(pinia)
  const ui = useUiStore(pinia)
  const library = useLibraryStore(pinia)

  // First, so components read the platform on their first render.
  applyPlatformPreview(search)
  const lang = parseLangParam(search)
  if (lang) await setSessionLanguage(lang)

  const theme = params.get('theme')
  if (theme === 'dark' || theme === 'light' || theme === 'system') settings.state.theme = theme
  const width = parseWidthParam(search)
  if (width) settings.state.reader.width = width
  if (params.get('unread') === '1') settings.state.unreadOnly = true

  // Two saved sync accounts (no real credentials), then optionally open one of them.
  if (params.get('accounts') === 'demo') {
    for (const demo of DEMO_ACCOUNTS) {
      if (!settings.state.accounts.some((a) => a.id === demo.id)) settings.state.accounts.push(demo)
    }
  }
  await applyRulesPreview(pinia, search)
  const syncState = parseSyncParam(search)
  if (parseEditsParam(search)) {
    const [status] = previewSyncStatuses(syncState ?? 'synced', parseSyncErrorParam(search))
    const { phase, lastSyncAt, error } = status
    await applyEditsPreview(pinia, search, { phase, lastSyncAt, error })
  } else if (syncState) {
    // Through the port, so a real, frozen `window.api.sync` can't keep the preview from taking
    // over. The sync store's `init()` runs after the preview (main.ts), so it reads this fake.
    setBridge({
      sync: previewSyncBridge(previewSyncStatuses(syncState, parseSyncErrorParam(search)))
    })
    if (syncState === 'unsupported') standInWithoutAdapter('miniflux')
    const ids = syncState === 'unsupported' ? ['feedbin-demo', 'miniflux-demo'] : ['feedbin-demo']
    for (const demo of DEMO_ACCOUNTS) {
      if (ids.includes(demo.id) && !settings.state.accounts.some((a) => a.id === demo.id))
        settings.state.accounts.push(demo)
    }
    ui.switchAccount(syncPreviewAccountId(syncState))
  }
  const account = params.get('account')
  if (account && (account === 'local' || settings.state.accounts.some((a) => a.id === account)))
    ui.switchAccount(account)
  if (params.get('menu') === 'accounts') {
    setTimeout(() => {
      document
        .querySelector('[data-account-switcher]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    }, 300)
  }

  const folder = params.get('folder')
  if (folder) ui.selectSource({ kind: 'folder', id: folder })
  const select = params.get('select')
  if (select) {
    ui.selectedId = select
    library.setRead(select, true)
    if (params.get('bionic') === '1') ui.toggleBionic(select)
    const full = parseFullParam(search)
    if (full) useFullArticleStore(pinia).seedPreview(select, full)
  }
  if (params.get('menu') === 'display') ui.displayMenuOpen = true
  if (params.get('add')) {
    ui.addFeedPrefill = params.get('add')!
    ui.addFeedOpen = true
  }
  if (params.get('query')) ui.query = params.get('query')!
  const subscribe = params.get('subscribe')
  if (subscribe) {
    const found = await discoverFeeds(subscribe, (url, options) =>
      bridge().net.fetchText(url, options)
    )
    if (found.ok) {
      const { feedIds } = await library.subscribe(found.feeds.slice(0, 1), null)
      const feedId = feedIds[0] ?? library.lib.feeds.find((f) => f.url === found.feeds[0].url)?.id
      if (feedId) {
        ui.selectSource({ kind: 'feed', id: feedId })
        const first = await library.newestIn({ kind: 'feed', id: feedId })
        if (first) ui.selectedId = first
      }
    }
  }
  if (params.get('opml') === 'demo') {
    const importer = useOpmlImportStore(pinia)
    importer.load('feedly.opml', DEMO_OPML)
    if (params.get('opmlstart') === '1') void importer.start()
  }
  const refresh = parseRefreshParam(search)
  if (refresh) {
    useRefreshStore(pinia).status = refresh.status
    // The sample library carries a failing feed of its own; the preview sets the count it names.
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f, i) => ({
        ...f,
        status: i < refresh.failing ? ('error' as const) : ('ok' as const)
      }))
    }
  }
  const aiState = parseAiParam(search)
  if (aiState?.startsWith('ollama')) {
    settings.state.ai.enabled = true
    settings.state.ai.provider = 'ollama'
    delete settings.state.ai.models.ollama
    if (aiState === 'ollama') settings.state.ai.models.ollama = DEMO_OLLAMA_MODELS[0].id
    setBridge({ ai: previewAiBridge(aiState, 'ollama', DEMO_OLLAMA_MODELS) })
    const ai = useAiStore(pinia)
    await ai.init()
    if (aiState !== 'ollama-new') await ai.connectOllama(ai.ollamaAddress)
  } else if (aiState) {
    settings.state.ai.enabled = aiState !== 'off'
    settings.state.ai.provider = 'anthropic'
    if (aiState === 'saved' || aiState === 'testerror') {
      settings.state.ai.models.anthropic = DEMO_MODELS[0].id
    }
    // The override lasts the session; init again so the store, started earlier, talks to it.
    setBridge({ ai: previewAiBridge(aiState) })
    const ai = useAiStore(pinia)
    await ai.init()
    if (aiState === 'saved' || aiState === 'testerror') await ai.loadModels('anthropic')
    if (aiState === 'testerror') await ai.test()
  }
  await applyCatchUpPreview(pinia, search, DEMO_MODELS[0].id)
  const summary = parseSummaryParam(search)
  if (summary && select) {
    settings.state.ai.enabled = true
    settings.state.ai.provider = 'anthropic'
    settings.state.ai.models.anthropic = DEMO_MODELS[0].id
    setBridge({ ai: previewAiBridge('saved') })
    const ai = useAiStore(pinia)
    await ai.init()
    await ai.loadModels('anthropic')
    useAiSummaryStore(pinia).seedPreview(
      select,
      summary === 'error' ? { error: parseSummaryErrorParam(search) } : summary,
      { provider: 'anthropic', id: DEMO_MODELS[0].id }
    )
  }
  const narrate = parseNarrateParam(search)
  if (narrate && select) {
    const speaks = narrate !== 'unsupported'
    const provider: AiProvider = speaks ? 'gemini' : 'anthropic'
    const models = speaks ? DEMO_GEMINI_MODELS : DEMO_MODELS
    settings.state.ai.enabled = true
    settings.state.ai.provider = provider
    settings.state.ai.models[provider] = models[0].id
    setBridge({ ai: previewAiBridge('saved', provider, models) })
    const ai = useAiStore(pinia)
    await ai.init()
    await ai.loadModels(provider)
    if (speaks) {
      useNarrationStore(pinia).seedPreview(
        select,
        narrate,
        { provider: 'gemini', model: 'gemini-3.8-flash-tts', voice: 'Kore' },
        { code: parseNarrateErrorParam(search) }
      )
    }
  }
  // Before main.ts starts the update store, which then talks to the fake bridge.
  applyUpdatePreview(search)
  const filter = params.get('filter')
  if (filter === 'failing' || filter === 'waiting') ui.feedsFilter = filter
  if (parseFocusParam(search) && !ui.focus) ui.toggleFocus()
  if (params.get('view') === 'settings')
    ui.openSettings((params.get('section') as SettingsSection) ?? 'feeds')
}
