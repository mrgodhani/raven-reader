// @vitest-environment node
import { createServer } from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { inspect } from 'node:util'
import { Agent, MockAgent, errors } from 'undici'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RAVEN_PRIVATE } from '../net/address'
import type { NetCode } from '../net/classify'
import { runConnectionContract, type Outcome } from '../net/contract'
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

const NET_CODES = [
  'timeout',
  'network',
  'private-network',
  'proxy-config',
  'proxy-unreachable',
  'proxy-auth',
  'too-large'
] as const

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

  it('lets Ollama Cloud’s lines run to 8 MB, where every token has an envelope', async () => {
    const line = `${JSON.stringify({ message: { role: 'assistant', content: ' word' }, pad: 'x'.repeat(80) })}\n`
    const lines = 8_000
    expect(line.length * lines).toBeGreaterThan(512 * 1024)
    const chat = post('https://ollama.com/api/chat')
    const over = (count: number) =>
      createTransport({
        send: async () => ({
          status: 200,
          body: (async function* () {
            for (let sent = 0; sent < count; sent += 1_000) yield enc.encode(line.repeat(1_000))
          })(),
          close: () => undefined
        })
      }).stream(chat, new AbortController().signal, 'ndjson')
    expect(await drain(over(lines))).toHaveLength(lines)
    const e = await caught(drain(over(80_000)))
    expect((e as TransportFailure).error).toEqual({ code: 'too-large' })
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

describe('AI transport: the guard on the real connection', () => {
  afterEach(() => useProxyRouter(null))
  const URL_ = 'https://api.openai.com/v1/responses'

  it('ends a proxied route that never answers by firstEventMs: timeout, not proxy-unreachable', async () => {
    const mock = new MockAgent()
    mock.disableNetConnect()
    mock
      .get('https://api.openai.com')
      .intercept({ path: '/v1/responses', method: 'POST' })
      .reply(200, '')
      .delay(10_000)
    useProxyRouter({
      setPrefs: () => {},
      choose: async () => ({ dispatcher: mock, proxied: true }),
      close: async () => {}
    })
    try {
      const started = Date.now()
      const e = await caught(
        drain(
          createTransport({ limits: { firstEventMs: 150, idleMs: 5_000, totalMs: 20_000 } }).stream(
            post(URL_),
            new AbortController().signal
          )
        )
      )
      expect(e).toBeInstanceOf(TransportFailure)
      expect((e as TransportFailure).error).toEqual({ code: 'timeout' })
      expect(Date.now() - started).toBeLessThan(3_000)
    } finally {
      await mock.close()
    }
  }, 5_000)

  it('ends a body that stalls after the headers by idleMs: timeout', async () => {
    // Headers and one chunk, then silence. The connector hands undici a plain socket to this
    // server for the https origin, so no TLS and no real network are involved.
    const sockets = new Set<net.Socket>()
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: 1\n\n')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const dispatcher = new Agent({
      connect: (_opts, cb) => {
        const socket = net.connect(port, '127.0.0.1')
        sockets.add(socket)
        socket.once('connect', () => cb(null, socket))
        socket.once('error', (error) => cb(error, null))
      }
    })
    try {
      const events: SseEvent[] = []
      const started = Date.now()
      const run = async (): Promise<void> => {
        const t = createTransport({
          dispatcher,
          limits: { firstEventMs: 2_000, idleMs: 300, totalMs: 20_000 }
        })
        for await (const e of t.stream(post(URL_), new AbortController().signal)) events.push(e)
      }
      const e = await caught(run())
      expect(events).toEqual([{ data: '1' }])
      expect(e).toBeInstanceOf(TransportFailure)
      expect((e as TransportFailure).error).toEqual({ code: 'timeout' })
      expect(Date.now() - started).toBeLessThan(2_500)
    } finally {
      for (const s of sockets) s.destroy()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await dispatcher.close().catch(() => {})
    }
  }, 5_000)
})

describe('characterisation: AI transport', () => {
  afterEach(() => vi.useRealTimers())

  const chunked = (status: number, parts: Uint8Array[]): Send => {
    return async () => ({
      status,
      body: (async function* () {
        for (const p of parts) yield p
      })(),
      close: () => {}
    })
  }
  const URL_ = 'https://api.openai.com/v1/models'

  it('maps a JSON body over 8 MiB to too-large, and accepts one at the cap', async () => {
    const eightMiB = 8 * 1024 * 1024
    const over = chunked(200, [new Uint8Array(eightMiB), new Uint8Array(1)])
    const e = await caught(createTransport({ send: over }).getJson(get(URL_)))
    expect(e).toBeInstanceOf(TransportFailure)
    expect((e as TransportFailure).error).toEqual({ code: 'too-large' })

    const json = enc.encode(`{"pad":"${'a'.repeat(eightMiB - 10)}"}`)
    expect(json.byteLength).toBe(eightMiB)
    const exact = await createTransport({ send: chunked(200, [json]) }).getJson(get(URL_))
    expect(exact.status).toBe(200)
  })

  it('drops an error body over 64 KiB and keeps a smaller one', async () => {
    const small = enc.encode('{"error":"quota"}')
    const kept = await caught(createTransport({ send: chunked(429, [small]) }).getJson(get(URL_)))
    expect(kept).toBeInstanceOf(TransportHttpError)
    expect((kept as TransportHttpError).body).toEqual({ error: 'quota' })

    const big = enc.encode(`{"error":"${'a'.repeat(64 * 1024)}"}`)
    const dropped = await caught(createTransport({ send: chunked(429, [big]) }).getJson(get(URL_)))
    expect(dropped).toBeInstanceOf(TransportHttpError)
    expect((dropped as TransportHttpError).status).toBe(429)
    expect((dropped as TransportHttpError).body).toBeUndefined()
  })

  it('counts the connect phase against the first-event timer', async () => {
    vi.useFakeTimers()
    // A send that never answers until the guard's signal fires: the connection never opens.
    const send: Send = (_req, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    let settled = false
    const result = caught(
      drain(
        createTransport({ send }).stream(
          post('https://api.openai.com/v1/responses'),
          new AbortController().signal
        )
      )
    ).finally(() => (settled = true))
    await vi.advanceTimersByTimeAsync(59_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(((await result) as TransportFailure).error).toEqual({ code: 'timeout' })
  })

  it('reports a direct connect timeout as timeout', async () => {
    const agent = new MockAgent()
    agent.disableNetConnect()
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/models', method: 'GET' })
      .replyWithError(new errors.ConnectTimeoutError('Connect Timeout Error'))
    try {
      const e = await caught(createTransport({ dispatcher: agent }).getJson(get(URL_)))
      expect(e).toBeInstanceOf(TransportFailure)
      // Behaviour change 2: was 'network'.
      expect((e as TransportFailure).error).toEqual({ code: 'timeout' })
    } finally {
      await agent.close()
    }
  })

  it('reports an address refused at resolution as private-network', async () => {
    // Behaviour change 3: was 'network'.
    const agent = new MockAgent()
    agent.disableNetConnect()
    const refused = new Error('fetch failed', {
      cause: Object.assign(new Error('refused'), { code: RAVEN_PRIVATE })
    })
    agent
      .get('https://api.openai.com')
      .intercept({ path: '/v1/models', method: 'GET' })
      .replyWithError(refused)
    try {
      const e = await caught(createTransport({ dispatcher: agent }).getJson(get(URL_)))
      expect(e).toBeInstanceOf(TransportFailure)
      expect((e as TransportFailure).error).toEqual({ code: 'private-network' })
    } finally {
      await agent.close()
    }
  })

  it('leaves no listener on the caller signal after a call, ok or failed', async () => {
    const agent = new MockAgent()
    agent.disableNetConnect()
    const pool = agent.get('https://api.openai.com')
    pool.intercept({ path: '/v1/models', method: 'GET' }).reply(200, '{"a":1}')
    pool.intercept({ path: '/v1/models', method: 'GET' }).replyWithError(new Error('boom'))
    const caller = new AbortController()
    const added = vi.spyOn(caller.signal, 'addEventListener')
    const removed = vi.spyOn(caller.signal, 'removeEventListener')
    try {
      const t = createTransport({ dispatcher: agent })
      await t.getJson(get(URL_), caller.signal)
      await caught(t.getJson(get(URL_), caller.signal))
      expect(added.mock.calls.length).toBeGreaterThan(0)
      expect(removed.mock.calls.length).toBe(added.mock.calls.length)
    } finally {
      await agent.close()
    }
  })
})

runConnectionContract(
  () => ({
    name: 'AI transport',
    privateScope: false,
    address: (kind) => (kind === 'public' ? 'https://api.openai.com/v1/models' : null),
    async request(url, options = {}): Promise<Outcome> {
      try {
        // The contract replies with plain text, which getJson would call a bad body (#27), so the
        // harness reads the stream, where a caller abort ends quietly (#26).
        const signal = options.caller ?? new AbortController().signal
        for await (const event of createTransport().stream(get(url), signal)) void event
        return signal.aborted ? 'caller-abort' : 'ok'
      } catch (error) {
        if (error instanceof TransportFailure) {
          const code = error.error.code
          return (NET_CODES as readonly string[]).includes(code) ? (code as NetCode) : 'refused'
        }
        throw error
      }
    }
  }),
  'AI transport'
)

describe('getJson per-call options: maxBytes and timeoutMs', () => {
  afterEach(() => vi.useRealTimers())

  const URL_ = 'https://generativelanguage.googleapis.com/v1beta/interactions'
  const MiB = 1024 * 1024
  const SENTINEL = 'SENTINEL-HEADER-VALUE-7f3a9c'
  const speech = (): HttpRequest => ({
    method: 'POST',
    url: URL_,
    headers: { 'x-goog-api-key': SENTINEL, 'content-type': 'application/json' },
    body: '{"input":"hello"}'
  })

  const replyWith = (status: number, parts: Uint8Array[]): Send => {
    return async () => ({
      status,
      body: (async function* () {
        for (const p of parts) yield p
      })(),
      close: () => {}
    })
  }

  /** An endless body of `chunk`-sized pieces; counts what was pulled from it. */
  function endless(chunk: number) {
    const piece = new Uint8Array(chunk).fill(32)
    let pulled = 0
    let closed = false
    const send: Send = async () => ({
      status: 200,
      body: (async function* () {
        for (;;) {
          pulled += piece.byteLength
          yield piece
        }
      })(),
      close: () => (closed = true)
    })
    return { send, pulled: () => pulled, isClosed: () => closed }
  }

  /** A send that never answers until its signal fires. */
  const silent: Send = (_req, signal) =>
    new Promise((_resolve, reject) => {
      if (signal.aborted) reject(new Error('aborted'))
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })

  /** A 6 MB-ish JSON body like a Gemini speech reply: base64 audio inside JSON. */
  const bigJson = (bytes: number): Uint8Array => {
    const head = '{"steps":[{"content":[{"type":"audio","data":"'
    const tail = '"}]}]}'
    return enc.encode(head + 'A'.repeat(bytes - head.length - tail.length) + tail)
  }

  it('returns parsed JSON for a ~6 MB body with a 16 MiB cap', async () => {
    const body = bigJson(6_000_000)
    const t = createTransport({ send: replyWith(200, [body.subarray(0, 1e6), body.subarray(1e6)]) })
    const res = await t.getJson(speech(), undefined, { maxBytes: 16 * MiB, timeoutMs: 90_000 })
    expect(res.status).toBe(200)
    const json = res.json as { steps: { content: { type: string; data: string }[] }[] }
    expect(json.steps[0].content[0].type).toBe('audio')
    expect(json.steps[0].content[0].data).toHaveLength(6_000_000 - 52)
  })

  it('accepts a body over the default 8 MiB only when maxBytes allows it', async () => {
    const body = bigJson(10 * MiB)
    const fails = await caught(createTransport({ send: replyWith(200, [body]) }).getJson(speech()))
    expect((fails as TransportFailure).error).toEqual({ code: 'too-large' })
    const ok = await createTransport({ send: replyWith(200, [body]) }).getJson(
      speech(),
      undefined,
      { maxBytes: 16 * MiB }
    )
    expect(ok.status).toBe(200)
  })

  it('fails too-large over maxBytes, accepts exactly maxBytes, and reads no further', async () => {
    const at = enc.encode(`{"a":"${'x'.repeat(100 - 8)}"}`)
    expect(at.byteLength).toBe(100)
    const exact = await createTransport({ send: replyWith(200, [at]) }).getJson(
      speech(),
      undefined,
      {
        maxBytes: 100
      }
    )
    expect(exact.json).toEqual({ a: 'x'.repeat(92) })

    const e = await caught(
      createTransport({ send: replyWith(200, [at, enc.encode(' ')]) }).getJson(
        speech(),
        undefined,
        {
          maxBytes: 100
        }
      )
    )
    expect(e).toBeInstanceOf(TransportFailure)
    expect((e as TransportFailure).error).toEqual({ code: 'too-large' })

    const src = endless(64 * 1024)
    const cut = await caught(
      createTransport({ send: src.send }).getJson(speech(), undefined, { maxBytes: MiB })
    )
    expect((cut as TransportFailure).error).toEqual({ code: 'too-large' })
    expect(src.pulled()).toBeLessThanOrEqual(MiB + 64 * 1024)
    expect(src.isClosed()).toBe(true)
  })

  it('times out after timeoutMs, not the default 30 s, when the reply is slow', async () => {
    vi.useFakeTimers()
    let settled = false
    const result = caught(
      createTransport({ send: silent }).getJson(speech(), undefined, { timeoutMs: 90_000 })
    ).finally(() => (settled = true))
    await vi.advanceTimersByTimeAsync(89_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    const e = (await result) as TransportFailure
    expect(e).toBeInstanceOf(TransportFailure)
    expect(e.error).toEqual({ code: 'timeout' })
  })

  it('a shorter timeoutMs fires before the default', async () => {
    vi.useFakeTimers()
    const result = caught(
      createTransport({ send: silent }).getJson(speech(), undefined, { timeoutMs: 1_000 })
    )
    await vi.advanceTimersByTimeAsync(1_001)
    expect(((await result) as TransportFailure).error).toEqual({ code: 'timeout' })
  })

  it('timeoutMs bounds the whole reply, even while bytes keep arriving', async () => {
    vi.useFakeTimers()
    let closed = false
    const trickle: Send = async (_req, signal) => ({
      status: 200,
      body: (async function* () {
        yield enc.encode('{"a":"')
        for (;;) {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 1_000)
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(timer)
                reject(new Error('aborted'))
              },
              { once: true }
            )
          })
          yield enc.encode('x')
        }
      })(),
      close: () => (closed = true)
    })
    let settled = false
    const result = caught(
      createTransport({ send: trickle }).getJson(speech(), undefined, { timeoutMs: 5_000 })
    ).finally(() => (settled = true))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(((await result) as TransportFailure).error).toEqual({ code: 'timeout' })
    expect(closed).toBe(true)
  })

  it('a caller abort ends the request at once with an AbortError and no data', async () => {
    vi.useFakeTimers()
    let closed = false
    const hang: Send = async (_req, signal) => ({
      status: 200,
      body: (async function* () {
        yield enc.encode('{"partial":')
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
      })(),
      close: () => (closed = true)
    })
    const controller = new AbortController()
    const result = caught(
      createTransport({ send: hang }).getJson(speech(), controller.signal, {
        maxBytes: 16 * MiB,
        timeoutMs: 90_000
      })
    )
    await vi.advanceTimersByTimeAsync(10)
    controller.abort()
    const e = (await result) as Error
    expect(e.name).toBe('AbortError')
    expect(e).not.toBeInstanceOf(TransportFailure)
    expect(e).not.toHaveProperty('json')
    expect(closed).toBe(true)
  })

  it('an abort before the call rejects with an AbortError without waiting', async () => {
    const controller = new AbortController()
    controller.abort()
    const e = (await caught(
      createTransport({ send: silent }).getJson(speech(), controller.signal, { timeoutMs: 90_000 })
    )) as Error
    expect(e.name).toBe('AbortError')
  })

  it.each([
    ['NaN', Number.NaN],
    ['negative', -1],
    ['zero', 0],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a string', '1000000'],
    ['null', null]
  ])('falls back to the default maxBytes for %s', async (_name, bad) => {
    const opts = { maxBytes: bad as unknown as number }
    const limits = { maxJsonBytes: 100 }
    const at = enc.encode(`{"a":"${'x'.repeat(92)}"}`)
    const ok = await createTransport({ limits, send: replyWith(200, [at]) }).getJson(
      speech(),
      undefined,
      opts
    )
    expect(ok.status).toBe(200)
    const e = await caught(
      createTransport({ limits, send: replyWith(200, [at, enc.encode(' ')]) }).getJson(
        speech(),
        undefined,
        opts
      )
    )
    expect((e as TransportFailure).error).toEqual({ code: 'too-large' })
  })

  it.each([
    ['NaN', Number.NaN],
    ['negative', -5],
    ['zero', 0],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a string', '90000']
  ])('falls back to the default timeout for %s', async (_name, bad) => {
    vi.useFakeTimers()
    let settled = false
    const result = caught(
      createTransport({ limits: { jsonMs: 2_000 }, send: silent }).getJson(speech(), undefined, {
        timeoutMs: bad as unknown as number
      })
    ).finally(() => (settled = true))
    await vi.advanceTimersByTimeAsync(1_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(((await result) as TransportFailure).error).toEqual({ code: 'timeout' })
  })

  it('clamps maxBytes to 32 MiB, so a huge value cannot remove the cap', async () => {
    const src = endless(MiB)
    const e = await caught(
      createTransport({ send: src.send }).getJson(speech(), undefined, {
        maxBytes: Number.MAX_SAFE_INTEGER
      })
    )
    expect((e as TransportFailure).error).toEqual({ code: 'too-large' })
    expect(src.pulled()).toBeLessThanOrEqual(33 * MiB)
    expect(src.pulled()).toBeGreaterThan(32 * MiB)
  })

  it('clamps timeoutMs to 5 minutes, so a huge value cannot remove the limit', async () => {
    vi.useFakeTimers()
    let settled = false
    const result = caught(
      createTransport({ send: silent }).getJson(speech(), undefined, { timeoutMs: 24 * 3_600_000 })
    ).finally(() => (settled = true))
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(((await result) as TransportFailure).error).toEqual({ code: 'timeout' })
  })

  it('passes a POST and its body through to send unchanged', async () => {
    let seen: HttpRequest | undefined
    const send: Send = async (req) => {
      seen = req
      return {
        status: 200,
        body: (async function* () {
          yield enc.encode('{"ok":true}')
        })(),
        close: () => {}
      }
    }
    const req = speech()
    const res = await createTransport({ send }).getJson(req, undefined, { maxBytes: 16 * MiB })
    expect(res).toEqual({ status: 200, json: { ok: true } })
    expect(seen).toEqual({
      method: 'POST',
      url: URL_,
      headers: { 'x-goog-api-key': SENTINEL, 'content-type': 'application/json' },
      body: '{"input":"hello"}'
    })
  })

  it('sends a POST body over the network through getJson', async () => {
    const agent = new MockAgent()
    agent.disableNetConnect()
    let body: unknown
    agent
      .get('https://generativelanguage.googleapis.com')
      .intercept({ path: '/v1beta/interactions', method: 'POST' })
      .reply(200, (opts) => {
        body = opts.body
        return { done: true }
      })
    try {
      const res = await createTransport({ dispatcher: agent }).getJson(speech(), undefined, {
        maxBytes: 16 * MiB,
        timeoutMs: 90_000
      })
      expect(res).toEqual({ status: 200, json: { done: true } })
      expect(body).toBe('{"input":"hello"}')
    } finally {
      await agent.close()
    }
  })

  it('still refuses a host outside the allow-list, with options', async () => {
    const send = vi.fn()
    for (const url of ['https://example.com/x', 'http://generativelanguage.googleapis.com/x']) {
      const e = await caught(
        createTransport({ send: send as unknown as Send }).getJson(
          { ...speech(), url },
          undefined,
          { maxBytes: 16 * MiB, timeoutMs: 90_000 }
        )
      )
      expect((e as TransportFailure).error).toEqual({ code: 'not-web-address' })
    }
    expect(send).not.toHaveBeenCalled()
  })

  it('still never follows a redirect, with options', async () => {
    const agent = new MockAgent()
    agent.disableNetConnect()
    agent
      .get('https://generativelanguage.googleapis.com')
      .intercept({ path: '/v1beta/interactions', method: 'POST' })
      .reply(307, '', { headers: { location: 'https://evil.test/steal' } })
    try {
      const e = await caught(
        createTransport({ dispatcher: agent }).getJson(speech(), undefined, { maxBytes: 16 * MiB })
      )
      expect(e).toBeInstanceOf(TransportHttpError)
      expect((e as TransportHttpError).status).toBe(307)
    } finally {
      await agent.close()
    }
  })

  describe('never puts a request header in an error', () => {
    const opts = { maxBytes: 1_000, timeoutMs: 5_000 }

    it('too-large', async () => {
      const e = await caught(
        createTransport({ send: replyWith(200, [new Uint8Array(1_001)]) }).getJson(
          speech(),
          undefined,
          opts
        )
      )
      expect((e as TransportFailure).error).toEqual({ code: 'too-large' })
      expect(everything(e)).not.toContain(SENTINEL)
    })

    it('timeout', async () => {
      vi.useFakeTimers()
      const result = caught(createTransport({ send: silent }).getJson(speech(), undefined, opts))
      await vi.advanceTimersByTimeAsync(5_001)
      const e = await result
      expect((e as TransportFailure).error).toEqual({ code: 'timeout' })
      expect(everything(e)).not.toContain(SENTINEL)
    })

    it('http error', async () => {
      const e = await caught(
        createTransport({ send: replyWith(500, [enc.encode('{"error":"boom"}')]) }).getJson(
          speech(),
          undefined,
          opts
        )
      )
      expect(e).toBeInstanceOf(TransportHttpError)
      expect((e as TransportHttpError).status).toBe(500)
      expect(everything(e)).not.toContain(SENTINEL)
    })

    it('network, even when the underlying error names the header', async () => {
      const send: Send = async (req) => {
        throw new Error(`socket hang up sending ${JSON.stringify(req.headers)}`)
      }
      const e = await caught(createTransport({ send }).getJson(speech(), undefined, opts))
      expect((e as TransportFailure).error).toEqual({ code: 'network' })
      expect(everything(e)).not.toContain(SENTINEL)

      const agent = new MockAgent()
      agent.disableNetConnect()
      agent
        .get('https://generativelanguage.googleapis.com')
        .intercept({ path: '/v1beta/interactions', method: 'POST' })
        .replyWithError(new Error(`connect refused with ${SENTINEL}`))
      try {
        const n = await caught(
          createTransport({ dispatcher: agent }).getJson(speech(), undefined, opts)
        )
        expect((n as TransportFailure).error).toEqual({ code: 'network' })
        expect(everything(n)).not.toContain(SENTINEL)
      } finally {
        await agent.close()
      }
    })
  })
})
