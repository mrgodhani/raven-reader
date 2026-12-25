// The reader's changes to a sync account's feeds and folders, between the bridge and the queue
// (SPEC-sync-manage-feeds). The window speaks in Raven's ids; this finds the feeds and folders they
// stand for, asks about folders a move would silently leave (rule 25), saves the changes, has them
// sent, and says what became of each. The rules are in src/shared/sync/edits/.
//
// A change is saved before `edit` or `retry` first waits, so what the window asks for next (the
// library, the list of changes) already has it. The queue is read afresh for every operation,
// because a sync changes it too.
import {
  isNewFolder,
  remoteFolderOf,
  type Edit,
  type FeedEdit,
  type FolderEdit,
  type FolderRef
} from '../../shared/sync/edits/types'
import { feedFinder, viewOf, type QueueView, type ViewFeed } from '../../shared/sync/edits/view'
import {
  applyWish,
  canUndo,
  discardWish,
  retryWish,
  undoAffects,
  undoWish,
  unshownFolders,
  type FeedTarget,
  type QueueState,
  type ReaderChange,
  type WishProblem,
  type WishResult
} from '../../shared/sync/edits/wishes'
import { localFeedId, localFolderId } from '../../shared/sync/ids'
import type {
  FolderChoice,
  ManageAnswer,
  ManageChange,
  ManagedEdit,
  ManagedFeed,
  ManagedFolder,
  ManageReply,
  ManageResult,
  NamedFolder,
  TakeBackReply
} from '../../shared/sync/manage'
import type { ManageRules } from '../../shared/sync/services'
import { firstFolderName } from '../../shared/sync/structure'
import type { Db } from '../db/index'
import { readQueue, saveQueue } from '../db/syncEdits'
import type { SyncService } from './service'

export interface EditManagerDeps {
  db: Db
  service: Pick<SyncService, 'onEdited' | 'status'>
  /** What the account allows, or null when Raven doesn't know it or can't manage it. */
  rulesFor(accountId: string): ManageRules | null
  /** A new id for a change, never used before. */
  newId(): string
}

export interface EditManager {
  edit(accountId: string, changes: readonly ManageChange[]): Promise<ManageReply>
  retry(accountId: string, id: string, answer: ManageAnswer): Promise<ManageReply>
  undo(accountId: string, id: string): TakeBackReply
  discard(accountId: string, id: string): TakeBackReply
  list(accountId: string): ManagedEdit[]
}

/** Ends the planning of a call: nothing of it is saved. */
class Problem extends Error {
  constructor(readonly why: WishProblem) {
    super(why)
  }
}

/** What to look for once the changes were sent: a change by its id, or an answer known already. */
type Outcome = { id: string; follows?: string } | ManageResult

type Question = Extract<ManageReply, { kind: 'ask-folders' }>['feeds'][number]

const editOfFeed = (edits: readonly Edit[], { url, remoteId }: FeedTarget): Edit | undefined => {
  const feeds = edits.filter((e): e is FeedEdit => e.subject === 'feed')
  const byId = remoteId === undefined ? undefined : feeds.find((e) => e.remoteId === remoteId)
  return byId ?? feeds.find((e) => e.url === url && (!e.remoteId || !remoteId))
}

/** One call's changes, made one after the other on a copy of the queue. */
class Plan {
  private state: QueueState
  readonly questions: Question[] = []
  /** The folders this call makes, by the name it gave them. */
  private readonly made = new Map<string, FolderRef>()

  constructor(
    state: QueueState,
    private readonly accountId: string,
    private readonly newId: () => string
  ) {
    if (!state.list) throw new Problem('no-list')
    this.state = state
  }

  get edits(): readonly Edit[] {
    return this.state.edits
  }

  private get view(): QueueView {
    // Only a missing list has no view.
    return viewOf(this.state.rules, this.state.list, this.state.edits) as QueueView
  }

  private take(result: WishResult): FolderRef | undefined {
    if (!result.ok) throw new Problem(result.why)
    this.state = { ...this.state, edits: result.edits }
    return result.folder
  }

  private wish(change: ReaderChange): FolderRef | undefined {
    return this.take(applyWish(this.state, change, this.newId()))
  }

  private folder(id: string): FolderRef {
    const found = this.view.folders.find((f) => localFolderId(this.accountId, f.name) === id)
    if (!found) throw new Problem('not-found')
    return found.ref
  }

  private chosen(choice: FolderChoice): FolderRef | null {
    if (choice === null) return null
    if ('id' in choice) return this.folder(choice.id)
    const before = this.made.get(choice.name)
    // An earlier change of this call may not have needed it after all, and then it is gone again.
    if (before && this.edits.some((e) => e.subject === 'folder' && e.ref === before)) return before
    const ref = this.wish({ kind: 'new-folder', name: choice.name }) as FolderRef
    this.made.set(choice.name, ref)
    return ref
  }

  private shownFeed(feedId: string): (ViewFeed & { remoteId: string }) | undefined {
    return this.view.feeds.find(
      (f): f is ViewFeed & { remoteId: string } =>
        f.state !== 'hidden' &&
        f.remoteId !== undefined &&
        localFeedId(this.accountId, f.remoteId) === feedId
    )
  }

  private unsubscribeOf(feedId: string): Edit | undefined {
    return this.edits.find(
      (e) =>
        e.subject === 'feed' &&
        e.wish.kind === 'gone' &&
        e.remoteId !== undefined &&
        localFeedId(this.accountId, e.remoteId) === feedId
    )
  }

  /** The folder Raven shows a feed in, so moving it out of that one needs no question. */
  private shownFolder({ folders: its }: ViewFeed): FolderRef | null {
    const folders = this.view.folders.filter((f) => its.includes(f.ref))
    const name = firstFolderName(folders.map((f) => f.name))
    return folders.find((f) => f.name === name)?.ref ?? null
  }

  /**
   * Whether the reader knows of every folder a move takes the feed out of: those in `known`, and
   * those agreed to by name. Otherwise it notes the question.
   */
  private mayLeave(
    feed: FeedTarget & { remoteId: string },
    target: FolderRef | null,
    known: readonly (FolderRef | null)[],
    agreed: readonly string[] = []
  ): boolean {
    const all = unshownFolders(this.state, feed, target, null)
    const unseen = all.filter((f) => !known.includes(f.ref))
    if (unseen.every((f) => agreed.includes(f.name))) return true
    this.questions.push({
      feedId: localFeedId(this.accountId, feed.remoteId),
      folders: unseen.map((f) => f.name)
    })
    return false
  }

  private outcomeOf(edit: Edit | undefined, follows?: string): Outcome {
    // Nothing had to change: it was so already, or an undo of something waiting did it.
    if (!edit) return follows === undefined ? { state: 'done' } : { id: '', follows }
    return { id: edit.id, ...(follows !== undefined && { follows }) }
  }

  private outcomeOfFolder(ref: FolderRef): Outcome {
    return this.outcomeOf(this.edits.find((e) => e.subject === 'folder' && e.ref === ref))
  }

  apply(change: ManageChange): Outcome {
    switch (change.kind) {
      case 'follow': {
        const { url, title } = change
        const folder = change.folder === undefined ? undefined : this.chosen(change.folder)
        this.wish({
          kind: 'follow',
          url,
          ...(title !== undefined && { title }),
          ...(folder !== undefined && { folder })
        })
        return this.outcomeOf(editOfFeed(this.edits, { url }), url)
      }
      case 'unsubscribe': {
        const feed = this.shownFeed(change.feedId)
        // Not shown: it has gone, or an earlier unsubscribe still waits.
        if (!feed) return this.outcomeOf(this.unsubscribeOf(change.feedId))
        const target = { url: feed.url, remoteId: feed.remoteId }
        this.wish({ kind: 'unsubscribe', ...target })
        return this.outcomeOf(editOfFeed(this.edits, target))
      }
      case 'edit-feed': {
        const feed = this.shownFeed(change.feedId)
        if (!feed) return { state: 'gone' }
        const target = { url: feed.url, remoteId: feed.remoteId }
        const folder = change.folder === undefined ? undefined : this.chosen(change.folder)
        const known = [this.shownFolder(feed)]
        if (folder !== undefined && !this.mayLeave(target, folder, known, change.leaves))
          return { state: 'gone' } // the question is the answer to the whole call
        this.wish({
          kind: 'edit-feed',
          ...target,
          ...(change.title !== undefined && { title: change.title }),
          ...(folder !== undefined && { folder })
        })
        return this.outcomeOf(editOfFeed(this.edits, target))
      }
      case 'new-folder':
        // Elsewhere a folder would wait for a feed that isn't coming.
        if (!this.state.rules.emptyFolders) throw new Problem('not-found')
        return this.outcomeOfFolder(
          this.wish({ kind: 'new-folder', name: change.name }) as FolderRef
        )
      case 'rename-folder': {
        const ref = this.folder(change.folderId)
        this.wish({ kind: 'rename-folder', ref, name: change.name })
        return this.outcomeOfFolder(ref)
      }
      case 'delete-folder': {
        const ref = this.folder(change.folderId)
        const to = change.to ? this.chosen(change.to) : null
        this.wish({ kind: 'delete-folder', ref, ...(to !== null && { to }) })
        return this.outcomeOfFolder(ref)
      }
    }
  }

  retry(id: string, answer: ManageAnswer): Outcome {
    const edit = this.edits.find((e) => e.id === id)
    if (!edit) throw new Problem('not-found')
    let folder = answer.folder === undefined ? undefined : this.chosen(answer.folder)
    if (edit.subject === 'feed' && edit.refused && edit.wish.kind !== 'gone' && this.state.list) {
      const isAboutFolders = edit.refused === 'sync-folders-changed' || answer.leaves !== undefined
      if (folder === undefined && isAboutFolders) folder = edit.wish.folder
      const listed = feedFinder(this.state.list)(edit)
      const target = folder === undefined ? edit.wish.folder : folder
      if (listed && target !== undefined) {
        const feed = { url: listed.url, remoteId: listed.remoteId }
        if (!this.mayLeave(feed, target, edit.leaves, answer.leaves)) return { state: 'gone' }
      }
    }
    const to = answer.to ? this.chosen(answer.to) : null
    this.take(
      retryWish(this.state, id, {
        ...(answer.name !== undefined && { name: answer.name }),
        ...(folder !== undefined && { folder }),
        ...(to !== null && { to })
      })
    )
    const follows = edit.subject === 'feed' && edit.wish.kind === 'follow' ? edit.url : undefined
    return this.outcomeOf(
      this.edits.find((e) => e.id === id),
      follows
    )
  }
}

export function createEditManager(deps: EditManagerDeps): EditManager {
  const { db, service, rulesFor } = deps
  /** Changes the reader took back, for the calls that still wait to hear of them. */
  const takenBack = new Set<string>()

  function stateOf(accountId: string, rules: ManageRules): QueueState {
    return { rules, ...readQueue(db, accountId) }
  }

  function save(accountId: string, state: QueueState, edits: readonly Edit[]): void {
    saveQueue(db, accountId, state.rules, { edits })
    const left = new Set(edits.map((e) => e.id))
    for (const { id } of state.edits) if (!left.has(id)) takenBack.add(id)
  }

  /** Never the error itself: a database error can hold what was to be saved. */
  function saveFailed(error: unknown): 'save-failed' {
    console.warn('[sync] couldn’t save a feed or folder change', {
      error: error instanceof Error ? error.name : typeof error
    })
    return 'save-failed'
  }

  function resultOf(
    accountId: string,
    edits: ReadonlyMap<string, Edit>,
    outcome: Outcome,
    followed: ReadonlyMap<string, string>,
    feedAt: (url: string) => string | undefined
  ): ManageResult {
    if ('state' in outcome) return outcome
    const { id, follows } = outcome
    const edit = edits.get(id)
    if (edit?.refused) return { state: 'refused', id, code: edit.refused }
    if (edit) return { state: edit.due ? 'waiting' : 'not-confirmed', id }
    if (takenBack.has(id)) return { state: 'undone' }
    // Its changes went with the account, so nothing says whether this one was made.
    if (!rulesFor(accountId)) return { state: 'not-confirmed', id }
    if (follows === undefined) return { state: 'done' }
    const remoteId = followed.get(follows) ?? feedAt(follows)
    return {
      state: 'done',
      ...(remoteId !== undefined && { feedId: localFeedId(accountId, remoteId) })
    }
  }

  /** Plans a call, saves it, has it sent, and says what became of it. */
  async function make(accountId: string, work: (plan: Plan) => Outcome[]): Promise<ManageReply> {
    const rules = rulesFor(accountId)
    if (!rules) return { kind: 'failed', why: 'not-found' }
    let outcomes: Outcome[]
    try {
      const state = stateOf(accountId, rules)
      const plan = new Plan(state, accountId, deps.newId)
      outcomes = work(plan)
      if (plan.questions.length > 0) return { kind: 'ask-folders', feeds: plan.questions }
      save(accountId, state, plan.edits)
    } catch (error) {
      if (error instanceof Problem) return { kind: 'failed', why: error.why }
      return { kind: 'failed', why: saveFailed(error) }
    }

    const followed = await service.onEdited(accountId)
    const { list, edits } = readQueue(db, accountId)
    const byId = new Map(edits.map((e) => [e.id, e]))
    const listed = new Set(list?.feeds.map((f) => f.remoteId))
    const inList = new Map([...followed].filter(([, remoteId]) => listed.has(remoteId)))
    const feedAt = (url: string): string | undefined =>
      list?.feeds.find((f) => f.url === url)?.remoteId
    return {
      kind: 'made',
      results: outcomes.map((o) => resultOf(accountId, byId, o, inList, feedAt))
    }
  }

  function takeBack(
    accountId: string,
    id: string,
    rule: (state: QueueState, id: string) => WishResult
  ): TakeBackReply {
    const rules = rulesFor(accountId)
    if (!rules) return { ok: false, why: 'not-found' }
    try {
      const state = stateOf(accountId, rules)
      const result = rule(state, id)
      if (!result.ok) return result
      save(accountId, state, result.edits)
    } catch (error) {
      return { ok: false, why: saveFailed(error) }
    }
    // For the counts, and for what is left to send.
    void service.onEdited(accountId)
    return { ok: true }
  }

  return {
    edit: (accountId, changes) => make(accountId, (plan) => changes.map((c) => plan.apply(c))),
    retry: (accountId, id, answer) => make(accountId, (plan) => [plan.retry(id, answer)]),
    undo: (accountId, id) => takeBack(accountId, id, undoWish),
    discard: (accountId, id) => takeBack(accountId, id, discardWish),

    list(accountId) {
      const rules = rulesFor(accountId)
      if (!rules) return []
      const isSyncing = service
        .status()
        .some((s) => s.accountId === accountId && s.phase === 'syncing')
      return describe(accountId, stateOf(accountId, rules), isSyncing)
    }
  }
}

/** The queue as the window lists it. */
function describe(accountId: string, state: QueueState, isSyncing: boolean): ManagedEdit[] {
  const { rules, list, edits } = state
  const view = viewOf(rules, list, edits)
  if (!list || !view) return []
  const shown = new Map(view.folders.map((f) => [f.ref, f.name]))
  const listedName = new Map(list.folders.map((f) => [f.ref, f.name]))
  const wishedName = new Map(
    edits.flatMap((e) =>
      e.subject === 'folder' && e.wish.kind === 'name' ? [[e.ref, e.wish.name] as const] : []
    )
  )
  const findListed = feedFinder(list)

  const named = (ref: FolderRef, name?: string): NamedFolder => {
    const visible = shown.get(ref)
    if (visible !== undefined) return { id: localFolderId(accountId, visible), name: visible }
    return {
      name: listedName.get(ref) ?? wishedName.get(ref) ?? name ?? remoteFolderOf(ref) ?? ''
    }
  }

  const stateOf = ({ refused, sent, due }: Edit): ManagedEdit['state'] => {
    if (refused) return 'refused'
    if (sent?.status === 'sending' && isSyncing) return 'sending'
    return due ? 'waiting' : 'not-confirmed'
  }

  const feedPart = (edit: FeedEdit): ManagedFeed => {
    const { wish, url } = edit
    const feed = findListed(edit)
    const place = wish.kind === 'gone' ? undefined : wish
    const isNew = wish.kind === 'follow'
    const folder = place?.folder
    return {
      subject: 'feed',
      change: wish.kind === 'gone' ? 'unsubscribe' : wish.kind,
      ...(feed && { feedId: localFeedId(accountId, feed.remoteId) }),
      url: feed?.url ?? url,
      title: feed?.title ?? place?.title ?? url,
      ...(!isNew && place?.title !== undefined && { newTitle: place.title }),
      ...(folder !== undefined && {
        folder: folder === null ? null : named(folder, place?.folderName)
      })
    }
  }

  const folderPart = ({ ref, wish }: FolderEdit): ManagedFolder => {
    const { id, name } = named(ref)
    const isNew = isNewFolder(ref)
    return {
      subject: 'folder',
      change: wish.kind === 'gone' ? 'delete' : isNew ? 'create' : 'rename',
      ...(id !== undefined && { folderId: id }),
      name: listedName.get(ref) ?? name,
      ...(wish.kind === 'name' && !isNew && { newName: wish.name }),
      ...(wish.kind === 'gone' && wish.to !== undefined && { to: named(wish.to) })
    }
  }

  return edits.map((edit) => ({
    id: edit.id,
    state: stateOf(edit),
    ...(edit.refused && { code: edit.refused }),
    canUndo: canUndo(edit),
    undoAffects: undoAffects(state, edit.id),
    ...(edit.subject === 'feed' ? feedPart(edit) : folderPart(edit))
  }))
}
