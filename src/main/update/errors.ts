// Turns what electron-updater, Squirrel.Mac, Chromium's network stack or the file system throw
// into a code. The original message is read only to classify it and is never passed on: it can
// hold paths and URLs, and it isn't in the reader's language. The main process logs it.
import type { CodedError } from '../../shared/errors'

/** Not a failure: there is simply nothing newer (or no release published yet). */
export const NO_UPDATE = Symbol('no-update')

const NO_RELEASE = new Set([
  'ERR_UPDATER_NO_PUBLISHED_VERSIONS',
  'ERR_UPDATER_LATEST_VERSION_NOT_FOUND'
])
const SIGNATURE = new Set(['ERR_CHECKSUM_MISMATCH', 'ERR_UPDATER_INVALID_SIGNATURE'])
const DISK = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS'])
const PROXY_UNREACHABLE = new Set([
  'ERR_PROXY_CONNECTION_FAILED',
  'ERR_TUNNEL_CONNECTION_FAILED',
  'ERR_SOCKS_CONNECTION_FAILED',
  'ERR_SOCKS_CONNECTION_HOST_UNREACHABLE',
  'ERR_PROXY_CERTIFICATE_INVALID'
])
const PROXY_AUTH = new Set(['ERR_PROXY_AUTH_UNSUPPORTED', 'ERR_PROXY_AUTH_REQUESTED'])
const TIMEOUT = new Set(['ERR_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT'])

export interface UpdateErrorContext {
  /** The proxy settings can't be used, so the session was pointed at nothing on purpose. */
  proxyBlocked: boolean
}

export function updateError(
  error: unknown,
  context: UpdateErrorContext
): CodedError | typeof NO_UPDATE {
  const e = (error ?? {}) as { code?: unknown; statusCode?: unknown; message?: unknown }
  const code = typeof e.code === 'string' ? e.code : ''
  const message = typeof e.message === 'string' ? e.message : ''
  const net = /^net::(ERR_[A-Z_]+)/.exec(message)?.[1] ?? ''

  if (NO_RELEASE.has(code)) return NO_UPDATE
  if (SIGNATURE.has(code) || /code signature/i.test(message)) return { code: 'update-signature' }
  if (DISK.has(code)) return { code: 'update-disk' }

  const status = typeof e.statusCode === 'number' ? e.statusCode : null
  if (status === 407 || PROXY_AUTH.has(net)) return { code: 'proxy-auth' }
  if (PROXY_UNREACHABLE.has(net)) {
    return { code: context.proxyBlocked ? 'proxy-config' : 'proxy-unreachable' }
  }
  if (status !== null && Number.isInteger(status) && status >= 100 && status <= 599) {
    return { code: 'http', status }
  }
  if (TIMEOUT.has(net)) return { code: 'timeout' }
  if (net) return { code: 'network' }
  return { code: 'update-failed' }
}
