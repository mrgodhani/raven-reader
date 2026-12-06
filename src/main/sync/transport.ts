// The restricted sync transport (SPEC-service-sync, "Transport and servers"): one client for every
// adapter, bound to one account's origin and auth strategy. Requests go only to that origin (and
// under its base path), redirects are errors and never followed, bodies and time are capped, and
// the caller's signal stops a request. Credentials are added here and nowhere else.
//
// Everything thrown is a SyncHttpError built from a code (plus a wait for 429 and 503), or an
// AbortError when the caller stopped. No thrown value carries a message, a header, a body or a
// cause from below, so neither the secret nor the Authorization value can ride along.
import type { LookupFunction } from 'node:net'
import { Agent, request, type Dispatcher } from 'undici'
import type { CodedError } from '../../shared/errors'
import {
  DEFAULT_RETRY_AFTER_MS,
  SYNC_MAX_BODY_BYTES,
  SYNC_TIMEOUT_MS
} from '../../shared/sync/types'
import { isPrivateHost } from '../../shared/url'
import { guardedLookup } from '../fetch'
import { ProxyConfigError, proxyErrorCode } from '../proxy/errors'
import { proxyRouter } from '../proxy/router'
import type { AuthOption, AuthStrategy } from './auth/types'
import type { SyncHttp, SyncRequest, SyncResponse } from './protocols/types'

/** A failed sync request, as a code. `retryAfterMs` is set for `429` and `503`. */
export class SyncHttpError extends Error {
  readonly error: CodedError
  readonly retryAfterMs?: number
  constructor(error: CodedError, retryAfterMs?: number) {
    super(error.code)
    this.name = 'SyncHttpError'
    this.error = error
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs
  }
}

export interface SyncTransportOptions {
  /**
   * The account's server: scheme, host, optional port, and optional base path (such as
   * `https://host/api/greader.php`). Request paths are joined under the base path.
   */
  origin: string
  /** The account's strategy, or a factory given an unauthenticated sender (to sign in with). */
  auth: AuthOption
  /** For tests (undici `MockAgent`); the default connects through the guarded DNS lookup. */
  dispatcher?: Dispatcher
  /** The one host whose private or loopback addresses may be reached: the user's own server. */
  allowPrivateHost?: string | null
  /** Refuse plain http. Defaults to true; only a user's own server may turn it off. */
  requireHttps?: boolean
  /** The caller's signal (the sync's): aborting it stops the request in flight. */
  signal?: AbortSignal
  /** The clock for HTTP-date `Retry-After` values. */
  now?: () => number
}

const USER_AGENT = 'RavenReader/1.0 (+https://ravenreader.app)'
const ACCEPT = 'application/json, text/plain;q=0.9, */*;q=0.5'
/** The code `guardedLookup` in fetch.ts gives a refused local-network address. */
const PRIVATE_REFUSED = 'RAVEN_PRIVATE'
const MAX_RETRY_AFTER_MS = 24 * 60 * 60_000
const TIMEOUT_CODES = new Set([
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEDOUT'
])
/** Headers an adapter may not set: the transport owns the target, the framing and credentials. */
const RESERVED_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'expect',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-connection'
])
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const BAD_HEADER_VALUE = /[\r\n\0]/
const JSON_TYPE = /^\s*(?:application\/(?:[\w.-]+\+)?json|text\/json)\s*(?:;|$)/i

const fail = (error: CodedError, retryAfterMs?: number): SyncHttpError =>
  new SyncHttpError(error, retryAfterMs)

const abortError = (): DOMException => new DOMException('Aborted', 'AbortError')

/**
 * The wait a `Retry-After` value asks for, in ms: delta-seconds or an HTTP date measured from
 * `now`. Missing or unreadable values give the default; a date in the past is 0; at most a day.
 */
export function parseRetryAfter(value: string | undefined, now: number): number {
  const text = value?.trim() ?? ''
  let ms: number
  if (/^\d+$/.test(text)) ms = Number(text) * 1000
  else if (/[a-z]/i.test(text) && Number.isFinite(Date.parse(text))) {
    ms = Math.max(0, Date.parse(text) - now)
  } else return DEFAULT_RETRY_AFTER_MS
  return Math.min(ms, MAX_RETRY_AFTER_MS)
}

const bare = (host: string): string => host.toLowerCase().replace(/^\[|\]$/g, '')

/**
 * The host the connect-time guard lets through to private addresses: the origin's own host when
 * it is exactly `allowPrivateHost`, else null (no private address anywhere).
 */
export function scopedPrivateHost(
  origin: string,
  allowPrivateHost: string | null | undefined
): string | null {
  if (!allowPrivateHost) return null
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return null
  }
  return bare(url.hostname) === bare(allowPrivateHost) ? url.hostname : null
}

interface Base {
  origin: string
  basePath: string
}

function parseOrigin(
  raw: string,
  requireHttps: boolean,
  allowedHost: string | null
): Base | CodedError {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { code: 'not-web-address' }
  }
  const schemeOk = url.protocol === 'https:' || (url.protocol === 'http:' && !requireHttps)
  if (
    !schemeOk ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.hostname === ''
  ) {
    return { code: 'not-web-address' }
  }
  if (isPrivateHost(url.hostname) && url.hostname !== allowedHost) {
    return { code: 'private-network' }
  }
  return { origin: url.origin, basePath: url.pathname.replace(/\/+$/, '') }
}

/** The request's URL under the base, or null when the path could leave it. */
function urlFor(base: Base, req: SyncRequest): URL | null {
  const { path } = req
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null
  // eslint-disable-next-line no-control-regex
  if (/[\s\\?#\u0000-\u001f\u007f]/.test(path)) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return null
  }
  if (decoded.split(/[/\\]/).some((segment) => segment === '.' || segment === '..')) return null
  const url = new URL(base.origin + base.basePath + path)
  if (url.origin !== base.origin || !url.pathname.startsWith(`${base.basePath}/`)) return null
  for (const [key, value] of Object.entries(req.query ?? {})) {
    for (const v of Array.isArray(value) ? value : [value]) url.searchParams.append(key, v)
  }
  return url
}

function formBody(form: Record<string, string | string[]>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(form)) {
    for (const v of Array.isArray(value) ? value : [value]) params.append(key, v)
  }
  return params.toString()
}

/** Headers and body for a request, before credentials; null when the request is malformed. */
function prepare(req: SyncRequest): { headers: Record<string, string>; body?: string } | null {
  if (req.json !== undefined && req.form !== undefined) return null
  const headers: Record<string, string> = { 'user-agent': USER_AGENT, accept: ACCEPT }
  for (const [name, value] of Object.entries(req.headers ?? {})) {
    if (!HEADER_NAME.test(name) || typeof value !== 'string' || BAD_HEADER_VALUE.test(value)) {
      return null
    }
    const lower = name.toLowerCase()
    if (!RESERVED_HEADERS.has(lower)) headers[lower] = value
  }
  if (req.json !== undefined) {
    let body: string | undefined
    try {
      body = JSON.stringify(req.json)
    } catch {
      return null
    }
    if (body === undefined) return null
    headers['content-type'] = 'application/json; charset=utf-8'
    return { headers, body }
  }
  if (req.form !== undefined) {
    headers['content-type'] = 'application/x-www-form-urlencoded'
    return { headers, body: formBody(req.form) }
  }
  return { headers }
}

function causeCodes(error: unknown): string[] {
  const codes: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string') codes.push(code)
    current = (current as { cause?: unknown }).cause
  }
  return codes
}

function plainHeaders(raw: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue
    out[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value
  }
  return out
}

function decode(bytes: Buffer, contentType: string): string {
  const label = /;\s*charset\s*=\s*"?([\w.:-]+)"?/i.exec(contentType)?.[1]
  if (label) {
    try {
      return new TextDecoder(label).decode(bytes)
    } catch {
      // an unknown label falls back to UTF-8
    }
  }
  return new TextDecoder().decode(bytes)
}

const INTEGER_LITERAL = /^-?\d+$/

/**
 * JSON.parse that keeps integers beyond 2^53 exact: such a number comes back as its digits, a
 * string, so a 64-bit id never loses precision before an adapter sees it. Ids are strings at the
 * port anyway. Other numbers, including large non-integers, are parsed as usual.
 */
function parseJsonLossless(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' &&
    !Number.isSafeInteger(value) &&
    context?.source !== undefined &&
    INTEGER_LITERAL.test(context.source)
      ? context.source
      : value
  ) as unknown
}

function parseBody(bytes: Buffer, contentType: string): unknown {
  if (bytes.byteLength === 0) return null
  const text = decode(bytes, contentType)
  if (!JSON_TYPE.test(contentType)) return text
  if (text.trim() === '') return null
  try {
    return parseJsonLossless(text)
  } catch {
    throw fail({ code: 'sync-bad-response' })
  }
}

type BodyStream = AsyncIterable<Uint8Array> & { destroy(): unknown }

async function readCapped(body: BodyStream): Promise<Buffer> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > SYNC_MAX_BODY_BYTES) {
      body.destroy()
      throw fail({ code: 'too-large' })
    }
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

const agents = new Map<string | null, Agent>()
function agentFor(allowedHost: string | null): Agent {
  let agent = agents.get(allowedHost)
  if (!agent) {
    agent = new Agent({
      connect: {
        lookup: guardedLookup(allowedHost) as unknown as LookupFunction,
        timeout: SYNC_TIMEOUT_MS
      }
    })
    agents.set(allowedHost, agent)
  }
  return agent
}

interface Answer {
  status: number
  headers: Record<string, string>
  /** Read only for a 2xx. */
  bytes: Buffer | null
}

export function createSyncTransport(options: SyncTransportOptions): SyncHttp {
  const { signal: caller } = options
  const now = options.now ?? Date.now
  const allowedHost = scopedPrivateHost(options.origin, options.allowPrivateHost)
  const parsed = parseOrigin(options.origin, options.requireHttps ?? true, allowedHost)

  /** One HTTP exchange under its own time limit, joined with the caller's signal. */
  async function exchange(
    url: URL,
    method: SyncRequest['method'],
    headers: Record<string, string>,
    body: string | undefined
  ): Promise<Answer> {
    if (caller?.aborted) throw abortError()
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, SYNC_TIMEOUT_MS)
    const onAbort = (): void => controller.abort()
    caller?.addEventListener('abort', onAbort, { once: true })
    let stream: BodyStream | undefined
    let viaProxy = false
    try {
      // The connection is chosen per request: a test's dispatcher, the account's own private server
      // (always direct), or whatever the reader's proxy choice says.
      let dispatcher: Dispatcher
      if (options.dispatcher) dispatcher = options.dispatcher
      else if (allowedHost !== null && url.hostname === allowedHost)
        dispatcher = agentFor(allowedHost)
      else {
        const choice = await proxyRouter().choose(url.href, () => agentFor(allowedHost))
        dispatcher = choice.dispatcher
        viaProxy = choice.proxied
      }
      const res = await request(url, {
        method,
        headers,
        body,
        dispatcher,
        signal: controller.signal,
        // undici's request() follows no redirects, so a 3xx comes back as a status.
        headersTimeout: SYNC_TIMEOUT_MS,
        bodyTimeout: SYNC_TIMEOUT_MS
      })
      stream = res.body as unknown as BodyStream
      // Discarding an unread body (any non-2xx answer) makes undici emit an AbortError on it; with
      // no listener that is an uncaught exception. The answer is already decided, so ignore it.
      res.body.on('error', () => {})
      const answer: Answer = {
        status: res.statusCode,
        headers: plainHeaders(res.headers),
        bytes: null
      }
      if (answer.status >= 200 && answer.status < 300) {
        const declared = Number(answer.headers['content-length'])
        if (Number.isFinite(declared) && declared > SYNC_MAX_BODY_BYTES) {
          throw fail({ code: 'too-large' })
        }
        answer.bytes = await readCapped(stream)
      }
      return answer
    } catch (error) {
      if (caller?.aborted) throw abortError()
      if (error instanceof SyncHttpError) throw error
      if (error instanceof ProxyConfigError) throw fail({ code: 'proxy-config' })
      const codes = causeCodes(error)
      if (timedOut) throw fail({ code: 'timeout' })
      const proxyCode = viaProxy ? proxyErrorCode(error) : null
      if (proxyCode) throw fail({ code: proxyCode })
      if (codes.some((c) => TIMEOUT_CODES.has(c))) throw fail({ code: 'timeout' })
      if (codes.includes(PRIVATE_REFUSED)) throw fail({ code: 'private-network' })
      throw fail({ code: 'network' })
    } finally {
      clearTimeout(timer)
      caller?.removeEventListener('abort', onAbort)
      try {
        stream?.destroy()
      } catch {
        // already closed
      }
    }
  }

  /** Maps a status that isn't success; returns the 304 or 2xx answer unchanged. */
  function answerOf(answer: Answer): SyncResponse {
    const { status } = answer
    if (status === 304) return { status, headers: answer.headers, body: null, notModified: true }
    if (status >= 200 && status < 300) {
      const type = answer.headers['content-type'] ?? ''
      return {
        status,
        headers: answer.headers,
        body: parseBody(answer.bytes ?? Buffer.alloc(0), type),
        notModified: false
      }
    }
    if (status === 401 || status === 403) throw fail({ code: 'sync-auth' })
    if (status === 429) {
      throw fail({ code: 'sync-rate-limit' }, parseRetryAfter(answer.headers['retry-after'], now()))
    }
    if (status === 503) {
      throw fail({ code: 'sync-server' }, parseRetryAfter(answer.headers['retry-after'], now()))
    }
    if (status >= 500 && status <= 599) throw fail({ code: 'sync-server' })
    throw fail({ code: 'http', status })
  }

  /** The URL of a request; throws a code when the origin or the path can't be used. */
  function target(req: SyncRequest): URL {
    if ('code' in parsed) throw fail(parsed)
    const url = urlFor(parsed, req)
    if (!url) throw fail({ code: 'not-web-address' })
    return url
  }

  /** A request with no credentials, for a strategy's own sign-in calls. */
  async function send(req: SyncRequest): Promise<SyncResponse> {
    const url = target(req)
    const prepared = prepare({ ...req, writeToken: undefined })
    if (!prepared) throw fail({ code: 'check-failed' })
    return answerOf(await exchange(url, req.method, prepared.headers, prepared.body))
  }

  const auth: AuthStrategy = typeof options.auth === 'function' ? options.auth(send) : options.auth

  /** Asks the strategy to renew once; a coded failure of its own (say, offline) passes through. */
  async function renew(): Promise<boolean> {
    try {
      return (await auth.onUnauthorized()) === true
    } catch (error) {
      if (error instanceof SyncHttpError) throw error
      if (caller?.aborted) throw abortError()
      return false
    }
  }

  async function credentials(base: Record<string, string>): Promise<Record<string, string>> {
    const headers = { ...base }
    try {
      await auth.apply(headers)
    } catch (error) {
      if (error instanceof SyncHttpError) throw error
      if (caller?.aborted) throw abortError()
      throw fail({ code: 'sync-auth' })
    }
    return headers
  }

  /** The request with the strategy's write fields merged into its form, over the adapter's. */
  async function withWriteFields(req: SyncRequest): Promise<SyncRequest> {
    if (!req.writeToken) return req
    if (req.json !== undefined) throw fail({ code: 'check-failed' })
    if (!auth.writeFields) throw fail({ code: 'sync-auth' })
    let fields: Record<string, string>
    try {
      fields = await auth.writeFields()
    } catch (error) {
      if (error instanceof SyncHttpError) throw error
      if (caller?.aborted) throw abortError()
      throw fail({ code: 'sync-auth' })
    }
    return { ...req, form: { ...(req.form ?? {}), ...fields } }
  }

  const http: SyncHttp = {
    async request(req: SyncRequest): Promise<SyncResponse> {
      const url = target(req)
      if (!prepare({ ...req, writeToken: undefined })) throw fail({ code: 'check-failed' })
      if (req.writeToken && req.json !== undefined) throw fail({ code: 'check-failed' })

      let renewed = false
      for (;;) {
        const prepared = prepare(await withWriteFields(req))
        if (!prepared) throw fail({ code: 'check-failed' })
        const headers = await credentials(prepared.headers)
        const answer = await exchange(url, req.method, headers, prepared.body)
        if ((answer.status === 401 || answer.status === 403) && !renewed) {
          renewed = true
          if (await renew()) continue
        }
        return answerOf(answer)
      }
    }
  }
  return Object.freeze(http)
}
