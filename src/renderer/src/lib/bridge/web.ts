// What each capability answers under dev:web, where there is no main process. It lives in the
// renderer, not src/shared, because a fallback may need the DOM or import.meta.env.
import type { BRIDGE } from '@shared/bridge/capabilities'
import type { FallbackOf } from '@shared/bridge/declare'
import type { UpdateStatus } from '@shared/update'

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
  },
  // No keychain or server access outside the desktop app: nothing syncs, and signing in needs it.
  sync: {
    verifyAndSave: async () => NEEDS_DESKTOP,
    syncNow: async () => undefined,
    status: async () => [],
    setAccounts: async () => undefined,
    onStatus: () => () => undefined
  }
} satisfies WebFallbacks
