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
