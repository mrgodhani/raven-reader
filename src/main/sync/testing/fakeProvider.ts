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
import type { RemoteEdit, RemoteEditResult } from '../../../shared/sync/edits/types'
import type { ManageRules } from '../../../shared/sync/services'
import type { InjectedFailure, ProviderHarness } from '../providerContract'
import type { RemoteStructure, SyncContext, SyncHttp, SyncProvider } from '../protocols/types'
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
  /** The service it stands in for lets its feeds and folders be changed, by these rules. */
  manage?: ManageRules
  /** Has `feedEntries`, as a service that lists only a few of a new feed's entries needs. */
  feedEntries?: boolean
}

/** What goes wrong with one edit. `applied`: the service made the change all the same. */
export interface EditFault {
  /** `offline` never reaches the service; `lost` gets no answer; the rest are its answers. */
  kind: 'offline' | 'lost' | 'rate-limit' | 'server' | 'auth'
  applied?: boolean
}

export interface FakeRequest {
  method: 'FAKE'
  /** `/verify`, `/structure`, `/entries`, `/feedEntries`, `/entriesByIds`, `/state`, `/push` or `/edit`. */
  path: string
}

export interface FakeProvider extends SyncProvider {
  /** Queues a failure for the next `times` requests (default 1). */
  inject(failure: InjectedFailure): void
  /** Starts a new session (see the header comment). */
  renew(): void
  readonly requests: readonly FakeRequest[]
  /** Every change it was asked to make, in order. */
  readonly edits: readonly RemoteEdit[]
  /** One entry per coming edit: what goes wrong with it, or null. */
  breakEdits(...faults: Array<EditFault | null>): void
  /** Runs while each request is out, before the service sees it. `signal` is the sync's. */
  during: ((path: string, signal: AbortSignal) => void | Promise<void>) | null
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

function faultError({ kind }: EditFault): SyncHttpError {
  switch (kind) {
    case 'offline':
      return new SyncHttpError({ code: 'network' }, undefined, true)
    case 'lost':
      return new SyncHttpError({ code: 'timeout' })
    default:
      return failureError({ kind })
  }
}

const DONE: RemoteEditResult = { kind: 'done' }
const GONE: RemoteEditResult = { kind: 'gone' }
const refused = (
  code: Extract<RemoteEditResult, { kind: 'refused' }>['code']
): RemoteEditResult => ({
  kind: 'refused',
  code
})

/** Makes one change on the account, by what the service allows. */
function applyEdit(account: MockAccount, rules: ManageRules, edit: RemoteEdit): RemoteEditResult {
  const folders = account.folderList()
  /** The name of a folder it has, by the id or name it goes by; null when it has no such folder. */
  const known = (folder: { remote?: string; name: string }): string | null => {
    const found = folders.find((f) =>
      rules.emptyFolders ? f.remoteId === folder.remote : f.name === (folder.remote ?? folder.name)
    )
    return found?.name ?? null
  }
  const place = (
    remoteId: string,
    { title, folder }: Pick<Extract<RemoteEdit, { kind: 'edit-feed' }>, 'title' | 'folder'>
  ): RemoteEditResult => {
    if (folder) {
      const name = known(folder)
      if (name === null && rules.emptyFolders) return refused('sync-folder-kept')
      account.setFeedFolders(remoteId, [name ?? folder.name])
    } else if (folder === null) account.setFeedFolders(remoteId, [])
    if (title !== undefined) account.renameFeed(remoteId, title)
    return DONE
  }

  switch (edit.kind) {
    case 'subscribe': {
      if (account.unreadable.has(edit.url)) return refused('sync-feed-refused')
      const feedUrl = account.redirects.get(edit.url) ?? edit.url
      const listed = account.feedList().find((f) => f.feedUrl === feedUrl)
      const { remoteId } = listed ?? account.addFeed({ feedUrl })
      const placed = place(remoteId, edit)
      return placed.kind === 'refused' ? { ...placed, partly: true } : { kind: 'done', remoteId }
    }
    case 'unsubscribe':
      return account.removeFeed(edit.remoteId) ? DONE : GONE
    case 'edit-feed': {
      const feed = account.feeds.get(edit.remoteId)
      if (!feed) return GONE
      const target = edit.folder ? edit.folder.name : null
      const isElsewhere = feed.folderNames.some((n) => n !== target && !edit.leaves.includes(n))
      if (edit.folder !== undefined && rules.severalFolders && isElsewhere)
        return refused('sync-folders-changed')
      return place(edit.remoteId, edit)
    }
    case 'create-folder':
      if (folders.some((f) => f.name === edit.name)) return refused('sync-folder-exists')
      return { kind: 'done', remoteId: account.addFolder(edit.name).remoteId }
    case 'rename-folder': {
      const from = known(edit.folder)
      if (from === null) return GONE
      if (from !== edit.name && folders.some((f) => f.name === edit.name))
        return refused('sync-folder-exists')
      account.renameFolder(from, edit.name)
      return DONE
    }
    case 'delete-folder': {
      const name = known(edit.folder)
      if (name === null) return GONE
      const inside = account.feedList().filter((f) => f.folderNames.includes(name))
      const to = edit.to ? known(edit.to) : null
      if (inside.length > 0 && rules.emptyFolders) {
        if (to === null) return refused('sync-folder-kept')
        for (const feed of inside) account.setFeedFolders(feed.remoteId, [to])
      }
      account.removeFolder(name)
      return DONE
    }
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
    maxPushBatch: options.maxPushBatch ?? 50,
    maxFetchByIds: options.maxFetchByIds ?? (stateMode === 'snapshot' ? 25 : 0)
  })
  const requests: FakeRequest[] = []
  const failures: Array<{ failure: InjectedFailure; left: number }> = []
  const edits: RemoteEdit[] = []
  const editFaults: Array<EditFault | null> = []
  const { manage } = options
  if (manage?.emptyFolders) account.keepsFolders = true
  let sessionUsed = 0
  let expired = false
  let renewalsLeft = options.renewals ?? 0

  /** One request: abort, log, session, then any injected failure. */
  async function request(ctx: SyncContext, path: string): Promise<void> {
    const checkAbort = (): void => {
      if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    }
    checkAbort()
    requests.push({ method: 'FAKE', path })
    if (provider.during) {
      await provider.during(path, ctx.signal)
      checkAbort()
    }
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
    edits,
    during: null,

    breakEdits(...faults) {
      editFaults.push(...faults)
    },

    inject(failure) {
      failures.push({ failure, left: Math.max(1, failure.times ?? 1) })
    },

    renew() {
      expired = false
      sessionUsed = 0
    },

    async verify(ctx) {
      await request(ctx, '/verify')
    },

    async structure(ctx) {
      await request(ctx, '/structure')
      const tag = account.structureTag()
      if (ctx.validators[FAKE_STRUCTURE_KEY] === tag) return 'not-modified'
      const feeds = account.feedList().map(toFeed)
      ctx.validators[FAKE_STRUCTURE_KEY] = tag
      const structure: RemoteStructure = { feeds }
      if (manage?.emptyFolders) structure.folders = account.folderList()
      return structure
    },

    async *entries(ctx, cursor, from) {
      let after = cursor === null ? null : Number(decode(cursor, 'cursor').after)
      if (after !== null && !Number.isSafeInteger(after))
        throw new Error('fake provider: bad cursor')
      const fromMs = from.getTime()
      for (;;) {
        await request(ctx, '/entries')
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
      await request(ctx, '/entriesByIds')
      const out: RemoteEntry[] = []
      for (const id of new Set(remoteIds)) {
        const entry = account.entries.get(id)
        if (entry) out.push(toEntry(entry))
      }
      return out
    },

    async state(ctx, token): Promise<RemoteState> {
      await request(ctx, '/state')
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
      await request(ctx, '/push')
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
  if (manage) {
    provider.edit = async (ctx, change) => {
      edits.push(structuredClone(change))
      await request(ctx, '/edit')
      const fault = editFaults.shift()
      if (fault && !fault.applied) throw faultError(fault)
      const result = applyEdit(account, manage, change)
      if (change.kind === 'subscribe' && result.kind === 'done' && result.remoteId && !fault)
        ctx.saveFollowed(result.remoteId)
      if (fault) throw faultError(fault)
      return result
    }
  }
  if (options.feedEntries) {
    provider.feedEntries = async function* (ctx, remoteFeedId, from) {
      const all = account
        .entryList()
        .filter((e) => e.remoteFeedId === remoteFeedId && Date.parse(e.createdAt) >= from.getTime())
      for (let at = 0; at === 0 || at < all.length; at += pageSize) {
        await request(ctx, '/feedEntries')
        yield all.slice(at, at + pageSize).map(toEntry)
      }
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
    pageSize: options.pageSize ?? 20,
    ...(options.manage && { manage: options.manage })
  }
}
