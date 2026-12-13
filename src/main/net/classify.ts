// The one order that turns a failed connection into a Raven code. Every client asks it, so a
// timeout, a refused local address or a proxy failure gets the same code whichever feature hit
// it. Only codes and error names are read; no message from below is ever kept or returned.
import type { ErrorCode } from '../../shared/errors'
import { ProxyConfigError, proxyErrorCode } from '../proxy/errors'
import { RAVEN_PRIVATE } from './address'
import { BodyTooLarge } from './body'

/** The codes a connection failure can have. */
export type NetCode = Extract<
  ErrorCode,
  | 'timeout'
  | 'network'
  | 'private-network'
  | 'proxy-config'
  | 'proxy-unreachable'
  | 'proxy-auth'
  | 'too-large'
>

/** What the client knows about the failure that the error itself can't say. */
export interface FailureContext {
  /** The caller's signal had aborted. */
  callerAborted: boolean
  /** The lease's own deadline (or the outside deadline signal) fired. */
  deadlineFired: boolean
  /** The route chosen was a proxy. */
  proxied: boolean
}

/** How far down the cause chain to look, counting the thrown error itself as the first link. */
const CHAIN_DEPTH = 5

const TIMEOUT_CODES = new Set([
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEDOUT'
])

const TIMEOUT_NAMES = new Set(['TimeoutError', 'AbortError'])

/** The first CHAIN_DEPTH links of the cause chain: the error, its cause, and so on. */
function chain(error: unknown): { code: unknown; name: unknown }[] {
  const links: { code: unknown; name: unknown }[] = []
  let current = error
  for (let depth = 0; depth < CHAIN_DEPTH && current && typeof current === 'object'; depth++) {
    const link = current as { code?: unknown; name?: unknown; cause?: unknown }
    links.push({ code: link.code, name: link.name })
    current = link.cause
  }
  return links
}

/**
 * A timeout by name: an abort signal's TimeoutError or AbortError, or fetchText's test seam,
 * which rejects with one and no timer behind it. Only an error with no string code counts:
 * undici's own AbortError (code UND_ERR_ABORTED) is also what a proxy tunnel's 407 throws.
 */
const isTimeoutByName = (link: { code: unknown; name: unknown }): boolean =>
  typeof link.code !== 'string' && typeof link.name === 'string' && TIMEOUT_NAMES.has(link.name)

/**
 * The Raven code for a failure, in the one fixed order:
 * 1. the caller had aborted: `caller-abort`;
 * 2. the body went over its cap (BodyTooLarge): `too-large`;
 * 3. the proxy settings can't be used (ProxyConfigError): `proxy-config`;
 * 4. the deadline fired: `timeout`;
 * 5. on a proxied route, a failure the proxy rules recognise: that proxy code;
 * 6. a timeout code or name in the cause chain: `timeout`;
 * 7. a refused local-network address (RAVEN_PRIVATE) in the cause chain: `private-network`;
 * 8. anything else: `network`.
 *
 * A client checks its own error types (SyncHttpError, TransportHttpError, TransportFailure)
 * itself, after a `caller-abort` result and before it maps a code. Never returns or keeps text
 * from below.
 */
export function classifyFailure(error: unknown, ctx: FailureContext): NetCode | 'caller-abort' {
  if (ctx.callerAborted) return 'caller-abort'
  if (error instanceof BodyTooLarge) return 'too-large'
  if (error instanceof ProxyConfigError) return 'proxy-config'
  if (ctx.deadlineFired) return 'timeout'
  if (ctx.proxied) {
    const proxyCode = proxyErrorCode(error)
    if (proxyCode) return proxyCode
  }
  const links = chain(error)
  const timedOut = links.some(
    (link) =>
      (typeof link.code === 'string' && TIMEOUT_CODES.has(link.code)) || isTimeoutByName(link)
  )
  if (timedOut) return 'timeout'
  if (links.some((link) => link.code === RAVEN_PRIVATE)) return 'private-network'
  return 'network'
}
