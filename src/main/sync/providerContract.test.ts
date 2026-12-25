// @vitest-environment node
// The provider contract, run against the in-memory fake in both state modes and both folder
// models. Each real adapter runs the same suite against its own mock server.
import { describe, expect, it } from 'vitest'
import { MANAGE_RULES } from '../../shared/sync/services'
import { DEFAULT_RETRY_AFTER_MS } from '../../shared/sync/types'
import { errorOf, runProviderContract } from './providerContract'
import { fakeHarness } from './testing/fakeProvider'
import { createMockAccount, seedMockAccount } from './testing/mockAccount'
import { SyncHttpError } from './transport'

runProviderContract('fake (snapshot, multi-folder)', (account) =>
  fakeHarness(account, { stateMode: 'snapshot', multiFolder: true })
)
runProviderContract('fake (snapshot, one folder)', (account) =>
  fakeHarness(account, { stateMode: 'snapshot', multiFolder: false })
)
runProviderContract('fake (delta, multi-folder)', (account) =>
  fakeHarness(account, { stateMode: 'delta', multiFolder: true, deltaEntries: true })
)
runProviderContract('fake (delta, one folder)', (account) =>
  fakeHarness(account, { stateMode: 'delta', multiFolder: false, deltaEntries: true })
)
runProviderContract('fake (manages like Feedbin)', (account) =>
  fakeHarness(account, { stateMode: 'snapshot', manage: MANAGE_RULES.feedbin })
)
runProviderContract('fake (manages like Miniflux)', (account) =>
  fakeHarness(account, {
    stateMode: 'delta',
    deltaEntries: true,
    multiFolder: false,
    manage: MANAGE_RULES.miniflux
  })
)
runProviderContract('fake (manages like FreshRSS)', (account) =>
  fakeHarness(account, { stateMode: 'snapshot', multiFolder: false, manage: MANAGE_RULES.freshrss })
)

describe('fakeProvider beyond the contract', () => {
  const ctxOf = (h: ReturnType<typeof fakeHarness>) => h.context()

  it('renews an expired session as many times as allowed, then fails with sync-auth until renew()', async () => {
    const account = seedMockAccount({ feeds: 2, entriesPerFeed: 2, seed: 1 })
    const h = fakeHarness(account, { stateMode: 'snapshot', sessionExpiresAfter: 2, renewals: 1 })
    const { provider } = h
    const ctx = ctxOf(h)
    await provider.verify(ctx)
    await provider.verify(ctx)
    await provider.verify(ctx) // expired: renewed on the spot
    await provider.verify(ctx)
    expect(errorOf(await provider.verify(ctx).catch((e: unknown) => e)).code).toBe('sync-auth')
    expect(errorOf(await provider.verify(ctx).catch((e: unknown) => e)).code).toBe('sync-auth')
    provider.renew()
    await expect(provider.verify(ctx)).resolves.toBeUndefined()
    await expect(provider.verify(ctx)).resolves.toBeUndefined()
    expect(errorOf(await provider.verify(ctx).catch((e: unknown) => e)).code).toBe('sync-auth')
  })

  it('counts each entries page as a request, so a session can expire mid-run', async () => {
    const account = seedMockAccount({ feeds: 2, entriesPerFeed: 10, seed: 2 })
    const h = fakeHarness(account, { stateMode: 'delta', pageSize: 5, sessionExpiresAfter: 2 })
    const seen: string[] = []
    let thrown: unknown
    try {
      for await (const page of h.provider.entries(h.context(), null, new Date(0))) {
        seen.push(...page.entries.map((e) => e.remoteId))
      }
    } catch (e) {
      thrown = e
    }
    expect(seen).toHaveLength(10)
    expect(errorOf(thrown).code).toBe('sync-auth')
    expect(h.requestLog()).toHaveLength(3)
  })

  it('refuses batches over its limits, so an engine that ignores them fails loudly', async () => {
    const account = seedMockAccount({ feeds: 1, entriesPerFeed: 5, seed: 3 })
    const h = fakeHarness(account, { stateMode: 'snapshot', maxPushBatch: 2, maxFetchByIds: 2 })
    const ids = account.entryList().map((e) => e.remoteId)
    const changes = ids
      .slice(0, 3)
      .map((remoteId) => ({ remoteId, field: 'read' as const, value: true }))
    await expect(h.provider.push(h.context(), changes)).rejects.toThrow(/push over 2/)
    await expect(h.provider.entriesByIds(h.context(), ids.slice(0, 3))).rejects.toThrow(/over 2/)
  })

  it('a failure injected for several requests lasts that many', async () => {
    const h = fakeHarness(createMockAccount(), { stateMode: 'snapshot' })
    h.inject({ kind: 'server', times: 2 })
    expect(errorOf(await h.provider.verify(h.context()).catch((e: unknown) => e)).code).toBe(
      'sync-server'
    )
    expect(errorOf(await h.provider.verify(h.context()).catch((e: unknown) => e)).code).toBe(
      'sync-server'
    )
    await expect(h.provider.verify(h.context())).resolves.toBeUndefined()
  })

  it('a rate limit without a wait uses the default', async () => {
    const h = fakeHarness(createMockAccount(), { stateMode: 'snapshot' })
    h.inject({ kind: 'rate-limit' })
    const error = errorOf(await h.provider.verify(h.context()).catch((e: unknown) => e))
    expect(error).toMatchObject({ code: 'sync-rate-limit', retryAfterMs: DEFAULT_RETRY_AFTER_MS })
  })

  it('throws the transport’s own error class', async () => {
    const h = fakeHarness(createMockAccount(), { stateMode: 'snapshot' })
    h.inject({ kind: 'auth' })
    await expect(h.provider.verify(h.context())).rejects.toBeInstanceOf(SyncHttpError)
  })

  it('refuses a cursor or token it didn’t make', async () => {
    const account = seedMockAccount({ feeds: 1, entriesPerFeed: 3, seed: 4 })
    const h = fakeHarness(account, { stateMode: 'delta' })
    const run = async (): Promise<void> => {
      for await (const page of h.provider.entries(h.context(), 'not-a-cursor', new Date(0))) {
        void page
      }
    }
    await expect(run()).rejects.toThrow(/not a cursor/)
    await expect(h.provider.state(h.context(), 'bm90LWEtdG9rZW4=')).rejects.toThrow(/not a token/)
  })

  it('reports a feed in its first folder only when multiFolder is off, and no icons when icons is off', async () => {
    const account = createMockAccount()
    account.addFeed({
      remoteId: '1',
      folderNames: ['B', 'A'],
      iconUrl: 'https://x.example.test/i.png'
    })
    const h = fakeHarness(account, { stateMode: 'snapshot', multiFolder: false, icons: false })
    const result = await h.provider.structure(h.context())
    expect(result).toEqual({
      feeds: [expect.objectContaining({ remoteId: '1', folderNames: ['B'] })]
    })
    if (result !== 'not-modified') expect(result.feeds[0]).not.toHaveProperty('iconUrl')
  })
})
