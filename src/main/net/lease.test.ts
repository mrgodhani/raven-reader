// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { MockAgent, request, type Dispatcher } from 'undici'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProxyPrefs } from '../../shared/types'
import { ProxyConfigError } from '../proxy/errors'
import { createProxyRouter, useProxyRouter, type ProxyRouter } from '../proxy/router'
import { closedPort, startHttpProxy, startOrigin, type Started } from '../proxy/testing/servers'
import { RAVEN_PRIVATE } from './address'
import { openLease, type Lease } from './lease'

// A name whose DNS lookup never answers, so a connect to it can only end by a timeout. Every
// other name resolves for real (only localhost is used).
const HANGING_NAME = 'hang.raven.test'
vi.mock('node:dns', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns')>()
  const lookup = ((host: string, ...rest: unknown[]) => {
    if (host === HANGING_NAME) return
    return (real.lookup as (...args: unknown[]) => void)(host, ...rest)
  }) as typeof real.lookup
  return { ...real, default: { ...real, lookup }, lookup }
})

/** A router that always answers direct, with a spy on `choose`. */
function directRouter(): ProxyRouter & { choose: ReturnType<typeof vi.fn> } {
  const router = {
    setPrefs: vi.fn(),
    choose: vi.fn(async (_url: string, direct: () => Dispatcher) => ({
      dispatcher: direct(),
      proxied: false
    })),
    close: vi.fn(async () => {})
  }
  useProxyRouter(router)
  return router
}

const manual = (host: string, port: number | null): ProxyPrefs => ({
  mode: 'manual',
  protocol: 'http',
  host,
  port,
  username: '',
  hasPassword: false,
  bypass: ''
})

/** The real router on these prefs, with a spy on `choose`. */
function realRouter(prefs: ProxyPrefs): ProxyRouter {
  const router = createProxyRouter({
    getPassword: async () => undefined,
    resolveSystem: async () => ''
  })
  router.setPrefs(prefs)
  vi.spyOn(router, 'choose')
  useProxyRouter(router)
  return router
}

/** One GET through the lease, the way a client will use it; the text of a 2xx. */
async function get(lease: Lease, url: string): Promise<string> {
  const { dispatcher } = await lease.route()
  const res = await request(url, { dispatcher, signal: lease.signal })
  return res.body.text()
}

/** Runs `run`, expecting it to fail, and gives the lease's code for the failure. */
async function codeOf(lease: Lease, run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (error) {
    return lease.classify(error)
  }
  throw new Error('expected a failure')
}

/** A server that accepts and never answers. */
async function startSilent(): Promise<{ port: number; server: Server }> {
  const server = createServer(() => {})
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, server }
}

async function stopSilent(silent: { server: Server }): Promise<void> {
  silent.server.closeAllConnections()
  await new Promise<void>((resolve) => silent.server.close(() => resolve()))
}

const started: Started[] = []
async function track<T extends Started>(server: Promise<T>): Promise<T> {
  const s = await server
  started.push(s)
  return s
}

afterEach(async () => {
  useProxyRouter(null)
  vi.useRealTimers()
  await Promise.all(started.splice(0).map((s) => s.close()))
})

describe('openLease: choosing the connection', () => {
  it('connects the scoped host directly and never asks the router', async () => {
    const router = directRouter()
    const origin = await track(startOrigin('scoped'))
    const url = `http://localhost:${origin.port}/`
    const lease = openLease(new URL(url), { privateHost: 'localhost' })
    try {
      expect(await get(lease, url)).toBe('scoped')
      expect((await lease.route()).proxied).toBe(false)
      expect(router.choose).not.toHaveBeenCalled()
    } finally {
      lease.release()
    }
  })

  it('keeps a loopback-only client on this computer, past any router', async () => {
    const router = directRouter()
    const origin = await track(startOrigin('here'))
    const scope = (host: string) => ({ privateHost: host, loopbackOnly: true })
    const here = `http://localhost:${origin.port}/`
    const lease = openLease(new URL(here), scope('localhost'))
    const away = openLease(new URL('http://192.168.1.5:11434/'), scope('192.168.1.5'))
    try {
      expect(await get(lease, here)).toBe('here')
      expect(await codeOf(away, () => away.route())).toBe('private-network')
      expect(router.choose).not.toHaveBeenCalled()
    } finally {
      lease.release()
      away.release()
    }
  })

  it('refuses an unscoped name that resolves to a private address', async () => {
    directRouter()
    const origin = await track(startOrigin())
    const url = `http://localhost:${origin.port}/`
    const lease = openLease(new URL(url), { privateHost: null })
    try {
      expect(await codeOf(lease, () => get(lease, url))).toBe('private-network')
      expect(origin.seen.requests).toBe(0)
    } finally {
      lease.release()
    }
  })

  it.each(['127.0.0.1', '[::ffff:7f00:1]', '[::1]', '[fd00::1]'])(
    'refuses the unscoped private literal %s before choosing anything',
    async (host) => {
      const router = directRouter()
      const origin = await track(startOrigin())
      const lease = openLease(new URL(`http://${host}:${origin.port}/`), { privateHost: null })
      try {
        const refused = await lease.route().catch((error: unknown) => error)
        expect((refused as NodeJS.ErrnoException).code).toBe(RAVEN_PRIVATE)
        expect(lease.classify(refused)).toBe('private-network')
        expect(router.choose).not.toHaveBeenCalled()
        expect(origin.seen.requests).toBe(0)
      } finally {
        lease.release()
      }
    }
  )

  it('connects a scoped bracketed IPv6 literal (privateHost in URL.hostname form)', async () => {
    const router = directRouter()
    const lease = openLease(new URL('http://[::1]:8080/'), { privateHost: '[::1]' })
    try {
      const route = await lease.route()
      expect(route.proxied).toBe(false)
      expect(router.choose).not.toHaveBeenCalled()
    } finally {
      lease.release()
    }
  })

  it('refuses an unscoped private literal even with a test’s dispatcher', async () => {
    const mock = new MockAgent()
    mock.disableNetConnect()
    const lease = openLease(
      new URL('https://10.0.0.5/'),
      { privateHost: null },
      {
        dispatcher: mock
      }
    )
    try {
      await expect(lease.route()).rejects.toMatchObject({ code: RAVEN_PRIVATE })
    } finally {
      lease.release()
      await mock.close()
    }
  })

  it('connects a scoped private literal', async () => {
    const origin = await track(startOrigin('literal'))
    const url = `http://127.0.0.1:${origin.port}/`
    const lease = openLease(new URL(url), { privateHost: '127.0.0.1' })
    try {
      expect(await get(lease, url)).toBe('literal')
    } finally {
      lease.release()
    }
  })

  it('lets a public literal through to the router', async () => {
    const router = directRouter()
    const lease = openLease(new URL('http://93.184.216.34/'), { privateHost: null })
    try {
      expect((await lease.route()).proxied).toBe(false)
      expect(router.choose).toHaveBeenCalledTimes(1)
    } finally {
      lease.release()
    }
  })

  it('uses a test’s dispatcher as it is, without asking the router', async () => {
    const router = directRouter()
    const mock = new MockAgent()
    mock.disableNetConnect()
    mock.get('https://api.example.test').intercept({ path: '/x' }).reply(200, 'mocked')
    const url = 'https://api.example.test/x'
    const lease = openLease(new URL(url), { privateHost: null }, { dispatcher: mock })
    try {
      expect(await lease.route()).toEqual({ dispatcher: mock, proxied: false })
      expect(await get(lease, url)).toBe('mocked')
      expect(router.choose).not.toHaveBeenCalled()
    } finally {
      lease.release()
      await mock.close()
    }
  })

  it('asks the router once for an unscoped host and goes through its proxy', async () => {
    const origin = await track(startOrigin('proxied'))
    const proxy = await track(startHttpProxy(origin.port))
    const router = realRouter(manual('127.0.0.1', proxy.port))
    const url = 'http://feeds.example.test/feed'
    const lease = openLease(new URL(url), { privateHost: null })
    try {
      expect(await get(lease, url)).toBe('proxied')
      const first = await lease.route()
      expect(first.proxied).toBe(true)
      expect(await lease.route()).toBe(first)
      expect(router.choose).toHaveBeenCalledTimes(1)
      expect(router.choose).toHaveBeenCalledWith(url, expect.any(Function))
      expect(proxy.seen.connects).toContain('feeds.example.test')
    } finally {
      lease.release()
      await router.close()
    }
  })

  it('never falls back to direct when the proxy can’t be used', async () => {
    const router = realRouter(manual('', null))
    const lease = openLease(new URL('http://feeds.example.test/'), { privateHost: null })
    try {
      const refused = await lease.route().catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(ProxyConfigError)
      expect(lease.classify(refused)).toBe('proxy-config')
      // A second call gives the same refusal; nothing is chosen behind it.
      await expect(lease.route()).rejects.toBeInstanceOf(ProxyConfigError)
      expect(router.choose).toHaveBeenCalledTimes(1)
    } finally {
      lease.release()
    }
  })

  it('reads a proxy that refuses the connection as proxy-unreachable', async () => {
    const router = realRouter(manual('127.0.0.1', await closedPort()))
    const url = 'http://feeds.example.test/'
    const lease = openLease(new URL(url), { privateHost: null })
    try {
      expect(await codeOf(lease, () => get(lease, url))).toBe('proxy-unreachable')
    } finally {
      lease.release()
      await router.close()
    }
  })

  it('reads a proxy that wants a login (407) as proxy-auth', async () => {
    const origin = await track(startOrigin())
    const proxy = await track(startHttpProxy(origin.port, { username: 'u', password: 'p' }))
    const router = realRouter(manual('127.0.0.1', proxy.port))
    // An https target makes the proxy tunnel, so its 407 is a failure and not an answer.
    const url = 'https://feeds.example.test/'
    const lease = openLease(new URL(url), { privateHost: null })
    try {
      expect(await codeOf(lease, () => get(lease, url))).toBe('proxy-auth')
      expect(origin.seen.requests).toBe(0)
    } finally {
      lease.release()
      await router.close()
    }
  })
})

describe('openLease: the signal', () => {
  it('fires on its own deadline, read as timeout', async () => {
    const silent = await startSilent()
    const url = `http://127.0.0.1:${silent.port}/`
    const lease = openLease(new URL(url), { privateHost: '127.0.0.1' }, { deadlineMs: 50 })
    try {
      expect(await codeOf(lease, () => get(lease, url))).toBe('timeout')
      expect(lease.signal.aborted).toBe(true)
    } finally {
      lease.release()
      await stopSilent(silent)
    }
  })

  it('fires on the outside deadline, read as timeout', async () => {
    const silent = await startSilent()
    const url = `http://127.0.0.1:${silent.port}/`
    const lease = openLease(
      new URL(url),
      { privateHost: '127.0.0.1' },
      {
        deadline: AbortSignal.timeout(50)
      }
    )
    try {
      expect(await codeOf(lease, () => get(lease, url))).toBe('timeout')
    } finally {
      lease.release()
      await stopSilent(silent)
    }
  })

  it('fires on the caller, read as caller-abort', async () => {
    const silent = await startSilent()
    const url = `http://127.0.0.1:${silent.port}/`
    const caller = new AbortController()
    const lease = openLease(
      new URL(url),
      { privateHost: '127.0.0.1' },
      {
        caller: caller.signal,
        deadlineMs: 5_000
      }
    )
    try {
      setTimeout(() => caller.abort(), 30)
      expect(await codeOf(lease, () => get(lease, url))).toBe('caller-abort')
    } finally {
      lease.release()
      await stopSilent(silent)
    }
  })

  it('starts aborted when the caller or the outside deadline already has', () => {
    const lease = openLease(
      new URL('https://a.example.test/'),
      { privateHost: null },
      {
        caller: AbortSignal.abort()
      }
    )
    expect(lease.signal.aborted).toBe(true)
    expect(lease.classify(new Error('x'))).toBe('caller-abort')
    lease.release()

    const late = openLease(
      new URL('https://a.example.test/'),
      { privateHost: null },
      {
        deadline: AbortSignal.abort()
      }
    )
    expect(late.signal.aborted).toBe(true)
    expect(late.classify(new Error('x'))).toBe('timeout')
    late.release()
  })

  it('is not aborted and classifies plainly while nothing has fired', () => {
    const lease = openLease(
      new URL('https://a.example.test/'),
      { privateHost: null },
      {
        deadlineMs: 5_000,
        caller: new AbortController().signal
      }
    )
    expect(lease.signal.aborted).toBe(false)
    expect(lease.classify(new Error('x'))).toBe('network')
    lease.release()
  })

  it('release() clears the deadline timer', () => {
    vi.useFakeTimers()
    const lease = openLease(
      new URL('https://a.example.test/'),
      { privateHost: null },
      {
        deadlineMs: 1_000
      }
    )
    lease.release()
    vi.advanceTimersByTime(5_000)
    expect(lease.signal.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    lease.release()
  })

  it('release() removes its listeners from the outside signals', () => {
    const caller = new AbortController()
    const deadline = new AbortController()
    const added = [
      vi.spyOn(caller.signal, 'addEventListener'),
      vi.spyOn(deadline.signal, 'addEventListener')
    ]
    const removed = [
      vi.spyOn(caller.signal, 'removeEventListener'),
      vi.spyOn(deadline.signal, 'removeEventListener')
    ]
    for (let i = 0; i < 3; i++) {
      openLease(
        new URL('https://a.example.test/'),
        { privateHost: null },
        {
          caller: caller.signal,
          deadline: deadline.signal
        }
      ).release()
    }
    for (const [index, add] of added.entries()) {
      expect(add).toHaveBeenCalledTimes(3)
      const listeners = add.mock.calls.map((call) => call[1])
      expect(removed[index].mock.calls.map((call) => call[1])).toEqual(listeners)
    }

    const lease = openLease(
      new URL('https://a.example.test/'),
      { privateHost: null },
      {
        caller: caller.signal
      }
    )
    lease.release()
    caller.abort()
    expect(lease.signal.aborted).toBe(false)
  })
})

describe('openLease: the direct connect timeout', () => {
  it('applies connectMs to a direct connection', async () => {
    const url = `http://${HANGING_NAME}:8080/`
    const lease = openLease(new URL(url), { privateHost: HANGING_NAME, connectMs: 50 })
    try {
      const began = Date.now()
      const failure = await get(lease, url).catch((error: unknown) => error)
      expect((failure as NodeJS.ErrnoException).code).toBe('UND_ERR_CONNECT_TIMEOUT')
      expect(lease.classify(failure)).toBe('timeout')
      expect(Date.now() - began).toBeLessThan(2_000)
    } finally {
      lease.release()
    }
  })

  it('sets no connect timeout of its own without connectMs', async () => {
    const url = `http://${HANGING_NAME}:8081/`
    const lease = openLease(new URL(url), { privateHost: HANGING_NAME }, { deadlineMs: 200 })
    try {
      const began = Date.now()
      const failure = await get(lease, url).catch((error: unknown) => error)
      // The lease's deadline ended it, not a connect timeout.
      expect((failure as NodeJS.ErrnoException).code).not.toBe('UND_ERR_CONNECT_TIMEOUT')
      expect(Date.now() - began).toBeGreaterThanOrEqual(150)
      expect(lease.classify(failure)).toBe('timeout')
    } finally {
      lease.release()
    }
  })
})
