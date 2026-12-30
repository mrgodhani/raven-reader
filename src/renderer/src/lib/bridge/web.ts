// What each capability answers under dev:web, where there is no main process. It lives in the
// renderer, not src/shared, because a fallback may need the DOM or import.meta.env.
import type { BRIDGE } from '@shared/bridge/capabilities'
import type { FallbackOf } from '@shared/bridge/declare'
import type { FetchOptions, FetchResult, OpenFileResult, SaveFileResult } from '@shared/types'
import type { UpdateStatus } from '@shared/update'
import { readPickedFile } from '../pickedFile'
import { createLocalStorageBackend } from '../persist'

type Capabilities = typeof BRIDGE

/**
 * One entry per declared capability, so a new capability without one fails typecheck. `null`
 * means the capability has no web answer: the port then hands its caller `null`, and the caller
 * picks its own stand-in.
 */
export type WebFallbacks = { [K in keyof Capabilities]: FallbackOf<Capabilities[K]> | null }

/** What an action that needs the desktop app answers under dev:web. */
export const NEEDS_DESKTOP = { ok: false, error: { code: 'needs-desktop' } } as const

/** What the update bridge says outside the desktop app: there is nothing to update. */
export const WEB_UPDATE_STATUS: UpdateStatus = {
  phase: 'disabled',
  reason: 'web',
  current: '',
  mode: 'none',
  kind: 'unpackaged'
}

/** GET through the dev server's route, which has no CORS or cookies; only in a development build. */
async function devFetch(url: string, options: FetchOptions = {}): Promise<FetchResult> {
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

/** The file input a browser offers in place of the system open dialog. */
function pickOpmlFile(): Promise<OpenFileResult> {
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

/** A download in place of the system save dialog. */
async function downloadOpml(text: string, suggestedName: string): Promise<SaveFileResult> {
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

// `satisfies` keeps each entry's own type, so the port can tell a `null` entry from a fallback.
export const WEB = {
  update: {
    status: async () => WEB_UPDATE_STATUS,
    check: async () => undefined,
    install: async () => undefined,
    setPrefs: async () => undefined,
    openReleasePage: async () => undefined,
    onStatus: () => () => undefined
  },
  // The refresh store runs the web driver over the in-memory library instead.
  refresh: null,
  // No main process applies a proxy, so nothing should look sent: a no-op would let a caller
  // "succeed" here, whereas null makes it check isDesktop or the null and skip.
  proxy: null,
  // Keys can't be kept outside the desktop app, so AI is off and says so.
  ai: {
    status: async () => ({
      enabled: false,
      provider: null,
      model: null,
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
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
  },
  // Reading aloud needs a key and the main process: every start says so, and no event comes.
  narration: {
    start: async () => NEEDS_DESKTOP,
    cancel: async () => undefined,
    cacheInfo: async () => ({ bytes: 0 }),
    clearCache: async () => ({ freed: 0 }),
    onEvent: () => () => undefined
  },
  // No keychain or server access outside the desktop app: nothing syncs, and signing in needs it.
  sync: {
    verifyAndSave: async () => NEEDS_DESKTOP,
    syncNow: async () => undefined,
    status: async () => [],
    setAccounts: async () => undefined,
    edit: async () => ({ kind: 'failed', why: 'needs-desktop' }),
    edits: async () => [],
    undoEdit: async () => ({ ok: false, why: 'needs-desktop' }),
    retryEdit: async () => ({ kind: 'failed', why: 'needs-desktop' }),
    discardEdit: async () => ({ ok: false, why: 'needs-desktop' }),
    online: async () => undefined,
    onStatus: () => () => undefined
  },
  // localStorage under the `raven:` prefix instead of main's JSON files.
  store: createLocalStorageBackend(),
  // Secrets can't be saved outside the desktop app; a caller checks for null and says so.
  secrets: null,
  shell: {
    openExternal: async (url) => {
      window.open(url, '_blank', 'noopener,noreferrer')
      return true
    },
    share: async () => 'unsupported'
  },
  net: { fetchText: devFetch },
  opml: {
    open: pickOpmlFile,
    save: downloadOpml,
    showSaved: async () => undefined
  },
  language: {
    // The browser's languages stand in for the OS's; main has no interface language to learn.
    preferred: async () => [...(navigator.languages ?? [])],
    set: async () => undefined
  },
  // A browser tab has no caption buttons to paint.
  window: { setControlsStyle: async () => undefined }
} satisfies WebFallbacks
