// One sync of one account, as a template method (SPEC-service-sync, behaviours 5–9): the engine
// owns the fixed order (push → edit → structure → entries → state → save), the transactions, the
// cursor, token and validators, the outbox and cancellation; the provider only supplies the steps.
// Waiting feed and folder changes, and the list that confirms them, are in `sendEdits.ts`. It
// never names a provider and imports nothing from `protocols/` but types: the caller (the sync
// service) resolves the provider and builds the account's transport.
//
// Every write is one synchronous SQLite transaction, so a reader's change made between two awaits
// lands either wholly before or wholly after it. Flags from the service are written directly, never
// through the queuing `setRead`, and never over a field that has a queued local change.
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { isErrorCode, type CodedError } from '../../shared/errors'
import { feedKind } from '../../shared/media'
import { localFeedId, remoteIdOf } from '../../shared/sync/ids'
import {
  reconcileDelta,
  reconcileSnapshot,
  type LocalFlags,
  type StateFlags
} from '../../shared/sync/reconcile'
import type { ManageRules } from '../../shared/sync/services'
import { structureChange } from '../../shared/sync/structure'
import {
  FIRST_SYNC_DAYS,
  type RemoteEntry,
  type RemoteState,
  type StateChange
} from '../../shared/sync/types'
import type { ArticleMedia } from '../../shared/types'
import type { Db } from '../db/index'
import { applyServiceChange, chunks, loadMeta } from '../db/library'
import { articles, feeds, syncOutbox } from '../db/schema'
import { pendingChanges, pendingKeys, readSyncState, writeSyncState } from '../db/sync'
import { readQueue, readRefetch, writeRefetch } from '../db/syncEdits'
import { actOnSyncedArrival } from '../db/articles'
import { hideArrival, readRules } from '../db/ruleRows'
import { compileRules, type CompiledRules } from '../../shared/rules'
import { entryRow } from './articles'
import type { RemoteStructure, SyncContext, SyncHttp, SyncProvider } from './protocols/types'
import {
  forgetValidators,
  hasMoreToSend,
  isUnavailable,
  nameOfError,
  saveList,
  sendEdits,
  type EditSync
} from './sendEdits'
import { SyncHttpError } from './transport'

export interface SyncEngineDeps {
  db: Db
  /** The clock: the first-sync window, `added_at` of new feeds, and the last-sync time. */
  now?: () => Date
}

/**
 * How far a sync has got with the reader's feed and folder changes. One made while `sending` goes
 * out with this sync; one made later needs another. `listing` and `sending` may take turns, when
 * a list lets more changes go out. At `settled` a list was saved that decided about all it sent.
 */
export type EditStage = 'sending' | 'listing' | 'settled'

export interface SyncInput {
  accountId: string
  /** Resolved by the caller from the service's protocol. */
  provider: SyncProvider
  /** The account's restricted transport, bound to its origin, auth strategy and `signal`. */
  http: SyncHttp
  /** Aborting it stops the sync at the next request or step; what was saved stays saved. */
  signal: AbortSignal
  /**
   * Remote ids the engine must not ask for through `entriesByIds`: ones an earlier sync reported
   * as `unplaceable`. They are still reported as unplaceable while the service names them.
   */
  skipIds?: ReadonlySet<string>
  /** What the service lets Raven change. Null, or a provider without `edit`, is read-only. */
  rules?: ManageRules | null
  onStage?(stage: EditStage): void
}

/**
 * How one sync ended. `added` counts new articles and `changed` says whether the account's
 * library changed (feeds, folders, articles or flags), so the renderer knows to reload it; both
 * count what was saved before a failure or a cancellation too. `unplaceable` lists the remote ids
 * the state named but Raven couldn't place: asked for through `entriesByIds` (or skipped through
 * `skipIds`) and either not returned or in a feed the account doesn't have. The caller passes them
 * back as `skipIds`, so they aren't fetched on every sync. When `feedsAdded` is true it forgets the
 * ones it held first, as their feed may be there now.
 *
 * - `ok: true`: every step ran; `last_sync_at` is now, `last_error` and `retry_after` are cleared.
 * - `cancelled: true`: the signal was aborted. Nothing is recorded as an error and the last-sync
 *   time is unchanged; cursor and token are as last saved.
 * - otherwise a failure: `error` is stored in `last_error`, and for a rate limit or busy service
 *   `retryAfterMs` is stored as the instant `retry_after`.
 */
export type SyncOutcome = {
  added: number
  changed: boolean
  unplaceable: string[]
  feedsAdded: boolean
  /** The reader's rules marked or favourited new articles, which the service hasn't been told. */
  ruleChanges?: true
} & (
  | { ok: true }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; error: CodedError; retryAfterMs?: number }
)

export interface SyncEngine {
  sync(input: SyncInput): Promise<SyncOutcome>
}

/** How many of a feed's newest articles decide its kind (Local decides from one fetched feed). */
const KIND_SAMPLE = 50

/** A list may let more changes go out, and so on; past this many the rest wait for another sync. */
const MAX_EDIT_ROUNDS = 10

/** The steps, for the log line of an unexpected failure. */
type Step = 'start' | 'push' | 'edit' | 'structure' | 'entries' | 'state' | 'save'

/** Any database or open transaction. */
type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>

const isAbort = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError'

const abortError = (): DOMException => new DOMException('Aborted', 'AbortError')

function checkSignal(signal: AbortSignal): void {
  if (signal.aborted) throw abortError()
}

/** A thrown coded error (the port allows `verify` and friends to throw one directly). */
function codedOf(err: unknown): CodedError | null {
  if (err instanceof SyncHttpError) return err.error
  if (typeof err !== 'object' || err === null) return null
  const { code, status } = err as { code?: unknown; status?: unknown }
  if (!isErrorCode(code)) return null
  if (code === 'http') return typeof status === 'number' ? { code, status } : null
  return { code }
}

/** The account's feeds: what an entry needs to become an article. */
function accountFeeds(tx: Tx, accountId: string): Map<string, { siteUrl: string }> {
  return new Map(
    tx
      .select({ id: feeds.id, siteUrl: feeds.siteUrl })
      .from(feeds)
      .where(eq(feeds.accountId, accountId))
      .all()
      .map((f) => [f.id, { siteUrl: f.siteUrl }])
  )
}

/** The reader's rules for one sync, and the feeds whose new articles they may act on. */
interface ArrivalRules {
  compiled: CompiledRules
  /**
   * Hiding applies everywhere, because it can be undone. Marking read and favouriting skip a feed's
   * first import, or a first sync would send the service hundreds of changes. This is settled once,
   * when the sync starts, because a first import runs over many transactions; and an account whose
   * first sync never finished, or a feed still to be read whole, is still being imported.
   */
  actsOn: ReadonlySet<string>
}

function arrivalRules(db: Db, accountId: string, hasSynced: boolean): ArrivalRules {
  const compiled = compileRules(readRules(db))
  if (!hasSynced) return { compiled, actsOn: new Set() }
  const actsOn = new Set(
    db
      .selectDistinct({ id: articles.feedId })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(eq(feeds.accountId, accountId))
      .all()
      .map((r) => r.id)
  )
  for (const id of readRefetch(db, accountId)) actsOn.delete(localFeedId(accountId, id))
  return { compiled, actsOn }
}

/**
 * Inserts the entries the account doesn't hold yet; ones it holds are left exactly as they are,
 * and entries of a feed the account doesn't have are skipped. Returns how many were added, the
 * feeds they went to, and the remote ids of the skipped entries.
 */
function insertEntries(
  tx: Tx,
  accountId: string,
  entries: RemoteEntry[],
  flagsOf: (entry: RemoteEntry) => { read: boolean; favourite: boolean },
  stamp: string,
  rules: ArrivalRules
): { added: number; feedIds: Set<string>; unowned: string[]; ruleChanges: boolean } {
  const owned = accountFeeds(tx, accountId)
  const feedIds = new Set<string>()
  const unowned: string[] = []
  let added = 0
  let ruleChanges = false
  for (const entry of entries) {
    const feedId = localFeedId(accountId, entry.remoteFeedId)
    const feed = owned.get(feedId)
    if (!feed) {
      unowned.push(entry.remoteId)
      continue
    }
    const flags = flagsOf(entry)
    const row = entryRow(accountId, entry, feed, flags, stamp)
    const result = tx.insert(articles).values(row).onConflictDoNothing().run()
    if (result.changes > 0) {
      added++
      hideArrival(tx, result.lastInsertRowid, rules.compiled.hiddenBy(row))
      feedIds.add(feedId)
      if (
        rules.actsOn.has(feedId) &&
        actOnSyncedArrival(tx, row.id, flags, rules.compiled.arrival(row))
      )
        ruleChanges = true
    }
  }
  return { added, feedIds, unowned, ruleChanges }
}

/** Sets each feed's kind from the media of its newest articles, by Local's rule. */
function updateKinds(tx: Tx, feedIds: Iterable<string>): void {
  for (const feedId of feedIds) {
    const sample = tx
      .select({ media: articles.media })
      .from(articles)
      .where(eq(articles.feedId, feedId))
      .orderBy(desc(articles.publishedAt), desc(articles.id))
      .limit(KIND_SAMPLE)
      .all()
      .map((r) => ({ media: r.media ? (JSON.parse(r.media) as ArticleMedia) : undefined }))
    // A service doesn't say whether a feed is an iTunes podcast, so a tie goes to video, as it
    // does for a Local feed without iTunes tags.
    const kind = feedKind(sample, false)
    tx.update(feeds)
      .set({ kind })
      .where(and(eq(feeds.id, feedId), sql`${feeds.kind} <> ${kind}`))
      .run()
  }
}

/** The account's articles with the service's id for each, for reconciling. */
function localFlags(tx: Tx, accountId: string): LocalFlags[] {
  const out: LocalFlags[] = []
  for (const r of tx
    .select({ id: articles.id, read: articles.isRead, favourite: articles.isFavourite })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(eq(feeds.accountId, accountId))
    .all()) {
    const parsed = remoteIdOf(r.id)
    if (parsed && parsed.accountId === accountId && parsed.kind === 'a')
      out.push({ id: r.id, remoteId: parsed.remoteId, read: r.read, favourite: r.favourite })
  }
  return out
}

/**
 * Writes the service's flags, skipping any article whose field has a queued local change (the
 * reconcile already left those out; the guard keeps it true inside the transaction).
 */
function writeFlags(tx: Tx, accountId: string, flags: StateFlags): number {
  let changed = 0
  const write = (ids: string[], field: 'read' | 'favourite', value: boolean): void => {
    const column = field === 'read' ? articles.isRead : articles.isFavourite
    const notQueued = sql`not exists (select 1 from ${syncOutbox} where ${syncOutbox.accountId} = ${accountId} and ${syncOutbox.articleId} = ${articles.id} and ${syncOutbox.field} = ${field})`
    for (const part of chunks(ids)) {
      changed += tx
        .update(articles)
        .set(field === 'read' ? { isRead: value } : { isFavourite: value })
        .where(and(inArray(articles.id, part), sql`${column} <> ${value ? 1 : 0}`, notQueued))
        .run().changes
    }
  }
  write(flags.read, 'read', true)
  write(flags.unread, 'read', false)
  write(flags.favourite, 'favourite', true)
  write(flags.unfavourite, 'favourite', false)
  return changed
}

/**
 * Settles the outbox after a push, in one transaction. The service now holds the sent value of
 * every accepted change, so a queued row must exist exactly when the article's current value
 * differs from it: a row the reader changed or cancelled while the request was out is kept, or
 * re-queued with the current value, never dropped wrongly. A gone change is dropped, and so is a
 * row whose article no longer exists.
 */
function settlePush(
  db: Db,
  accountId: string,
  sent: Array<{ articleId: string; field: 'read' | 'favourite'; value: boolean; remoteId: string }>,
  result: { accepted: string[]; gone: string[] },
  queuedAt: string
): void {
  const accepted = new Set(result.accepted)
  const gone = new Set(result.gone)
  db.transaction((tx) => {
    for (const change of sent) {
      const key = and(
        eq(syncOutbox.accountId, accountId),
        eq(syncOutbox.articleId, change.articleId),
        eq(syncOutbox.field, change.field)
      )
      if (gone.has(change.remoteId)) {
        tx.delete(syncOutbox).where(key).run()
        continue
      }
      if (!accepted.has(change.remoteId)) continue
      const article = tx
        .select({ read: articles.isRead, favourite: articles.isFavourite })
        .from(articles)
        .where(eq(articles.id, change.articleId))
        .get()
      const current = article ? article[change.field] : change.value
      if (current === change.value) {
        tx.delete(syncOutbox).where(key).run()
      } else {
        tx.insert(syncOutbox)
          .values({
            accountId,
            articleId: change.articleId,
            field: change.field,
            value: current,
            queuedAt
          })
          .onConflictDoUpdate({
            target: [syncOutbox.accountId, syncOutbox.articleId, syncOutbox.field],
            set: { value: current }
          })
          .run()
      }
    }
  })
}

/** Removes queued rows that can't be pushed (not an article id of this account). */
function dropUnpushable(db: Db, accountId: string, articleIds: string[]): void {
  if (articleIds.length === 0) return
  db.transaction((tx) => {
    for (const part of chunks(articleIds))
      tx.delete(syncOutbox)
        .where(and(eq(syncOutbox.accountId, accountId), inArray(syncOutbox.articleId, part)))
        .run()
  })
}

/**
 * The entries a delta answer carries that may come in: per entry the last value of each field
 * (falling back to the entry's inline state), kept only when it leaves the entry unread or starred.
 */
function deltaEntries(
  state: Extract<RemoteState, { kind: 'delta' }>
): Array<{ entry: RemoteEntry; read: boolean; starred: boolean }> {
  const latest = new Map<string, { entry?: RemoteEntry; read?: boolean; starred?: boolean }>()
  for (const change of state.changes) {
    const row = latest.get(change.remoteId) ?? {}
    if (change.entry && change.entry.remoteId === change.remoteId) row.entry = change.entry
    if (change.read !== undefined) row.read = change.read
    if (change.starred !== undefined) row.starred = change.starred
    latest.set(change.remoteId, row)
  }
  const out: Array<{ entry: RemoteEntry; read: boolean; starred: boolean }> = []
  for (const row of latest.values()) {
    if (!row.entry) continue
    const read = row.read ?? row.entry.state?.read ?? false
    const starred = row.starred ?? row.entry.state?.starred ?? false
    if (!read || starred) out.push({ entry: row.entry, read, starred })
  }
  return out
}

const hasList = (db: Db, accountId: string): boolean => readQueue(db, accountId).list !== null

/**
 * Saves the account's feeds and folders with the validators, in one transaction. When a feed has
 * gone, an unfinished listing of entries starts again in that same transaction: where it is
 * remembered by page number, what was on the next page is now on one already read (rule 36).
 */
function saveStructure(
  db: Db,
  accountId: string,
  provider: SyncProvider,
  edits: EditSync | null,
  structure: RemoteStructure | 'not-modified',
  ctx: SyncContext,
  stamp: string
): { changed: boolean; feedsAdded: boolean } {
  return db.transaction((tx) => {
    const before = accountFeeds(tx, accountId)
    let changed = false
    if (structure !== 'not-modified') {
      if (edits) saveList(edits, structure)
      else {
        const change = structureChange(accountId, loadMeta(db), structure.feeds, stamp)
        changed = Object.values(change).some((part: unknown[]) => part.length > 0)
        if (changed) applyServiceChange(db, change)
      }
    }
    const after = accountFeeds(tx, accountId)
    const cursor = readSyncState(tx, accountId)?.cursor
    if (cursor && provider.restartCursor && [...before.keys()].some((id) => !after.has(id)))
      writeSyncState(tx, accountId, { cursor: provider.restartCursor(cursor) })
    writeSyncState(db, accountId, { validators: ctx.validators })
    return { changed, feedsAdded: [...after.keys()].some((id) => !before.has(id)) }
  })
}

export function createSyncEngine({ db, now = () => new Date() }: SyncEngineDeps): SyncEngine {
  return {
    async sync({ accountId, provider, http, signal, skipIds, rules = null, onStage }) {
      let added = 0
      let changed = false
      let feedsAdded = false
      let ruleChanges = false
      const unplaceable = new Set<string>()
      const soFar = (): Omit<Extract<SyncOutcome, { ok: true }>, 'ok'> => ({
        added,
        changed,
        unplaceable: [...unplaceable],
        feedsAdded,
        ...(ruleChanges && { ruleChanges })
      })
      let step: Step = 'start'
      try {
        checkSignal(signal)
        const saved = readSyncState(db, accountId)
        const started = now()
        const stamp = started.toISOString()
        const ctx: SyncContext = { http, signal, validators: { ...(saved?.validators ?? {}) } }
        const { capabilities } = provider
        const articleRules = arrivalRules(db, accountId, saved?.lastSyncAt != null)

        // 1. Push: every queued change, oldest first, in batches the service accepts. Rows
        // queued while this runs are picked up by a later batch; a row already sent this time
        // isn't sent again, even if settling kept it. An unsubscribe has it run once more, and
        // then only a row whose value has changed since is.
        const handled = new Map<string, boolean>()
        const keyOf = (r: { articleId: string; field: string }): string =>
          `${r.articleId}|${r.field}`
        const batchSize = Math.max(1, capabilities.maxPushBatch)
        const push = async (): Promise<boolean> => {
          let hasSent = false
          const inThisRun = new Set<string>()
          for (;;) {
            checkSignal(signal)
            const rows = pendingChanges(db, accountId, handled.size + batchSize)
              .filter((r) => !inThisRun.has(keyOf(r)) && handled.get(keyOf(r)) !== r.value)
              .slice(0, batchSize)
            if (rows.length === 0) return hasSent
            const sent: Parameters<typeof settlePush>[2] = []
            const unpushable: string[] = []
            for (const r of rows) {
              inThisRun.add(keyOf(r))
              handled.set(keyOf(r), r.value)
              const parsed = remoteIdOf(r.articleId)
              if (!parsed || parsed.accountId !== accountId || parsed.kind !== 'a') {
                unpushable.push(r.articleId)
                continue
              }
              sent.push({
                articleId: r.articleId,
                field: r.field,
                value: r.value,
                remoteId: parsed.remoteId
              })
            }
            dropUnpushable(db, accountId, unpushable)
            if (sent.length === 0) continue
            const changes: StateChange[] = sent.map((s) => ({
              remoteId: s.remoteId,
              field: s.field === 'read' ? 'read' : 'starred',
              value: s.value
            }))
            const result = await provider.push(ctx, changes)
            hasSent = true
            settlePush(db, accountId, sent, result, now().toISOString())
          }
        }
        step = 'push'
        await push()

        // 2. Edit and structure: the reader's waiting feed and folder changes, then the account's
        // feeds and folders, which decide what became of them. The list is saved with the
        // validators in one transaction (so a failed save is fetched again next time). It can let
        // changes go that had to wait for it, so the two take turns until none is left.
        const edits: EditSync | null =
          rules && provider.edit
            ? {
                db,
                accountId,
                rules,
                provider,
                ctx,
                stamp,
                lost: new Set(),
                checkFailed: false,
                push,
                onChange: () => (changed = true)
              }
            : null
        for (let round = 1; ; round++) {
          let allSent = false
          if (edits) {
            step = 'edit'
            onStage?.('sending')
            allSent = await sendEdits(edits)
          }
          step = 'structure'
          onStage?.('listing')
          checkSignal(signal)
          if (edits && !hasList(db, accountId)) forgetValidators(edits)
          const structure = await provider.structure(ctx)
          checkSignal(signal)
          const saving = saveStructure(db, accountId, provider, edits, structure, ctx, stamp)
          if (saving.changed) changed = true
          if (saving.feedsAdded) feedsAdded = true
          if (!edits || !allSent || round === MAX_EDIT_ROUNDS || !hasMoreToSend(edits)) break
        }
        onStage?.('settled')

        // 3. New entries, page by page: each page's articles and its cursor in one transaction.
        // The cursor is read now, because a feed that has gone may have started it again.
        step = 'entries'
        const from = new Date(started.getTime() - FIRST_SYNC_DAYS * 86_400_000)
        /** Inserts entries with the state they carry, and saves what goes with them. */
        const savePage = (entries: RemoteEntry[], alsoSave: (tx: Tx) => void): void => {
          const page = db.transaction((tx) => {
            const result = insertEntries(
              tx,
              accountId,
              entries,
              (e) => ({ read: e.state?.read ?? false, favourite: e.state?.starred ?? false }),
              stamp,
              articleRules
            )
            updateKinds(tx, result.feedIds)
            alsoSave(tx)
            return result
          })
          const pageAdded = page.added
          if (page.ruleChanges) ruleChanges = true
          added += pageAdded
          if (pageAdded > 0) changed = true
        }
        const cursor = readSyncState(db, accountId)?.cursor ?? null
        for await (const page of provider.entries(ctx, cursor, from)) {
          checkSignal(signal)
          savePage(page.entries, (tx) => writeSyncState(tx, accountId, { cursor: page.cursor }))
        }
        if (provider.feedEntries) {
          for (const remoteFeedId of readRefetch(db, accountId)) {
            const isFollowed = accountFeeds(db, accountId).has(localFeedId(accountId, remoteFeedId))
            try {
              const pages = isFollowed ? provider.feedEntries(ctx, remoteFeedId, from) : []
              for await (const page of pages) {
                checkSignal(signal)
                savePage(page, () => {})
              }
            } catch (err) {
              if (signal.aborted || isUnavailable(err)) throw err
              // One feed's trouble mustn't keep the rest from syncing; it is read next time.
              console.warn('[sync] couldn’t read a new feed’s articles', {
                error: nameOfError(err)
              })
              continue
            }
            checkSignal(signal)
            const left = readRefetch(db, accountId).filter((id) => id !== remoteFeedId)
            writeRefetch(db, accountId, left)
          }
        }

        // 4. State: fetch what the snapshot names but Raven lacks, then set the flags. A field
        // with a queued change keeps its local value.
        step = 'state'
        checkSignal(signal)
        const state: RemoteState = await provider.state(ctx, saved?.stateToken ?? null)
        checkSignal(signal)
        if (state.kind === 'snapshot' && capabilities.maxFetchByIds > 0) {
          const { missing } = reconcileSnapshot(
            localFlags(db, accountId),
            state,
            pendingKeys(db, accountId)
          )
          // Ids an earlier sync couldn't place aren't asked for again, but stay unplaceable.
          const wanted: string[] = []
          for (const id of missing) {
            if (!feedsAdded && skipIds?.has(id)) unplaceable.add(id)
            else wanted.push(id)
          }
          for (const batch of chunks(wanted, capabilities.maxFetchByIds)) {
            const entries = await provider.entriesByIds(ctx, batch)
            checkSignal(signal)
            const returned = new Set(entries.map((e) => e.remoteId))
            for (const id of batch) if (!returned.has(id)) unplaceable.add(id)
            const inserted = db.transaction((tx) => {
              const result = insertEntries(
                tx,
                accountId,
                entries,
                (e) => ({
                  read: !state.unread.has(e.remoteId),
                  favourite: state.starred.has(e.remoteId)
                }),
                stamp,
                articleRules
              )
              updateKinds(tx, result.feedIds)
              for (const id of result.unowned) unplaceable.add(id)
              return result
            })
            const batchAdded = inserted.added
            if (inserted.ruleChanges) ruleChanges = true
            added += batchAdded
            if (batchAdded > 0) changed = true
          }
        }
        // A delta change may carry its entry: one Raven lacks comes in when the change leaves it
        // unread or starred (an old entry starred on the service after the first sync).
        if (state.kind === 'delta') {
          const carried = deltaEntries(state)
          if (carried.length > 0) {
            const flagsById = new Map(carried.map((c) => [c.entry.remoteId, c]))
            const inserted = db.transaction((tx) => {
              const result = insertEntries(
                tx,
                accountId,
                carried.map((c) => c.entry),
                (e) => {
                  const flags = flagsById.get(e.remoteId)
                  return { read: flags?.read ?? false, favourite: flags?.starred ?? false }
                },
                stamp,
                articleRules
              )
              updateKinds(tx, result.feedIds)
              return result
            })
            const deltaAdded = inserted.added
            if (inserted.ruleChanges) ruleChanges = true
            added += deltaAdded
            if (deltaAdded > 0) changed = true
          }
        }
        const flagsWritten = db.transaction((tx) => {
          const local = localFlags(tx, accountId)
          const pending = pendingKeys(tx, accountId)
          const flags =
            state.kind === 'snapshot'
              ? reconcileSnapshot(local, state, pending)
              : reconcileDelta(local, state, pending)
          const written = writeFlags(tx, accountId, flags)
          if (state.kind === 'delta') writeSyncState(tx, accountId, { stateToken: state.token })
          return written
        })
        if (flagsWritten > 0) changed = true

        // 5. Save.
        step = 'save'
        writeSyncState(db, accountId, {
          validators: ctx.validators,
          lastSyncAt: now().toISOString(),
          lastError: null,
          retryAfter: null
        })
        return { ok: true, ...soFar() }
      } catch (err) {
        if (signal.aborted || isAbort(err)) return { ok: false, cancelled: true, ...soFar() }
        let error = codedOf(err)
        if (!error) {
          // Only the step and the error's name: a message could carry text from a response.
          console.warn('[sync] sync failed', {
            step,
            error: err instanceof Error ? err.name : typeof err
          })
          error = { code: 'check-failed' }
        }
        const retryAfterMs = err instanceof SyncHttpError ? err.retryAfterMs : undefined
        try {
          writeSyncState(db, accountId, {
            lastError: error,
            retryAfter:
              retryAfterMs === undefined
                ? null
                : new Date(now().getTime() + retryAfterMs).toISOString()
          })
        } catch {
          console.warn('[sync] could not record the failure', { step })
        }
        return {
          ok: false,
          cancelled: false,
          error,
          ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
          ...soFar()
        }
      }
    }
  }
}
