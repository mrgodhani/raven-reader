// The AI transport: HTTPS only, to the hosted providers' hosts, through the guarded DNS lookup, with
// no redirects, hard limits and an AbortSignal. Request headers (which carry the key) are never
// put in an error: everything thrown here is a TransportHttpError or a TransportFailure, built
// from a status or a code and nothing else.
import { request, type Dispatcher } from 'undici'
import { HOSTED_PROVIDERS, PROVIDER_INFO } from '../../shared/ai/providers'
import type { CodedError } from '../../shared/errors'
import { BodyTooLarge, cappedChunks, readCapped } from '../net/body'
import { openLease, type LeaseScope } from '../net/lease'
import type { HttpRequest, SseEvent } from './adapters/types'
import { parseNdjson } from './ndjson'
import { parseSse } from './sse'

/**
 * Per-call limits for `getJson`. Each falls back to the transport's own (`maxJsonBytes`, `jsonMs`)
 * unless it is a positive finite number, and is clamped to `JSON_CEILING`.
 */
export interface JsonOptions {
  /** Response bytes the reply may carry before it fails `too-large`. */
  maxBytes?: number
  /** For the whole call, from sending to the last byte; past it the call fails `timeout`. */
  timeoutMs?: number
}

/** The most a caller may ask of `getJson`, so a bad value can never remove the protection. */
export const JSON_CEILING = { maxBytes: 32 * 1024 * 1024, timeoutMs: 5 * 60_000 } as const

/** How a provider writes its stream; each line of `ndjson` arrives as one event's data. */
export type StreamFormat = 'sse' | 'ndjson'

export interface Transport {
  getJson(
    req: HttpRequest,
    signal?: AbortSignal,
    options?: JsonOptions
  ): Promise<{ status: number; json: unknown }>
  /** Yields events for a 2xx; throws TransportHttpError { status, body } otherwise. */
  stream(req: HttpRequest, signal: AbortSignal, format?: StreamFormat): AsyncIterable<SseEvent>
}

/** A response with an error status. The body is parsed as JSON when it can be. */
export class TransportHttpError extends Error {
  readonly status: number
  readonly body: unknown
  constructor(status: number, body: unknown) {
    super(`HTTP ${status}`)
    this.name = 'TransportHttpError'
    this.status = status
    this.body = body
  }
}

/** The request never produced an answer: a code from the shared list, never a sentence. */
export class TransportFailure extends Error {
  readonly error: CodedError
  /** Whether the server had begun to answer: false means nothing is known to be there. */
  readonly answered: boolean
  constructor(error: CodedError, answered = false) {
    super(error.code)
    this.name = 'TransportFailure'
    this.error = error
    this.answered = answered
  }
}

export interface TransportLimits {
  /** To open the connection. */
  connectMs: number
  /** From sending the request to the first bytes of the stream. */
  firstEventMs: number
  /** Between one chunk of the stream and the next. */
  idleMs: number
  /** For the whole stream. */
  totalMs: number
  /** For a non-streaming call (the models list). */
  jsonMs: number
  /** Response text a stream may carry before it is cut. */
  maxStreamBytes: number
  /** The same for `ndjson`: every token has an envelope of its own, so it is many times its text. */
  maxNdjsonBytes: number
  maxJsonBytes: number
}

export const DEFAULT_LIMITS: TransportLimits = {
  connectMs: 10_000,
  firstEventMs: 60_000,
  idleMs: 60_000,
  totalMs: 5 * 60_000,
  jsonMs: 30_000,
  maxStreamBytes: 512 * 1024,
  maxNdjsonBytes: 8 * 1024 * 1024,
  // An OpenRouter list is large; this only stops a runaway body.
  maxJsonBytes: 8 * 1024 * 1024
}

const ERROR_BODY_BYTES = 64 * 1024

/** A positive finite number, clamped to the ceiling; anything else gives the fallback. */
function perCall(value: unknown, fallback: number, ceiling: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback
  return Math.min(value, ceiling)
}

export interface RawResponse {
  status: number
  body: AsyncIterable<Uint8Array>
  /** Releases the connection. */
  close(): void
}

export type Send = (req: HttpRequest, signal: AbortSignal) => Promise<RawResponse>

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(
  HOSTED_PROVIDERS.map((p) => PROVIDER_INFO[p].host)
)

/** The request must be https, to a hosted provider's host, with no credentials or custom port. */
export function assertAllowed(rawUrl: string): void {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new TransportFailure({ code: 'not-web-address' })
  }
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    !ALLOWED_HOSTS.has(url.hostname)
  ) {
    throw new TransportFailure({ code: 'not-web-address' })
  }
}

/** Time limits and the caller's signal, joined into one signal; remembers why it fired. */
interface Guard {
  signal: AbortSignal
  /** Data arrived: the next gap is measured from now. */
  touch(): void
  readonly stoppedByCaller: boolean
  classify(error: unknown): CodedError
  dispose(): void
}

function createGuard(
  limits: { first: number; idle: number; total: number },
  caller?: AbortSignal
): Guard {
  const controller = new AbortController()
  let timedOut = false
  let callerAborted = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const fireTimeout = (): void => {
    timedOut = true
    controller.abort()
  }
  const onCaller = (): void => {
    callerAborted = true
    controller.abort()
  }
  const total = setTimeout(fireTimeout, limits.total)
  idleTimer = setTimeout(fireTimeout, limits.first)
  if (caller?.aborted) onCaller()
  else caller?.addEventListener('abort', onCaller, { once: true })

  return {
    signal: controller.signal,
    /** Data arrived: the next gap is measured from now. */
    touch(): void {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(fireTimeout, limits.idle)
    },
    get stoppedByCaller(): boolean {
      return callerAborted
    },
    classify(error: unknown): CodedError {
      if (error instanceof TransportFailure) return error.error
      if (timedOut) return { code: 'timeout' }
      return { code: 'network' }
    },
    dispose(): void {
      clearTimeout(total)
      clearTimeout(idleTimer)
      caller?.removeEventListener('abort', onCaller)
    }
  }
}

/** The body as text, or null when it is over the cap. */
async function readText(body: AsyncIterable<Uint8Array>, max: number): Promise<string | null> {
  const bytes = await readCapped(body, max, 'null')
  return bytes === null ? null : new TextDecoder().decode(bytes)
}

function parseBody(text: string | null): unknown {
  if (text === null) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text.slice(0, 2000)
  }
}

/**
 * The real send. With a `dispatcher` (tests) it uses that; otherwise each request leases its own
 * connection: direct through the guarded lookup, or the reader's proxy. A proxy that is wanted and
 * can't be used is a coded failure, never a direct connection.
 */
function defaultSend(
  dispatcher: Dispatcher | undefined,
  limits: TransportLimits,
  scopeOf: (url: URL) => LeaseScope
): Send {
  return async (req, signal) => {
    // The guard owns the time limits, so the lease has no deadline of its own; its "caller" is the
    // guard's signal, which also fires for a guard timeout or the real caller.
    const url = new URL(req.url)
    const lease = openLease(
      url,
      { ...scopeOf(url), connectMs: limits.connectMs },
      { caller: signal, dispatcher }
    )
    try {
      const { dispatcher: use } = await lease.route()
      const res = await request(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        dispatcher: use,
        // The guard's signal, not the lease's, so the body stays tied to the guard after we return.
        signal,
        // undici's request() follows no redirects, so a 3xx comes back as a status. The guard owns the
        // time limits; undici's own are left wide.
        headersTimeout: limits.totalMs,
        bodyTimeout: limits.totalMs
      })
      // Closing an unread body makes undici emit an AbortError on it; with no listener that is an
      // uncaught exception. Whoever closes it has already decided the outcome.
      res.body.on('error', () => {})
      return {
        status: res.statusCode,
        body: res.body as AsyncIterable<Uint8Array>,
        close: () => {
          res.body.destroy()
        }
      }
    } catch (error) {
      const code = lease.classify(error)
      // The guard's signal fired (a timeout or the caller): the guard decides which.
      if (code === 'caller-abort') throw error
      throw new TransportFailure({ code })
    } finally {
      lease.release()
    }
  }
}

export interface TransportOptions {
  dispatcher?: Dispatcher
  limits?: Partial<TransportLimits>
  send?: Send
}

/** The transport to the hosted providers. */
export function createTransport(options: TransportOptions = {}): Transport {
  return buildTransport(options, {
    limits: DEFAULT_LIMITS,
    assert: assertAllowed,
    scopeOf: () => ({ privateHost: null })
  })
}

/** Where a transport may go. The hosted and the local one share everything but this. */
export interface TransportPolicy {
  limits: TransportLimits
  /** Throws a TransportFailure for an address this transport may not reach. */
  assert(url: string): void
  scopeOf(url: URL): LeaseScope
}

export function buildTransport(options: TransportOptions, policy: TransportPolicy): Transport {
  const limits = { ...policy.limits, ...options.limits }
  const send = options.send ?? defaultSend(options.dispatcher, limits, policy.scopeOf)

  async function* bytesOf(res: RawResponse, guard: Guard, max: number): AsyncGenerator<Uint8Array> {
    try {
      for await (const chunk of cappedChunks(res.body, max)) {
        guard.touch()
        yield chunk
      }
    } catch (error) {
      if (error instanceof BodyTooLarge) throw new TransportFailure({ code: 'too-large' })
      throw error
    }
  }

  async function failOnStatus(res: RawResponse): Promise<void> {
    if (res.status >= 200 && res.status < 300) return
    let text: string | null = null
    try {
      text = await readText(res.body, ERROR_BODY_BYTES)
    } catch {
      // the status alone is enough
    }
    throw new TransportHttpError(res.status, parseBody(text))
  }

  return {
    async getJson(req, signal, options = {}) {
      policy.assert(req.url)
      const maxBytes = perCall(options.maxBytes, limits.maxJsonBytes, JSON_CEILING.maxBytes)
      const timeoutMs = perCall(options.timeoutMs, limits.jsonMs, JSON_CEILING.timeoutMs)
      const guard = createGuard({ first: timeoutMs, idle: timeoutMs, total: timeoutMs }, signal)
      let res: RawResponse | undefined
      try {
        res = await send(req, guard.signal)
        await failOnStatus(res)
        const text = await readText(res.body, maxBytes)
        if (text === null) throw new TransportFailure({ code: 'too-large' })
        try {
          return { status: res.status, json: JSON.parse(text) as unknown }
        } catch {
          throw new TransportFailure({ code: 'network' })
        }
      } catch (error) {
        if (error instanceof TransportHttpError) throw error
        if (guard.stoppedByCaller) throw new DOMException('Aborted', 'AbortError')
        throw new TransportFailure(guard.classify(error), res !== undefined)
      } finally {
        res?.close()
        guard.dispose()
      }
    },

    async *stream(req, signal, format = 'sse') {
      policy.assert(req.url)
      const guard = createGuard(
        { first: limits.firstEventMs, idle: limits.idleMs, total: limits.totalMs },
        signal
      )
      let res: RawResponse | undefined
      try {
        res = await send(req, guard.signal)
        await failOnStatus(res)
        const parse = format === 'ndjson' ? parseNdjson : parseSse
        const cap = format === 'ndjson' ? limits.maxNdjsonBytes : limits.maxStreamBytes
        yield* parse(bytesOf(res, guard, cap))
      } catch (error) {
        if (error instanceof TransportHttpError) throw error
        // Stopping is never an error: the caller keeps what it already has.
        if (guard.stoppedByCaller) return
        throw new TransportFailure(guard.classify(error), res !== undefined)
      } finally {
        res?.close()
        guard.dispose()
      }
    }
  }
}
