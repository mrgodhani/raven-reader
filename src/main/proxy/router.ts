// Picks the connection for one request: the caller's own direct dispatcher (with its timeouts and
// the connect-time DNS guard), or an agent that goes through the reader's proxy. Chosen per request
// and per redirect hop. A proxy that is wanted and can't be used is an error, never a direct
// connection.
import { ProxyAgent, Socks5ProxyAgent, type Dispatcher } from 'undici'
import { repairProxyPrefs, routeFor, type Route } from '../../shared/proxy'
import type { ProxyPrefs } from '../../shared/types'
import { ProxyConfigError } from './errors'

export interface Choice {
  dispatcher: Dispatcher
  /** True when the request goes through a proxy, so a failure can be read as the proxy's. */
  proxied: boolean
}

export interface ProxyRouter {
  setPrefs(prefs: ProxyPrefs): void
  choose(url: string, direct: () => Dispatcher): Promise<Choice>
  /** Lets in-flight requests finish, then closes every proxy agent. */
  close(): Promise<void>
}

export interface ProxyRouterDeps {
  /**
   * The proxy password, read when an agent is built for `route`; `undefined` when none is saved
   * or it doesn't belong to that proxy. Given the route itself, so the check is made against the
   * proxy the password is about to go to, not a later read of the settings.
   */
  getPassword(route: Extract<Route, { kind: 'proxy' }>): Promise<string | undefined>
  /** The system's answer for an address (Electron `session.resolveProxy`). */
  resolveSystem(url: string): Promise<string>
  /** For tests. */
  makeAgent?: (route: Extract<Route, { kind: 'proxy' }>, auth: ProxyAuth | null) => Dispatcher
}

export interface ProxyAuth {
  username: string
  password: string
}

type ProxyRoute = Extract<Route, { kind: 'proxy' }>

function defaultAgent(route: ProxyRoute, auth: ProxyAuth | null): Dispatcher {
  const uri = `${route.protocol === 'socks5' ? 'socks5' : route.protocol}://${route.host}:${route.port}`
  if (route.protocol === 'socks5') {
    return new Socks5ProxyAgent(uri, auth ? { ...auth } : {})
  }
  const token = auth
    ? `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}`
    : undefined
  return new ProxyAgent({ uri, ...(token ? { token } : {}) })
}

/** A router for these deps, starting from No proxy until `setPrefs`. */
export function createProxyRouter(deps: ProxyRouterDeps): ProxyRouter {
  let prefs: ProxyPrefs = repairProxyPrefs(undefined)
  let agents = new Map<string, Promise<Dispatcher>>()
  const make = deps.makeAgent ?? defaultAgent

  function agentFor(route: ProxyRoute, usesPassword: boolean): Promise<Dispatcher> {
    // System answers carry no credentials; only the manual proxy sends the saved ones.
    const key = `${route.protocol}://${route.host}:${route.port}|${usesPassword}`
    let agent = agents.get(key)
    if (!agent) {
      agent = (async () => {
        let auth: ProxyAuth | null = null
        if (usesPassword && prefs.username) {
          const password = await deps.getPassword(route)
          auth = { username: prefs.username, password: password ?? '' }
        }
        return make(route, auth)
      })()
      // A failed build (an unreadable secret) is tried again next time, not remembered.
      agent.catch(() => agents.delete(key))
      agents.set(key, agent)
    }
    return agent
  }

  return {
    setPrefs(next) {
      prefs = next
      const old = agents
      agents = new Map()
      for (const pending of old.values()) {
        void pending.then((agent) => agent.close()).catch(() => {})
      }
    },
    async choose(url, direct) {
      const system =
        prefs.mode === 'system' ? await deps.resolveSystem(url).catch(() => '') : undefined
      const route = routeFor(url, prefs, system)
      if (route.kind === 'direct') return { dispatcher: direct(), proxied: false }
      if (route.kind === 'blocked') throw new ProxyConfigError()
      try {
        return { dispatcher: await agentFor(route, prefs.mode === 'manual'), proxied: true }
      } catch {
        throw new ProxyConfigError()
      }
    },
    async close() {
      const old = agents
      agents = new Map()
      await Promise.allSettled([...old.values()].map((p) => p.then((a) => a.close())))
    }
  }
}

/** Until the app installs the real router every request connects directly. */
const DIRECT_ROUTER: ProxyRouter = {
  setPrefs: () => {},
  choose: async (_url, direct) => ({ dispatcher: direct(), proxied: false }),
  close: async () => {}
}

let active: ProxyRouter = DIRECT_ROUTER

/** The router every transport asks. */
export const proxyRouter = (): ProxyRouter => active
/** Installs a router (the app does this once at startup; tests install theirs and reset). */
export function useProxyRouter(router: ProxyRouter | null): void {
  active = router ?? DIRECT_ROUTER
}
