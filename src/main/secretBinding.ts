// Which place each saved credential was saved for. A secret in the keychain is only ever sent to
// the server or proxy it was saved for, so a renderer that rewrites the mirrored account address
// or proxy fields can't redirect it: the scope no longer matches and main refuses to use the
// secret. The scopes are addresses, not secrets, and live in a plain JSON file in a folder of main's
// own (`secretScopesStore`), out of reach of the renderer's document store. No Electron imports.
import { join } from 'node:path'
import { proxyUsable, type Route } from '../shared/proxy'
import { serviceOf } from '../shared/sync/services'
import type { SyncAccountRef } from '../shared/sync/types'
import type { ProxyPrefs } from '../shared/types'
import { createJsonStore, type JsonStore } from './store'

const DEFAULT_KEY = 'secret-scopes'

/**
 * Where the scopes are kept: userData/raven/main, a folder the renderer's `store` capability
 * can't name (it reads and writes `<key>.json` directly in userData/raven, and a key has no `/`).
 */
export function secretScopesStore(userDataDir: string): JsonStore {
  return createJsonStore(join(userDataDir, 'raven', 'main'))
}

export interface SecretBinding {
  /** True when `name` was bound to exactly `scope`. False when unbound or bound elsewhere. */
  matches(name: string, scope: string | null): boolean
  /** Records that the secret `name` belongs to `scope`, and saves. */
  bind(name: string, scope: string): Promise<void>
  /** Forgets `name`'s scope, and saves. */
  forget(name: string): Promise<void>
  /**
   * Binds each name that has no scope yet, once ever: the first launch with scopes binds the
   * secrets saved before them, from the settings read off disk. Every later call does nothing.
   */
  seed(entries: ReadonlyArray<{ name: string; scope: string | null }>): Promise<void>
}

interface ScopeStore {
  read(key: string): Promise<unknown>
  write(key: string, value: unknown): Promise<void>
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** `{ seeded, scopes }`, rebuilt from known fields; only string-to-string scopes survive. */
function parseDocument(raw: unknown): { seeded: boolean; scopes: Map<string, string> } {
  const scopes = new Map<string, string>()
  if (!isRecord(raw)) return { seeded: false, scopes }
  if (isRecord(raw.scopes)) {
    for (const [name, scope] of Object.entries(raw.scopes)) {
      if (typeof scope === 'string') scopes.set(name, scope)
    }
  }
  return { seeded: raw.seeded === true, scopes }
}

export async function loadSecretBinding(
  store: ScopeStore,
  key: string = DEFAULT_KEY
): Promise<SecretBinding> {
  let scopes = new Map<string, string>()
  let seeded = false
  try {
    ;({ seeded, scopes } = parseDocument(await store.read(key)))
  } catch {
    // Starting empty only makes secrets unusable until they are saved again; nothing is exposed.
    console.warn('Couldn’t read the saved secret scopes')
  }

  async function save(): Promise<void> {
    try {
      await store.write(key, { seeded, scopes: Object.fromEntries(scopes) })
    } catch {
      // The session keeps working from memory; the log carries no scope and no error object.
      console.warn('Couldn’t save the secret scopes')
    }
  }

  return {
    matches: (name, scope) => scope !== null && scopes.get(name) === scope,
    async bind(name, scope) {
      scopes.set(name, scope)
      await save()
    },
    async forget(name) {
      scopes.delete(name)
      await save()
    },
    async seed(entries) {
      if (seeded) return
      for (const { name, scope } of entries) {
        if (scope !== null && !scopes.has(name)) scopes.set(name, scope)
      }
      seeded = true
      await save()
    }
  }
}

/**
 * The scope a sync account's secret is sent to: the origin (lowercase scheme, host and port) of
 * the server the transport talks to. A fixed-server service always uses its own origin, whatever
 * `serverUrl` says. Null when there is no usable http(s) address.
 */
export function accountSecretScope(ref: SyncAccountRef): string | null {
  const { server } = serviceOf(ref.service)
  const address = server.kind === 'fixed' ? server.origin : ref.serverUrl.trim()
  try {
    const url = new URL(address)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.hostname === '') return null
    return url.origin.toLowerCase()
  } catch {
    return null
  }
}

type ProxyEndpoint = Pick<Extract<Route, { kind: 'proxy' }>, 'protocol' | 'host' | 'port'>

/** The scope of a proxy endpoint: `protocol://host:port`, host lower case. */
export function proxyRouteScope(route: ProxyEndpoint): string {
  return `${route.protocol}://${route.host.trim().toLowerCase()}:${route.port}`
}

/**
 * The scope the proxy password belongs to: the manual proxy's endpoint, whatever the mode (the
 * mode decides whether it is sent, not where it belongs). Null without a usable host and port.
 */
export function proxySecretScope(prefs: ProxyPrefs): string | null {
  if (!proxyUsable(prefs) || prefs.port === null) return null
  return proxyRouteScope({ protocol: prefs.protocol, host: prefs.host, port: prefs.port })
}

/** Whether the account's saved secret may be read and sent to the server it now points at. */
export const usableAccountSecret = (
  binding: Pick<SecretBinding, 'matches'>,
  ref: SyncAccountRef
): boolean => binding.matches(`account.${ref.id}`, accountSecretScope(ref))

/** Whether the saved proxy password may be sent to the manual proxy now configured. */
export const usableProxyPassword = (
  binding: Pick<SecretBinding, 'matches'>,
  prefs: ProxyPrefs
): boolean => prefs.mode === 'manual' && binding.matches('proxy.password', proxySecretScope(prefs))

/** Whether the saved proxy password may go to this route, the one an agent is being built for. */
export const usableProxyPasswordFor = (
  binding: Pick<SecretBinding, 'matches'>,
  route: ProxyEndpoint
): boolean => binding.matches('proxy.password', proxyRouteScope(route))
