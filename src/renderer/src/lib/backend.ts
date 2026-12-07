import type { LocaleCode } from '@shared/i18n/locales'
import type {
  FetchOptions,
  LibraryBackend,
  LibraryProblem,
  FetchResult,
  OpenFileResult,
  RavenApi,
  SaveFileResult
} from '@shared/types'
import { createSampleLibrary } from '@shared/sample'
import type { UpdateStatus } from '@shared/update'
import { createMemoryLibrary } from './libraryBackend'
import { createLocalStorageBackend, type StorageBackend } from './persist'

/** The preload bridge, or undefined when running in a plain browser (dev:web, screenshots). */
export function ravenApi(): RavenApi | undefined {
  return (window as unknown as { api?: RavenApi }).api
}

export function defaultBackend(): StorageBackend {
  return ravenApi()?.store ?? createLocalStorageBackend()
}

/**
 * Wraps the bridge so every argument is plain data. Pinia state and other reactive objects are
 * Proxies, which Electron's IPC can't clone ("An object could not be cloned").
 */
export function plainLibrary(library: LibraryBackend): LibraryBackend {
  const plain = <T>(value: T): T =>
    value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
  // A plain object, not a Proxy: a Proxy would answer `then` and be mistaken for a promise.
  return Object.fromEntries(
    Object.entries(library).map(([name, method]) => [
      name,
      (...args: unknown[]) => (method as (...a: unknown[]) => unknown)(...args.map(plain))
    ])
  ) as unknown as LibraryBackend
}

/**
 * The library the reader works with: SQLite in the main process under Electron, and the in-memory
 * library (saved to localStorage, seeded with the sample library) under dev:web and in tests.
 */
export function defaultLibraryBackend(): Promise<LibraryBackend & { flush?: () => Promise<void> }> {
  const api = ravenApi()
  if (api?.library) return Promise.resolve(plainLibrary(api.library))
  return createMemoryLibrary({ storage: createLocalStorageBackend(), seed: createSampleLibrary })
}

/** Why the library opened empty or fresh (Electron only); null when it opened normally. */
export async function libraryProblem(): Promise<LibraryProblem | null> {
  return (await ravenApi()?.libraryProblem?.()) ?? null
}

const NEEDS_DESKTOP = { ok: false, error: { code: 'needs-desktop' } } as const

/** What AI does outside the desktop app, where keys can't be kept: it is off, and says so. */
function aiStub(): RavenApi['ai'] {
  return {
    status: async () => ({
      enabled: false,
      provider: null,
      model: null,
      hasKey: { anthropic: false, gemini: false, openai: false, openrouter: false },
      keychain: 'unavailable'
    }),
    setPrefs: async () => undefined,
    saveKey: async () => NEEDS_DESKTOP,
    removeKey: async () => undefined,
    listModels: async () => NEEDS_DESKTOP,
    test: async () => NEEDS_DESKTOP,
    start: async () => NEEDS_DESKTOP,
    cancel: async () => undefined,
    digestLatest: async () => null,
    summaryFor: async () => null,
    onJob: () => () => undefined
  }
}

/**
 * The AI bridge: the real one under Electron, with every argument as plain data (Pinia state is a
 * Proxy, which IPC can't clone), and a stub under dev:web. Renderer code reaches AI only here.
 */
export function aiBridge(): RavenApi['ai'] {
  const real = ravenApi()?.ai
  if (!real) return aiStub()
  const plain = <T>(value: T): T =>
    value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
  return {
    status: () => real.status(),
    setPrefs: (prefs) => real.setPrefs(plain(prefs)),
    saveKey: (provider, key) => real.saveKey(provider, key),
    removeKey: (provider) => real.removeKey(provider),
    listModels: (provider) => real.listModels(provider),
    test: () => real.test(),
    start: (job) => real.start(plain(job)),
    cancel: (jobId) => real.cancel(jobId),
    digestLatest: (request) => real.digestLatest(plain(request)),
    summaryFor: (articleId) => real.summaryFor(articleId),
    onJob: (listener) => real.onJob(listener)
  }
}

/**
 * The sync bridge: the real one under Electron, with every argument as plain data, and a stub under
 * dev:web, where there is no keychain or server access: nothing syncs and verifying needs the desktop.
 */
export function syncBridge(): RavenApi['sync'] {
  const real = ravenApi()?.sync
  if (!real) {
    return {
      verifyAndSave: async () => NEEDS_DESKTOP,
      syncNow: async () => undefined,
      status: async () => [],
      setAccounts: async () => undefined,
      onStatus: () => () => undefined
    }
  }
  const plain = <T>(value: T): T =>
    value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
  return {
    verifyAndSave: (input) => real.verifyAndSave(plain(input)),
    syncNow: (accountId) => real.syncNow(accountId),
    status: () => real.status(),
    setAccounts: (accounts) => real.setAccounts(plain(accounts)),
    onStatus: (listener) => real.onStatus(listener)
  }
}

/** What the update bridge says outside the desktop app: there is nothing to update. */
export const WEB_UPDATE_STATUS: UpdateStatus = {
  phase: 'disabled',
  reason: 'web',
  current: '',
  mode: 'none',
  kind: 'unpackaged'
}

/**
 * The update bridge: the real one under Electron, with prefs as plain data, and a stub under
 * dev:web, where there is no main process to update.
 */
export function updateBridge(): RavenApi['update'] {
  const real = ravenApi()?.update
  if (!real) {
    return {
      status: async () => WEB_UPDATE_STATUS,
      check: async () => undefined,
      install: async () => undefined,
      setPrefs: async () => undefined,
      openReleasePage: async () => undefined,
      onStatus: () => () => undefined
    }
  }
  return {
    status: () => real.status(),
    check: () => real.check(),
    install: () => real.install(),
    setPrefs: (prefs) => real.setPrefs({ autoCheck: prefs.autoCheck }),
    openReleasePage: () => real.openReleasePage(),
    onStatus: (listener) => real.onStatus(listener)
  }
}

export function platform(): RavenApi['platform'] {
  return ravenApi()?.platform ?? 'web'
}

/** Opens a link in the system browser; falls back to a new tab outside Electron. */
export async function openExternal(url: string): Promise<boolean> {
  const api = ravenApi()
  if (api) return api.openExternal(url)
  window.open(url, '_blank', 'noopener,noreferrer')
  return true
}

/** GET a page or feed. Runs in the main process (no CORS, no cookies); dev:web uses a dev-server route. */
export async function fetchText(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  const api = ravenApi()
  if (api?.fetchText) return api.fetchText(url, options)
  if (import.meta.env.DEV) {
    // ?fetchdelay=<ms> slows dev:web fetches, so screenshots can catch an import mid-run.
    const delay = Number(new URLSearchParams(location.search).get('fetchdelay')) || 0
    if (delay) await new Promise((resolve) => setTimeout(resolve, Math.min(delay, 60_000)))
    const query = new URLSearchParams({
      url,
      timeoutMs: String(options.timeoutMs ?? 15_000),
      allowPrivate: options.allowPrivate ? '1' : '0'
    })
    if (options.expect === 'page') query.set('expect', 'page')
    const res = await fetch(`/__raven/fetch?${query}`)
    return (await res.json()) as FetchResult
  }
  return {
    ok: false,
    status: 0,
    url,
    contentType: '',
    body: '',
    error: { code: 'needs-desktop' }
  }
}

export const MAX_OPML_BYTES = 5 * 1024 * 1024

/** Reads a dropped or picked File the way the main process reads a chosen path. */
export async function readPickedFile(file: File): Promise<OpenFileResult> {
  if (file.size > MAX_OPML_BYTES) return { ok: false, error: 'too-large' }
  try {
    return { ok: true, name: file.name, text: await file.text() }
  } catch {
    return { ok: false, error: 'unreadable' }
  }
}

/** Shows the system open dialog for an OPML file (a file input outside Electron). */
export function openOpmlFile(): Promise<OpenFileResult> {
  const api = ravenApi()
  if (api?.openOpml) return api.openOpml()
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.opml,.xml,text/xml,application/xml'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      resolve(file ? readPickedFile(file) : { ok: false, error: 'canceled' })
    })
    input.addEventListener('cancel', () => resolve({ ok: false, error: 'canceled' }))
    input.click()
  })
}

/** Shows the system save dialog for an export (a download outside Electron). */
export async function saveOpmlFile(text: string, suggestedName: string): Promise<SaveFileResult> {
  const api = ravenApi()
  if (api?.saveOpml) return api.saveOpml(text, suggestedName)
  const url = URL.createObjectURL(new Blob([text], { type: 'text/x-opml' }))
  const link = document.createElement('a')
  link.href = url
  // A translated name can carry bidi isolation characters around its date; the desktop app strips
  // them from the name it saves, and so does this.
  const name = suggestedName.replace(/\p{Bidi_Control}/gu, '')
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { ok: true, path: name }
}

export async function showSavedFile(): Promise<void> {
  await ravenApi()?.showSavedFile?.()
}

const browserLanguages = (): readonly string[] => [...(navigator.languages ?? [])]

/** The OS's preferred languages, most preferred first; the browser's under dev:web or on failure. */
export async function preferredLanguages(): Promise<readonly string[]> {
  const api = ravenApi()
  if (!api?.preferredLanguages) return browserLanguages()
  try {
    return await api.preferredLanguages()
  } catch (error) {
    console.error('Could not read the OS languages', error)
    return browserLanguages()
  }
}

/** Tells the main process which language the interface resolved to. No-op under dev:web. */
export async function setLanguage(code: LocaleCode): Promise<void> {
  await ravenApi()?.setLanguage?.(code)
}
