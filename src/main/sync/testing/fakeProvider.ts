// An in-memory SyncProvider over a MockAccount, for the engine's tests and as the first
// implementation of the provider contract. It sends no HTTP (`ctx.http` is never used) but it
// honours everything else a real adapter must: the abort signal, the validators store, opaque
// cursors and tokens, batch limits, and failures queued with `inject`.
//
// Every provider call (and every page of `entries`) counts as one request, logged in `requests`.
//
// Session expiry models a Google Reader client-login session: with `sessionExpiresAfter: n`, the
// session lasts n requests. The next request finds it expired: if `renewals` is left, the session
// is renewed on the spot (as the transport's auth strategy does on a 401) and the request goes
// through; otherwise it throws `sync-auth`, and so does every request after it until `renew()` is
// called (which starts a new session of n requests). So `{ sessionExpiresAfter: 3, renewals: 1 }`
// is "renewed once, then sync-auth".
import {
  DEFAULT_RETRY_AFTER_MS,
  type ProtocolId,
  type ProviderCapabilities,
  type RemoteEntry,
  type RemoteFeed,
  type RemoteState,
  type StateChange
} from '../../../shared/sync/types'
import type { InjectedFailure, ProviderHarness } from '../providerContract'
import type { SyncContext, SyncHttp, SyncProvider } from '../protocols/types'
import { SyncHttpError } from '../transport'
import type { MockAccount, MockEntry } from './mockAccount'

export interface FakeProviderOptions {
  stateMode: 'snapshot' | 'delta'
  /** Delta mode only: each change carries its whole entry, as a service with full rows does. */
  deltaEntries?: boolean
  /** Default true. When false, a feed is reported in its first folder only. */
  multiFolder?: boolean
  /** Default true. When false, feeds come without icons. */
  icons?: boolean
  /** Requests a session lasts; unset means it never expires. */
  sessionExpiresAfter?: number
  /** Expiries renewed on the spot before `sync-auth` (default 0). */
  renewals?: number
  /** Entries per `entries` page (default 20). */
  pageSize?: number
  /** Default 50. A larger push throws a plain Error: the caller must size its batches. */
  maxPushBatch?: number
  /** Default 25 in snapshot mode, 0 in delta mode. A larger request throws a plain Error. */
  maxFetchByIds?: number
}

export interface FakeRequest {
  method: 'FAKE'
  /** `/verify`, `/structure`, `/entries`, `/entriesByIds`, `/state` or `/push`. */
  path: string
}

export interface FakeProvider extends SyncProvider {
  /** Queues a failure for the next `times` requests (default 1). */
  inject(failure: InjectedFailure): void
  /** Starts a new session (see the header comment). */
  renew(): void
  readonly requests: readonly FakeRequest[]
}

/** The validators key the fake keeps its structure tag under. */
export const FAKE_STRUCTURE_KEY = 'fake:structure'

const encode = (value: object): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64')

function decode(text: string, kind: string): Record<string, unknown> {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64').toString('utf8')) as unknown
    if (typeof value === 'object' && value !== null && (value as { k?: unknown }).k === kind) {
      return value as Record<string, unknown>
    }
  } catch {
    // falls through
  }
  throw new Error(`fake provider: not a ${kind}`)
}

function failureError(failure: InjectedFailure): SyncHttpError {
  switch (failure.kind) {
    case 'auth':
      return new SyncHttpError({ code: 'sync-auth' })
    case 'rate-limit':
      return new SyncHttpError(
        { code: 'sync-rate-limit' },
        failure.retryAfterSeconds === undefined
          ? DEFAULT_RETRY_AFTER_MS
          : failure.retryAfterSeconds * 1000
      )
    case 'server':
      return new SyncHttpError({ code: 'sync-server' })
    case 'malformed':
      return new SyncHttpError({ code: 'sync-bad-response' })
  }
}

export function createFakeProvider(
  account: MockAccount,
  options: FakeProviderOptions
): FakeProvider {
  const { stateMode } = options
  const multiFolder = options.multiFolder ?? true
  const icons = options.icons ?? true
  const pageSize = options.pageSize ?? 20
  const capabilities: ProviderCapabilities = Object.freeze({
    stateMode,
    multiFolder,
    icons,
    structureWrite: Object.freeze([]),
    maxPushBatch: options.maxPushBatch ?? 50,
    maxFetchByIds: options.maxFetchByIds ?? (stateMode === 'snapshot' ? 25 : 0)
  })
  const requests: FakeRequest[] = []
  const failures: Array<{ failure: InjectedFailure; left: number }> = []
  let sessionUsed = 0
  let expired = false
  let renewalsLeft = options.renewals ?? 0

  /** One request: abort, log, session, then any injected failure. */
  function request(ctx: SyncContext, path: string): void {
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    requests.push({ method: 'FAKE', path })
    const limit = options.sessionExpiresAfter
    if (limit !== undefined) {
      if (!expired && sessionUsed >= limit) {
        if (renewalsLeft > 0) {
          renewalsLeft--
          sessionUsed = 0
        } else expired = true
      }
      if (expired) throw new SyncHttpError({ code: 'sync-auth' })
      sessionUsed++
    }
    const head = failures[0]
    if (head) {
      head.left--
      if (head.left <= 0) failures.shift()
      throw failureError(head.failure)
    }
  }

  const toFeed = (feed: RemoteFeed): RemoteFeed => {
    const out: RemoteFeed = {
      remoteId: feed.remoteId,
      title: feed.title,
      feedUrl: feed.feedUrl,
      siteUrl: feed.siteUrl,
      folderNames: multiFolder ? [...feed.folderNames] : feed.folderNames.slice(0, 1)
    }
    if (icons && feed.iconUrl !== undefined) out.iconUrl = feed.iconUrl
    return out
  }

  const toEntry = (entry: MockEntry): RemoteEntry => {
    const out: RemoteEntry = {
      remoteId: entry.remoteId,
      remoteFeedId: entry.remoteFeedId,
      title: entry.title,
      url: entry.url,
      contentHtml: entry.contentHtml,
      summary: entry.summary,
      author: entry.author,
      publishedAt: entry.publishedAt
    }
    if (entry.enclosure) out.enclosure = { ...entry.enclosure }
    // A delta-mode service (Miniflux) carries state on each entry.
    if (stateMode === 'delta') {
      out.state = {
        read: account.isRead(entry.remoteId),
        starred: account.isStarred(entry.remoteId)
      }
    }
    return out
  }

  const provider: FakeProvider = {
    protocol: 'fake' as unknown as ProtocolId, // not a registered protocol; nothing looks it up
    capabilities,
    get requests() {
      return requests
    },

    inject(failure) {
      failures.push({ failure, left: Math.max(1, failure.times ?? 1) })
    },

    renew() {
      expired = false
      sessionUsed = 0
    },

    async verify(ctx) {
      request(ctx, '/verify')
    },

    async structure(ctx) {
      request(ctx, '/structure')
      const tag = account.structureTag()
      if (ctx.validators[FAKE_STRUCTURE_KEY] === tag) return 'not-modified'
      const feeds = account.feedList().map(toFeed)
      ctx.validators[FAKE_STRUCTURE_KEY] = tag
      return { feeds }
    },

    async *entries(ctx, cursor, from) {
      let after = cursor === null ? null : Number(decode(cursor, 'cursor').after)
      if (after !== null && !Number.isSafeInteger(after))
        throw new Error('fake provider: bad cursor')
      const fromMs = from.getTime()
      for (;;) {
        request(ctx, '/entries')
        const page = account
          .entryList()
          .filter((e) => (after === null ? Date.parse(e.createdAt) >= fromMs : e.created > after))
          .slice(0, pageSize)
        if (page.length === 0) return
        after = page[page.length - 1].created
        yield { entries: page.map(toEntry), cursor: encode({ k: 'cursor', after }) }
        if (page.length < pageSize) return
      }
    },

    async entriesByIds(ctx, remoteIds) {
      if (remoteIds.length === 0) return []
      if (capabilities.maxFetchByIds > 0 && remoteIds.length > capabilities.maxFetchByIds) {
        throw new Error(`fake provider: entriesByIds over ${capabilities.maxFetchByIds} ids`)
      }
      request(ctx, '/entriesByIds')
      const out: RemoteEntry[] = []
      for (const id of new Set(remoteIds)) {
        const entry = account.entries.get(id)
        if (entry) out.push(toEntry(entry))
      }
      return out
    },

    async state(ctx, token): Promise<RemoteState> {
      request(ctx, '/state')
      if (stateMode === 'snapshot') {
        return {
          kind: 'snapshot',
          unread: new Set(account.unread),
          starred: new Set(account.starred)
        }
      }
      const changes =
        token === null
          ? account.entryList().map((e) => ({
              remoteId: e.remoteId,
              read: account.isRead(e.remoteId),
              starred: account.isStarred(e.remoteId)
            }))
          : account.changesSince(Number(decode(token, 'token').seq))
      const withEntries = options.deltaEntries
        ? changes.map((change) => {
            const entry = account.entries.get(change.remoteId)
            return entry ? { ...change, entry: toEntry(entry) } : change
          })
        : changes
      return {
        kind: 'delta',
        changes: withEntries,
        token: encode({ k: 'token', seq: account.seq })
      }
    },

    async push(ctx, changes: StateChange[]) {
      if (changes.length === 0) return { accepted: [], gone: [] }
      if (changes.length > capabilities.maxPushBatch) {
        throw new Error(`fake provider: push over ${capabilities.maxPushBatch} changes`)
      }
      request(ctx, '/push')
      const accepted = new Set<string>()
      const gone = new Set<string>()
      for (const change of changes) {
        if (!account.hasEntry(change.remoteId)) {
          gone.add(change.remoteId)
          continue
        }
        const ids = [change.remoteId]
        if (change.field === 'read') {
          if (change.value) account.markRead(ids)
          else account.markUnread(ids)
        } else if (change.value) account.star(ids)
        else account.unstar(ids)
        accepted.add(change.remoteId)
      }
      return { accepted: [...accepted], gone: [...gone] }
    }
  }
  return provider
}

/** `ctx.http` for the fake: it never sends a request, so any use is a bug in the caller. */
const NO_HTTP: SyncHttp = Object.freeze({
  async request(): Promise<never> {
    throw new Error('fake provider: no HTTP')
  }
})

/** The fake as a contract harness. `provider` is the FakeProvider, for `renew()` and `requests`. */
export function fakeHarness(
  account: MockAccount,
  options: FakeProviderOptions
): ProviderHarness & { provider: FakeProvider } {
  const provider = createFakeProvider(account, options)
  const validators: Record<string, string> = {}
  return {
    provider,
    context: (o = {}) => ({
      http: NO_HTTP,
      signal: o.signal ?? new AbortController().signal,
      validators
    }),
    inject: (failure) => provider.inject(failure),
    requestLog: () => provider.requests,
    supportsNotModified: true,
    ids: 'opaque',
    pageSize: options.pageSize ?? 20
  }
}
