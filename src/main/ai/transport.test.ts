// @vitest-environment node
import { inspect } from 'node:util'
import { MockAgent } from 'undici'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProxyPrefs } from '../../shared/types'
import { createProxyRouter, useProxyRouter } from '../proxy/router'
import { closedPort, startHttpProxy, startOrigin, startSocks5 } from '../proxy/testing/servers'
import type { HttpRequest, SseEvent } from './adapters/types'
import {
  TransportFailure,
  TransportHttpError,
  createTransport,
  type RawResponse,
  type Send
} from './transport'

const KEY = 'sk-test-SECRET-0123456789'
const enc = new TextEncoder()

const post = (url: string): HttpRequest => ({
  method: 'POST',
  url,
  headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
  body: '{}'
})
const get = (url: string): HttpRequest => ({
  method: 'GET',
  url,
  headers: { 'x-api-key': KEY }
})

async function drain(it: AsyncIterable<SseEvent>): Promise<SseEvent[]> {
  const out: SseEvent[] = []
  for await (const e of it) out.push(e)
  return out
}

/** Everything a caller could read off an error: message, stack, own properties, inspect. */
function everything(error: unknown): string {
  const own = Object.getOwnPropertyNames(error as object).map((k) =>
    String((error as Record<string, unknown>)[k])
  )
  return [String(error), (error as Error).stack, inspect(error, { depth: 6 }), ...own].join('\n')
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (e) {
    return e
  }
  throw new Error('expected a rejection')
}

describe('transport: what it refuses before connecting', () => {
  const send = vi.fn()
  const transport = createTransport({ send: send as unknown as Send })
  beforeEach(() => send.mockClear())

  it.each([
    'https://example.com/v1/models',
    'http://api.openai.com/v1/models',
    'https://api.openai.com.evil.test/v1/models',
    'https://user:pw@api.openai.com/v1/models',
    'https://api.openai.com:8443/v1/models',
    'ftp://api.openai.com/x',
    'not a url',
    'https://127.0.0.1/v1/models'
  ])('refuses %s', async (url) => {
    const e1 = await caught(transport.getJson(get(url)))
    expect(e1).toBeInstanceOf(TransportFailure)
    expect((e1 as TransportFailure).error).toEqual({ code: 'not-web-address' })
    const e2 = await caught(drain(transport.stream(post(url), new AbortController().signal)))
    expect(e2).toBeInstanceOf(TransportFailure)
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    'https://api.anthropic.com/v1/models',
    'https://generativelanguage.googleapis.com/v1beta/models',
    'https://api.openai.com/v1/models',
    'https://openrouter.ai/api/v1/models/user'
  ])('allows %s', async (url) => {
    send.mockResolvedValue({
      status: 200,
      body: (async function* () {
        yield enc.encode('{}')
      })(),
      close: () => undefined
    } satisfies RawResponse)
    await expect(transport.getJson(get(url))).resolves.toEqual({ status: 200, json: {} })
  })
})

describe('transport over a mocked network', () => {
  let agent: MockAgent
  beforeEach(() => {
    agent = new MockAgent()
    agent.disableNetConnect()
  })
  afterEach(() => agent.close())

  it('gets JSON, sending the key only in a header', async () => {
    let seen: { path: string; headers: unknown } | undefined
    agent
      .get('https://api.anthropic.com')
      .intercept({ path: /^\/v1\/models/, method: 'GET' })
      .reply(200, (opts) => {
        seen = { path: opts.path, headers: opts.headers }
        return { data: [] }
      })
    const t = createTransport({ dispatcher: agent })
    const res = await t.getJson(get('https://api.anthropic.com/v1/models?limit=1000'))
    expect(res).toEqual({ status: 200, json: { data: [] } })
    expect(seen?.path).toBe('/v1/models?limit=1000')
    expect(JSON.stringify(seen?.headers)).toContain(KEY)
  })

  it('streams events from a 2xx', async () => {
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/responses', method: 'POST' })
      .reply(200, 'event: a\ndata: 1\n\ndata: 2\n\n', {
        headers: { 'content-type': 'text/event-stream' }
      })
    const t = createTransport({ dispatcher: agent })
    const events = await drain(
      t.stream(post('https://api.openai.com/v1/responses'), new AbortController().signal)
    )
    expect(events).toEqual([{ event: 'a', data: '1' }, { data: '2' }])
  })

  it('throws TransportHttpError with the parsed JSON body for a non-2xx', async () => {
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/responses', method: 'POST' })
      .reply(429, { error: { code: 'insufficient_quota' } })
    const t = createTransport({ dispatcher: agent })
    const e = await caught(
      drain(t.stream(post('https://api.openai.com/v1/responses'), new AbortController().signal))
    )
    expect(e).toBeInstanceOf(TransportHttpError)
    expect((e as TransportHttpError).status).toBe(429)
    expect((e as TransportHttpError).body).toEqual({ error: { code: 'insufficient_quota' } })
    expect(everything(e)).not.toContain(KEY)
  })

  it('keeps an unparseable error body as text', async () => {
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/models', method: 'GET' })
      .reply(502, '<html>bad gateway</html>')
    const e = await caught(
      createTransport({ dispatcher: agent }).getJson(get('https://api.openai.com/v1/models'))
    )
    expect((e as TransportHttpError).body).toBe('<html>bad gateway</html>')
  })

  it('never follows a redirect: a 3xx throws', async () => {
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/models', method: 'GET' })
      .reply(302, '', { headers: { location: 'https://evil.test/steal' } })
    const t = createTransport({ dispatcher: agent })
    const e = await caught(t.getJson(get('https://api.openai.com/v1/models')))
    expect(e).toBeInstanceOf(TransportHttpError)
    expect((e as TransportHttpError).status).toBe(302)
    const s = await caught(
      drain(t.stream(post('https://api.openai.com/v1/models'), new AbortController().signal))
    )
    expect(s).toBeInstanceOf(Error)
  })

  it('maps a connection failure to network, with no header value in the error', async () => {
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/models', method: 'GET' })
      .replyWithError(new Error(`connect refused with ${KEY}`))
    const e = await caught(
      createTransport({ dispatcher: agent }).getJson(get('https://api.openai.com/v1/models'))
    )
    expect(e).toBeInstanceOf(TransportFailure)
    expect((e as TransportFailure).error).toEqual({ code: 'network' })
    expect(everything(e)).not.toContain(KEY)
  })

  it('treats a 2xx that is not JSON as network', async () => {
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/models', method: 'GET' })
      .reply(200, 'hello')
    const e = await caught(
      createTransport({ dispatcher: agent }).getJson(get('https://api.openai.com/v1/models'))
    )
    expect((e as TransportFailure).error).toEqual({ code: 'network' })
  })
})

describe('transport limits', () => {
  afterEach(() => vi.useRealTimers())

  /** A response whose body is whatever the test pushes, and which ends when the signal aborts. */
  function scripted() {
    let closed = false
    const queue: (Uint8Array | null)[] = []
    let wake: (() => void) | null = null
    const push = (c: Uint8Array | null): void => {
      queue.push(c)
      wake?.()
    }
    const send: Send = async (_req, signal) => {
      async function* body(): AsyncGenerator<Uint8Array> {
        for (;;) {
          if (signal.aborted) throw new Error('aborted')
          const next = queue.shift()
          if (next === null) return
          if (next) {
            yield next
            continue
          }
          await new Promise<void>((resolve) => {
            wake = resolve
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
          wake = null
        }
      }
      return { status: 200, body: body(), close: () => (closed = true) }
    }
    return { send, push, isClosed: () => closed }
  }

  it('times out when no event arrives for 60 s', async () => {
    vi.useFakeTimers()
    const s = scripted()
    const t = createTransport({ send: s.send })
    const result = caught(
      drain(t.stream(post('https://api.openai.com/v1/responses'), new AbortController().signal))
    )
    await vi.advanceTimersByTimeAsync(59_999)
    s.push(enc.encode('data: 1\n\n'))
    await vi.advanceTimersByTimeAsync(59_999) // the gap restarts at each chunk
    s.push(enc.encode('data: 2\n\n'))
    await vi.advanceTimersByTimeAsync(60_001)
    const e = (await result) as TransportFailure
    expect(e.error).toEqual({ code: 'timeout' })
    expect(s.isClosed()).toBe(true)
  })

  it('times out at 5 minutes in total, even while events keep coming', async () => {
    vi.useFakeTimers()
    const s = scripted()
    const t = createTransport({ send: s.send })
    const result = caught(
      drain(t.stream(post('https://api.openai.com/v1/responses'), new AbortController().signal))
    )
    for (let i = 0; i < 6; i++) {
      s.push(enc.encode(`data: ${i}\n\n`))
      await vi.advanceTimersByTimeAsync(55_000)
    }
    expect(((await result) as TransportFailure).error).toEqual({ code: 'timeout' })
  })

  it('cuts a stream over 512 KB with too-large, after delivering what came before', async () => {
    const s = scripted()
    const t = createTransport({ send: s.send })
    const seen: string[] = []
    s.push(enc.encode('data: first\n\n'))
    s.push(new Uint8Array(512 * 1024).fill(97))
    s.push(null)
    const e = await caught(
      (async () => {
        for await (const ev of t.stream(
          post('https://api.openai.com/v1/responses'),
          new AbortController().signal
        )) {
          seen.push(ev.data)
        }
      })()
    )
    expect(seen).toEqual(['first'])
    expect((e as TransportFailure).error).toEqual({ code: 'too-large' })
    expect(s.isClosed()).toBe(true)
  })

  it('a caller abort ends the iteration with no error and closes the connection', async () => {
    const s = scripted()
    const t = createTransport({ send: s.send })
    const controller = new AbortController()
    const seen: string[] = []
    const done = (async () => {
      for await (const ev of t.stream(
        post('https://api.openai.com/v1/responses'),
        controller.signal
      )) {
        seen.push(ev.data)
        controller.abort()
      }
    })()
    s.push(enc.encode('data: one\n\n'))
    s.push(enc.encode('data: two\n\n'))
    await expect(done).resolves.toBeUndefined()
    expect(seen).toEqual(['one'])
    expect(s.isClosed()).toBe(true)
  })

  it('an abort before the request is sent ends quietly', async () => {
    const s = scripted()
    const t = createTransport({ send: s.send })
    const controller = new AbortController()
    controller.abort()
    await expect(
      drain(t.stream(post('https://api.openai.com/v1/responses'), controller.signal))
    ).resolves.toEqual([])
  })

  it('getJson rejects with an AbortError when the caller aborts', async () => {
    const s = scripted()
    const t = createTransport({ send: s.send })
    const controller = new AbortController()
    const result = caught(t.getJson(get('https://api.openai.com/v1/models'), controller.signal))
    controller.abort()
    const e = (await result) as Error
    expect(e.name).toBe('AbortError')
  })
})

describe('AI transport through a proxy', () => {
  const cleanup: (() => Promise<void>)[] = []
  afterEach(async () => {
    useProxyRouter(null)
    for (const c of cleanup.splice(0)) await c()
  })
  const track = <T extends { close(): Promise<void> }>(s: T): T => {
    cleanup.push(s.close)
    return s
  }
  const prefs = (over: Partial<ProxyPrefs>): ProxyPrefs => ({
    mode: 'manual',
    protocol: 'http',
    host: '127.0.0.1',
    port: 1,
    username: '',
    hasPassword: false,
    bypass: 'localhost, 127.0.0.1',
    ...over
  })
  function install(p: ProxyPrefs, password?: string): void {
    const router = createProxyRouter({
      getPassword: async () => password,
      resolveSystem: async () => 'DIRECT'
    })
    router.setPrefs(p)
    useProxyRouter(router)
    cleanup.push(() => router.close())
  }
  const URL_ = 'https://api.anthropic.com/v1/models'
  const failure = async (promise: Promise<unknown>): Promise<TransportFailure> => {
    const e = await promise.catch((x: unknown) => x)
    expect(e).toBeInstanceOf(TransportFailure)
    return e as TransportFailure
  }

  it('asks the proxy to tunnel to the provider’s host, and never connects directly', async () => {
    const origin = track(await startOrigin()) // plain http: the TLS hello fails, which is fine here
    const proxy = track(await startHttpProxy(origin.port))
    install(prefs({ port: proxy.port }))
    await failure(createTransport().getJson(get(URL_)))
    expect(proxy.seen.connects).toEqual(['api.anthropic.com:443'])
  })

  it('goes through a SOCKS5 proxy by host name', async () => {
    const origin = track(await startOrigin())
    const proxy = track(await startSocks5(origin.port))
    install(prefs({ protocol: 'socks5', port: proxy.port }))
    await failure(createTransport().getJson(get(URL_)))
    expect(proxy.seen.targets).toEqual(['api.anthropic.com:443'])
  })

  it('gives proxy-unreachable, proxy-auth and proxy-config as the failure code', async () => {
    install(prefs({ port: await closedPort() }))
    expect((await failure(createTransport().getJson(get(URL_)))).error).toEqual({
      code: 'proxy-unreachable'
    })
    const origin = track(await startOrigin())
    const proxy = track(await startHttpProxy(origin.port, { username: 'u', password: 'right' }))
    install(prefs({ port: proxy.port, username: 'u', hasPassword: true }), 'wrong-pw')
    const refused = await failure(
      drain(createTransport().stream(post(URL_), new AbortController().signal))
    )
    expect(refused.error).toEqual({ code: 'proxy-auth' })
    expect(everything(refused)).not.toContain('wrong-pw')
    expect(everything(refused)).not.toContain(KEY)
    install(prefs({ host: '' }))
    expect((await failure(createTransport().getJson(get(URL_)))).error).toEqual({
      code: 'proxy-config'
    })
  })

  it('does not treat the caller stopping as a proxy failure', async () => {
    install(prefs({ port: await closedPort() }))
    const controller = new AbortController()
    controller.abort()
    const events = await drain(createTransport().stream(post(URL_), controller.signal))
    expect(events).toEqual([])
  })
})
