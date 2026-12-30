// @vitest-environment node
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useProxyRouter } from '../proxy/router'
import { LOCAL_LIMITS, assertLocal, createLocalTransport } from './localTransport'
import { TransportFailure, TransportHttpError, createTransport } from './transport'

// `localhost` answers with this address when set: a hosts file or a resolver that lies.
const lie = vi.hoisted(() => ({ address: null as string | null }))
vi.mock('node:dns', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns')>()
  const lookup = ((host: string, options: unknown, done: (...a: unknown[]) => void) => {
    if (lie.address) return done(null, [{ address: lie.address, family: 4 }])
    return (real.lookup as (...a: unknown[]) => void)(host, options, done)
  }) as typeof real.lookup
  return { ...real, default: { ...real, lookup }, lookup }
})

const servers: Server[] = []
async function serve(handler: RequestListener): Promise<number> {
  const server = createServer(handler)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}
afterEach(async () => {
  lie.address = null
  useProxyRouter(null)
  for (const s of servers.splice(0)) {
    s.closeAllConnections()
    await new Promise((resolve) => s.close(resolve))
  }
})

const get = (url: string): { method: 'GET'; url: string; headers: Record<string, string> } => ({
  method: 'GET',
  url,
  headers: {}
})
const failure = (run: Promise<unknown>): Promise<TransportFailure> =>
  run.then(
    () => Promise.reject(new Error('expected a failure')),
    (error) => {
      expect(error).toBeInstanceOf(TransportFailure)
      return error
    }
  )

describe('where it may go', () => {
  it.each([
    'http://127.0.0.1:11434/api/version',
    'http://localhost:1/api/tags',
    'http://[::1]:11434/api/show',
    'http://127.9.9.9:80/api/chat'
  ])('allows %s', (url) => expect(() => assertLocal(url)).not.toThrow())

  it.each([
    'https://127.0.0.1:11434/api/chat',
    'http://192.168.1.5:11434/api/chat',
    'http://0.0.0.0:11434/api/chat',
    'http://ollama.localhost/api/chat',
    'http://ollama.com/api/chat',
    'https://ollama.com/api/chat',
    'http://user:pw@127.0.0.1:11434/api/chat',
    'http://127.0.0.1:11434/api/pull',
    'http://127.0.0.1:11434/api/delete',
    'http://127.0.0.1:11434/api/chat?x=1',
    'http://127.0.0.1:11434/api/chat#x',
    'nonsense'
  ])('refuses %s without a request', async (url) => {
    const send = vi.fn()
    const transport = createLocalTransport({ send })
    const signal = new AbortController().signal
    await failure(transport.getJson(get(url)))
    await failure(transport.stream(get(url), signal, 'ndjson')[Symbol.asyncIterator]().next())
    expect(send).not.toHaveBeenCalled()
  })

  it('is the only one of the two that reaches this computer', async () => {
    const send = vi.fn()
    await failure(createTransport({ send }).getJson(get('http://127.0.0.1:11434/api/tags')))
    await failure(createTransport({ send }).getJson(get('https://localhost/api/tags')))
    expect(send).not.toHaveBeenCalled()
  })
})

describe('on a real connection', () => {
  it('connects directly, whatever the proxy settings', async () => {
    const choose = vi.fn(async () => {
      throw new Error('asked the proxy')
    })
    useProxyRouter({ setPrefs: vi.fn(), choose, close: vi.fn(async () => {}) } as never)
    const port = await serve((_req, res) => res.end('{"version":"0.40.26"}'))
    for (const host of ['127.0.0.1', 'localhost']) {
      const { json } = await createLocalTransport().getJson(
        get(`http://${host}:${port}/api/version`)
      )
      expect(json).toEqual({ version: '0.40.26' })
    }
    expect(choose).not.toHaveBeenCalled()
  })

  it('does not connect when localhost resolves to another machine', async () => {
    lie.address = '192.0.2.10'
    const seen = vi.fn()
    const port = await serve(seen)
    const error = await failure(
      createLocalTransport().getJson(get(`http://localhost:${port}/api/version`))
    )
    expect(error.error).toEqual({ code: 'private-network' })
    expect(error.answered).toBe(false)
    expect(seen).not.toHaveBeenCalled()
  })

  it('never follows a redirect', async () => {
    const target = vi.fn()
    const to = await serve(target)
    const port = await serve((_req, res) => {
      res.writeHead(307, { location: `http://127.0.0.1:${to}/api/chat` })
      res.end()
    })
    const run = createLocalTransport().getJson(get(`http://127.0.0.1:${port}/api/version`))
    await expect(run).rejects.toBeInstanceOf(TransportHttpError)
    expect(target).not.toHaveBeenCalled()
  })

  it('tells nothing there from something that answered and stopped', async () => {
    const port = await serve((_req, res) => res.end('Ollama is running'))
    const notJson = await failure(
      createLocalTransport().getJson(get(`http://127.0.0.1:${port}/api/version`))
    )
    expect(notJson.answered).toBe(true)
    const closed = await serve(() => undefined)
    await new Promise((resolve) => servers.pop()!.close(resolve))
    const refused = await failure(
      createLocalTransport().getJson(get(`http://127.0.0.1:${closed}/api/version`))
    )
    expect(refused.answered).toBe(false)
  })

  it('streams lines, and times out when the first is slow', async () => {
    const port = await serve((req, res) => {
      if (req.method === 'GET') return
      res.write('{"a":1}\n{"b"')
      res.end(':2}\n')
    })
    const url = `http://127.0.0.1:${port}/api/chat`
    const signal = new AbortController().signal
    const lines: string[] = []
    const post = { ...get(url), method: 'POST' as const, body: '{}' }
    for await (const e of createLocalTransport().stream(post, signal, 'ndjson')) lines.push(e.data)
    expect(lines).toEqual(['{"a":1}', '{"b":2}'])

    const slow = createLocalTransport({ limits: { firstEventMs: 40 } })
    const error = await failure(
      slow.stream(get(url), signal, 'ndjson')[Symbol.asyncIterator]().next()
    )
    expect(error.error).toEqual({ code: 'timeout' })
    expect(error.answered).toBe(false)
  })

  it('waits minutes for a model to load', () => {
    expect(LOCAL_LIMITS).toMatchObject({
      firstEventMs: 300_000,
      idleMs: 120_000,
      totalMs: 1_800_000,
      maxNdjsonBytes: 8 * 1024 * 1024
    })
  })
})
