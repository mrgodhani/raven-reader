// The sync port as the engine sees it (SPEC-service-sync, "The port"). An adapter maps one wire
// protocol into the neutral types of `@shared/sync/types`; it never reads the account's secret.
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

export interface SyncProvider {
  readonly protocol: ProtocolId
  readonly capabilities: ProviderCapabilities
  /** Throws a CodedError: `sync-auth`, `timeout`, … */
  verify(ctx: SyncContext): Promise<void>
  structure(ctx: SyncContext): Promise<{ feeds: RemoteFeed[] } | 'not-modified'>
  entries(
    ctx: SyncContext,
    cursor: string | null,
    from: Date
  ): AsyncIterable<{ entries: RemoteEntry[]; cursor: string }>
  entriesByIds(ctx: SyncContext, remoteIds: string[]): Promise<RemoteEntry[]>
  state(ctx: SyncContext, token: string | null): Promise<RemoteState>
  /** Set semantics: each change carries its target value. Returns ids accepted, and ids the service no longer has. */
  push(ctx: SyncContext, changes: StateChange[]): Promise<{ accepted: string[]; gone: string[] }>
}
