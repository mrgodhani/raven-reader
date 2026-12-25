// The behaviour every SyncProvider must have (SPEC-service-sync, "Testing strategy"). Each adapter
// runs this suite against its own mock server, and the in-memory fake runs it too, so the engine
// can rely on one behaviour whatever the protocol. Nothing here knows a protocol: the account is a
// neutral `MockAccount`, and every assertion is made through the port's types.
//
// How a harness is used, per test:
// 1. The suite makes an empty `MockAccount` and calls `makeHarness(account)`.
// 2. It fills the account (`populateMockAccount`), shaped by the harness and the provider's
//    capabilities (page size, one folder per feed, numeric ids).
// 3. It calls the provider with `harness.context()` and changes the account between calls.
// So a harness must serve the account LIVE, reading it at request time, never a copy made at
// construction. `dispose` (when given) runs after each test.
import { afterEach, describe, expect, it } from 'vitest'
import type { ManageRules } from '../../shared/sync/services'
import type { RemoteEntry, RemoteFeed, StateChange } from '../../shared/sync/types'
import { describeEdits } from './editContract'
import type { SyncContext, SyncProvider } from './protocols/types'
import {
  ABOVE_SAFE_INTEGER,
  createMockAccount,
  populateMockAccount,
  type MockAccount,
  type MockEntry
} from './testing/mockAccount'

/** A failure the harness's mock makes the next `times` requests (default 1) answer with. */
export interface InjectedFailure {
  /**
   * - `auth`: the credentials are refused (HTTP 401).
   * - `rate-limit`: too many requests (HTTP 429), with `Retry-After: retryAfterSeconds`.
   * - `server`: the service failed (HTTP 500).
   * - `malformed`: a success whose body can't be used (not JSON, or not the expected shape).
   */
  kind: 'auth' | 'rate-limit' | 'server' | 'malformed'
  retryAfterSeconds?: number
  times?: number
}

export interface ProviderHarness {
  provider: SyncProvider
  /**
   * A fresh context: `http` bound to the mock (and to `signal`, when given), `signal` (a live one
   * when not given), and a `validators` object that is THE SAME across calls, as the engine's
   * saved validators are across syncs.
   */
  context(options?: { signal?: AbortSignal }): SyncContext
  /** Queues a failure; it affects the next `times` requests the provider makes, then clears. */
  inject(failure: InjectedFailure): void
  /** Every request the provider made so far, in order. Only its length is asserted. */
  requestLog(): ReadonlyArray<{ method: string; path: string }>
  /** The provider sends conditional requests, so an unchanged structure is `not-modified`. */
  supportsNotModified: boolean
  /**
   * The shape of the service's ids. `numeric`: decimal integers (of any size: the suite uses some
   * above 2^53). `opaque`: any string, including ones with ':' and '/'.
   */
  ids: 'numeric' | 'opaque'
  /** Entries per `entries` page; the suite seeds enough for at least two full pages and a part. */
  pageSize: number
  /** Called after each test (close a MockAgent, …). */
  dispose?(): void | Promise<void>
  /**
   * Entry fields the protocol has no place for, so they can't come back as the account holds
   * them (default: both carried). `summary` false: the protocol has no summary apart from the
   * content. `duration` false: enclosures carry no duration.
   */
  carries?: { summary?: boolean; duration?: boolean }
  /**
   * The folder the service puts every feed that has none in (a default category). When set, a
   * feed the account holds outside any folder is expected in this one.
   */
  defaultFolder?: string
  /** What the service lets Raven change. Left out until the adapter can, which skips those cases. */
  manage?: ManageRules
  /** It says OK to a change of a feed it no longer has, so only its next list tells. */
  saysOkForGoneFeeds?: boolean
}

export type MakeHarness = (account: MockAccount) => ProviderHarness | Promise<ProviderHarness>

/** The code and wait of a thrown value: a `SyncHttpError` (`.error.code`) or a bare CodedError. */
export function errorOf(thrown: unknown): { code?: string; retryAfterMs?: number; name?: string } {
  if (typeof thrown !== 'object' || thrown === null) return {}
  const o = thrown as { error?: { code?: unknown }; code?: unknown; retryAfterMs?: unknown }
  const code =
    typeof o.error?.code === 'string'
      ? o.error.code
      : typeof o.code === 'string'
        ? o.code
        : undefined
  const out: { code?: string; retryAfterMs?: number; name?: string } = {}
  if (code !== undefined) out.code = code
  if (typeof o.retryAfterMs === 'number') out.retryAfterMs = o.retryAfterMs
  const name = (thrown as { name?: unknown }).name
  if (typeof name === 'string') out.name = name
  return out
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (thrown) {
    return thrown
  }
  throw new Error('expected the call to fail')
}

const EPOCH = new Date(0)

interface Drained {
  pages: RemoteEntry[][]
  entries: RemoteEntry[]
  /** The last page's cursor, or the one passed in when no page came. */
  cursor: string | null
}

async function drain(
  provider: SyncProvider,
  ctx: SyncContext,
  cursor: string | null,
  from: Date,
  maxPages = Infinity
): Promise<Drained> {
  const pages: RemoteEntry[][] = []
  let last = cursor
  for await (const page of provider.entries(ctx, cursor, from)) {
    expect(typeof page.cursor).toBe('string')
    pages.push(page.entries)
    last = page.cursor
    if (pages.length >= maxPages) break
  }
  return { pages, entries: pages.flat(), cursor: last }
}

const ids = (list: Array<{ remoteId: string }>): string[] => list.map((x) => x.remoteId)
const sorted = (list: Iterable<string>): string[] => [...list].sort()

function expectNoDuplicates(list: string[]): void {
  expect(list.length).toBe(new Set(list).size)
}

type Carries = NonNullable<ProviderHarness['carries']>

/** The fields an adapter must carry through from the service, compared in neutral form. */
function entryView(e: RemoteEntry | MockEntry, carries: Carries = {}): Record<string, unknown> {
  const view: Record<string, unknown> = {
    remoteId: e.remoteId,
    remoteFeedId: e.remoteFeedId,
    title: e.title,
    url: e.url,
    contentHtml: e.contentHtml,
    author: e.author,
    publishedAt: new Date(e.publishedAt).toISOString()
  }
  if (carries.summary !== false) view.summary = e.summary
  if (e.enclosure) {
    view.enclosure = { url: e.enclosure.url, type: e.enclosure.type }
    if (carries.duration !== false && e.enclosure.durationSec !== undefined) {
      ;(view.enclosure as Record<string, unknown>).durationSec = e.enclosure.durationSec
    }
  }
  return view
}

function feedView(f: RemoteFeed, icons: boolean, defaultFolder?: string): Record<string, unknown> {
  const names = f.folderNames.length === 0 && defaultFolder ? [defaultFolder] : f.folderNames
  const view: Record<string, unknown> = {
    remoteId: f.remoteId,
    title: f.title,
    feedUrl: f.feedUrl,
    siteUrl: f.siteUrl,
    folderNames: sorted(new Set(names))
  }
  if (icons) view.iconUrl = f.iconUrl ?? null
  return view
}

const byId = (a: Record<string, unknown>, b: Record<string, unknown>): number =>
  String(a.remoteId) < String(b.remoteId) ? -1 : String(a.remoteId) > String(b.remoteId) ? 1 : 0

/** Every entry the provider returned matches the account, including inline state when present. */
function expectEntriesMatch(
  account: MockAccount,
  list: RemoteEntry[],
  carries: Carries = {}
): void {
  for (const entry of list) {
    const held = account.entries.get(entry.remoteId)
    expect(held, `entry ${entry.remoteId} is on the account`).toBeDefined()
    expect(entryView(entry, carries)).toEqual(entryView(held as MockEntry, carries))
    if (entry.state) {
      expect(entry.state).toEqual({
        read: account.isRead(entry.remoteId),
        starred: account.isStarred(entry.remoteId)
      })
    }
  }
}

type View = Map<string, { read: boolean; starred: boolean }>

function accountView(account: MockAccount): Record<string, { read: boolean; starred: boolean }> {
  const out: Record<string, { read: boolean; starred: boolean }> = {}
  for (const id of account.entries.keys()) {
    out[id] = { read: account.isRead(id), starred: account.isStarred(id) }
  }
  return out
}

/** The view, for the account's entries; an entry the view never heard of is unread, unstarred. */
function viewOf(
  view: View,
  account: MockAccount
): Record<string, { read: boolean; starred: boolean }> {
  const out: Record<string, { read: boolean; starred: boolean }> = {}
  for (const id of account.entries.keys()) {
    out[id] = { ...(view.get(id) ?? { read: false, starred: false }) }
  }
  return out
}

function applyDelta(
  view: View,
  changes: Array<{ remoteId: string; read?: boolean; starred?: boolean }>
): void {
  for (const change of changes) {
    const current = view.get(change.remoteId) ?? { read: false, starred: false }
    if (change.read !== undefined) current.read = change.read
    if (change.starred !== undefined) current.starred = change.starred
    view.set(change.remoteId, current)
  }
}

/** Sends changes in batches of the provider's `maxPushBatch`, as the engine does. */
async function pushAll(
  provider: SyncProvider,
  ctx: SyncContext,
  changes: StateChange[]
): Promise<{ accepted: string[]; gone: string[] }> {
  const size = provider.capabilities.maxPushBatch
  const accepted: string[] = []
  const gone: string[] = []
  for (let i = 0; i < changes.length; i += size) {
    const result = await provider.push(ctx, changes.slice(i, i + size))
    accepted.push(...result.accepted)
    gone.push(...result.gone)
  }
  return { accepted, gone }
}

const FEEDS = 6

export function runProviderContract(name: string, makeHarness: MakeHarness): void {
  describe(`${name}: provider contract`, () => {
    const live: ProviderHarness[] = []

    afterEach(async () => {
      const done = live.splice(0)
      for (const harness of done) await harness.dispose?.()
    })

    /** A harness over an account seeded to its shape: 2.5 pages of entries over six feeds. */
    async function setup(seed = 7): Promise<{
      account: MockAccount
      h: ProviderHarness
      provider: SyncProvider
      ctx: SyncContext
    }> {
      const account = createMockAccount()
      const h = await makeHarness(account)
      live.push(h)
      expect(h.pageSize).toBeGreaterThan(0)
      populateMockAccount(account, {
        feeds: FEEDS,
        entriesPerFeed: Math.ceil((h.pageSize * 2.5) / FEEDS),
        seed,
        multiFolder: h.provider.capabilities.multiFolder
      })
      return { account, h, provider: h.provider, ctx: h.context() }
    }

    /** Some entry ids spread over the account, for push and fetch cases. */
    function sample(account: MockAccount, count: number): string[] {
      const all = ids(account.entryList())
      const step = Math.max(1, Math.floor(all.length / count))
      return all.filter((_, i) => i % step === 0).slice(0, count)
    }

    describe('capabilities', () => {
      it('are coherent', async () => {
        const { provider } = await setup()
        const caps = provider.capabilities
        expect(['snapshot', 'delta']).toContain(caps.stateMode)
        expect(caps.maxPushBatch).toBeGreaterThanOrEqual(1)
        if (caps.stateMode === 'snapshot') expect(caps.maxFetchByIds).toBeGreaterThanOrEqual(1)
        expect(caps.maxFetchByIds).toBeGreaterThanOrEqual(0)
      })
    })

    describe('verify', () => {
      it('succeeds for a working account', async () => {
        const { provider, ctx } = await setup()
        await expect(provider.verify(ctx)).resolves.toBeUndefined()
      })

      it('rejects refused credentials with sync-auth', async () => {
        const { h, provider, ctx } = await setup()
        h.inject({ kind: 'auth' })
        expect(errorOf(await rejection(provider.verify(ctx))).code).toBe('sync-auth')
      })

      it('an injected failure lasts only for the requests it was injected for', async () => {
        const { h, provider, ctx } = await setup()
        h.inject({ kind: 'server', times: 1 })
        expect(errorOf(await rejection(provider.verify(ctx))).code).toBe('sync-server')
        await expect(provider.verify(ctx)).resolves.toBeUndefined()
      })
    })

    describe('structure', () => {
      it('returns the account’s feeds and their folders', async () => {
        const { account, h, provider, ctx } = await setup()
        const icons = provider.capabilities.icons
        const result = await provider.structure(ctx)
        expect(result).not.toBe('not-modified')
        if (result === 'not-modified') return
        expect(result.feeds.map((f) => feedView(f, icons)).sort(byId)).toEqual(
          account
            .feedList()
            .map((f) => feedView(f, icons, h.defaultFolder))
            .sort(byId)
        )
        // The seeded account has folders, and feeds outside any folder (or in the service's
        // default one).
        expect(result.feeds.some((f) => f.folderNames.length > 0)).toBe(true)
        if (!h.defaultFolder)
          expect(result.feeds.some((f) => f.folderNames.length === 0)).toBe(true)
      })

      it('is not-modified when nothing changed, and complete again for empty validators', async (test) => {
        const { h, provider, ctx } = await setup()
        if (!h.supportsNotModified) test.skip()
        const first = await provider.structure(ctx)
        expect(first).not.toBe('not-modified')
        expect(await provider.structure(h.context())).toBe('not-modified')
        const fresh = await provider.structure({ ...h.context(), validators: {} })
        expect(fresh).not.toBe('not-modified')
        if (fresh !== 'not-modified' && first !== 'not-modified') {
          expect(fresh.feeds.length).toBe(first.feeds.length)
        }
      })

      it('reflects a renamed folder, a removed feed and an added feed', async () => {
        const { account, provider, h } = await setup()
        const icons = provider.capabilities.icons
        await provider.structure(h.context()) // stores validators, when the provider keeps any

        const inFolder = account.feedList().find((f) => f.folderNames.length > 0)
        expect(inFolder).toBeDefined()
        const oldName = (inFolder as RemoteFeed).folderNames[0]
        account.renameFolder(oldName, 'Renamed: 新しい')
        const removed = account.feedList().find((f) => f.remoteId !== inFolder?.remoteId)
        account.removeFeed((removed as RemoteFeed).remoteId)
        const added = account.addFeed({ title: 'Added later', folderNames: ['Later'] })

        const result = await provider.structure(h.context())
        expect(result).not.toBe('not-modified')
        if (result === 'not-modified') return
        expect(result.feeds.map((f) => feedView(f, icons)).sort(byId)).toEqual(
          account
            .feedList()
            .map((f) => feedView(f, icons, h.defaultFolder))
            .sort(byId)
        )
        const names = new Set(result.feeds.flatMap((f) => f.folderNames))
        expect(names.has(oldName)).toBe(false)
        expect(names.has('Renamed: 新しい')).toBe(true)
        expect(ids(result.feeds)).not.toContain((removed as RemoteFeed).remoteId)
        expect(ids(result.feeds)).toContain(added.remoteId)
      })
    })

    describe('entries', () => {
      it('pages through every entry from the epoch, once each, as the account holds them', async () => {
        const { account, h, provider, ctx } = await setup()
        const run = await drain(provider, ctx, null, EPOCH)
        expect(run.pages.length).toBeGreaterThanOrEqual(2)
        for (const page of run.pages) expect(page.length).toBeLessThanOrEqual(h.pageSize)
        expectNoDuplicates(ids(run.entries))
        expect(sorted(ids(run.entries))).toEqual(sorted(account.entries.keys()))
        expectEntriesMatch(account, run.entries, h.carries)
      })

      it('the last page’s cursor yields nothing new', async () => {
        const { provider, ctx } = await setup()
        const run = await drain(provider, ctx, null, EPOCH)
        expect(run.cursor).not.toBeNull()
        const again = await drain(provider, ctx, run.cursor, EPOCH)
        expect(again.entries).toEqual([])
      })

      it('entries added after a run come from its cursor, exactly once', async () => {
        const { account, h, provider, ctx } = await setup()
        const run = await drain(provider, ctx, null, EPOCH)
        const [a, b] = account.feedList()
        // More than a page, across two feeds, so the next run pages too.
        const fresh = [
          ...account.addEntries(a.remoteId, Math.ceil(h.pageSize / 2) + 1),
          ...account.addEntries(b.remoteId, Math.ceil(h.pageSize / 2) + 1)
        ]
        const next = await drain(provider, ctx, run.cursor, EPOCH)
        expectNoDuplicates(ids(next.entries))
        expect(sorted(ids(next.entries))).toEqual(sorted(ids(fresh)))
        expectEntriesMatch(account, next.entries, h.carries)
        const after = await drain(provider, ctx, next.cursor, EPOCH)
        expect(after.entries).toEqual([])
      })

      it('resuming from the cursor after the first page yields the rest, with no gaps or duplicates', async () => {
        const { account, provider, h } = await setup()
        const first = await drain(provider, h.context(), null, EPOCH, 1)
        expect(first.pages).toHaveLength(1)
        expect(first.entries.length).toBeGreaterThan(0)
        const rest = await drain(provider, h.context(), first.cursor, EPOCH)
        expect(rest.entries.length).toBeGreaterThan(0)
        const all = [...ids(first.entries), ...ids(rest.entries)]
        expectNoDuplicates(all)
        expect(sorted(all)).toEqual(sorted(account.entries.keys()))
      })

      it('a first run starts at `from`: every entry created after it, and older ones only when unread or starred', async () => {
        const { account, h, provider, ctx } = await setup()
        const list = account.entryList()
        const k = Math.floor(list.length / 2)
        const from = new Date(
          (Date.parse(list[k - 1].createdAt) + Date.parse(list[k].createdAt)) / 2
        )
        const run = await drain(provider, ctx, null, from)
        expectNoDuplicates(ids(run.entries))
        const got = new Set(ids(run.entries))
        for (const entry of list.slice(k))
          expect(got.has(entry.remoteId), entry.remoteId).toBe(true)
        // Decision 2 at the port: an older entry may come only when it is unread or starred.
        for (const entry of list.slice(0, k)) {
          if (got.has(entry.remoteId)) {
            expect(
              !account.isRead(entry.remoteId) || account.isStarred(entry.remoteId),
              entry.remoteId
            ).toBe(true)
          }
        }
        expectEntriesMatch(account, run.entries, h.carries)
      })
    })

    describe('state', () => {
      it('matches the account, before and after changes on the service', async () => {
        const { account, provider, ctx } = await setup()
        const mode = provider.capabilities.stateMode
        const view: View = new Map()

        const check = async (token: string | null): Promise<string | null> => {
          const state = await provider.state(ctx, token)
          expect(state.kind).toBe(mode)
          if (state.kind === 'snapshot') {
            expect(sorted(state.unread)).toEqual(sorted(account.unread))
            expect(sorted(state.starred)).toEqual(sorted(account.starred))
            return null
          }
          expect(typeof state.token).toBe('string')
          applyDelta(view, state.changes)
          expect(viewOf(view, account)).toEqual(accountView(account))
          return state.token
        }

        // A delta provider's entries carry their state, and `state(null)` is a baseline on top of
        // them: the view starts from the entries, then takes the baseline's changes.
        if (mode === 'delta') {
          for (const entry of (await drain(provider, ctx, null, EPOCH)).entries) {
            expect(entry.state, `entry ${entry.remoteId} carries its state`).toBeDefined()
            if (entry.state) view.set(entry.remoteId, { ...entry.state })
          }
        }
        let token = await check(null)

        // One real change of each kind.
        const spread = sample(account, 40)
        const find = (test: (id: string) => boolean): string => {
          const id = spread.find(test)
          expect(id).toBeDefined()
          return id as string
        }
        const toRead = find((id) => !account.isRead(id))
        const toUnread = find((id) => account.isRead(id))
        const toStar = find((id) => !account.isStarred(id))
        const toUnstar = find((id) => account.isStarred(id))
        account.markRead([toRead])
        account.markUnread([toUnread])
        account.star([toStar])
        account.unstar([toUnstar])
        const [feed] = account.feedList()
        account.addEntries(feed.remoteId, [{ unread: true }, { unread: false, starred: true }])
        token = await check(token)

        // Nothing changed: the answer changes nothing.
        const before = viewOf(view, account)
        await check(token)
        expect(viewOf(view, account)).toEqual(before)
      })
    })

    describe('delta entries', () => {
      it('a delta change for an entry outside the first window carries the entry', async (test) => {
        const { account, h, provider, ctx } = await setup()
        if (provider.capabilities.stateMode !== 'delta') test.skip()
        const list = account.entryList()
        const k = Math.floor(list.length / 2)
        const from = new Date(
          (Date.parse(list[k - 1].createdAt) + Date.parse(list[k].createdAt)) / 2
        )
        await drain(provider, ctx, null, from)
        const baseline = await provider.state(ctx, null)
        if (baseline.kind !== 'delta') return
        const old = list.slice(0, k).find((e) => !account.isStarred(e.remoteId))
        expect(old).toBeDefined()
        account.markRead([old!.remoteId])
        account.star([old!.remoteId])
        const next = await provider.state(ctx, baseline.token)
        if (next.kind !== 'delta') return
        const changes = next.changes.filter((c) => c.remoteId === old!.remoteId)
        expect(changes.length).toBeGreaterThan(0)
        const carried = changes.find((c) => c.entry)?.entry
        expect(carried).toBeDefined()
        expectEntriesMatch(account, [carried!], h.carries)
        const last = changes[changes.length - 1]
        expect(last.starred ?? carried!.state?.starred).toBe(true)
      })
    })

    describe('entriesByIds', () => {
      it('returns exactly the requested entries, in batches the caller sizes', async (test) => {
        const { account, provider, h, ctx } = await setup()
        const { stateMode, maxFetchByIds } = provider.capabilities
        if (stateMode !== 'snapshot' || maxFetchByIds <= 0) test.skip()
        const wanted = sample(account, Math.min(maxFetchByIds + 3, account.entries.size))
        const got: RemoteEntry[] = []
        for (let i = 0; i < wanted.length; i += maxFetchByIds) {
          got.push(...(await provider.entriesByIds(ctx, wanted.slice(i, i + maxFetchByIds))))
        }
        expectNoDuplicates(ids(got))
        expect(sorted(ids(got))).toEqual(sorted(wanted))
        expectEntriesMatch(account, got, h.carries)

        // An id the account no longer has is left out, not an error.
        const [gone, kept] = sample(account, 2)
        account.removeEntries([gone])
        const partial = await provider.entriesByIds(ctx, [gone, kept])
        expect(ids(partial)).toEqual([kept])

        const count = h.requestLog().length
        expect(await provider.entriesByIds(ctx, [])).toEqual([])
        expect(h.requestLog().length).toBe(count)
      })
    })

    describe('push', () => {
      it('has set semantics: the same change twice leaves the same result, accepted both times', async () => {
        const { account, provider, ctx } = await setup()
        const [unreadId] = sample(account, 50).filter((id) => !account.isRead(id))
        const [unstarredId] = sample(account, 50).filter((id) => !account.isStarred(id))
        expect(unreadId).toBeDefined()
        expect(unstarredId).toBeDefined()

        const cases: Array<[StateChange, () => boolean]> = [
          [{ remoteId: unreadId, field: 'read', value: true }, () => account.isRead(unreadId)],
          [{ remoteId: unreadId, field: 'read', value: false }, () => !account.isRead(unreadId)],
          [
            { remoteId: unstarredId, field: 'starred', value: true },
            () => account.isStarred(unstarredId)
          ],
          [
            { remoteId: unstarredId, field: 'starred', value: false },
            () => !account.isStarred(unstarredId)
          ]
        ]
        for (const [change, holds] of cases) {
          for (let round = 0; round < 2; round++) {
            const result = await provider.push(ctx, [change])
            expect(result.accepted).toContain(change.remoteId)
            expect(result.gone).not.toContain(change.remoteId)
            expect(holds()).toBe(true)
          }
        }
      })

      it('applies a mixed batch; an id the service no longer has is accepted or gone', async () => {
        const { account, provider, ctx } = await setup()
        const [toRead, toStar, vanished] = sample(account, 3)
        account.markUnread([toRead])
        account.unstar([toStar])
        account.removeEntries([vanished])
        const result = await pushAll(provider, ctx, [
          { remoteId: toRead, field: 'read', value: true },
          { remoteId: toStar, field: 'starred', value: true },
          { remoteId: vanished, field: 'read', value: true }
        ])
        expect(new Set(result.accepted.filter((id) => id !== vanished))).toEqual(
          new Set([toRead, toStar])
        )
        expect(result.gone).not.toContain(toRead)
        expect(result.gone).not.toContain(toStar)
        // Many services ignore unknown ids: the vanished one is accepted or gone, never neither,
        // and either way the engine drops its queued change.
        expect(result.accepted.includes(vanished) || result.gone.includes(vanished)).toBe(true)
        expect(result.accepted.includes(vanished) && result.gone.includes(vanished)).toBe(false)
        expect(account.isRead(toRead)).toBe(true)
        expect(account.isStarred(toStar)).toBe(true)
        expect(account.hasEntry(vanished)).toBe(false)
      })

      it('pushes nothing for an empty list', async () => {
        const { h, provider, ctx } = await setup()
        const count = h.requestLog().length
        expect(await provider.push(ctx, [])).toEqual({ accepted: [], gone: [] })
        expect(h.requestLog().length).toBe(count)
      })
    })

    it('a harness that can write has an adapter that can, and the other way round', async () => {
      const { h, provider } = await setup()
      expect(h.manage !== undefined).toBe(provider.edit !== undefined)
    })

    describeEdits(setup)

    describe('failures', () => {
      type Op = 'verify' | 'structure' | 'entries' | 'state' | 'push' | 'entriesByIds'
      const run = async (
        op: Op,
        provider: SyncProvider,
        ctx: SyncContext,
        account: MockAccount
      ): Promise<unknown> => {
        const [someId] = sample(account, 1)
        switch (op) {
          case 'verify':
            return provider.verify(ctx)
          case 'structure':
            return provider.structure(ctx)
          case 'entries':
            return drain(provider, ctx, null, EPOCH)
          case 'state':
            return provider.state(ctx, null)
          case 'push':
            return provider.push(ctx, [{ remoteId: someId, field: 'read', value: true }])
          case 'entriesByIds':
            return provider.entriesByIds(ctx, [someId])
        }
      }
      const ops: Op[] = ['verify', 'structure', 'entries', 'state', 'push', 'entriesByIds']
      const applies = (op: Op, provider: SyncProvider): boolean =>
        op !== 'entriesByIds' ||
        (provider.capabilities.stateMode === 'snapshot' && provider.capabilities.maxFetchByIds > 0)

      it.for(ops)('%s: refused credentials → sync-auth', async (op, test) => {
        const { account, h, provider, ctx } = await setup()
        if (!applies(op, provider)) test.skip()
        h.inject({ kind: 'auth' })
        expect(
          errorOf(await rejection(Promise.resolve(run(op, provider, ctx, account)))).code
        ).toBe('sync-auth')
      })

      it.for(ops)('%s: 429 → sync-rate-limit with the Retry-After wait', async (op, test) => {
        const { account, h, provider, ctx } = await setup()
        if (!applies(op, provider)) test.skip()
        h.inject({ kind: 'rate-limit', retryAfterSeconds: 120 })
        const error = errorOf(await rejection(Promise.resolve(run(op, provider, ctx, account))))
        expect(error.code).toBe('sync-rate-limit')
        expect(error.retryAfterMs).toBe(120_000)
      })

      it.for(ops)('%s: a server failure → sync-server', async (op, test) => {
        const { account, h, provider, ctx } = await setup()
        if (!applies(op, provider)) test.skip()
        h.inject({ kind: 'server' })
        expect(
          errorOf(await rejection(Promise.resolve(run(op, provider, ctx, account)))).code
        ).toBe('sync-server')
      })

      // `verify` may ignore its body, so a malformed one is only asserted where data is read.
      it.for(ops.filter((op) => op !== 'verify'))(
        '%s: a malformed body → sync-bad-response',
        async (op, test) => {
          const { account, h, provider, ctx } = await setup()
          if (!applies(op, provider)) test.skip()
          h.inject({ kind: 'malformed' })
          expect(
            errorOf(await rejection(Promise.resolve(run(op, provider, ctx, account)))).code
          ).toBe('sync-bad-response')
        }
      )

      it('an aborted signal stops a call with an AbortError', async () => {
        const { provider, h } = await setup()
        const controller = new AbortController()
        controller.abort()
        const thrown = await rejection(provider.structure(h.context({ signal: controller.signal })))
        expect(errorOf(thrown).name).toBe('AbortError')
      })
    })

    describe('remote ids', () => {
      it('ids above 2^53 (and opaque ids with ":") survive entries → push → state exactly', async () => {
        const { account, h, provider, ctx } = await setup()
        const big = (n: bigint): string => (ABOVE_SAFE_INTEGER + n).toString()
        const feedId = h.ids === 'opaque' ? 'feed/https://ids.example.test/feed:1' : big(1000n)
        const entryIds = [big(0n), big(2n), (2n ** 64n - 1n).toString()]
        if (h.ids === 'opaque') {
          entryIds.push('tag:raven.test,2026:reader/item/00ff', 'a:b:c', '42:')
        }
        account.addFeed({ remoteId: feedId, title: 'Ids', folderNames: ['Ids'] })
        account.addEntries(
          feedId,
          entryIds.map((remoteId) => ({ remoteId, unread: true, starred: false }))
        )

        const structure = await provider.structure(ctx)
        if (structure !== 'not-modified') expect(ids(structure.feeds)).toContain(feedId)

        const run = await drain(provider, ctx, null, EPOCH)
        const fetched = run.entries.filter((e) => entryIds.includes(e.remoteId))
        expect(sorted(ids(fetched))).toEqual(sorted(entryIds))
        for (const entry of fetched) expect(entry.remoteFeedId).toBe(feedId)

        let before: string | null = null
        if (provider.capabilities.stateMode === 'delta') {
          const state = await provider.state(ctx, null)
          if (state.kind === 'delta') before = state.token
        }

        const pushed = await pushAll(provider, ctx, [
          ...entryIds.map((remoteId): StateChange => ({ remoteId, field: 'read', value: true })),
          ...entryIds.map((remoteId): StateChange => ({ remoteId, field: 'starred', value: true }))
        ])
        expect(sorted(new Set(pushed.accepted))).toEqual(sorted(entryIds))
        expect(pushed.gone).toEqual([])
        for (const id of entryIds) {
          expect(account.isRead(id)).toBe(true)
          expect(account.isStarred(id)).toBe(true)
        }

        const state = await provider.state(ctx, before)
        if (state.kind === 'snapshot') {
          for (const id of entryIds) {
            expect(state.unread.has(id)).toBe(false)
            expect(state.starred.has(id)).toBe(true)
          }
          if (provider.capabilities.maxFetchByIds > 0) {
            const byIds = await provider.entriesByIds(
              ctx,
              entryIds.slice(0, provider.capabilities.maxFetchByIds)
            )
            expect(sorted(ids(byIds))).toEqual(
              sorted(entryIds.slice(0, provider.capabilities.maxFetchByIds))
            )
          }
        } else {
          const view: View = new Map()
          applyDelta(view, state.changes)
          for (const id of entryIds) expect(view.get(id)).toEqual({ read: true, starred: true })
        }
      })
    })
  })
}
