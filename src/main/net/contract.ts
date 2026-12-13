// The behaviour every network client must have on a connection (SPEC-guarded-connection, contract
// items #1-#9 and #23-#27). Each client (fetchText, the sync transport, the AI transport) runs this
// suite through a small harness, the way adapters run providerContract.ts.
//
// How the suite controls the network, per test:
// 1. It installs a fake ProxyRouter (`useProxyRouter`) whose `choose` records its calls and
//    answers with an undici MockAgent, as proxied or direct, or throws ProxyConfigError.
// 2. It makes the MockAgent reply, or fail with the error from below that the case needs.
// 3. It calls `harness.request(url)` and checks the outcome. The router is reset after each test.
// So a client only has to send its request through the router. Two cases skip the router: the
// private name case runs on the default router so the real guarded lookup runs, and the scoped
// host case uses a real local server.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { MockAgent, errors, type Dispatcher } from 'undici'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProxyConfigError } from '../proxy/errors'
import { useProxyRouter, type ProxyRouter } from '../proxy/router'
import { RAVEN_PRIVATE } from './address'
import type { NetCode } from './classify'

/**
 * What one request came to. `refused` is the client refusing the address itself, before any
 * connection, by its own rule (a name check, a host allowlist): any client code that is not a
 * NetCode.
 */
export type Outcome = 'ok' | NetCode | 'caller-abort' | 'refused'

export type AddressKind = 'public' | 'privateName' | 'privateLiteral'

export interface ConnectionHarness {
  name: string
  /** Set to false when the client has no caller signal (fetchText); the suite skips those cases. */
  callerAbort?: false
  /** Set to false when the client never scopes a private host (AI); the suite skips that case. */
  privateScope?: false
  /**
   * An address of each kind the client accepts, or null when it can't express one.
   * - public: a made-up public host name (not loopback), or the client's one fixed host;
   * - privateName: a private name such as `http://localhost/`, or null when the client refuses
   *   it first;
   * - privateLiteral: an unscoped private IP literal such as `http://127.0.0.1/`, or null.
   * Every one must go through `proxyRouter().choose` unless the request is scoped.
   */
  address(kind: AddressKind): string | null
  /**
   * The address the scoped-host case requests on a local server at `port`, for the host
   * `privateHost`. Default: `http://localhost:<port>/` with privateHost `localhost`.
   */
  scopedAddress?(port: number): { url: string; privateHost: string }
  /** One request as the client makes it. Resolve to the outcome, never throw. */
  request(url: string, options?: { privateHost?: string; caller?: AbortSignal }): Promise<Outcome>
  dispose?(): void | Promise<void>
}

interface SpyRouter extends ProxyRouter {
  calls: { url: string }[]
}

type Mode = { kind: 'dispatch'; proxied: boolean } | { kind: 'throw' }

/** A fake router: records every `choose`, then answers per `mode()`. */
function spyRouter(agent: MockAgent, mode: () => Mode): SpyRouter {
  const router: SpyRouter = {
    calls: [],
    setPrefs: () => {},
    close: async () => {},
    async choose(url, direct) {
      router.calls.push({ url })
      const current = mode()
      if (current.kind === 'throw') throw new ProxyConfigError()
      // The suite's dispatcher is the MockAgent either way, so `direct` is never built.
      void direct
      return { dispatcher: agent as unknown as Dispatcher, proxied: current.proxied }
    }
  }
  return router
}

const fromBelow = (code: string): Error => Object.assign(new Error('from below'), { code })

/** Matches any path and method, so a client's own request shape doesn't matter. */
function interceptAny(
  agent: MockAgent,
  url: string
): ReturnType<ReturnType<MockAgent['get']>['intercept']> {
  return agent.get(new URL(url).origin).intercept({ path: () => true, method: () => true })
}

/**
 * Registers the suite. `label` names the client in the report (the harness is made per test, so
 * its own `name` isn't known at registration). A case the harness opts out of returns early.
 */
export function runConnectionContract(
  makeHarness: () => ConnectionHarness | Promise<ConnectionHarness>,
  label = 'client'
): void {
  describe(`connection contract: ${label}`, () => {
    let harness: ConnectionHarness
    let agent: MockAgent
    let mode: Mode
    let router: SpyRouter

    beforeEach(async () => {
      harness = await makeHarness()
      agent = new MockAgent({ connections: 1 })
      agent.disableNetConnect()
      mode = { kind: 'dispatch', proxied: false }
      router = spyRouter(agent, () => mode)
      useProxyRouter(router)
    })

    afterEach(async () => {
      useProxyRouter(null)
      await agent.close()
      await harness.dispose?.()
    })

    const publicUrl = (): string => {
      const url = harness.address('public')
      if (url === null) throw new Error('A harness must give a public address')
      return url
    }

    it('never connects directly when the route is unusable', async () => {
      const url = publicUrl()
      interceptAny(agent, url).reply(200, 'ok')
      mode = { kind: 'throw' }
      expect(await harness.request(url)).toBe('proxy-config')
      // The reply was never used, so nothing reached the network layer.
      expect(agent.pendingInterceptors()).toHaveLength(1)
    })

    it('reads a proxy failure as a proxy code only when the route was a proxy', async () => {
      const url = publicUrl()
      interceptAny(agent, url).replyWithError(fromBelow('ECONNREFUSED')).times(2)
      mode = { kind: 'dispatch', proxied: true }
      expect(await harness.request(url)).toBe('proxy-unreachable')
      mode = { kind: 'dispatch', proxied: false }
      expect(await harness.request(url)).toBe('network')
    })

    it('reads a refused proxy tunnel as proxy-auth', async () => {
      const url = publicUrl()
      const tunnel = new Error('Proxy response (407) !== 200 when HTTP Tunneling')
      interceptAny(agent, url).replyWithError(tunnel)
      mode = { kind: 'dispatch', proxied: true }
      expect(await harness.request(url)).toBe('proxy-auth')
    })

    it('asks the router once per request, with the request address', async () => {
      const url = publicUrl()
      interceptAny(agent, url).reply(200, 'ok').times(2)
      await harness.request(url)
      await harness.request(url)
      expect(router.calls).toHaveLength(2)
      for (const call of router.calls) expect(new URL(call.url).origin).toBe(new URL(url).origin)
    })

    it('reports a connect timeout as timeout', async () => {
      const url = publicUrl()
      interceptAny(agent, url).replyWithError(new errors.ConnectTimeoutError())
      expect(await harness.request(url)).toBe('timeout')
    })

    it('reports an address refused at resolution as private-network', async () => {
      const url = publicUrl()
      const refused = new Error('fetch failed', { cause: fromBelow(RAVEN_PRIVATE) })
      interceptAny(agent, url).replyWithError(refused)
      expect(await harness.request(url)).toBe('private-network')
    })

    it('refuses an unscoped private IP address before any connection', async () => {
      const url = harness.address('privateLiteral')
      if (url === null) return
      const outcome = await harness.request(url)
      expect(['private-network', 'refused']).toContain(outcome)
      expect(router.calls).toHaveLength(0)
    })

    it('refuses an unscoped private name through the real guarded lookup', async () => {
      const url = harness.address('privateName')
      if (url === null) return
      useProxyRouter(null)
      const outcome = await harness.request(url)
      expect(['private-network', 'refused']).toContain(outcome)
      expect(router.calls).toHaveLength(0)
    })

    it('connects to the scoped host directly and never asks the router', async () => {
      if (harness.privateScope === false) return
      const server: Server = createServer((_req, res) => res.end('ok'))
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      try {
        const { port } = server.address() as AddressInfo
        const scoped = harness.scopedAddress?.(port) ?? {
          url: `http://localhost:${port}/`,
          privateHost: 'localhost'
        }
        useProxyRouter(router)
        const outcome = await harness.request(scoped.url, { privateHost: scoped.privateHost })
        expect(outcome).toBe('ok')
        expect(router.calls).toHaveLength(0)
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    })

    it('reports a caller abort as caller-abort, proxied or not', async () => {
      if (harness.callerAbort === false) return
      const url = publicUrl()
      for (const proxied of [false, true]) {
        mode = { kind: 'dispatch', proxied }
        interceptAny(agent, url).reply(200, 'late').delay(5000)
        const caller = new AbortController()
        const pending = harness.request(url, { caller: caller.signal })
        setTimeout(() => caller.abort(), 30)
        expect(await pending).toBe('caller-abort')
      }
    })

    it('succeeds through a proxy', async () => {
      const url = publicUrl()
      interceptAny(agent, url).reply(200, 'ok')
      mode = { kind: 'dispatch', proxied: true }
      expect(await harness.request(url)).toBe('ok')
      expect(router.calls).toHaveLength(1)
    })
  })
}
