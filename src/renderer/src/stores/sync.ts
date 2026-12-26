import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { CodedError } from '@shared/errors'
import type {
  ManageAnswer,
  ManageChange,
  ManagedEdit,
  ManageReply,
  TakeBackReply
} from '@shared/sync/manage'
import type { AccountSyncStatus, SyncAccountRef, VerifyInput } from '@shared/sync/types'
import { bridge } from '@/lib/bridge/port'
import { inParts, joinReplies, type Started } from '@/lib/manage'
import { mirrorSetting, type MirroredSetting } from '@/lib/mirrorSetting'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'

/**
 * What each sync account is doing, and the way to ask for a sync. The main process owns the run;
 * this store tells it which accounts exist, shows its progress, and reloads an account's library
 * when a sync has brought it new data. The reader's changes to an account's feeds and folders go
 * through here too: main saves them, and this shows them at once and again when they are settled.
 */
export const useSyncStore = defineStore('sync', () => {
  const settings = useSettingsStore()
  const library = useLibraryStore()
  const statuses = ref<Record<string, AccountSyncStatus>>({})
  const edits = ref<Record<string, ManagedEdit[]>>({})
  /** The latest read of each account's changes, so an older answer never replaces a newer one. */
  const reads = new Map<string, number>()
  let stopListening: (() => void) | null = null
  let mirror: MirroredSetting | null = null

  const statusOf = (accountId: string): AccountSyncStatus | undefined => statuses.value[accountId]

  const noEdits: ManagedEdit[] = []
  /** The feed and folder changes of an account that wait, aren't confirmed or were refused. */
  const editsOf = (accountId: string): ManagedEdit[] => edits.value[accountId] ?? noEdits
  const hasEdits = (s: AccountSyncStatus | undefined): boolean =>
    s !== undefined && s.waitingEdits + s.refusedEdits > 0

  /** Plain data only: Pinia state is a Proxy, which Electron's IPC can't clone. */
  const refs = (): SyncAccountRef[] =>
    settings.state.accounts.map((a) => ({
      id: a.id,
      service: a.service,
      serverUrl: a.serverUrl,
      username: a.username
    }))

  /** Sends the list now and rejects if that fails (before `init`, it sends directly). */
  async function pushAccounts(): Promise<void> {
    if (mirror) await mirror.push()
    else await bridge().sync.setAccounts(refs())
  }

  function receive(next: AccountSyncStatus): void {
    const before = statuses.value[next.accountId]
    statuses.value = { ...statuses.value, [next.accountId]: { ...next } }
    if (next.phase === 'synced' && next.lastSyncAt !== (before?.lastSyncAt ?? null)) {
      void library.reloadAccount(next.accountId)
    }
    const waitingBefore = before?.waitingEdits ?? 0
    const refusedBefore = before?.refusedEdits ?? 0
    const isCountChanged =
      next.waitingEdits !== waitingBefore || next.refusedEdits !== refusedBefore
    const isMoving = next.phase !== before?.phase && hasEdits(next)
    if (isCountChanged || isMoving) void refreshEdits(next.accountId)
    // Settled one way or the other, so the library shows something else now. A change that was
    // just made is shown by `change`.
    if (next.waitingEdits < waitingBefore || next.refusedEdits < refusedBefore)
      void library.reloadAccount(next.accountId)
  }

  async function refreshEdits(accountId: string): Promise<void> {
    const read = (reads.get(accountId) ?? 0) + 1
    reads.set(accountId, read)
    try {
      const list = await bridge().sync.edits(accountId)
      if (reads.get(accountId) === read) edits.value = { ...edits.value, [accountId]: list }
    } catch (error) {
      console.error('Couldn’t read the feed and folder changes', error)
    }
  }

  async function showChanges(accountId: string): Promise<void> {
    await Promise.all([refreshEdits(accountId), library.reloadAccount(accountId)])
  }

  function notSaved(error: unknown): { kind: 'failed'; why: 'save-failed' } {
    console.error('Couldn’t change feeds or folders', error)
    return { kind: 'failed', why: 'save-failed' }
  }

  /**
   * Has main save a change and send it. What the reader changed before goes first: a star still
   * being saved has to be queued before the unsubscribe that would lose it.
   */
  async function change(accountId: string, send: () => Promise<ManageReply>): Promise<Started> {
    await library.flush()
    const reply = send().catch(notSaved)
    // Main saves before it answers the next call, and answers at once when it saved nothing. So
    // whichever comes first says whether the change was saved, long before the service answers.
    const listed = refreshEdits(accountId)
    const saved = listed.then(() => new Promise<null>((resolve) => setTimeout(resolve, 0, null)))
    const first = await Promise.race([reply, saved])
    if (first && first.kind !== 'made') return first
    await Promise.all([listed, library.reloadAccount(accountId)])
    return {
      kind: 'saved',
      reply: reply.then(async (result) => {
        await showChanges(accountId)
        return result
      })
    }
  }

  /** Changes an account's feeds and folders: all of it is saved, or none. */
  async function edit(accountId: string, changes: ManageChange[]): Promise<Started> {
    const api = bridge().sync
    // Main takes so many at once. The reader is asked about all of them before any is saved.
    const whole = inParts(accountId, changes, { isTrial: true })
    const canAsk = changes.some((c) => c.kind === 'edit-feed' && c.folder !== undefined)
    if (whole.length > 1 && canAsk) {
      const trials: ManageReply[] = []
      for (const part of whole) trials.push(await api.edit(accountId, part, true).catch(notSaved))
      const trial = joinReplies(
        trials,
        whole.map((part) => part.length)
      )
      if (trial.kind !== 'made') return trial
    }
    const parts = inParts(accountId, changes)
    return change(accountId, async () =>
      joinReplies(
        await Promise.all(parts.map((part) => api.edit(accountId, part))),
        parts.map((part) => part.length)
      )
    )
  }

  /** Sends a refused change again, with another answer where the same one can't work. */
  const retryEdit = (accountId: string, id: string, answer?: ManageAnswer): Promise<Started> =>
    change(accountId, () => bridge().sync.retryEdit(accountId, id, answer))

  async function takeBack(
    accountId: string,
    send: () => Promise<TakeBackReply>
  ): Promise<TakeBackReply> {
    let reply: TakeBackReply
    try {
      reply = await send()
    } catch (error) {
      console.error('Couldn’t take back a feed or folder change', error)
      reply = { ok: false, why: 'save-failed' }
    }
    await showChanges(accountId)
    return reply
  }

  /** Takes back a change that wasn't sent yet. */
  const undoEdit = (accountId: string, id: string): Promise<TakeBackReply> =>
    takeBack(accountId, () => bridge().sync.undoEdit(accountId, id))

  /** Forgets a refused change. */
  const discardEdit = (accountId: string, id: string): Promise<TakeBackReply> =>
    takeBack(accountId, () => bridge().sync.discardEdit(accountId, id))

  const cameOnline = (): void => {
    bridge()
      .sync.online()
      .catch((error: unknown) => console.error('Couldn’t say the computer is online', error))
  }

  function stopMirror(): void {
    mirror?.stop()
    mirror = null
  }

  /** Never throws: the app mounts after it, so a bridge failure is logged and the reader still opens. */
  async function init(): Promise<void> {
    stopListening?.()
    stopMirror()
    const api = bridge().sync
    stopListening = api.onStatus(receive)
    // Main has no event for it. Adding the same listener again changes nothing.
    window.addEventListener('online', cameOnline)
    try {
      const all = await api.status()
      // A broadcast that arrived meanwhile is newer than this answer, so it is kept.
      statuses.value = {
        ...Object.fromEntries(all.map((s) => [s.accountId, { ...s }])),
        ...statuses.value
      }
      for (const s of Object.values(statuses.value)) if (hasEdits(s)) void refreshEdits(s.accountId)
    } catch (error) {
      console.error('Couldn’t read the sync status', error)
    }
    // Another init may have finished while this one waited: keep only one helper.
    stopMirror()
    mirror = mirrorSetting({
      label: 'sync accounts',
      source: refs,
      send: (list) => bridge().sync.setAccounts(list)
    })
  }

  async function syncNow(accountId: string): Promise<void> {
    await bridge().sync.syncNow(accountId)
  }

  async function verifyAndSave(
    input: VerifyInput
  ): Promise<{ ok: true } | { ok: false; error: CodedError }> {
    return bridge().sync.verifyAndSave({ ...input })
  }

  return {
    statuses,
    statusOf,
    editsOf,
    refreshEdits,
    edit,
    retryEdit,
    undoEdit,
    discardEdit,
    init,
    pushAccounts,
    syncNow,
    verifyAndSave
  }
})
