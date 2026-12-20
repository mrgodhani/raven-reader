// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Agent, request, type Dispatcher } from 'undici'
import type { ProxyPrefs } from '../../shared/types'
import { proxyErrorCode } from './errors'
import { createProxyRouter, type ProxyRouter } from './router'
import {
  closedPort,
  startHttpProxy,
  startOrigin,
  startSocks5,
  type Started
} from './testing/servers'

const NAME = 'origin.test' // not loopback, so the router doesn't send it direct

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

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const c of cleanup.splice(0)) await c()
})
const track = <T extends Started>(s: T): T => {
  cleanup.push(s.close)
  return s
}

function routerWith(router: Partial<{ password: string; system: string }> = {}): {
  router: ProxyRouter
  direct: Dispatcher
} {
  const direct = new Agent()
  const r = createProxyRouter({
    getPassword: async () => router.password,
    resolveSystem: async () => router.system ?? 'DIRECT'
  })
  cleanup.push(async () => {
    await r.close()
    await direct.close()
  })
  return { router: r, direct }
}

async function get(router: ProxyRouter, direct: Dispatcher, port: number): Promise<string> {
  const url = `http://${NAME}:${port}/x`
  const { dispatcher } = await router.choose(url, () => direct)
  const res = await request(url, { dispatcher })
  return await res.body.text()
}

describe('router over a real proxy', () => {
  it('carries a request through an HTTP proxy', async () => {
    const origin = track(await startOrigin('via http'))
    const proxy = track(await startHttpProxy(origin.port))
    const { router, direct } = routerWith()
    router.setPrefs(prefs({ port: proxy.port }))
    expect(await get(router, direct, origin.port)).toBe('via http')
    expect(proxy.seen.connects).toEqual([`${NAME}:${origin.port}`])
  })

  it('carries a request through a SOCKS5 proxy, with the host name left to the proxy', async () => {
    const origin = track(await startOrigin('via socks'))
    const proxy = track(await startSocks5(origin.port))
    const { router, direct } = routerWith()
    router.setPrefs(prefs({ protocol: 'socks5', port: proxy.port }))
    expect(await get(router, direct, origin.port)).toBe('via socks')
    expect(proxy.seen.targets).toEqual([`${NAME}:${origin.port}`])
  })

  it('sends the saved password as proxy credentials (HTTP and SOCKS5)', async () => {
    const origin = track(await startOrigin('ok'))
    const creds = { username: 'me', password: 's3cret-pw' }
    const http = track(await startHttpProxy(origin.port, creds))
    const socks = track(await startSocks5(origin.port, creds))
    const { router, direct } = routerWith({ password: creds.password })
    router.setPrefs(prefs({ port: http.port, username: 'me', hasPassword: true }))
    expect(await get(router, direct, origin.port)).toBe('ok')
    router.setPrefs(
      prefs({ protocol: 'socks5', port: socks.port, username: 'me', hasPassword: true })
    )
    expect(await get(router, direct, origin.port)).toBe('ok')
    expect(socks.seen.logins).toEqual([creds])
  })

  it('maps a wrong password to proxy-auth, and the origin sees nothing', async () => {
    const origin = track(await startOrigin())
    const creds = { username: 'me', password: 'right' }
    const http = track(await startHttpProxy(origin.port, creds))
    const socks = track(await startSocks5(origin.port, creds))
    const { router, direct } = routerWith({ password: 'wrong-pw' })
    for (const [protocol, port] of [
      ['http', http.port],
      ['socks5', socks.port]
    ] as const) {
      router.setPrefs(prefs({ protocol, port, username: 'me', hasPassword: true }))
      const error = await get(router, direct, origin.port).catch((e: unknown) => e)
      expect(proxyErrorCode(error)).toBe('proxy-auth')
      expect(String(error)).not.toContain('wrong-pw')
    }
    expect(origin.seen.requests).toBe(0)
  })

  it('maps a closed proxy port to proxy-unreachable and never goes direct', async () => {
    const origin = track(await startOrigin())
    const port = await closedPort()
    const { router, direct } = routerWith()
    for (const protocol of ['http', 'socks5'] as const) {
      router.setPrefs(prefs({ protocol, port }))
      const error = await get(router, direct, origin.port).catch((e: unknown) => e)
      expect(proxyErrorCode(error)).toBe('proxy-unreachable')
    }
    expect(origin.seen.requests).toBe(0)
  })
})

describe('router choices', () => {
  it('uses the caller’s direct dispatcher for No proxy, bypassed hosts and loopback', async () => {
    const { router, direct } = routerWith()
    router.setPrefs(prefs({ mode: 'none' }))
    expect(await router.choose('https://a.example/x', () => direct)).toEqual({
      dispatcher: direct,
      proxied: false
    })
    router.setPrefs(prefs({ port: 3128, bypass: '*.internal' }))
    expect((await router.choose('https://a.internal/x', () => direct)).proxied).toBe(false)
    expect((await router.choose('http://localhost:8080/x', () => direct)).proxied).toBe(false)
    expect((await router.choose('https://a.example/x', () => direct)).proxied).toBe(true)
  })

  // The password is checked against the route the agent is built for, so a settings change in
  // between can't send it to another proxy.
  it('asks for the password with the route it will be sent to', async () => {
    const getPassword = vi.fn(async () => 'pw')
    const auths: unknown[] = []
    const r = createProxyRouter({
      getPassword,
      resolveSystem: async () => 'DIRECT',
      makeAgent: (_route, auth) => {
        auths.push(auth)
        return new Agent()
      }
    })
    cleanup.push(() => r.close())
    r.setPrefs(prefs({ host: 'proxy.test', port: 3128, username: 'me', hasPassword: true }))
    await r.choose('https://a.example/x', () => new Agent())
    expect(getPassword).toHaveBeenCalledWith(
      expect.objectContaining({ protocol: 'http', host: 'proxy.test', port: 3128 })
    )
    expect(auths).toEqual([{ username: 'me', password: 'pw' }])
  })

  it('throws proxy-config for an unusable manual proxy rather than going direct', async () => {
    const { router, direct } = routerWith()
    router.setPrefs(prefs({ host: '' }))
    const error = await router.choose('https://a.example/x', () => direct).catch((e: unknown) => e)
    expect(proxyErrorCode(error)).toBe('proxy-config')
  })

  it('follows the system answer per address, and blocks one it can not run', async () => {
    const answers: Record<string, string> = {
      'https://a.example/x': 'PROXY p.example:3128',
      'https://b.example/x': 'DIRECT',
      'https://c.example/x': 'SOCKS4 p.example:1080'
    }
    const direct = new Agent()
    const r = createProxyRouter({
      getPassword: async () => undefined,
      resolveSystem: async (u) => answers[u]
    })
    cleanup.push(async () => {
      await r.close()
      await direct.close()
    })
    r.setPrefs(prefs({ mode: 'system' }))
    expect((await r.choose('https://a.example/x', () => direct)).proxied).toBe(true)
    expect((await r.choose('https://b.example/x', () => direct)).proxied).toBe(false)
    const error = await r.choose('https://c.example/x', () => direct).catch((e: unknown) => e)
    expect(proxyErrorCode(error)).toBe('proxy-config')
  })

  it('applies new prefs to the next request without touching the old agent’s requests', async () => {
    const origin = track(await startOrigin('ok'))
    const a = track(await startHttpProxy(origin.port))
    const b = track(await startHttpProxy(origin.port))
    const { router, direct } = routerWith()
    router.setPrefs(prefs({ port: a.port }))
    await get(router, direct, origin.port)
    router.setPrefs(prefs({ port: b.port }))
    await get(router, direct, origin.port)
    expect([a.seen.connects.length, b.seen.connects.length]).toEqual([1, 1])
  })
})

describe('proxyErrorCode', () => {
  it('leaves errors that are not the proxy’s alone', () => {
    expect(proxyErrorCode(new Error('boom'))).toBeNull()
    expect(proxyErrorCode(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toBeNull()
  })

  it('reads only string codes, so an abort reason with a numeric code is not the proxy’s', () => {
    // A DOMException's code is a number; an abort reason can sit anywhere in the cause chain.
    const reason = new DOMException('The operation timed out', 'TimeoutError')
    expect(proxyErrorCode(reason)).toBeNull()
    expect(proxyErrorCode(new TypeError('fetch failed', { cause: reason }))).toBeNull()
  })
})
