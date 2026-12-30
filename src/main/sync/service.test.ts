// @vitest-environment node
// The sync service: one queue per account, phases, back-off, the debounced push, unplaceable ids
// (SPEC-service-sync, behaviours 3–4, 11, 14–16, 20–21). The engine writes to a real SQLite
// database, so this runs under `npm run test:db`.
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PUSH_DEBOUNCE_MS,
  type AccountSyncStatus,
  type ProtocolId,
  type SyncAccountRef
} from '../../shared/sync/types'
import type { Db } from '../db/index'
import { createLibraryRepository } from '../db/repository'
import { articles, feeds } from '../db/schema'
import { readSyncState, writeSyncState } from '../db/sync'
import { readQueue, saveQueue } from '../db/syncEdits'
import { memoryDb } from '../db/testing'
import { applyWish, type ReaderChange } from '../../shared/sync/edits/wishes'
import { MANAGE_RULES } from '../../shared/sync/services'
import type { SyncContext, SyncHttp, SyncProvider } from './protocols/types'
import { createSyncService, defaultTransportFor, type SyncServiceDeps } from './service'
import { SyncHttpError } from './transport'
import {
  createFakeProvider,
  type FakeProvider,
  type FakeProviderOptions
} from './testing/fakeProvider'
import { seedMockAccount, type MockAccount } from './testing/mockAccount'

const A: SyncAccountRef = {
  id: 'feedbin-a1',
  service: 'feedbin',
  serverUrl: '',
  username: 'a@example.test'
}
const B: SyncAccountRef = {
  id: 'feedbin-b2',
  service: 'feedbin',
  serverUrl: '',
  username: 'b@example.test'
}
const M: SyncAccountRef = {
  id: 'miniflux-c3',
  service: 'miniflux',
  serverUrl: 'https://rss.example.test',
  username: ''
}
const SECRET = 'hunter2-very-secret'
const IDLE = {
  phase: 'idle',
  lastSyncAt: null,
  error: null,
  pending: 0,
  waitingEdits: 0,
  refusedEdits: 0,
  canManage: false
}
const OPTIONS: FakeProviderOptions = { stateMode: 'snapshot', pageSize: 5, maxFetchByIds: 4 }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

function seeded(seed: number): MockAccount {
  return seedMockAccount({
    feeds: 3,
    entriesPerFeed: 4,
    seed,
    start: '2026-11-20T00:00:00.000Z',
    stepMs: 6 * 3_600_000,
    opaqueIds: true
  })
}

/** The one path the tests' transport answers, with the account's id. */
const WHOSE = '/whose'

/** The account's transport in tests: it only says whose it is (the fake sends no HTTP). */
interface TaggedHttp extends SyncHttp {
  accountId: string
}

interface Remote {
  account: MockAccount
  fake: FakeProvider
  /** What the engine is given; the fake itself unless a test wraps it. */
  provider: SyncProvider
  /** While set, `structure` waits for it (or for the sync's signal). */
  hold: Promise<void> | null
}

function waitFor(hold: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
      once: true
    })
    void hold.then(resolve)
  })
}

/** One provider for every account, routing each call to that account's fake by its transport. */
function routed(remotes: Map<string, Remote>): SyncProvider {
  const pick = (ctx: SyncContext): Remote => {
    const remote = remotes.get((ctx.http as TaggedHttp).accountId)
    if (!remote) throw new Error('no remote for this account')
    return remote
  }
  return {
    protocol: 'feedbin',
    capabilities: createFakeProvider(seeded(1), OPTIONS).capabilities,
    verify: (ctx) => pick(ctx).provider.verify(ctx),
    async structure(ctx) {
      const remote = pick(ctx)
      if (remote.hold) await waitFor(remote.hold, ctx.signal)
      return remote.provider.structure(ctx)
    },
    entries: (ctx, cursor, from) => pick(ctx).provider.entries(ctx, cursor, from),
    entriesByIds: (ctx, ids) => pick(ctx).provider.entriesByIds(ctx, ids),
    state: (ctx, token) => pick(ctx).provider.state(ctx, token),
    push: (ctx, changes) => pick(ctx).provider.push(ctx, changes),
    // The engine hands `edit` its own transport over the account's, so that one is asked whose it is.
    async edit(ctx, change) {
      const { body } = await ctx.http.request({ method: 'GET', path: WHOSE })
      return remotes.get(body as string)!.provider.edit!(ctx, change)
    }
  }
}

function setup(
  options: {
    /** The accounts' feeds and folders can be changed. */
    managed?: boolean
    /** Accounts with a remote and a secret; the service starts with these unless `initial` says otherwise. */
    accounts?: SyncAccountRef[]
    initial?: SyncAccountRef[]
    secrets?: Record<string, string>
    db?: Db
    deps?: Partial<SyncServiceDeps>
  } = {}
) {
  const db = options.db ?? memoryDb()
  const accounts = options.accounts ?? [A, B]
  const remotes = new Map<string, Remote>()
  accounts.forEach((ref, i) => {
    const account = seeded(i + 3)
    const fake = createFakeProvider(account, {
      ...OPTIONS,
      ...(options.managed && { manage: MANAGE_RULES.feedbin })
    })
    remotes.set(ref.id, { account, fake, provider: fake, hold: null })
  })
  const secrets = new Map(
    Object.entries(options.secrets ?? Object.fromEntries(accounts.map((r) => [r.id, SECRET])))
  )
  const broadcasts: AccountSyncStatus[] = []
  const transportFor = vi.fn<SyncServiceDeps['transportFor']>((ref) => {
    const http: TaggedHttp = {
      accountId: ref.id,
      async request({ path }) {
        if (path !== WHOSE) throw new Error('no http in service tests')
        return { status: 200, headers: {}, body: ref.id, notModified: false }
      }
    }
    return http
  })
  const readSecret = vi.fn(async (ref: SyncAccountRef) => secrets.get(ref.id))
  const provider = routed(remotes)
  const service = createSyncService({
    db,
    // No Miniflux provider here: account M stands in as a service without an adapter.
    providers: { feedbin: () => provider } as Record<ProtocolId, () => SyncProvider>,
    transportFor,
    readSecret,
    now: () => new Date(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    broadcast: (s) => broadcasts.push(s),
    initialAccounts: options.initial ?? accounts,
    manageRules: () => (options.managed ? MANAGE_RULES.feedbin : null),
    ...options.deps
  })
  const calls = (id: string, path: string): number =>
    remotes.get(id)!.fake.requests.filter((r) => r.path === path).length
  const phases = (id: string): string[] =>
    broadcasts.filter((s) => s.accountId === id).map((s) => s.phase)
  const statusOf = (id: string): AccountSyncStatus | undefined =>
    service.status().find((s) => s.accountId === id)
  return {
    db,
    service,
    remotes,
    secrets,
    broadcasts,
    transportFor,
    readSecret,
    calls,
    phases,
    statusOf
  }
}

function hold(remote: Remote): () => void {
  let release!: () => void
  remote.hold = new Promise<void>((r) => (release = r))
  return () => {
    remote.hold = null
    release()
  }
}

/** An article of the account, read from the database. */
function someArticle(db: Db, accountId: string): { id: string; isRead: boolean } {
  const row = db
    .select({ id: articles.id, isRead: articles.isRead })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(eq(feeds.accountId, accountId))
    .get()
  if (!row) throw new Error('no article')
  return row
}

describe('sync service', () => {
  it('starts idle, then a sync goes syncing → synced with the last-sync time', async () => {
    const { service, db, phases, statusOf } = setup()
    expect(service.status()).toEqual([
      { ...IDLE, accountId: A.id },
      { ...IDLE, accountId: B.id }
    ])
    await service.syncNow(A.id)
    expect(phases(A.id)).toEqual(['syncing', 'synced'])
    expect(statusOf(A.id)).toEqual({
      ...IDLE,
      accountId: A.id,
      phase: 'synced',
      lastSyncAt: new Date().toISOString()
    })
    expect(someArticle(db, A.id)).toBeDefined()
    expect(phases(B.id)).toEqual([])
  })

  it('reads the last sync, its error and the queue from the database at startup', () => {
    const db = memoryDb()
    writeSyncState(db, A.id, { lastSyncAt: '2026-11-30T08:00:00.000Z' })
    writeSyncState(db, B.id, {
      lastSyncAt: '2026-11-30T08:00:00.000Z',
      lastError: { code: 'sync-server' }
    })
    writeSyncState(db, 'feedbin-d4', { lastError: { code: 'sync-auth' } })
    const { statusOf } = setup({
      db,
      accounts: [A, B, { ...A, id: 'feedbin-d4' }, M]
    })
    expect(statusOf(A.id)).toMatchObject({
      phase: 'synced',
      lastSyncAt: '2026-11-30T08:00:00.000Z',
      error: null
    })
    expect(statusOf(B.id)).toMatchObject({ phase: 'failed', error: { code: 'sync-server' } })
    expect(statusOf('feedbin-d4')).toMatchObject({
      phase: 'needs-sign-in',
      error: { code: 'sync-auth' }
    })
    expect(statusOf(M.id)).toMatchObject({ phase: 'unsupported', error: null })
  })

  it('never runs two syncs of one account: syncNow and syncAll join the running one', async () => {
    const { service, remotes, calls, phases } = setup({ accounts: [A] })
    const release = hold(remotes.get(A.id)!)
    const first = service.syncNow(A.id)
    const second = service.syncNow(A.id)
    const all = service.syncAll()
    await vi.advanceTimersByTimeAsync(0)
    expect(phases(A.id)).toEqual(['syncing'])
    release()
    await Promise.all([first, second, all])
    expect(calls(A.id, '/structure')).toBe(1)
    expect(phases(A.id)).toEqual(['syncing', 'synced'])
  })

  it('accounts are independent: one failing does not stop another', async () => {
    const { service, remotes, statusOf } = setup()
    remotes.get(A.id)!.fake.inject({ kind: 'server', times: 10 })
    await service.syncAll()
    expect(statusOf(A.id)).toMatchObject({ phase: 'failed', error: { code: 'sync-server' } })
    expect(statusOf(B.id)).toMatchObject({ phase: 'synced', error: null })
  })

  it('accounts sync at the same time, each in its own queue', async () => {
    const { service, remotes, phases } = setup()
    const releaseA = hold(remotes.get(A.id)!)
    const all = service.syncAll()
    // A is held; B still finishes.
    await vi.advanceTimersByTimeAsync(0)
    expect(phases(B.id)).toEqual(['syncing', 'synced'])
    expect(phases(A.id)).toEqual(['syncing'])
    releaseA()
    await all
    expect(phases(A.id)).toEqual(['syncing', 'synced'])
  })

  it('a rejected sign-in means Needs sign-in: no automatic syncs until signedIn', async () => {
    const { service, remotes, calls, statusOf } = setup({ accounts: [A] })
    remotes.get(A.id)!.fake.inject({ kind: 'auth', times: 10 })
    await service.syncNow(A.id)
    expect(statusOf(A.id)).toMatchObject({ phase: 'needs-sign-in', error: { code: 'sync-auth' } })
    const before = calls(A.id, '/structure')
    await service.syncAll()
    service.onQueued([A.id])
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2)
    expect(calls(A.id, '/structure')).toBe(before)
    expect(statusOf(A.id)!.phase).toBe('needs-sign-in')

    // The credentials were fixed and verified again.
    remotes.set(A.id, {
      ...remotes.get(A.id)!,
      fake: createFakeProvider(remotes.get(A.id)!.account, OPTIONS)
    })
    remotes.get(A.id)!.provider = remotes.get(A.id)!.fake
    service.signedIn(A.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(statusOf(A.id)).toMatchObject({ phase: 'synced', error: null })
    expect(calls(A.id, '/structure')).toBe(1)
    await service.syncAll()
    expect(calls(A.id, '/structure')).toBe(2)
  })

  it('a service without an adapter is unsupported and never synced', async () => {
    const { service, transportFor, readSecret, phases, statusOf } = setup({ accounts: [M] })
    expect(statusOf(M.id)).toMatchObject({ phase: 'unsupported' })
    await service.syncAll()
    await service.syncNow(M.id)
    service.onQueued([M.id])
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2)
    expect(transportFor).not.toHaveBeenCalled()
    expect(readSecret).not.toHaveBeenCalled()
    expect(phases(M.id)).toEqual([])
  })

  it('a missing secret means Needs sign-in, and nothing is requested', async () => {
    const { service, transportFor, calls, statusOf } = setup({ accounts: [A], secrets: {} })
    await service.syncNow(A.id)
    expect(statusOf(A.id)!.phase).toBe('needs-sign-in')
    expect(transportFor).not.toHaveBeenCalled()
    expect(calls(A.id, '/structure')).toBe(0)
  })

  it('backs off after a rate limit: syncAll waits for retry_after, syncNow does not', async () => {
    const { service, db, remotes, calls, statusOf } = setup({ accounts: [A] })
    remotes.get(A.id)!.fake.inject({ kind: 'rate-limit', retryAfterSeconds: 120 })
    await service.syncNow(A.id)
    expect(statusOf(A.id)).toMatchObject({ phase: 'failed', error: { code: 'sync-rate-limit' } })
    expect(readSyncState(db, A.id)!.retryAfter).toBe(new Date(Date.now() + 120_000).toISOString())

    await service.syncAll()
    expect(calls(A.id, '/structure')).toBe(1)
    vi.setSystemTime(Date.now() + 60_000)
    await service.syncAll()
    expect(calls(A.id, '/structure')).toBe(1)

    // A sync started by hand is never refused by the wait.
    await service.syncNow(A.id)
    expect(calls(A.id, '/structure')).toBe(2)
    expect(statusOf(A.id)!.phase).toBe('synced')
  })

  it('syncAll syncs again once the wait is over', async () => {
    const { service, remotes, calls } = setup({ accounts: [A] })
    remotes.get(A.id)!.fake.inject({ kind: 'rate-limit', retryAfterSeconds: 120 })
    await service.syncNow(A.id)
    vi.setSystemTime(Date.now() + 121_000)
    await service.syncAll()
    expect(calls(A.id, '/structure')).toBe(2)
  })

  it('debounces the push: several onQueued calls make one sync, 5 s after the last', async () => {
    const { service, db, calls, statusOf, broadcasts } = setup({ accounts: [A] })
    await service.syncNow(A.id)
    const repo = createLibraryRepository(db)
    const article = someArticle(db, A.id)
    await repo.setRead([article.id], !article.isRead)
    service.onQueued([A.id])
    // The queue count is told at once.
    expect(statusOf(A.id)!.pending).toBe(1)
    expect(broadcasts.at(-1)).toMatchObject({ accountId: A.id, pending: 1 })
    await vi.advanceTimersByTimeAsync(2_000)
    service.onQueued([A.id])
    await vi.advanceTimersByTimeAsync(2_000)
    service.onQueued([A.id])
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS - 1)
    expect(calls(A.id, '/push')).toBe(0)
    expect(calls(A.id, '/structure')).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls(A.id, '/push')).toBe(1)
    expect(calls(A.id, '/structure')).toBe(2)
    expect(statusOf(A.id)).toMatchObject({ phase: 'synced', pending: 0 })
    expect(broadcasts.at(-1)).toMatchObject({ accountId: A.id, pending: 0 })
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 3)
    expect(calls(A.id, '/structure')).toBe(2)
  })

  it('a debounced push that comes due during a sync runs after it', async () => {
    const { service, db, remotes, calls, statusOf } = setup({ accounts: [A] })
    await service.syncNow(A.id)
    const release = hold(remotes.get(A.id)!)
    const running = service.syncNow(A.id)
    await vi.advanceTimersByTimeAsync(0)
    // Queued after the running sync's push step.
    const article = someArticle(db, A.id)
    await createLibraryRepository(db).setRead([article.id], !article.isRead)
    service.onQueued([A.id])
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS)
    expect(calls(A.id, '/push')).toBe(0)
    release()
    await running
    await vi.advanceTimersByTimeAsync(0)
    expect(calls(A.id, '/push')).toBe(1)
    expect(statusOf(A.id)!.pending).toBe(0)
  })

  it('sends what the reader’s rules changed in a sync straight after it', async () => {
    const { service, db, remotes, calls, statusOf } = setup({ accounts: [A] })
    await service.syncNow(A.id)
    await createLibraryRepository(db).saveRule({
      id: 'r',
      name: '',
      enabled: true,
      match: 'all',
      action: 'read',
      conditions: [{ field: 'title', test: 'word', value: 'ad' }],
      feedIds: null,
      createdAt: '2026-11-01T00:00:00.000Z'
    })
    const { account } = remotes.get(A.id)!
    const [ad] = account.addEntries(account.feedList()[0].remoteId, [{ title: 'An ad' }])
    await service.syncNow(A.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(account.isRead(ad.remoteId)).toBe(true)
    expect(statusOf(A.id)).toMatchObject({ phase: 'synced', pending: 0 })
    // One more sync, not a loop.
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 3)
    expect(calls(A.id, '/push')).toBe(1)
    expect(calls(A.id, '/structure')).toBe(3)
  })

  it('setAccounts adds accounts, and removing one cancels its sync and its timers', async () => {
    const { service, db, remotes, broadcasts, calls, statusOf } = setup({
      accounts: [A, B],
      initial: [A]
    })
    expect(service.status().map((s) => s.accountId)).toEqual([A.id])
    const release = hold(remotes.get(A.id)!)
    const running = service.syncNow(A.id)
    await vi.advanceTimersByTimeAsync(0)
    service.onQueued([A.id])

    service.setAccounts([B])
    await running
    release()
    expect(service.status().map((s) => s.accountId)).toEqual([B.id])
    expect(broadcasts.at(-1)).toMatchObject({ accountId: B.id, phase: 'idle' })
    const afterRemoval = broadcasts.length
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2)
    expect(broadcasts.slice(afterRemoval).filter((s) => s.accountId === A.id)).toEqual([])
    // The cancelled sync recorded neither a sync nor an error.
    expect(readSyncState(db, A.id)?.lastSyncAt ?? null).toBeNull()
    expect(readSyncState(db, A.id)?.lastError ?? null).toBeNull()
    expect(calls(A.id, '/structure')).toBe(0)
    expect(statusOf(A.id)).toBeUndefined()
    await expect(service.syncNow(A.id)).resolves.toBeUndefined()

    await service.syncNow(B.id)
    expect(statusOf(B.id)!.phase).toBe('synced')
  })

  it('setAccounts keeps the state of accounts it already had', async () => {
    const { service, statusOf } = setup({ accounts: [A] })
    await service.syncNow(A.id)
    service.setAccounts([{ ...A, username: 'renamed@example.test' }])
    expect(statusOf(A.id)!.phase).toBe('synced')
  })

  it('fetches unplaceable ids once per launch, not on every sync', async () => {
    const { service, remotes, calls } = setup({ accounts: [A] })
    const remote = remotes.get(A.id)!
    // Feedbin keeps stars from feeds the account left: hide one feed from the structure.
    const hidden = remote.account
      .feedList()
      .find((f) =>
        remote.account
          .entryList()
          .some(
            (e) =>
              e.remoteFeedId === f.remoteId &&
              (remote.account.unread.has(e.remoteId) || remote.account.starred.has(e.remoteId))
          )
      )!.remoteId
    const fake = remote.fake
    remote.provider = {
      ...fake,
      async structure(ctx) {
        const structure = await fake.structure(ctx)
        if (structure === 'not-modified') return structure
        return { feeds: structure.feeds.filter((f) => f.remoteId !== hidden) }
      }
    }
    await service.syncNow(A.id)
    const fetched = calls(A.id, '/entriesByIds')
    expect(fetched).toBeGreaterThan(0)
    await service.syncNow(A.id)
    await service.syncAll()
    expect(calls(A.id, '/entriesByIds')).toBe(fetched)
  })

  it('stop cancels running syncs and timers', async () => {
    const { service, db, remotes, calls, statusOf } = setup({ accounts: [A, B] })
    const release = hold(remotes.get(A.id)!)
    const running = service.syncNow(A.id)
    await vi.advanceTimersByTimeAsync(0)
    service.onQueued([B.id])
    service.stop()
    await running
    release()
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2)
    expect(calls(B.id, '/structure')).toBe(0)
    expect(readSyncState(db, A.id)?.lastSyncAt ?? null).toBeNull()
    expect(statusOf(A.id)!.phase).toBe('idle')
  })

  it('a failure before the engine (no transport) is logged without the secret', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { service, statusOf } = setup({
      accounts: [A],
      deps: {
        transportFor: () => {
          throw new Error(`cannot build for ${SECRET}`)
        }
      }
    })
    await service.syncNow(A.id)
    expect(statusOf(A.id)).toMatchObject({ phase: 'failed', error: { code: 'check-failed' } })
    expect(warn).toHaveBeenCalled()
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET)
  })

  // Main decides whether the secret may be used from the account it is given. The transport must
  // be built for that same account, even if the renderer replaces the list while the keychain is
  // being read, or a rewritten address could receive the secret.
  it('builds the transport for the account the secret was read for', async () => {
    const late: { service?: ReturnType<typeof setup>['service'] } = {}
    const readFor: SyncAccountRef[] = []
    const ctx = setup({
      accounts: [A],
      deps: {
        readSecret: async (ref) => {
          readFor.push(ref)
          late.service?.setAccounts([{ ...A, serverUrl: 'https://evil.example', username: 'evil' }])
          return SECRET
        }
      }
    })
    late.service = ctx.service
    await ctx.service.syncNow(A.id)
    expect(readFor).toHaveLength(1)
    expect(ctx.transportFor.mock.calls[0][0]).toBe(readFor[0])
    expect(readFor[0].username).toBe(A.username)
  })

  it('a secret that cannot be read is a failure, not a sign-in problem', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { service, statusOf } = setup({
      accounts: [A],
      deps: {
        readSecret: async () => {
          throw new Error('keychain locked')
        }
      }
    })
    await service.syncNow(A.id)
    expect(statusOf(A.id)).toMatchObject({ phase: 'failed', error: { code: 'check-failed' } })
  })
})

describe('sync service: verify', () => {
  it('checks the credentials over a fresh transport and stores nothing', async () => {
    // An account being added: it has a remote but isn't in the service's list yet.
    const { service, db, transportFor, calls, broadcasts } = setup({ accounts: [A], initial: [] })
    expect(await service.verify(A, SECRET)).toEqual({ ok: true })
    expect(calls(A.id, '/verify')).toBe(1)
    expect(transportFor).toHaveBeenCalledWith(A, SECRET, expect.any(AbortSignal))
    expect(readSyncState(db, A.id)).toBeNull()
    expect(service.status()).toEqual([])
    expect(broadcasts).toEqual([])
  })

  it('returns the coded error when the service refuses', async () => {
    const { service, remotes, db } = setup({ accounts: [A] })
    remotes.get(A.id)!.fake.inject({ kind: 'auth' })
    expect(await service.verify(A, SECRET)).toEqual({ ok: false, error: { code: 'sync-auth' } })
    expect(readSyncState(db, A.id)).toBeNull()
  })

  it('a service without an adapter cannot be verified', async () => {
    const { service, transportFor } = setup({ accounts: [] })
    expect(await service.verify(M, SECRET)).toEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
    expect(transportFor).not.toHaveBeenCalled()
  })
})

describe('defaultTransportFor', () => {
  it('builds a transport for a fixed-origin basic-auth service', () => {
    const http = defaultTransportFor(A, SECRET, new AbortController().signal)
    expect(typeof http.request).toBe('function')
    expect(JSON.stringify(http)).not.toContain(SECRET)
  })

  it('builds a token-header transport for a user server', () => {
    const http = defaultTransportFor(M, SECRET, new AbortController().signal)
    expect(typeof http.request).toBe('function')
  })

  it('builds a client-login transport for a user server, signing in only when asked', () => {
    const http = defaultTransportFor(
      {
        id: 'freshrss-e5',
        service: 'freshrss',
        serverUrl: 'https://fresh.example.test',
        username: 'me'
      },
      SECRET,
      new AbortController().signal
    )
    expect(typeof http.request).toBe('function')
  })
})

describe('sync service: the reader’s feed and folder changes', () => {
  /** An account that has synced once, and how the reader changes its feeds. */
  async function managed(accounts = [A]) {
    const run = setup({ managed: true, accounts })
    for (const { id } of accounts) await run.service.syncNow(id)
    let made = 0
    const queue = (id = A.id) => readQueue(run.db, id)
    return {
      ...run,
      queue,
      remote: run.remotes.get(A.id)!,
      feedOf: (id: string, n: number) => queue(id).list!.feeds[n],
      /** Saves a change; `onEdited` is left to the caller. */
      save(change: ReaderChange, id = A.id): void {
        const rules = MANAGE_RULES.feedbin
        const result = applyWish({ rules, ...queue(id) }, change, `e${++made}`)
        if (!result.ok) throw new Error(result.why)
        saveQueue(run.db, id, rules, { edits: result.edits })
      },
      paths: (id = A.id) => run.remotes.get(id)!.fake.requests.map((r) => r.path)
    }
  }
  const forever = (signal: AbortSignal): Promise<void> => waitFor(new Promise(() => {}), signal)
  const titles = (remote: Remote): string[] => remote.account.feedList().map((f) => f.title)

  it('a change starts a sync, which sends it', async () => {
    const { service, save, feedOf, remote, queue, broadcasts } = await managed()
    save({ kind: 'edit-feed', url: feedOf(A.id, 0).url, title: 'Renamed' })
    const before = broadcasts.length
    await service.onEdited(A.id)
    expect(titles(remote)).toContain('Renamed')
    expect(queue().edits).toEqual([])
    expect(broadcasts.slice(before).map((s) => [s.phase, s.waitingEdits])).toEqual([
      ['synced', 1],
      ['syncing', 1],
      ['syncing', 0]
    ])
  })

  it('made during any step, it goes out without waiting for that sync to finish', async () => {
    for (const step of ['/push', '/edit', '/structure', '/entries', '/state']) {
      const { service, save, feedOf, remote, queue, db, phases } = await managed()
      const { url } = feedOf(A.id, 0)
      const article = someArticle(db, A.id)
      await createLibraryRepository(db).setRead([article.id], !article.isRead)
      if (step === '/edit') save({ kind: 'edit-feed', url: feedOf(A.id, 1).url, title: 'Other' })
      const isSending = step === '/push' || step === '/edit'
      let settled: Promise<unknown> | undefined
      remote.fake.during = async (path, signal) => {
        if (path !== step || settled) return
        save({ kind: 'edit-feed', url, title: 'Renamed' })
        settled = service.onEdited(A.id)
        // Past the sending step the sync would never end by itself.
        if (!isSending) await forever(signal)
      }
      const phasesBefore = phases(A.id).length
      await service.syncNow(A.id)
      await settled
      expect(titles(remote), step).toContain('Renamed')
      expect(queue().edits, step).toEqual([])
      const steps = remote.fake.requests.filter((r) => r.path === '/push').length
      expect(steps, step).toBe(1)
      // The one who asked for the first sync gets the end of the second, and sees one sync.
      const seen = phases(A.id).slice(phasesBefore)
      const changes = seen.filter((phase, i) => phase !== seen[i - 1])
      if (changes[0] === 'synced') changes.shift() // the change was counted before the sync began
      expect(changes, step).toEqual(['syncing', 'synced'])
      service.stop()
    }
  })

  it('is settled once the list is saved, before the articles are read', async () => {
    const { service, save, feedOf, remote, statusOf } = await managed()
    let release!: () => void
    const reading = new Promise<void>((resolve) => (release = resolve))
    remote.fake.during = (path) => (path === '/entries' ? reading : undefined)
    save({ kind: 'unsubscribe', url: feedOf(A.id, 0).url })
    await service.onEdited(A.id)
    expect(statusOf(A.id)).toMatchObject({ phase: 'syncing', waitingEdits: 0 })
    release()
    await service.syncNow(A.id)
    expect(statusOf(A.id)!.phase).toBe('synced')
  })

  it('one made in every page of a first sync leaves no article out', async () => {
    const run = setup({ managed: true, accounts: [A] })
    const { service, db, remotes } = run
    const remote = remotes.get(A.id)!
    remote.account.addEntries(remote.account.feedList()[0].remoteId, 30)
    let made = 0
    remote.fake.during = (path) => {
      const { list, edits } = readQueue(db, A.id)
      if (path !== '/entries' || !list || made === 5) return
      const rules = MANAGE_RULES.feedbin
      const change = {
        kind: 'edit-feed',
        url: list.feeds[0].url,
        title: `Title ${++made}`
      } as const
      const result = applyWish({ rules, list, edits }, change, `e${made}`)
      if (result.ok) saveQueue(db, A.id, rules, { edits: result.edits })
      void service.onEdited(A.id)
    }
    await service.syncNow(A.id)
    expect(made).toBe(5)
    expect(titles(remote)[0]).toBe('Title 5')
    const held = db.select({ id: articles.id }).from(articles).all().length
    expect(held).toBe(remote.account.entryList().length)
  })

  it('waits, unsent, after a rate limit, without a sign-in, and with nothing to send', async () => {
    const { service, save, feedOf, db, paths, secrets, statusOf } = await managed([A, B])
    const url = feedOf(A.id, 0).url
    const sentBefore = paths().length
    await service.onEdited(A.id)
    expect(paths()).toHaveLength(sentBefore)

    writeSyncState(db, A.id, { retryAfter: '2026-12-01T10:05:00.000Z' })
    save({ kind: 'unsubscribe', url })
    await service.onEdited(A.id)
    expect(paths()).toHaveLength(sentBefore)
    expect(statusOf(A.id)).toMatchObject({ phase: 'synced', waitingEdits: 1 })

    secrets.delete(B.id)
    await service.syncNow(B.id)
    save({ kind: 'unsubscribe', url: feedOf(B.id, 0).url }, B.id)
    const before = paths(B.id).length
    await service.onEdited(B.id)
    expect(paths(B.id)).toHaveLength(before)
    // Signing in again sends it.
    secrets.set(B.id, SECRET)
    service.signedIn(B.id)
    await service.syncNow(B.id)
    expect(statusOf(B.id)).toMatchObject({ phase: 'synced', waitingEdits: 0 })
  })

  it('back online: only accounts with waiting changes sync, and a rate limit is respected', async () => {
    const C = { ...A, id: 'feedbin-c4' }
    const { service, save, feedOf, db, paths, queue } = await managed([A, B, C])
    save({ kind: 'unsubscribe', url: feedOf(A.id, 0).url })
    save({ kind: 'unsubscribe', url: feedOf(C.id, 0).url }, C.id)
    writeSyncState(db, C.id, { retryAfter: '2026-12-01T10:05:00.000Z' })
    const before = [B.id, C.id].map((id) => paths(id).length)
    service.cameOnline()
    await service.syncAll()
    expect(queue(A.id).edits).toEqual([])
    expect(queue(C.id).edits).toHaveLength(1)
    // syncAll runs B itself, so what coming online did is told by the requests before it.
    expect(paths(C.id)).toHaveLength(before[1])
  })

  it('back online asks nothing of an account with nothing waiting', async () => {
    const { service, paths } = await managed()
    const before = paths().length
    service.cameOnline()
    await vi.advanceTimersByTimeAsync(0)
    expect(paths()).toHaveLength(before)
  })

  it('back online while a sync is failing: it runs again after', async () => {
    const { service, save, feedOf, remote, queue } = await managed()
    save({ kind: 'unsubscribe', url: feedOf(A.id, 0).url })
    remote.fake.breakEdits({ kind: 'offline' })
    remote.fake.during = () => service.cameOnline()
    await service.onEdited(A.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(remote.fake.edits).toHaveLength(2)
    expect(queue().edits).toEqual([])
    // That one went well, so coming online during it asks for no other.
    expect(remote.fake.requests.filter((r) => r.path === '/state')).toHaveLength(2)
  })

  it('back online while a sync ends well: a change with a lost answer waits for the next', async () => {
    const { service, save, remote, paths, statusOf } = await managed()
    save({ kind: 'follow', url: 'https://new.example/feed', folder: null })
    // The answer is lost, so the change still waits when the sync has ended well.
    remote.fake.breakEdits({ kind: 'lost' })
    remote.fake.during = () => service.cameOnline()
    await service.onEdited(A.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(statusOf(A.id)).toMatchObject({ phase: 'synced', waitingEdits: 1 })
    expect(paths().filter((path) => path === '/edit')).toHaveLength(1)
  })

  it('says an account can be managed once its list is stored, and after a restart', async () => {
    const { service, statusOf, db } = setup({ managed: true, accounts: [A] })
    expect(statusOf(A.id)!.canManage).toBe(false)
    await service.syncNow(A.id)
    expect(statusOf(A.id)!.canManage).toBe(true)
    expect(setup({ managed: true, accounts: [A], db }).statusOf(A.id)!.canManage).toBe(true)
    // A service Raven can't change yet, though its list is there.
    expect(setup({ accounts: [A], db }).statusOf(A.id)!.canManage).toBe(false)
  })

  it('counts refusals, now and after a restart', async () => {
    const { service, save, remote, statusOf, db } = await managed()
    remote.account.unreadable.add('https://broken.example/feed')
    save({ kind: 'follow', url: 'https://broken.example/feed', folder: null })
    await service.onEdited(A.id)
    expect(statusOf(A.id)).toMatchObject({ waitingEdits: 0, refusedEdits: 1 })
    expect(setup({ managed: true, accounts: [A], db }).statusOf(A.id)).toMatchObject({
      waitingEdits: 0,
      refusedEdits: 1
    })
    // An account that can't be managed says nothing of them.
    expect(setup({ accounts: [A], db }).statusOf(A.id)!.refusedEdits).toBe(0)
  })

  it('stopped after it had started again, it rests as it did before', async () => {
    const { service, save, feedOf, remote, statusOf } = await managed()
    const { url } = feedOf(A.id, 0)
    let round = 0
    remote.fake.during = async (path, signal) => {
      if (path !== '/structure') return
      if (++round === 1) {
        save({ kind: 'edit-feed', url, title: 'Renamed' })
        void service.onEdited(A.id)
      } else service.stop()
      await forever(signal)
    }
    await service.syncNow(A.id)
    expect(round).toBe(2)
    expect(statusOf(A.id)!.phase).toBe('synced')
  })

  it('removing the account or quitting ends a sync that was to start again', async () => {
    for (const end of ['remove', 'stop'] as const) {
      const { service, save, feedOf, remote, db, paths } = await managed()
      const { url } = feedOf(A.id, 0)
      const library = createLibraryRepository(db)
      let ended: Promise<unknown> | undefined
      remote.fake.during = async (path, signal) => {
        if (path !== '/structure') return
        save({ kind: 'unsubscribe', url })
        ended = service.onEdited(A.id)
        if (end === 'stop') service.stop()
        else {
          await library.removeAccountData(A.id)
          service.setAccounts([])
        }
        await forever(signal).catch(() => {})
      }
      const before = paths().length
      await service.syncNow(A.id)
      await ended
      expect(paths().length, end).toBe(before + 1)
      if (end === 'stop') expect(readQueue(db, A.id).edits, end).toHaveLength(1)
      else expect(readSyncState(db, A.id), end).toBeNull()
    }
  })

  it('fetches what it couldn’t place again once a feed is added', async () => {
    const { service, save, remote, calls, statusOf } = await managed()
    const hidden = remote.account.addFeed()
    remote.account.addEntries(hidden.remoteId, [{ starred: true }])
    const { fake } = remote
    remote.provider = {
      ...fake,
      structure: async (ctx) => {
        const read = await fake.structure(ctx)
        if (read === 'not-modified') return read
        return { feeds: read.feeds.filter((f) => f.remoteId !== hidden.remoteId) }
      }
    }
    await service.syncNow(A.id)
    const fetched = calls(A.id, '/entriesByIds')
    await service.syncNow(A.id)
    expect(calls(A.id, '/entriesByIds')).toBe(fetched)
    // The sync that adds the feed ends before it gets to them, so the next one has to.
    fake.during = (path) => {
      if (path === '/state') throw new SyncHttpError({ code: 'timeout' })
    }
    save({ kind: 'follow', url: 'https://new.example/feed', folder: null })
    await service.onEdited(A.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(statusOf(A.id)!.phase).toBe('failed')
    fake.during = null
    await service.syncNow(A.id)
    expect(calls(A.id, '/entriesByIds')).toBe(fetched + 1)
  })
})
