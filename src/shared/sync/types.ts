// The sync port's neutral types, constants and validators. No provider field name appears here:
// each adapter maps its wire data into these (SPEC-service-sync, "The port").
import type { CodedError } from '../errors'
import type { SyncService } from '../types'

export type ProtocolId = 'feedbin' | 'miniflux' | 'greader'

export interface ProviderCapabilities {
  stateMode: 'snapshot' | 'delta'
  /** A feed may sit in several folders on the service. */
  multiFolder: boolean
  icons: boolean
  /** Ids per write request. */
  maxPushBatch: number
  /** Ids per entriesByIds call (0 when not needed in delta mode). */
  maxFetchByIds: number
}

/** Remote ids are always strings at the port. An adapter whose ids can exceed 2^53 parses them losslessly. */
export interface RemoteFeed {
  remoteId: string
  title: string
  feedUrl: string
  siteUrl: string
  folderNames: string[]
  iconUrl?: string
  /** The reader's unsubscribe waits to be sent: the service has the feed, Raven doesn't show it. */
  hidden?: true
}

export interface RemoteEntry {
  remoteId: string
  remoteFeedId: string
  title: string | null
  url: string
  contentHtml: string | null
  summary: string | null
  author: string | null
  /** UTC ISO, normalised by the adapter. */
  publishedAt: string
  enclosure?: { url: string; type: string; durationSec?: number }
  /** Present when the protocol carries state inline. */
  state?: { read: boolean; starred: boolean }
}

export type RemoteState =
  | { kind: 'snapshot'; unread: Set<string>; starred: Set<string> }
  | {
      kind: 'delta'
      /**
       * Each change sets the fields it carries. `entry`, when present, is the whole entry: the
       * engine inserts it when Raven doesn't hold it and the change leaves it unread or starred.
       */
      changes: Array<{ remoteId: string; read?: boolean; starred?: boolean; entry?: RemoteEntry }>
      token: string
    }

export interface StateChange {
  remoteId: string
  field: 'read' | 'starred'
  value: boolean
}

export const FIRST_SYNC_DAYS = 30
export const SYNC_TIMEOUT_MS = 15_000
/** A service fetches a feed while it answers a subscribe, which can take far longer. */
export const SUBSCRIBE_TIMEOUT_MS = 60_000
export const SYNC_MAX_BODY_BYTES = 20 * 1024 * 1024
export const PUSH_DEBOUNCE_MS = 5_000
export const DEFAULT_RETRY_AFTER_MS = 5 * 60_000

export type SyncPhase = 'idle' | 'syncing' | 'synced' | 'failed' | 'needs-sign-in' | 'unsupported'

export interface AccountSyncStatus {
  accountId: string
  phase: SyncPhase
  lastSyncAt: string | null
  error: CodedError | null
  /** Read and starred changes not sent yet. */
  pending: number
  /** Feed and folder changes the service hasn't confirmed yet. */
  waitingEdits: number
  /** Feed and folder changes it refused, which wait for the reader. */
  refusedEdits: number
  /** Its feeds and folders can be changed: the service allows it, and its list has been stored. */
  canManage: boolean
}

/** What the main process needs to know about an account; never the secret. */
export interface SyncAccountRef {
  id: string
  service: SyncService
  serverUrl: string
  username: string
}

export interface VerifyInput {
  accountId: string
  service: SyncService
  serverUrl?: string
  username?: string
  secret: string
}

const MAX_ID_LENGTH = 200
const MAX_SECRET_LENGTH = 4096
const SERVICE_IDS: readonly string[] = ['miniflux', 'freshrss', 'feedbin']

const isService = (value: unknown): value is SyncService =>
  typeof value === 'string' && SERVICE_IDS.includes(value)

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH

/** Rebuilds the account list from known fields and drops rows that aren't usable. */
export function parseAccountRefs(value: unknown): SyncAccountRef[] {
  if (!Array.isArray(value)) return []
  const refs: SyncAccountRef[] = []
  for (const row of value) {
    if (typeof row !== 'object' || row === null) continue
    const o = row as Record<string, unknown>
    if (
      !isId(o.id) ||
      !isService(o.service) ||
      typeof o.serverUrl !== 'string' ||
      typeof o.username !== 'string'
    ) {
      continue
    }
    refs.push({ id: o.id, service: o.service, serverUrl: o.serverUrl, username: o.username })
  }
  return refs
}

/** Validates what the renderer sends to verifyAndSave; null when anything is off. */
export function parseVerifyInput(value: unknown): VerifyInput | null {
  if (typeof value !== 'object' || value === null) return null
  const o = value as Record<string, unknown>
  if (!isId(o.accountId) || !isService(o.service)) return null
  if (
    typeof o.secret !== 'string' ||
    o.secret.length === 0 ||
    o.secret.length > MAX_SECRET_LENGTH
  ) {
    return null
  }
  if (o.serverUrl !== undefined && typeof o.serverUrl !== 'string') return null
  if (o.username !== undefined && typeof o.username !== 'string') return null
  const input: VerifyInput = { accountId: o.accountId, service: o.service, secret: o.secret }
  if (o.serverUrl !== undefined) input.serverUrl = o.serverUrl
  if (o.username !== undefined) input.username = o.username
  return input
}
