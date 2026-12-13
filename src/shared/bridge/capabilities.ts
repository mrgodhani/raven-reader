// Every capability the renderer reaches in the main process, declared once
// (spec/SPEC-bridge-capabilities.md). Type-only imports: `types.ts` will import from here.
import type { DigestRecord, DigestRequest } from '../ai/digest'
import type { SummaryRecord } from '../ai/summary'
import type {
  AiJob,
  AiJobEvent,
  AiModel,
  AiPrefs,
  AiProvider,
  AiResult,
  AiStatus
} from '../ai/types'
import type { CodedError } from '../errors'
import type { AccountSyncStatus, SyncAccountRef, VerifyInput } from '../sync/types'
import type { ProxyPrefs, RefreshPrefs, RefreshStatus } from '../types'
import type { UpdatePrefs, UpdateStatus } from '../update'
import { call, capability, event } from './declare'

/**
 * Application updates, owned by the main process; a stub under dev:web, which has none. No call
 * takes an address: the release page is built in main from the version it found.
 */
export const update = capability('update', {
  status: call<() => Promise<UpdateStatus>>(),
  /** Checks now, or joins the check already running. Works with automatic checks off. */
  check: call<() => Promise<void>>(),
  /** Restarts into a downloaded update; ignored unless one is ready. */
  install: call<() => Promise<void>>(),
  /** Tells the main process the update preferences, at startup and whenever they change. */
  setPrefs: call<(prefs: UpdatePrefs) => Promise<void>>(),
  /** Opens the release page of the version on offer, or of the running version. */
  openReleasePage: call<() => Promise<void>>(),
  /** Every status change. */
  onStatus: event<UpdateStatus>()
})

/** Background refresh of the Local library, owned by the main process. */
export const refresh = capability('refresh', {
  /** Refreshes the Local library now, or joins the run already going. */
  now: call<() => Promise<void>>(),
  status: call<() => Promise<RefreshStatus>>(),
  /** Tells the main process the schedule, at startup and whenever the reader changes it. */
  setPrefs: call<(prefs: RefreshPrefs) => Promise<void>>(),
  /** Every change of a run's progress. */
  onStatus: event<RefreshStatus>()
})

/** The proxy main applies to every request. The password never crosses the bridge. */
export const proxy = capability('proxy', {
  /** Tells the main process the choice, at startup and whenever it or its password changes. */
  setPrefs: call<(prefs: ProxyPrefs) => Promise<void>>()
})

/**
 * Bring-your-own-key AI. The main process holds the keys; the renderer can write one only through
 * saveKey, and no reply carries it back.
 */
export const ai = capability('ai', {
  status: call<() => Promise<AiStatus>>(),
  /** Tells the main process the AI preferences, at startup and whenever the reader changes them. */
  setPrefs: call<(prefs: AiPrefs) => Promise<void>>(),
  /** Checks the key with the provider, and keeps it in the keychain only if accepted. */
  saveKey: call<(provider: AiProvider, key: string) => Promise<AiResult<{ models: AiModel[] }>>>(),
  removeKey: call<(provider: AiProvider) => Promise<void>>(),
  listModels: call<(provider: AiProvider) => Promise<AiResult<{ models: AiModel[] }>>>(),
  /** Sends one tiny request to the active provider and model. */
  test: call<() => Promise<AiResult<{ ms: number }>>>(),
  start: call<(job: AiJob) => Promise<AiResult<{ jobId: string }>>>(),
  cancel: call<(jobId: string) => Promise<void>>(),
  /** The saved Catch-up digest for a source, or null when there is none. */
  digestLatest: call<(request: DigestRequest) => Promise<DigestRecord | null>>(),
  /** The saved summary of an article, or null when there is none. */
  summaryFor: call<(articleId: string) => Promise<SummaryRecord | null>>(),
  /** Every job event (channel `ai:job`), in the order main sent them. */
  onJob: event<AiJobEvent>()
})

/**
 * Account sync, owned by the main process. The secret goes out through verifyAndSave once and
 * never comes back.
 */
export const sync = capability('sync', {
  /**
   * Checks the credentials with the service and keeps the secret in the keychain only if
   * accepted.
   */
  verifyAndSave:
    call<(input: VerifyInput) => Promise<{ ok: true } | { ok: false; error: CodedError }>>(),
  syncNow: call<(accountId: string) => Promise<void>>(),
  status: call<() => Promise<AccountSyncStatus[]>>(),
  /** Tells the main process which sync accounts exist, at startup and whenever they change. */
  setAccounts: call<(accounts: SyncAccountRef[]) => Promise<void>>(),
  /** Every status change (channel `sync:status`), in the order main sent them. */
  onStatus: event<AccountSyncStatus>()
})

/** Every declared capability; the rest join as they move onto the form. */
export const BRIDGE = { update, refresh, proxy, ai, sync } as const
