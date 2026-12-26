// The `sync` capability's handlers (declared in src/shared/bridge/capabilities.ts, registered with
// `registerCapability`). Every argument from the renderer is checked and rebuilt from known
// fields, and every reply is rebuilt too, so only the contract's shapes cross the bridge. The
// secret comes in once, through verifyAndSave, and goes only to the service's verify and to the
// keychain: it is never returned, logged or put in an error. No Electron imports, so the handlers
// are tested in plain Node.
import type { CodedError } from '../../shared/errors'
import type { SecretResult } from '../../shared/types'
import type { ManagedEdit, ManageReply, TakeBackReply } from '../../shared/sync/manage'
import { serviceOf } from '../../shared/sync/services'
import {
  parseVerifyInput,
  type AccountSyncStatus,
  type SyncAccountRef
} from '../../shared/sync/types'
import { accountSecretScope, type SecretBinding } from '../secretBinding'
import { isAccountId, userServerUrlFor } from './accounts'
import { parseAnswer, parseChanges, parseEditId } from './editInput'
import type { EditManager } from './manage'
import type { SyncService as SyncEngineService } from './service'

const MAX_USERNAME = 500

type VerifyReply = { ok: true } | { ok: false; error: CodedError }

export interface SyncHandlerDeps {
  service: SyncEngineService
  secrets: { set(name: string, value: string): Promise<SecretResult> }
  /** Ties a saved secret to the server it was saved for, so a rewritten address can't reuse it. */
  binding: Pick<SecretBinding, 'bind'>
  /** The accounts main knows now, to tell a new account from one signing in again. */
  accounts(): SyncAccountRef[]
  /**
   * Hands the renderer's list to the settings mirror, which checks it (`accountsSlice.parse`) and
   * tells the service. A refusal throws and changes nothing.
   */
  setAccounts(value: unknown): void
  /** Changes to feeds and folders; null when nothing can be saved this session. */
  edits: EditManager | null
  /** False when the OS keychain would keep the secret as plain text; then nothing is saved. */
  keychainUsable?: () => boolean
}

/**
 * One handler per declared `sync` call, each taking `unknown` arguments; `registerCapability`
 * holds it to `HandlersOf<typeof sync>`.
 */
export interface SyncHandlers {
  verifyAndSave(input: unknown): Promise<VerifyReply>
  syncNow(accountId: unknown): Promise<void>
  status(): Promise<AccountSyncStatus[]>
  setAccounts(refs: unknown): Promise<void>
  edit(accountId: unknown, changes: unknown, isTrial?: unknown): Promise<ManageReply>
  edits(accountId: unknown): Promise<ManagedEdit[]>
  undoEdit(accountId: unknown, id: unknown): Promise<TakeBackReply>
  retryEdit(accountId: unknown, id: unknown, answer?: unknown): Promise<ManageReply>
  discardEdit(accountId: unknown, id: unknown): Promise<TakeBackReply>
  online(): Promise<void>
}

const failed = (error: CodedError): VerifyReply => ({ ok: false, error })

/** A coded error with only its code (and the status for `http`). */
const plainError = (error: CodedError): CodedError =>
  error.code === 'http' ? { code: 'http', status: error.status } : { code: error.code }

const plainStatus = (s: AccountSyncStatus): AccountSyncStatus => ({
  accountId: s.accountId,
  phase: s.phase,
  lastSyncAt: s.lastSyncAt,
  error: s.error === null ? null : plainError(s.error),
  pending: s.pending,
  waitingEdits: s.waitingEdits,
  refusedEdits: s.refusedEdits,
  canManage: s.canManage
})

export function createSyncHandlers(deps: SyncHandlerDeps): SyncHandlers {
  const { service, secrets } = deps

  /** An account main knows. Whether it can be changed is for the manager. */
  function knownAccount(value: unknown): string {
    const account = deps.accounts().find((a) => a.id === value)
    if (!account) throw new Error('Invalid account')
    return account.id
  }

  /** Writes `account.<id>`. A refusal from the store means the keychain can't keep it. */
  async function store(ref: SyncAccountRef, secret: string): Promise<VerifyReply> {
    try {
      const saved = await secrets.set(`account.${ref.id}`, secret)
      if (!saved.ok) return failed({ code: 'keychain-unavailable' })
      // Bound only after the secret is kept, to the origin this very sign-in was for.
      const scope = accountSecretScope(ref)
      if (scope !== null) await deps.binding.bind(`account.${ref.id}`, scope)
      return { ok: true }
    } catch {
      // The log names no account and carries no error object, which could hold the value.
      console.warn('Couldn’t save a sync account’s sign-in details')
      return failed({ code: 'save-failed' })
    }
  }

  return {
    async verifyAndSave(raw) {
      const input = parseVerifyInput(raw)
      if (
        input === null ||
        !isAccountId(input.accountId) ||
        (input.username !== undefined && input.username.length > MAX_USERNAME)
      ) {
        return failed({ code: 'check-failed' })
      }
      const descriptor = serviceOf(input.service)
      const existing = deps.accounts().find((a) => a.id === input.accountId)
      // Signing in again keeps the account's service; another service is another account.
      if (existing && existing.service !== input.service) return failed({ code: 'check-failed' })

      const serverUrl =
        descriptor.server.kind === 'fixed'
          ? descriptor.server.origin
          : userServerUrlFor(input.service, input.serverUrl)
      if (serverUrl === null) return failed({ code: 'not-web-address' })
      // Checked first, so the service isn't asked about a secret that couldn't be kept.
      if (deps.keychainUsable && !deps.keychainUsable()) {
        return failed({ code: 'keychain-unavailable' })
      }

      const ref: SyncAccountRef = {
        id: input.accountId,
        service: input.service,
        serverUrl,
        username: (input.username ?? '').trim()
      }
      // A service whose adapter hasn't shipped can't be checked; its secret is only kept.
      if (descriptor.protocol === null) return store(ref, input.secret)
      let verified: VerifyReply
      try {
        verified = await service.verify(ref, input.secret)
      } catch {
        console.warn('Couldn’t check a sync account’s sign-in details')
        return failed({ code: 'check-failed' })
      }
      if (!verified.ok) return failed(plainError(verified.error))

      const saved = await store(ref, input.secret)
      if (saved.ok && existing) service.signedIn(input.accountId)
      return saved
    },

    async syncNow(accountId) {
      if (typeof accountId !== 'string' || accountId === '' || accountId.length > 200) {
        throw new Error('Invalid account')
      }
      await service.syncNow(accountId)
    },

    async status() {
      return service.status().map(plainStatus)
    },

    async setAccounts(refs) {
      // The rule lives in `accountsSlice.parse`: not a list is a broken call, not "no accounts",
      // and refusing it keeps every account syncing.
      deps.setAccounts(refs)
    },

    // `edit` and `retryEdit` save before they first wait: the window reads the library right after.
    async edit(accountId, raw, isTrial) {
      const id = knownAccount(accountId)
      const changes = parseChanges(id, raw)
      return (
        deps.edits?.edit(id, changes, isTrial === true) ?? { kind: 'failed', why: 'save-failed' }
      )
    },

    async edits(accountId) {
      return deps.edits?.list(knownAccount(accountId)) ?? []
    },

    async undoEdit(accountId, editId) {
      const id = knownAccount(accountId)
      return deps.edits?.undo(id, parseEditId(editId)) ?? { ok: false, why: 'save-failed' }
    },

    async retryEdit(accountId, editId, raw) {
      const id = knownAccount(accountId)
      const answer = parseAnswer(id, raw)
      return (
        deps.edits?.retry(id, parseEditId(editId), answer) ?? {
          kind: 'failed',
          why: 'save-failed'
        }
      )
    },

    async discardEdit(accountId, editId) {
      const id = knownAccount(accountId)
      return deps.edits?.discard(id, parseEditId(editId)) ?? { ok: false, why: 'save-failed' }
    },

    async online() {
      service.cameOnline()
    }
  }
}
