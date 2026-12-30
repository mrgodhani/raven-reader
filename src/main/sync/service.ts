// The sync service (SPEC-service-sync, behaviours 3–4, 11, 14–16, 20–21): which accounts sync and
// when, one queue per account, and what the windows are told. The engine does one sync; this
// decides when to run one, resolves the account's provider from the registry, builds its transport
// with its secret, and keeps each account's status.
//
// - One queue per account: a second request for an account joins the sync already running. Accounts
//   are independent; `syncAll` starts every eligible account at once and resolves when all have
//   settled, and one failing never stops another (each account still makes one request at a time).
// - Phases: `unsupported` for a service without an adapter (never synced); `needs-sign-in` after a
//   `sync-auth` outcome or with no saved secret (no automatic syncs until `signedIn`, though a sync
//   started by hand still tries); `syncing`; `synced`; `failed` with the error; `idle` when never
//   synced. A stored `sync-auth` error means Needs sign-in after a restart too.
// - Back-off: the engine stores `retry_after` for a rate limit or a busy service. Automatic syncs
//   (`syncAll`, the debounced push) skip the account until then; `syncNow` and `signedIn` don't.
// - Debounced push: `onQueued` syncs the account `PUSH_DEBOUNCE_MS` after the last call, if changes
//   are still queued then (a full sync: the engine pushes first). If a sync is running when it comes
//   due, it runs after that one.
// - Feed and folder changes: `onEdited` sends them at once. The sync that is running takes them along
//   while it is still sending; past that it is stopped (what it saved stays) and starts again, as one
//   sync to whoever waits for it. `cameOnline` syncs the accounts whose changes wait.
// - Unplaceable ids: remote ids the engine couldn't place are kept per account in memory and passed
//   back as `skipIds`, so they cost one fetch per launch rather than one per sync. They are forgotten
//   when the account gains a feed, which may be theirs.
//
// Nothing here logs a secret, a header or a provider's message: only codes and error names.
import { isErrorCode, type CodedError } from '../../shared/errors'
import { SERVICES, type ManageRules } from '../../shared/sync/services'
import {
  PUSH_DEBOUNCE_MS,
  type AccountSyncStatus,
  type ProtocolId,
  type SyncAccountRef,
  type SyncPhase
} from '../../shared/sync/types'
import type { Db } from '../db/index'
import { pendingCount, readSyncState } from '../db/sync'
import { hasList, queueCounts, readQueue } from '../db/syncEdits'
import { basicAuth } from './auth/basic'
import { clientLoginAuth } from './auth/clientLogin'
import { tokenHeaderAuth } from './auth/tokenHeader'
import type { AuthOption } from './auth/types'
import { createSyncEngine, type EditStage, type SyncOutcome } from './engine'
import type { SyncHttp, SyncProvider } from './protocols/types'
import { createSyncTransport, SyncHttpError } from './transport'

export interface SyncServiceDeps {
  db: Db
  providers: Readonly<Record<ProtocolId, () => SyncProvider>> // PROTOCOLS in production, fakes in tests
  /** Builds the account's restricted transport bound to its origin, auth and the sync's signal. */
  transportFor(ref: SyncAccountRef, secret: string, signal: AbortSignal): SyncHttp
  /**
   * The account's secret, or undefined when there is none or it may not be sent to this account's
   * server. The transport is then built for this same `ref`, never a newer one.
   */
  readSecret(ref: SyncAccountRef): Promise<string | undefined>
  now(): Date
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  broadcast(status: AccountSyncStatus): void
  initialAccounts: SyncAccountRef[]
  /** What Raven may change on a service; by default its `SERVICES` row says. Tests pass their own. */
  manageRules?(service: SyncAccountRef['service']): ManageRules | null
}

export interface SyncService {
  setAccounts(refs: SyncAccountRef[]): void
  /** Every syncable account not in needs-sign-in, respecting retry_after. */
  syncAll(): Promise<void>
  /** Ignores the retry_after wait; joins a running sync of that account. */
  syncNow(accountId: string): Promise<void>
  /** Debounced push (PUSH_DEBOUNCE_MS) per account. */
  onQueued(accountIds: string[]): void
  /**
   * The reader changed the account's feeds or folders, and the change is saved. Sends what waits,
   * unless that has to wait longer, and resolves when a list has decided about it or the sync has
   * ended: what the queue holds then is what came of the change. It resolves with the service's ids
   * of the feeds it named meanwhile, by the address each was sent as. Never rejects.
   */
  onEdited(accountId: string): Promise<ReadonlyMap<string, string>>
  /** The computer is back online, or awake: syncs the accounts with waiting feed changes. */
  cameOnline(): void
  status(): AccountSyncStatus[]
  /** Checks credentials with the service (provider.verify over a fresh transport). Never stores anything. */
  verify(
    ref: SyncAccountRef,
    secret: string
  ): Promise<{ ok: true } | { ok: false; error: CodedError }>
  /** After a successful re-verify: clears needs-sign-in and syncs the account. */
  signedIn(accountId: string): void
  /** Cancels running syncs and timers. */
  stop(): void
}

/**
 * The production transport: the descriptor's origin (its fixed origin, or the user's server plus
 * the descriptor's base path), https only, private addresses allowed only for the user's own
 * server host, and the descriptor's auth strategy holding the secret.
 */
export function defaultTransportFor(
  ref: SyncAccountRef,
  secret: string,
  signal: AbortSignal
): SyncHttp {
  const descriptor = SERVICES[ref.service]
  let auth: AuthOption
  switch (descriptor.auth.kind) {
    case 'basic':
      auth = basicAuth(ref.username, secret)
      break
    case 'token-header':
      auth = tokenHeaderAuth(descriptor.auth.header, secret)
      break
    case 'client-login':
      // Signs in through the transport's own unauthenticated sender, on the first request.
      auth = (send) => clientLoginAuth(ref.username, secret, send)
      break
  }
  const { server } = descriptor
  if (server.kind === 'fixed') {
    return createSyncTransport({
      origin: server.origin,
      auth,
      requireHttps: true,
      allowPrivateHost: null,
      signal
    })
  }
  let host: string | null = null
  try {
    host = new URL(ref.serverUrl).hostname || null
  } catch {
    // The transport refuses an unusable address on every request, as a code.
  }
  return createSyncTransport({
    origin: ref.serverUrl.trim().replace(/\/+$/, '') + (server.basePath ?? ''),
    auth,
    // Plain http for a user's own server is decided per service; it defaults to off.
    requireHttps: true,
    allowPrivateHost: host,
    signal
  })
}

/** A thrown coded error (a SyncHttpError, or a coded object the port allows), else null. */
function codedOf(err: unknown): CodedError | null {
  if (err instanceof SyncHttpError) return err.error
  if (typeof err !== 'object' || err === null) return null
  const { code, status } = err as { code?: unknown; status?: unknown }
  if (!isErrorCode(code)) return null
  if (code === 'http') return typeof status === 'number' ? { code, status } : null
  return { code }
}

const errorName = (err: unknown): string => (err instanceof Error ? err.name : typeof err)

interface Account {
  ref: SyncAccountRef
  status: AccountSyncStatus
  /** Set by a `sync-auth` outcome or a missing secret; cleared by a good sync or `signedIn`. */
  needsSignIn: boolean
  running: Promise<void> | null
  controller: AbortController | null
  debounce: unknown
  /** The debounced push came due while a sync was running: run it after. */
  pushAfter: boolean
  /** How far the running sync has got with the reader's feed and folder changes. */
  stage: EditStage
  /** The running sync was stopped for a newer change, and is to start again at once. */
  startAgain: boolean
  /** The computer came back online during a sync: if that fails, run another. */
  onlineAfter: boolean
  /** Called when the changes sent so far are settled, or the sync has ended. */
  onSettled: Array<() => void>
  /** The ids of feeds changed in this sync, by address: one may be listed under another (rule 20). */
  followed: Map<string, string>
  /** Remote ids the engine couldn't place, passed back as `skipIds`. */
  unplaceable: Set<string>
  removed: boolean
}

const protocolOf = (ref: SyncAccountRef): ProtocolId | null => SERVICES[ref.service].protocol

export function createSyncService(deps: SyncServiceDeps): SyncService {
  const { db } = deps
  const rulesFor = deps.manageRules ?? ((service) => SERVICES[service].manage)
  const engine = createSyncEngine({ db, now: () => deps.now() })
  const accounts = new Map<string, Account>()
  const verifying = new Set<AbortController>()
  let stopped = false

  const syncable = (account: Account): boolean => {
    const protocol = protocolOf(account.ref)
    return protocol !== null && typeof deps.providers[protocol] === 'function'
  }

  function readPending(accountId: string): number {
    try {
      return pendingCount(db, accountId)
    } catch {
      console.warn('[sync] could not count queued changes')
      return 0
    }
  }

  function readEdits(
    ref: SyncAccountRef
  ): Pick<AccountSyncStatus, 'waitingEdits' | 'refusedEdits' | 'canManage'> {
    try {
      if (rulesFor(ref.service)) {
        const { waiting, refused } = queueCounts(db, ref.id)
        const canManage = hasList(db, ref.id)
        return { waitingEdits: waiting, refusedEdits: refused, canManage }
      }
    } catch {
      console.warn('[sync] could not count feed and folder changes')
    }
    return { waitingEdits: 0, refusedEdits: 0, canManage: false }
  }

  function publish(account: Account, patch: Partial<AccountSyncStatus>): void {
    if (account.removed) return
    const next = { ...account.status, ...patch }
    const before = account.status
    if (
      next.phase === before.phase &&
      next.lastSyncAt === before.lastSyncAt &&
      next.pending === before.pending &&
      next.waitingEdits === before.waitingEdits &&
      next.refusedEdits === before.refusedEdits &&
      next.canManage === before.canManage &&
      JSON.stringify(next.error) === JSON.stringify(before.error)
    ) {
      return
    }
    account.status = next
    deps.broadcast({ ...next })
  }

  /** The phase an account rests in when no sync is running. */
  function restingPhase(
    account: Account,
    lastSyncAt: string | null,
    error: CodedError | null
  ): SyncPhase {
    if (!syncable(account)) return 'unsupported'
    if (account.needsSignIn) return 'needs-sign-in'
    if (error) return 'failed'
    return lastSyncAt ? 'synced' : 'idle'
  }

  function createAccount(ref: SyncAccountRef): Account {
    const account: Account = {
      ref,
      status: {
        accountId: ref.id,
        phase: 'idle',
        lastSyncAt: null,
        error: null,
        pending: 0,
        waitingEdits: 0,
        refusedEdits: 0,
        canManage: false
      },
      needsSignIn: false,
      running: null,
      controller: null,
      debounce: null,
      pushAfter: false,
      stage: 'sending',
      startAgain: false,
      onlineAfter: false,
      onSettled: [],
      followed: new Map(),
      unplaceable: new Set(),
      removed: false
    }
    if (!syncable(account)) {
      account.status.phase = 'unsupported'
      return account
    }
    let saved: ReturnType<typeof readSyncState> = null
    try {
      saved = readSyncState(db, ref.id)
    } catch {
      console.warn('[sync] could not read sync state')
    }
    const lastSyncAt = saved?.lastSyncAt ?? null
    const error = saved?.lastError ?? null
    account.needsSignIn = error?.code === 'sync-auth'
    account.status = {
      accountId: ref.id,
      phase: restingPhase(account, lastSyncAt, error),
      lastSyncAt,
      error,
      pending: readPending(ref.id),
      ...readEdits(ref)
    }
    return account
  }

  function clearDebounce(account: Account): void {
    if (account.debounce !== null) deps.clearTimer(account.debounce)
    account.debounce = null
    account.pushAfter = false
  }

  /** True while the engine's stored wait after a rate limit or busy service hasn't passed. */
  function waiting(account: Account): boolean {
    try {
      const until = readSyncState(db, account.ref.id)?.retryAfter
      if (!until) return false
      const at = Date.parse(until)
      return Number.isFinite(at) && at > deps.now().getTime()
    } catch {
      return false
    }
  }

  /** Whether an automatic sync (syncAll, the debounced push) may run for the account now. */
  const automaticAllowed = (account: Account): boolean =>
    !stopped && !account.removed && syncable(account) && !account.needsSignIn && !waiting(account)

  /** A followed feed's id is only in its change, which goes once the list has the feed. */
  function noteFollowed(account: Account): void {
    try {
      for (const edit of readQueue(db, account.ref.id).edits)
        if (edit.subject === 'feed' && edit.remoteId !== undefined)
          account.followed.set(edit.url, edit.remoteId)
    } catch {
      console.warn('[sync] could not read feed and folder changes')
    }
  }

  function settleWaiters(account: Account): void {
    for (const settled of account.onSettled.splice(0)) settled()
  }

  /** Runs one sync of the account, or joins the one running. Never rejects. */
  function run(account: Account): Promise<void> {
    if (account.running) return account.running
    if (stopped || account.removed || !syncable(account)) return Promise.resolve()
    const promise = runUntilDone(account).finally(() => {
      account.running = null
      account.controller = null
      settleWaiters(account)
      const { pushAfter, onlineAfter } = account
      account.pushAfter = false
      account.onlineAfter = false
      if (!automaticAllowed(account)) return
      const { phase, waitingEdits } = account.status
      const isDue = pushAfter && readPending(account.ref.id) > 0
      if (isDue || (onlineAfter && phase === 'failed' && waitingEdits > 0)) void run(account)
    })
    account.running = promise
    return promise
  }

  /** One sync, started again for as long as the reader's changes stop it. */
  async function runUntilDone(account: Account): Promise<void> {
    const before = account.status
    account.followed = new Map()
    do {
      account.startAgain = false
      account.stage = 'sending'
      const controller = new AbortController()
      account.controller = controller
      await runOnce(account, controller, before)
    } while (account.startAgain && !account.removed && !stopped)
  }

  /** `before` is the status the account had when no sync was running. */
  async function runOnce(
    account: Account,
    controller: AbortController,
    before: AccountSyncStatus
  ): Promise<void> {
    const { signal } = controller
    // One snapshot of the account for this run: the secret is checked against it and the transport
    // built for it, even if the renderer replaces the account list in between.
    const ref = account.ref
    const id = ref.id
    publish(account, { phase: 'syncing' })
    const settle = (patch: Partial<AccountSyncStatus>): void => {
      publish(account, { ...patch, pending: readPending(id), ...readEdits(ref) })
    }
    const cancelled = (): void => {
      if (!account.startAgain || stopped) settle({ phase: before.phase })
    }

    let secret: string | undefined
    try {
      secret = await deps.readSecret(ref)
    } catch (err) {
      console.warn('[sync] could not read the account’s secret', { error: errorName(err) })
      if (signal.aborted) return cancelled()
      return settle({ phase: 'failed', error: { code: 'check-failed' } })
    }
    if (signal.aborted) return cancelled()
    if (!secret) {
      account.needsSignIn = true
      return settle({ phase: 'needs-sign-in', error: null })
    }

    const protocol = protocolOf(ref)
    let provider: SyncProvider
    let http: SyncHttp
    try {
      provider = deps.providers[protocol as ProtocolId]()
      http = deps.transportFor(ref, secret, signal)
    } catch (err) {
      console.warn('[sync] could not set up the sync', { error: errorName(err) })
      return settle({ phase: 'failed', error: { code: 'check-failed' } })
    }

    let outcome: SyncOutcome
    try {
      outcome = await engine.sync({
        accountId: id,
        provider,
        http,
        signal,
        skipIds: account.unplaceable,
        rules: rulesFor(ref.service),
        onStage: (stage) => {
          account.stage = stage
          if (stage === 'listing' && rulesFor(ref.service)) noteFollowed(account)
          if (stage !== 'settled') return
          publish(account, readEdits(ref))
          settleWaiters(account)
        }
      })
    } catch (err) {
      // The engine reports failures as outcomes; this is a safety net, so `run` never rejects.
      console.warn('[sync] sync threw', { error: errorName(err) })
      if (account.removed) return
      return signal.aborted
        ? cancelled()
        : settle({ phase: 'failed', error: { code: 'check-failed' } })
    }
    if (outcome.feedsAdded) account.unplaceable.clear()
    // Rules act after this sync has sent its changes, so what they changed needs another.
    if (outcome.ruleChanges) account.pushAfter = true
    for (const remoteId of outcome.unplaceable) account.unplaceable.add(remoteId)
    if (account.removed) return

    if (outcome.ok) {
      account.needsSignIn = false
      let lastSyncAt = deps.now().toISOString()
      try {
        lastSyncAt = readSyncState(db, id)?.lastSyncAt ?? lastSyncAt
      } catch {
        // the clock's time stands in
      }
      return settle({ phase: 'synced', lastSyncAt, error: null })
    }
    if (outcome.cancelled) return cancelled()
    if (outcome.error.code === 'sync-auth') {
      account.needsSignIn = true
      return settle({ phase: 'needs-sign-in', error: outcome.error })
    }
    return settle({ phase: 'failed', error: outcome.error })
  }

  function onDebounce(account: Account): void {
    account.debounce = null
    if (!automaticAllowed(account)) return
    if (account.running) {
      account.pushAfter = true
      return
    }
    if (readPending(account.ref.id) > 0) void run(account)
  }

  function remove(account: Account): void {
    clearDebounce(account)
    account.removed = true
    account.controller?.abort()
    accounts.delete(account.ref.id)
  }

  for (const ref of deps.initialAccounts) accounts.set(ref.id, createAccount(ref))

  return {
    setAccounts(refs) {
      if (stopped) return
      const wanted = new Map(refs.map((ref) => [ref.id, ref]))
      for (const account of [...accounts.values()]) {
        const ref = wanted.get(account.ref.id)
        if (!ref || ref.service !== account.ref.service) remove(account)
      }
      for (const ref of wanted.values()) {
        const existing = accounts.get(ref.id)
        if (existing) {
          // Address or username edits apply from the next sync.
          existing.ref = ref
          continue
        }
        const account = createAccount(ref)
        accounts.set(ref.id, account)
        deps.broadcast({ ...account.status })
      }
    },

    async syncAll() {
      const runs: Array<Promise<void>> = []
      for (const account of accounts.values()) {
        if (account.running) runs.push(account.running)
        else if (automaticAllowed(account)) runs.push(run(account))
      }
      await Promise.all(runs)
    },

    async syncNow(accountId) {
      const account = accounts.get(accountId)
      if (!account) return
      await run(account)
    },

    onQueued(accountIds) {
      if (stopped) return
      for (const id of new Set(accountIds)) {
        const account = accounts.get(id)
        if (!account || !syncable(account)) continue
        publish(account, { pending: readPending(id) })
        if (account.debounce !== null) deps.clearTimer(account.debounce)
        account.debounce = deps.setTimer(() => onDebounce(account), PUSH_DEBOUNCE_MS)
      }
    },

    async onEdited(accountId) {
      const account = accounts.get(accountId)
      const none = new Map<string, string>()
      if (!account || stopped || !syncable(account)) return none
      publish(account, readEdits(account.ref))
      if (account.status.waitingEdits === 0) return none
      if (!account.running && !automaticAllowed(account)) return none
      const settled = new Promise<void>((resolve) => account.onSettled.push(resolve))
      if (!account.running) void run(account)
      else if (account.stage !== 'sending') {
        account.startAgain = true
        account.controller?.abort()
      }
      await settled
      return account.followed
    },

    cameOnline() {
      for (const account of accounts.values()) {
        if (account.running) account.onlineAfter = true
        else if (automaticAllowed(account) && readEdits(account.ref).waitingEdits > 0)
          void run(account)
      }
    },

    status: () => [...accounts.values()].map((a) => ({ ...a.status })),

    async verify(ref, secret) {
      const protocol = protocolOf(ref)
      const factory = protocol === null ? undefined : deps.providers[protocol]
      if (!factory) return { ok: false, error: { code: 'check-failed' } }
      const controller = new AbortController()
      verifying.add(controller)
      try {
        const provider = factory()
        const http = deps.transportFor(ref, secret, controller.signal)
        await provider.verify({ http, signal: controller.signal, validators: {} })
        return { ok: true }
      } catch (err) {
        const error = codedOf(err)
        if (error) return { ok: false, error }
        console.warn('[sync] verify failed', { error: errorName(err) })
        return { ok: false, error: { code: 'check-failed' } }
      } finally {
        verifying.delete(controller)
      }
    },

    signedIn(accountId) {
      const account = accounts.get(accountId)
      if (!account || stopped || !syncable(account)) return
      account.needsSignIn = false
      const start = (): void => {
        if (!account.removed && !stopped) void run(account)
      }
      // A sync still running used the old secret: run again after it.
      if (account.running) void account.running.then(start)
      else start()
    },

    stop() {
      stopped = true
      for (const account of accounts.values()) {
        clearDebounce(account)
        account.controller?.abort()
      }
      for (const controller of verifying) controller.abort()
      verifying.clear()
    }
  }
}
