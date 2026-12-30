// A connection lease: everything a client needs to make one request, and nothing about HTTP.
// It chooses the connection (direct and guarded, direct for the one scoped host, or the
// reader's proxy), joins the deadline and the caller's signal into one signal, and turns any
// failure on it into a Raven code through the one classifier. The client keeps its own HTTP
// call, so how it speaks HTTP doesn't change.
import { isIP, type LookupFunction } from 'node:net'
import { Agent, type Dispatcher } from 'undici'
import { proxyRouter } from '../proxy/router'
import {
  RAVEN_PRIVATE,
  guardedLookup,
  isLoopbackAddress,
  isPrivateAddress,
  loopbackLookup
} from './address'
import { classifyFailure, type NetCode } from './classify'

export interface LeaseScope {
  /**
   * The one host that may connect to a private address: always direct, never to the router. It
   * must be in `URL.hostname` form (bracketed for IPv6, like `[::1]`), because it is compared
   * with the address's hostname before the brackets are stripped.
   */
  privateHost: string | null
  /**
   * This computer only (AI's Ollama client): always direct, never to the router, and refused
   * unless the address, literal or resolved, is loopback.
   */
  loopbackOnly?: boolean
  /** Direct connect timeout in ms, or none (fetchText today). */
  connectMs?: number
}

export interface LeaseTiming {
  /** This lease's own deadline; none means only the outside signals end it. */
  deadlineMs?: number
  /** A deadline shared with other leases (fetchText: one across hops). Firing = timeout. */
  deadline?: AbortSignal
  /** The caller's own signal. Firing = caller-abort. */
  caller?: AbortSignal
  /** A test's dispatcher: used as-is, the router is never asked, `proxied` is false. */
  dispatcher?: Dispatcher
}

export interface LeaseRoute {
  dispatcher: Dispatcher
  proxied: boolean
}

export interface Lease {
  /** Fires on the deadline, the outside deadline or the caller; pass it to undici. */
  readonly signal: AbortSignal
  /**
   * Chooses the connection once: rejects for an unscoped private literal (RAVEN_PRIVATE) or an
   * unusable proxy (ProxyConfigError); never falls back to direct. Call inside the client's try.
   */
  route(): Promise<LeaseRoute>
  /** The Raven code for any failure on this lease, from route() or the client's request. */
  classify(error: unknown): NetCode | 'caller-abort'
  /** Clears the timer and listeners. Call in finally. Safe to call twice. */
  release(): void
}

// One direct agent per scope, kept for the life of the process so connections are reused.
const directAgents = new Map<string, Agent>()

function directAgent(scope: LeaseScope): Agent {
  const key = JSON.stringify([
    scope.privateHost,
    scope.connectMs ?? null,
    scope.loopbackOnly ?? false
  ])
  let agent = directAgents.get(key)
  if (!agent) {
    const lookup = (scope.loopbackOnly
      ? loopbackLookup()
      : guardedLookup(scope.privateHost)) as unknown as LookupFunction
    agent = new Agent({
      connect: scope.connectMs === undefined ? { lookup } : { lookup, timeout: scope.connectMs }
    })
    directAgents.set(key, agent)
  }
  return agent
}

/**
 * Whether the address names a private IP literal that isn't the scoped host. Node never calls
 * the DNS guard for a literal, so this is the connect-time check for one.
 */
function isUnscopedPrivateLiteral(url: URL, privateHost: string | null): boolean {
  const host = url.hostname
  if (host === privateHost) return false
  const bare = host.replace(/^\[|\]$/g, '')
  return isIP(bare) !== 0 && isPrivateAddress(bare)
}

function refusedPrivate(): NodeJS.ErrnoException {
  const refused: NodeJS.ErrnoException = new Error('Refused a local-network address')
  refused.code = RAVEN_PRIVATE
  return refused
}

/** Opens a lease for one request to `url`. Nothing connects until the client uses route(). */
export function openLease(url: URL, scope: LeaseScope, timing: LeaseTiming = {}): Lease {
  const controller = new AbortController()
  const { caller, deadline } = timing
  let ownDeadlineFired = false
  let proxied = false
  let chosen: Promise<LeaseRoute> | undefined

  let timer: ReturnType<typeof setTimeout> | undefined
  if (timing.deadlineMs !== undefined) {
    timer = setTimeout(() => {
      ownDeadlineFired = true
      controller.abort(new DOMException('The operation timed out', 'TimeoutError'))
    }, timing.deadlineMs)
  }

  // The caller is joined first, so when both have already fired the signal carries its reason.
  const joined: { source: AbortSignal; onAbort: () => void }[] = []
  for (const source of [caller, deadline]) {
    if (!source) continue
    if (source.aborted) {
      controller.abort(source.reason)
      continue
    }
    const onAbort = (): void => controller.abort(source.reason)
    source.addEventListener('abort', onAbort, { once: true })
    joined.push({ source, onAbort })
  }

  async function choose(): Promise<LeaseRoute> {
    if (scope.loopbackOnly) {
      const bare = url.hostname.replace(/^\[|\]$/g, '')
      if (isIP(bare) !== 0 && !isLoopbackAddress(bare)) throw refusedPrivate()
      return { dispatcher: timing.dispatcher ?? directAgent(scope), proxied: false }
    }
    if (isUnscopedPrivateLiteral(url, scope.privateHost)) throw refusedPrivate()
    if (timing.dispatcher) return { dispatcher: timing.dispatcher, proxied: false }
    if (scope.privateHost !== null && url.hostname === scope.privateHost) {
      return { dispatcher: directAgent(scope), proxied: false }
    }
    const choice = await proxyRouter().choose(url.href, () => directAgent(scope))
    proxied = choice.proxied
    return { dispatcher: choice.dispatcher, proxied: choice.proxied }
  }

  return {
    signal: controller.signal,
    route() {
      chosen ??= choose()
      return chosen
    },
    classify(error) {
      return classifyFailure(error, {
        callerAborted: caller?.aborted ?? false,
        deadlineFired: ownDeadlineFired || (deadline?.aborted ?? false),
        proxied
      })
    },
    release() {
      clearTimeout(timer)
      timer = undefined
      for (const { source, onAbort } of joined.splice(0)) {
        source.removeEventListener('abort', onAbort)
      }
    }
  }
}
