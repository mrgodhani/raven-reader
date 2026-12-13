// Turns what undici throws when a proxy can't be used into a code. Only text that is already ours
// or an error code is read; nothing from below (which could hold a URL or a credential) is kept.
import type { ErrorCode } from '../../shared/errors'

export type ProxyErrorCode = Extract<ErrorCode, 'proxy-unreachable' | 'proxy-auth' | 'proxy-config'>

/** Thrown by the router when a proxy is wanted but the settings can't be used. */
export class ProxyConfigError extends Error {
  readonly code = 'proxy-config' as const
  constructor() {
    super('The proxy settings can’t be used')
    this.name = 'ProxyConfigError'
  }
}

const UNREACHABLE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET'
])

function chain(error: unknown): { code?: string; message?: string }[] {
  const out: { code?: string; message?: string }[] = []
  let current: unknown = error
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    // Only a string code is read: a DOMException (an abort reason) carries a numeric one.
    const code = (current as { code?: unknown }).code
    out.push({ code: typeof code === 'string' ? code : undefined, message: current.message })
    current = current.cause
  }
  return out
}

/**
 * What a failure on a proxied request means. Call it only when the route was a proxy. `null` is a
 * failure that isn't about the proxy (the caller keeps its own code, for example a timeout).
 */
export function proxyErrorCode(error: unknown): ProxyErrorCode | null {
  if (error instanceof ProxyConfigError) return 'proxy-config'
  for (const { code, message } of chain(error)) {
    if (code === 'UND_ERR_SOCKS5_AUTH_REJECTED' || code === 'UND_ERR_SOCKS5_AUTH_FAILED') {
      return 'proxy-auth'
    }
    if (message && /\(407\)/.test(message)) return 'proxy-auth'
    if (code && (UNREACHABLE.has(code) || code.startsWith('UND_ERR_SOCKS5_'))) {
      return 'proxy-unreachable'
    }
    if (message && /Proxy response \(\d{3}\)/.test(message)) return 'proxy-unreachable'
  }
  return null
}
