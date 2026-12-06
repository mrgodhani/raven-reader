// The AI transport: HTTPS only, to the four provider hosts, through the guarded DNS lookup, with
// no redirects, hard limits and an AbortSignal. Request headers (which carry the key) are never
// put in an error: everything thrown here is a TransportHttpError or a TransportFailure, built
// from a status or a code and nothing else.
import type { LookupFunction } from 'node:net'
import { Agent, request, type Dispatcher } from 'undici'
import { AI_PROVIDERS } from '../../shared/ai/types'
import { PROVIDER_INFO } from '../../shared/ai/providers'
import type { CodedError } from '../../shared/errors'
import { guardedLookup } from '../fetch'
import { ProxyConfigError, proxyErrorCode } from '../proxy/errors'
import { proxyRouter } from '../proxy/router'
import type { HttpRequest, SseEvent } from './adapters/types'
import { parseSse } from './sse'

export interface Transport {
  getJson(req: HttpRequest, signal?: AbortSignal): Promise<{ status: number; json: unknown }>
  /** Yields events for a 2xx; throws TransportHttpError { status, body } otherwise. */
  stream(req: HttpRequest, signal: AbortSignal): AsyncIterable<SseEvent>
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
  constructor(error: CodedError) {
    super(error.code)
    this.name = 'TransportFailure'
    this.error = error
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
  maxJsonBytes: number
}

export const DEFAULT_LIMITS: TransportLimits = {
  connectMs: 10_000,
  firstEventMs: 60_000,
  idleMs: 60_000,
  totalMs: 5 * 60_000,
  jsonMs: 30_000,
  maxStreamBytes: 512 * 1024,
  // An OpenRouter list is large; this only stops a runaway body.
  maxJsonBytes: 8 * 1024 * 1024
}

const ERROR_BODY_BYTES = 64 * 1024

export interface RawResponse {
  status: number
  body: AsyncIterable<Uint8Array>
  /** Releases the connection. */
  close(): void
}

export type Send = (req: HttpRequest, signal: AbortSignal) => Promise<RawResponse>

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(AI_PROVIDERS.map((p) => PROVIDER_INFO[p].host))

/** The request must be https, to one of the four hosts, with no credentials or custom port. */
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

async function readCapped(body: AsyncIterable<Uint8Array>, max: number): Promise<string | null> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > max) return null
    parts.push(chunk)
  }
  return new TextDecoder().decode(Buffer.concat(parts))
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
 * The real send. With a `dispatcher` (tests) it uses that; otherwise each request picks its own
 * connection: direct through the guarded lookup, or the reader's proxy. A proxy that is wanted and
 * can't be used is a coded failure, never a direct connection.
 */
function defaultSend(dispatcher: Dispatcher | undefined, limits: TransportLimits): Send {
  let direct: Agent | undefined
  const directAgent = (): Agent =>
    (direct ??= new Agent({
      connect: {
        lookup: guardedLookup(null) as unknown as LookupFunction,
        timeout: limits.connectMs
      }
    }))
  return async (req, signal) => {
    let proxied = false
    try {
      let use = dispatcher
      if (!use) {
        const choice = await proxyRouter().choose(req.url, directAgent)
        use = choice.dispatcher
        proxied = choice.proxied
      }
      const res = await request(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        dispatcher: use,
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
      if (error instanceof ProxyConfigError) throw new TransportFailure({ code: 'proxy-config' })
      const code = proxied && !signal.aborted ? proxyErrorCode(error) : null
      if (code) throw new TransportFailure({ code })
      throw error
    }
  }
}

export function createTransport(
  options: { dispatcher?: Dispatcher; limits?: Partial<TransportLimits>; send?: Send } = {}
): Transport {
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const send = options.send ?? defaultSend(options.dispatcher, limits)

  async function* bytesOf(res: RawResponse, guard: Guard, max: number): AsyncGenerator<Uint8Array> {
    let size = 0
    for await (const chunk of res.body) {
      guard.touch()
      size += chunk.byteLength
      if (size > max) throw new TransportFailure({ code: 'too-large' })
      yield chunk
    }
  }

  async function failOnStatus(res: RawResponse): Promise<void> {
    if (res.status >= 200 && res.status < 300) return
    let text: string | null = null
    try {
      text = await readCapped(res.body, ERROR_BODY_BYTES)
    } catch {
      // the status alone is enough
    }
    throw new TransportHttpError(res.status, parseBody(text))
  }

  return {
    async getJson(req, signal) {
      assertAllowed(req.url)
      const guard = createGuard(
        { first: limits.jsonMs, idle: limits.jsonMs, total: limits.jsonMs },
        signal
      )
      let res: RawResponse | undefined
      try {
        res = await send(req, guard.signal)
        await failOnStatus(res)
        const text = await readCapped(res.body, limits.maxJsonBytes)
        if (text === null) throw new TransportFailure({ code: 'too-large' })
        try {
          return { status: res.status, json: JSON.parse(text) as unknown }
        } catch {
          throw new TransportFailure({ code: 'network' })
        }
      } catch (error) {
        if (error instanceof TransportHttpError) throw error
        if (guard.stoppedByCaller) throw new DOMException('Aborted', 'AbortError')
        throw new TransportFailure(guard.classify(error))
      } finally {
        res?.close()
        guard.dispose()
      }
    },

    async *stream(req, signal) {
      assertAllowed(req.url)
      const guard = createGuard(
        { first: limits.firstEventMs, idle: limits.idleMs, total: limits.totalMs },
        signal
      )
      let res: RawResponse | undefined
      try {
        res = await send(req, guard.signal)
        await failOnStatus(res)
        yield* parseSse(bytesOf(res, guard, limits.maxStreamBytes))
      } catch (error) {
        if (error instanceof TransportHttpError) throw error
        // Stopping is never an error: the caller keeps what it already has.
        if (guard.stoppedByCaller) return
        throw new TransportFailure(guard.classify(error))
      } finally {
        res?.close()
        guard.dispose()
      }
    }
  }
}
