// @vitest-environment node
import { request } from 'undici'
import { describe, expect, it } from 'vitest'
import { runConnectionContract, type ConnectionHarness, type Outcome } from './contract'
import { openLease } from './lease'

/** The bare lease as a client: open, route, request, classify, release. */
function leaseHarness(overrides: Partial<ConnectionHarness> = {}): ConnectionHarness {
  const addresses = {
    public: 'http://feeds.raven.test/',
    privateName: 'http://localhost/',
    privateLiteral: 'http://127.0.0.1/'
  }
  return {
    name: 'bare lease',
    address: (kind) => addresses[kind],
    async request(url, options = {}): Promise<Outcome> {
      const lease = openLease(
        new URL(url),
        { privateHost: options.privateHost ?? null },
        { deadlineMs: 2000, caller: options.caller }
      )
      try {
        const { dispatcher } = await lease.route()
        const response = await request(url, { dispatcher, signal: lease.signal })
        await response.body.dump()
        return response.statusCode >= 200 && response.statusCode < 300 ? 'ok' : 'network'
      } catch (error) {
        return lease.classify(error)
      } finally {
        lease.release()
      }
    },
    ...overrides
  }
}

runConnectionContract(() => leaseHarness(), 'bare lease')

describe('the contract skips what a harness opts out of', () => {
  // The suite must never hand a caller signal or a private host to a harness that opted out.
  const seen = { caller: 0, scoped: 0 }
  const inner = leaseHarness()
  describe('with no caller signal and no private scope', () => {
    runConnectionContract(
      () => ({
        ...inner,
        callerAbort: false,
        privateScope: false,
        request(url, options) {
          if (options?.caller) seen.caller++
          if (options?.privateHost) seen.scoped++
          return inner.request(url, options)
        }
      }),
      'opted out'
    )
  })

  it('never used the cases it opted out of', () => {
    expect(seen).toEqual({ caller: 0, scoped: 0 })
  })
})
