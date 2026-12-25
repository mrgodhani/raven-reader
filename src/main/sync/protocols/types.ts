// The sync port as the engine sees it (SPEC-service-sync, "The port"). An adapter maps one wire
// protocol into the neutral types of `@shared/sync/types`; it never reads the account's secret.
import type { FolderCheck, RemoteEdit, RemoteEditResult } from '../../../shared/sync/edits/types'
import type {
  ProtocolId,
  ProviderCapabilities,
  RemoteEntry,
  RemoteFeed,
  RemoteState,
  StateChange
} from '../../../shared/sync/types'

export interface SyncRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Path (and base path) under the account's origin; never a full URL. */
  path: string
  query?: Record<string, string | string[]>
  /** A JSON body. Mutually exclusive with `form`. */
  json?: unknown
  /** A form body. Mutually exclusive with `json`. */
  form?: Record<string, string | string[]>
  /** Extra headers; credentials are added by the transport's auth strategy, not here. */
  headers?: Record<string, string>
  /**
   * A write that needs the account's write token: the auth strategy's write fields are merged
   * into `form`, so the adapter never sees the token. Needs a form body (or none).
   */
  writeToken?: boolean
  /** How long this request may take, when the usual limit is too short. */
  timeoutMs?: number
  /**
   * Statuses this request wants back, body included, instead of the error they would throw. A
   * listed 403 isn't a sign-in failure, and a listed redirect still isn't followed. 401 always
   * means the sign-in, so it can't be listed.
   */
  answers?: readonly number[]
}

export interface SyncResponse {
  status: number
  headers: Record<string, string>
  /** Parsed JSON when the response is JSON, else text; null for an empty body. */
  body: unknown
  /** True for a 304 answer to a conditional request (not an error). */
  notModified: boolean
}

/**
 * The restricted transport (`createSyncTransport` in `../transport.ts`), already bound to one
 * account's origin, auth strategy and the sync's abort signal. Failures throw `SyncHttpError`,
 * whose `error` is a coded error (`sync-auth`, `sync-rate-limit`, `sync-server`, `timeout`,
 * `network`, …) and whose `retryAfterMs` is set for 429 and 503. An abort throws an `AbortError`.
 */
export interface SyncHttp {
  request(req: SyncRequest): Promise<SyncResponse>
}

export interface SyncContext {
  http: SyncHttp
  signal: AbortSignal
  /** Opaque per-adapter ETag / Last-Modified store. */
  validators: Record<string, string>
}

/** The account's feeds, and its folders where the service has folders of their own. */
export interface RemoteStructure {
  feeds: RemoteFeed[]
  /** Every folder with its id, the empty ones too. Left out where a folder is only a name. */
  folders?: Array<{ remoteId: string; name: string }>
}

export interface CheckContext extends SyncContext {
  /**
   * Remembers a folder rename that has to be looked at again once it is sent, or `null` once it
   * was. Saved before the rename goes out, so that `finishCheck` gets it if this sync is stopped.
   */
  saveCheck(check: FolderCheck | null): void
}

export interface EditContext extends CheckContext {
  /**
   * Remembers the id of a feed that was just followed. Call it before the follow's next request:
   * the service may store the feed under another address, and then only the id finds it again.
   */
  saveFollowed(remoteId: string): void
}

export interface SyncProvider {
  readonly protocol: ProtocolId
  readonly capabilities: ProviderCapabilities
  /** Throws a CodedError: `sync-auth`, `timeout`, … */
  verify(ctx: SyncContext): Promise<void>
  structure(ctx: SyncContext): Promise<RemoteStructure | 'not-modified'>
  entries(
    ctx: SyncContext,
    cursor: string | null,
    from: Date
  ): AsyncIterable<{ entries: RemoteEntry[]; cursor: string }>
  entriesByIds(ctx: SyncContext, remoteIds: string[]): Promise<RemoteEntry[]>
  state(ctx: SyncContext, token: string | null): Promise<RemoteState>
  /** Set semantics: each change carries its target value. Returns ids accepted, and ids the service no longer has. */
  push(ctx: SyncContext, changes: StateChange[]): Promise<{ accepted: string[]; gone: string[] }>
  /**
   * Makes one change to the account's feeds and folders. Whatever isn't an answer about the change
   * itself is thrown, as in every step. An adapter without it leaves its accounts read-only. The
   * ids it has to look up are read once and kept for the sync: a provider is made for each one.
   */
  edit?(ctx: EditContext, change: RemoteEdit): Promise<RemoteEditResult>
  /**
   * Looks at a folder rename that an earlier sync was stopped in (see `saveCheck`). Until it
   * returns no other change is sent. What it throws is tried again by the next sync, and three
   * failures of a service that can be read end the check and refuse the rename.
   */
  finishCheck?(ctx: CheckContext, check: FolderCheck): Promise<void>
  /**
   * For a listing whose next page depends on articles that may have gone with their feed: the
   * cursor that starts an unfinished one again from its first page. A finished one comes back as
   * it is.
   */
  restartCursor?(cursor: string): string
  /** One feed's own entries since `from`, where the service lists only a few of a new feed's. */
  feedEntries?(ctx: SyncContext, remoteFeedId: string, from: Date): AsyncIterable<RemoteEntry[]>
}
