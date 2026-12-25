// @vitest-environment node
// The sync engine against the fake provider and a real SQLite database (SPEC-service-sync,
// behaviours 5–9; E2: both state modes). Runs under `npm run test:db`.
import { asc, eq, inArray } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { foldName } from '../../shared/i18n/format'
import { localArticleId, localFeedId, localFolderId } from '../../shared/sync/ids'
import { FIRST_SYNC_DAYS, type RemoteEntry } from '../../shared/sync/types'
import type { Db } from '../db/index'
import { articles, feeds, folders, syncOutbox } from '../db/schema'
import { createLibraryRepository } from '../db/repository'
import { pendingKeys, readSyncState, writeSyncState } from '../db/sync'
import { memoryDb } from '../db/testing'
import type { SyncHttp, SyncProvider } from './protocols/types'
import { createSyncEngine, type SyncOutcome } from './engine'
import {
  createFakeProvider,
  FAKE_STRUCTURE_KEY,
  type FakeProvider,
  type FakeProviderOptions
} from './testing/fakeProvider'
import { createMockAccount, seedMockAccount, type MockAccount } from './testing/mockAccount'
import { SyncHttpError } from './transport'

const ACCOUNT = 'feedbin-test1'
const NOW = new Date('2026-12-01T00:00:00.000Z')
const FROM = new Date(NOW.getTime() - FIRST_SYNC_DAYS * 86_400_000)

const NO_HTTP: SyncHttp = {
  async request(): Promise<never> {
    throw new Error('no http in engine tests')
  }
}

/** 48 entries, one every 12 hours from 15 October: about a third inside the 30-day window. */
function seeded(multiFolder: boolean): MockAccount {
  return seedMockAccount({
    feeds: 6,
    entriesPerFeed: 8,
    seed: 7,
    start: '2026-10-15T00:00:00.000Z',
    stepMs: 12 * 3_600_000,
    opaqueIds: true,
    multiFolder
  })
}

function engineFor(db: Db) {
  return createSyncEngine({ db, now: () => NOW })
}

async function run(
  db: Db,
  provider: SyncProvider,
  signal: AbortSignal = new AbortController().signal
): Promise<SyncOutcome> {
  return engineFor(db).sync({ accountId: ACCOUNT, provider, http: NO_HTTP, signal })
}

/** Everything the account holds locally, in a stable order. */
function snapshotOf(db: Db) {
  const feedRows = db
    .select()
    .from(feeds)
    .where(eq(feeds.accountId, ACCOUNT))
    .orderBy(asc(feeds.id))
    .all()
  const feedIds = feedRows.map((f) => f.id)
  return {
    folders: db
      .select()
      .from(folders)
      .where(eq(folders.accountId, ACCOUNT))
      .orderBy(asc(folders.id))
      .all(),
    feeds: feedRows,
    articles: feedIds.length
      ? db
          .select()
          .from(articles)
          .where(inArray(articles.feedId, feedIds))
          .orderBy(asc(articles.id))
          .all()
      : []
  }
}

const articleRow = (db: Db, remoteId: string) =>
  db
    .select()
    .from(articles)
    .where(eq(articles.id, localArticleId(ACCOUNT, remoteId)))
    .get()

/** Which entries a first sync must bring: the window, plus every unread or starred one in snapshot mode. */
function expectedIds(account: MockAccount, stateMode: 'snapshot' | 'delta'): string[] {
  return account
    .entryList()
    .filter(
      (e) =>
        Date.parse(e.createdAt) >= FROM.getTime() ||
        (stateMode === 'snapshot' &&
          (account.unread.has(e.remoteId) || account.starred.has(e.remoteId)))
    )
    .map((e) => localArticleId(ACCOUNT, e.remoteId))
    .sort()
}

function expectFlagsMatch(db: Db, account: MockAccount): void {
  for (const a of snapshotOf(db).articles) {
    const remote = account.entryList().find((e) => localArticleId(ACCOUNT, e.remoteId) === a.id)
    expect(remote, a.id).toBeDefined()
    expect({ id: a.id, read: a.isRead, fav: a.isFavourite }).toEqual({
      id: a.id,
      read: account.isRead(remote!.remoteId),
      fav: account.isStarred(remote!.remoteId)
    })
  }
}

/** The folder Raven puts a feed in: the first by case fold when several are reported. */
function expectedFolder(names: string[], multiFolder: boolean): string | null {
  const reported = multiFolder ? names : names.slice(0, 1)
  if (reported.length === 0) return null
  return [...reported].sort((a, b) => {
    const fa = foldName(a)
    const fb = foldName(b)
    return fa < fb ? -1 : fa > fb ? 1 : a < b ? -1 : a > b ? 1 : 0
  })[0]
}

/** The provider, with its `entries` stopping (throwing `error`) before page `k` (0-based). */
function failEntriesAt(p: FakeProvider, k: number, error: unknown): SyncProvider {
  return {
    ...p,
    async *entries(ctx, cursor, from) {
      let n = 0
      for await (const page of p.entries(ctx, cursor, from)) {
        if (n === k) throw error
        yield page
        n++
      }
      if (n === k) throw error
    }
  }
}

const entriesCalls = (p: FakeProvider): number =>
  p.requests.filter((r) => r.path === '/entries').length
const pushCalls = (p: FakeProvider): number => p.requests.filter((r) => r.path === '/push').length

const MODES: Array<{ stateMode: 'snapshot' | 'delta'; multiFolder: boolean }> = [
  { stateMode: 'snapshot', multiFolder: true },
  { stateMode: 'snapshot', multiFolder: false },
  { stateMode: 'delta', multiFolder: true },
  { stateMode: 'delta', multiFolder: false }
]

describe.each(MODES)('sync engine ($stateMode, multiFolder $multiFolder)', (mode) => {
  const options = (extra: Partial<FakeProviderOptions> = {}): FakeProviderOptions => ({
    stateMode: mode.stateMode,
    multiFolder: mode.multiFolder,
    pageSize: 5,
    maxFetchByIds: mode.stateMode === 'snapshot' ? 4 : 0,
    ...extra
  })

  it('first sync: feeds in their folders, the 30-day window, unread and starred, flags', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const provider = createFakeProvider(account, options())
    const outcome = await run(db, provider)

    const expected = expectedIds(account, mode.stateMode)
    expect(outcome).toEqual({
      ok: true,
      added: expected.length,
      changed: true,
      unplaceable: [],
      feedsAdded: true
    })
    const local = snapshotOf(db)
    expect(local.articles.map((a) => a.id)).toEqual(expected)
    expectFlagsMatch(db, account)

    // Every feed, each in the folder the folder rule picks.
    expect(local.feeds.map((f) => f.id).sort()).toEqual(
      account
        .feedList()
        .map((f) => localFeedId(ACCOUNT, f.remoteId))
        .sort()
    )
    for (const remote of account.feedList()) {
      const feed = local.feeds.find((f) => f.id === localFeedId(ACCOUNT, remote.remoteId))!
      const name = expectedFolder(remote.folderNames, mode.multiFolder)
      expect(feed.folderId).toBe(name === null ? null : localFolderId(ACCOUNT, name))
      expect(feed.title).toBe(remote.title)
      expect(feed.status).toBe('ok')
    }
    const usedFolders = new Set(local.feeds.map((f) => f.folderId).filter(Boolean))
    expect(new Set(local.folders.map((f) => f.id))).toEqual(usedFolders)

    // Podcast feeds (every third, with audio enclosures) are inferred from their entries.
    account.feedList().forEach((remote, i) => {
      const feed = local.feeds.find((f) => f.id === localFeedId(ACCOUNT, remote.remoteId))!
      expect(feed.kind, remote.title).toBe(i % 3 === 2 ? 'podcast' : 'article')
    })
    const withAudio = local.articles.filter((a) => a.media)
    expect(withAudio.length).toBeGreaterThan(0)
    for (const a of withAudio) expect(JSON.parse(a.media!)).toMatchObject({ kind: 'audio' })

    // Null titles read "Untitled".
    const untitled = account.entryList().filter((e) => e.title === null)
    for (const e of untitled) {
      const row = articleRow(db, e.remoteId)
      if (row) expect(row.title).toBe('Untitled')
    }

    const state = readSyncState(db, ACCOUNT)!
    expect(state.cursor).not.toBeNull()
    expect(state.lastSyncAt).toBe(NOW.toISOString())
    expect(state.lastError).toBeNull()
    expect(state.retryAfter).toBeNull()
    expect(state.validators[FAKE_STRUCTURE_KEY]).toBe(account.structureTag())
    if (mode.stateMode === 'delta') expect(state.stateToken).not.toBeNull()
  })

  it('incremental sync: new entries and flag changes from the service', async () => {
    const account = seeded(true)
    const db = memoryDb()
    await run(db, createFakeProvider(account, options()))
    const held = snapshotOf(db).articles
    const target = account
      .entryList()
      .find(
        (e) =>
          held.some((a) => a.id === localArticleId(ACCOUNT, e.remoteId)) &&
          account.unread.has(e.remoteId)
      )!
    const toStar = account
      .entryList()
      .find(
        (e) =>
          held.some((a) => a.id === localArticleId(ACCOUNT, e.remoteId)) &&
          !account.starred.has(e.remoteId)
      )!
    account.markRead([target.remoteId])
    account.star([toStar.remoteId])
    const feed = account.feedList()[0]
    const fresh = account.addEntries(feed.remoteId, 3)

    const outcome = await run(db, createFakeProvider(account, options()))
    expect(outcome).toEqual({
      ok: true,
      added: 3,
      changed: true,
      unplaceable: [],
      feedsAdded: false
    })
    for (const e of fresh) expect(articleRow(db, e.remoteId)).toBeDefined()
    expect(articleRow(db, target.remoteId)!.isRead).toBe(true)
    expect(articleRow(db, toStar.remoteId)!.isFavourite).toBe(true)
    expectFlagsMatch(db, account)
  })

  it('a sync with nothing new changes nothing', async () => {
    const account = seeded(true)
    const db = memoryDb()
    await run(db, createFakeProvider(account, options()))
    const before = snapshotOf(db)
    const provider = createFakeProvider(account, options())
    expect(await run(db, provider)).toEqual({
      ok: true,
      added: 0,
      changed: false,
      unplaceable: [],
      feedsAdded: false
    })
    expect(snapshotOf(db)).toEqual(before)
    expect(provider.requests.map((r) => r.path)).toEqual(['/structure', '/entries', '/state'])
  })

  it('resumes after an interruption at every page with no gaps and no duplicates', async () => {
    const account = seeded(true)
    const clean = memoryDb()
    const first = createFakeProvider(account, options())
    const cleanOutcome = await run(clean, first)
    const expected = snapshotOf(clean)
    const pages = entriesCalls(first)
    expect(pages).toBeGreaterThan(2)

    for (let k = 0; k < pages; k++) {
      const db = memoryDb()
      const broken = createFakeProvider(account, options())
      const failed = await run(
        db,
        failEntriesAt(broken, k, new SyncHttpError({ code: 'sync-server' }))
      )
      expect(failed).toMatchObject({ ok: false, cancelled: false, error: { code: 'sync-server' } })
      expect(readSyncState(db, ACCOUNT)!.lastError).toEqual({ code: 'sync-server' })
      if (k === 0) expect(readSyncState(db, ACCOUNT)!.cursor).toBeNull()
      else expect(readSyncState(db, ACCOUNT)!.cursor).not.toBeNull()

      const resumed = await run(db, createFakeProvider(account, options()))
      expect(resumed.ok, `page ${k}`).toBe(true)
      expect(snapshotOf(db), `interrupted at page ${k}`).toEqual(expected)
      if (!failed.ok && resumed.ok && cleanOutcome.ok)
        expect(failed.added + resumed.added).toBe(cleanOutcome.added)
      expect(readSyncState(db, ACCOUNT)!.lastError).toBeNull()
    }
  })

  it('cancellation mid-entries keeps the database consistent, at the last saved page', async () => {
    const account = seeded(true)
    const clean = memoryDb()
    await run(clean, createFakeProvider(account, options()))
    const expected = snapshotOf(clean)

    const db = memoryDb()
    const controller = new AbortController()
    const inner = createFakeProvider(account, options())
    const cursors: string[] = []
    const provider: SyncProvider = {
      ...inner,
      async *entries(ctx, cursor, from) {
        for await (const page of inner.entries(ctx, cursor, from)) {
          cursors.push(page.cursor)
          yield page
          if (cursors.length === 2) controller.abort()
        }
      }
    }
    const outcome = await run(db, provider, controller.signal)
    expect(outcome).toMatchObject({ ok: false, cancelled: true })
    const state = readSyncState(db, ACCOUNT)!
    expect(state.cursor).toBe(cursors[1])
    expect(state.lastError).toBeNull()
    expect(state.lastSyncAt).toBeNull()
    // Exactly the two saved pages' entries (all in the window, or older ones fetched by id later).
    const firstTwo = account
      .entryList()
      .filter((e) => Date.parse(e.createdAt) >= FROM.getTime())
      .slice(0, 10)
      .map((e) => localArticleId(ACCOUNT, e.remoteId))
      .sort()
    expect(snapshotOf(db).articles.map((a) => a.id)).toEqual(firstTwo)

    expect((await run(db, createFakeProvider(account, options()))).ok).toBe(true)
    expect(snapshotOf(db)).toEqual(expected)
  })

  it('a change queued during the sync beats the service, then is pushed and agreed', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await run(db, createFakeProvider(account, options()))
    const held = new Set(snapshotOf(db).articles.map((a) => a.id))
    const target = account
      .entryList()
      .find((e) => held.has(localArticleId(ACCOUNT, e.remoteId)) && account.unread.has(e.remoteId))!
    const id = localArticleId(ACCOUNT, target.remoteId)

    // The reader marks it read while the sync is fetching state: the service still says unread.
    const inner = createFakeProvider(account, options())
    const provider: SyncProvider = {
      ...inner,
      async state(ctx, token) {
        await repo.setRead([id], true)
        return inner.state(ctx, token)
      }
    }
    expect((await run(db, provider)).ok).toBe(true)
    expect(articleRow(db, target.remoteId)!.isRead).toBe(true)
    expect(account.isRead(target.remoteId)).toBe(false)
    expect(pendingKeys(db, ACCOUNT)).toEqual(new Set([`${id}|read`]))

    const next = createFakeProvider(account, options())
    expect((await run(db, next)).ok).toBe(true)
    expect(pushCalls(next)).toBe(1)
    expect(account.isRead(target.remoteId)).toBe(true)
    expect(articleRow(db, target.remoteId)!.isRead).toBe(true)
    expect(pendingKeys(db, ACCOUNT).size).toBe(0)
  })

  it('a change the service did not take stays queued and keeps its local value', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await run(db, createFakeProvider(account, options()))
    const row = snapshotOf(db).articles.find((a) => !a.isFavourite)!
    await repo.toggleFavourite(row.id)
    const inner = createFakeProvider(account, options())
    const provider: SyncProvider = { ...inner, push: async () => ({ accepted: [], gone: [] }) }
    expect((await run(db, provider)).ok).toBe(true)
    expect(db.select().from(articles).where(eq(articles.id, row.id)).get()!.isFavourite).toBe(true)
    expect(pendingKeys(db, ACCOUNT)).toEqual(new Set([`${row.id}|favourite`]))
  })

  it('read then unread sends nothing', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await run(db, createFakeProvider(account, options()))
    const row = snapshotOf(db).articles.find((a) => !a.isRead)!
    await repo.setRead([row.id], true)
    await repo.setRead([row.id], false)
    const provider = createFakeProvider(account, options())
    expect((await run(db, provider)).ok).toBe(true)
    expect(pushCalls(provider)).toBe(0)
  })

  it('pushes in batches of maxPushBatch, set semantics, and empties the queue', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await run(db, createFakeProvider(account, options()))
    const unread = snapshotOf(db)
      .articles.filter((a) => !a.isRead)
      .slice(0, 7)
    expect(unread).toHaveLength(7)
    await repo.setRead(
      unread.map((a) => a.id),
      true
    )
    const provider = createFakeProvider(account, options({ maxPushBatch: 3 }))
    expect((await run(db, provider)).ok).toBe(true)
    expect(pushCalls(provider)).toBe(3)
    expect(pendingKeys(db, ACCOUNT).size).toBe(0)
    for (const a of unread) {
      const remote = account.entryList().find((e) => localArticleId(ACCOUNT, e.remoteId) === a.id)!
      expect(account.isRead(remote.remoteId)).toBe(true)
    }
    expectFlagsMatch(db, account)
  })

  it('drops queued changes the service reports as gone', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await run(db, createFakeProvider(account, options()))
    const row = snapshotOf(db).articles.find((a) => !a.isRead)!
    await repo.setRead([row.id], true)
    const remote = account.entryList().find((e) => localArticleId(ACCOUNT, e.remoteId) === row.id)!
    account.removeEntries([remote.remoteId])
    expect((await run(db, createFakeProvider(account, options()))).ok).toBe(true)
    expect(pendingKeys(db, ACCOUNT).size).toBe(0)
  })

  it('a change made while a push is in flight is not dropped', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await run(db, createFakeProvider(account, options()))
    const [x, y, z] = snapshotOf(db).articles.filter((a) => !a.isRead && !a.isFavourite)
    await repo.setRead([x.id, z.id], true)

    const inner = createFakeProvider(account, options())
    let pushes = 0
    const provider: SyncProvider = {
      ...inner,
      async push(ctx, changes) {
        const result = await inner.push(ctx, changes)
        if (pushes++ > 0) return result
        // While the first the request was out: x back to unread (cancels its queued row), y starred
        // (a new row, pushed in a later batch of the same sync), z unread and read again
        // (re-queued with the value that was sent).
        await repo.setRead([x.id], false)
        await repo.toggleFavourite(y.id)
        await repo.setRead([z.id], false)
        await repo.setRead([z.id], true)
        return result
      }
    }
    expect((await run(db, provider)).ok).toBe(true)
    const rows = db.select().from(syncOutbox).where(eq(syncOutbox.accountId, ACCOUNT)).all()
    expect(rows.map((r) => [r.articleId, r.field, r.value])).toEqual([[x.id, 'read', false]])
    expect(pushes).toBe(2)
    const remoteOf = (id: string) =>
      account.entryList().find((e) => localArticleId(ACCOUNT, e.remoteId) === id)!.remoteId
    expect(account.isStarred(remoteOf(y.id))).toBe(true)
    expect(account.isRead(remoteOf(x.id))).toBe(true)
    // The local values stood through the state step.
    expect(db.select().from(articles).where(eq(articles.id, x.id)).get()!.isRead).toBe(false)
    expect(db.select().from(articles).where(eq(articles.id, y.id)).get()!.isFavourite).toBe(true)
    expect(db.select().from(articles).where(eq(articles.id, z.id)).get()!.isRead).toBe(true)

    expect((await run(db, createFakeProvider(account, options()))).ok).toBe(true)
    expect(pendingKeys(db, ACCOUNT).size).toBe(0)
    expectFlagsMatch(db, account)
  })

  it('a feed removed on the service takes its articles', async () => {
    const account = seeded(true)
    const db = memoryDb()
    await run(db, createFakeProvider(account, options()))
    const gone = account.feedList()[1]
    const goneId = localFeedId(ACCOUNT, gone.remoteId)
    expect(snapshotOf(db).articles.some((a) => a.feedId === goneId)).toBe(true)
    account.removeFeed(gone.remoteId)
    const outcome = await run(db, createFakeProvider(account, options()))
    expect(outcome).toMatchObject({ ok: true, changed: true })
    expect(snapshotOf(db).feeds.some((f) => f.id === goneId)).toBe(false)
    expect(db.select().from(articles).where(eq(articles.feedId, goneId)).all()).toEqual([])
  })

  it('a feed unsubscribed and followed again under a new id syncs, once, and keeps syncing', async () => {
    const account = createMockAccount({ start: '2026-11-20T00:00:00.000Z' })
    const old = account.addFeed({ folderNames: ['Tech'] })
    account.addEntries(old.remoteId, 2)
    const db = memoryDb()
    await run(db, createFakeProvider(account, options()))
    account.removeFeed(old.remoteId)
    const again = account.addFeed({ feedUrl: old.feedUrl, folderNames: ['Tech'] })
    expect(again.remoteId).not.toBe(old.remoteId)
    account.addEntries(again.remoteId, 1)
    expect(await run(db, createFakeProvider(account, options()))).toMatchObject({ ok: true })
    expect(await run(db, createFakeProvider(account, options()))).toMatchObject({ ok: true })
    const local = snapshotOf(db)
    expect(local.feeds.map((f) => f.id)).toEqual([localFeedId(ACCOUNT, again.remoteId)])
    expect(local.articles).toHaveLength(1)
  })

  it('a renamed folder moves its feeds and the old folder goes', async () => {
    const account = createMockAccount({ start: '2026-11-20T00:00:00.000Z' })
    const a = account.addFeed({ folderNames: ['Tech'] })
    const b = account.addFeed({ folderNames: ['Tech', 'News'] })
    account.addEntries(a.remoteId, 2)
    account.addEntries(b.remoteId, 2)
    const db = memoryDb()
    await run(db, createFakeProvider(account, options()))
    account.renameFolder('Tech', 'Gadgets')
    expect((await run(db, createFakeProvider(account, options()))).ok).toBe(true)
    const local = snapshotOf(db)
    expect(local.folders.map((f) => f.name)).toEqual(['Gadgets'])
    const gadgets = localFolderId(ACCOUNT, 'Gadgets')
    expect(local.feeds.find((f) => f.id === localFeedId(ACCOUNT, a.remoteId))!.folderId).toBe(
      gadgets
    )
    expect(local.feeds.find((f) => f.id === localFeedId(ACCOUNT, b.remoteId))!.folderId).toBe(
      gadgets
    )
  })

  it('a session renewed once, then sync-auth, stores the error and keeps saved pages', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const provider = createFakeProvider(
      account,
      options({ sessionExpiresAfter: 3, renewals: 1, pageSize: 2 })
    )
    const outcome = await run(db, provider)
    expect(outcome).toMatchObject({ ok: false, cancelled: false, error: { code: 'sync-auth' } })
    // Three requests, renewed, three more, then the seventh is refused.
    expect(provider.requests).toHaveLength(7)
    const state = readSyncState(db, ACCOUNT)!
    expect(state.lastError).toEqual({ code: 'sync-auth' })
    expect(state.lastSyncAt).toBeNull()
    expect(state.cursor).not.toBeNull()
  })

  it('a rate limit stores retry_after, and the next good sync clears it', async () => {
    const account = seeded(true)
    const db = memoryDb()
    await run(db, createFakeProvider(account, options()))
    const cursor = readSyncState(db, ACCOUNT)!.cursor
    account.addEntries(account.feedList()[0].remoteId, 2)
    const provider = createFakeProvider(account, options())
    provider.inject({ kind: 'rate-limit', retryAfterSeconds: 120 })
    const outcome = await run(db, provider)
    expect(outcome).toEqual({
      ok: false,
      cancelled: false,
      error: { code: 'sync-rate-limit' },
      retryAfterMs: 120_000,
      added: 0,
      changed: false,
      unplaceable: [],
      feedsAdded: false
    })
    const state = readSyncState(db, ACCOUNT)!
    expect(state.lastError).toEqual({ code: 'sync-rate-limit' })
    expect(state.retryAfter).toBe(new Date(NOW.getTime() + 120_000).toISOString())
    expect(state.cursor).toBe(cursor)
    expect(state.lastSyncAt).toBe(NOW.toISOString())

    expect((await run(db, createFakeProvider(account, options()))).ok).toBe(true)
    const after = readSyncState(db, ACCOUNT)!
    expect(after.lastError).toBeNull()
    expect(after.retryAfter).toBeNull()
  })
})

describe('sync engine (edges)', () => {
  const options: FakeProviderOptions = { stateMode: 'snapshot', pageSize: 5 }

  it('skips entries whose feed is not in the account', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const inner = createFakeProvider(account, options)
    const stray: RemoteEntry = {
      remoteId: 'stray-1',
      remoteFeedId: 'no-such-feed',
      title: 'Stray',
      url: 'https://x.example.test/',
      contentHtml: null,
      summary: null,
      author: null,
      publishedAt: NOW.toISOString()
    }
    const provider: SyncProvider = {
      ...inner,
      async *entries(ctx, cursor, from) {
        for await (const page of inner.entries(ctx, cursor, from))
          yield { ...page, entries: [...page.entries, stray] }
      }
    }
    expect((await run(db, provider)).ok).toBe(true)
    expect(articleRow(db, 'stray-1')).toBeUndefined()
  })

  it('leaves articles it already holds as they are (no duplicates, local text kept)', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await run(db, createFakeProvider(account, options))
    const before = snapshotOf(db)
    const one = before.articles[0]
    await repo.setFullContent(one.id, '<p>Full text.</p>')
    writeSyncState(db, ACCOUNT, { cursor: null })
    const outcome = await run(db, createFakeProvider(account, options))
    expect(outcome).toMatchObject({ ok: true, added: 0 })
    const after = snapshotOf(db)
    expect(after.articles).toHaveLength(before.articles.length)
    expect(after.articles.find((a) => a.id === one.id)!.fullContentHtml).toBe('<p>Full text.</p>')
  })

  it('handles ids above 2^53', async () => {
    const account = seedMockAccount({
      feeds: 2,
      entriesPerFeed: 3,
      seed: 3,
      start: '2026-11-20T00:00:00.000Z',
      bigIds: true
    })
    const db = memoryDb()
    expect((await run(db, createFakeProvider(account, options))).ok).toBe(true)
    for (const e of account.entryList()) expect(articleRow(db, e.remoteId)).toBeDefined()
    expectFlagsMatch(db, account)
  })

  it('reports an unexpected failure as check-failed, logged without detail', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const inner = createFakeProvider(account, options)
    const provider: SyncProvider = {
      ...inner,
      async structure() {
        throw new Error('secret-ish detail')
      }
    }
    expect(await run(db, provider)).toMatchObject({
      ok: false,
      cancelled: false,
      error: { code: 'check-failed' }
    })
    expect(readSyncState(db, ACCOUNT)!.lastError).toEqual({ code: 'check-failed' })
    expect(warn).toHaveBeenCalled()
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-ish detail')
  })

  it('a sync already cancelled before it starts writes nothing', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const controller = new AbortController()
    controller.abort()
    expect(await run(db, createFakeProvider(account, options), controller.signal)).toEqual({
      ok: false,
      cancelled: true,
      added: 0,
      changed: false,
      unplaceable: [],
      feedsAdded: false
    })
    expect(snapshotOf(db).feeds).toEqual([])
    expect(readSyncState(db, ACCOUNT)?.lastError ?? null).toBeNull()
  })

  it('touches no other account', async () => {
    const account = seeded(true)
    const db = memoryDb()
    const other = createSyncEngine({ db, now: () => NOW })
    await other.sync({
      accountId: 'feedbin-other2',
      provider: createFakeProvider(account, options),
      http: NO_HTTP,
      signal: new AbortController().signal
    })
    const otherCount = db.select().from(articles).all().length
    await run(db, createFakeProvider(account, options))
    account.removeFeed(account.feedList()[0].remoteId)
    await run(db, createFakeProvider(account, options))
    const otherFeeds = db.select().from(feeds).where(eq(feeds.accountId, 'feedbin-other2')).all()
    expect(otherFeeds).toHaveLength(6)
    const otherArticles = db
      .select()
      .from(articles)
      .where(
        inArray(
          articles.feedId,
          otherFeeds.map((f) => f.id)
        )
      )
      .all()
    expect(otherArticles).toHaveLength(otherCount)
  })
})

describe('sync engine (ids that cannot be placed)', () => {
  const options: FakeProviderOptions = { stateMode: 'snapshot', pageSize: 5, maxFetchByIds: 4 }

  /** The fake with one feed left out of the structure, as Feedbin keeps stars from feeds the account left. */
  function hidingFeed(inner: FakeProvider, remoteFeedId: string): SyncProvider {
    return {
      ...inner,
      async structure(ctx) {
        const structure = await inner.structure(ctx)
        if (structure === 'not-modified') return structure
        return { feeds: structure.feeds.filter((f) => f.remoteId !== remoteFeedId) }
      }
    }
  }

  const byIdsCalls = (p: FakeProvider): number =>
    p.requests.filter((r) => r.path === '/entriesByIds').length

  /** A feed with unread or starred entries, and those entries' ids. */
  function strayFeed(account: MockAccount): { feedId: string; ids: string[] } {
    for (const feed of account.feedList()) {
      const ids = account
        .entryList()
        .filter(
          (e) =>
            e.remoteFeedId === feed.remoteId &&
            (account.unread.has(e.remoteId) || account.starred.has(e.remoteId))
        )
        .map((e) => e.remoteId)
        .sort()
      if (ids.length > 0) return { feedId: feed.remoteId, ids }
    }
    throw new Error('no feed with unread or starred entries')
  }

  it('reports unread or starred ids whose feed is not in the account, every time it fetches them', async () => {
    const account = seeded(true)
    const { feedId, ids } = strayFeed(account)
    const db = memoryDb()
    const first = createFakeProvider(account, options)
    const outcome = await run(db, hidingFeed(first, feedId))
    expect(outcome.ok).toBe(true)
    expect([...outcome.unplaceable].sort()).toEqual(ids)
    for (const id of ids) expect(articleRow(db, id)).toBeUndefined()

    // Without skipIds they are asked for again.
    const second = createFakeProvider(account, options)
    const again = await run(db, hidingFeed(second, feedId))
    expect(byIdsCalls(second)).toBe(Math.ceil(ids.length / 4))
    expect([...again.unplaceable].sort()).toEqual(ids)
  })

  it('skipIds keeps those ids out of entriesByIds, and they are still reported', async () => {
    const account = seeded(true)
    const { feedId, ids } = strayFeed(account)
    const db = memoryDb()
    await run(db, hidingFeed(createFakeProvider(account, options), feedId))
    const provider = createFakeProvider(account, options)
    const outcome = await engineFor(db).sync({
      accountId: ACCOUNT,
      provider: hidingFeed(provider, feedId),
      http: NO_HTTP,
      signal: new AbortController().signal,
      skipIds: new Set(ids)
    })
    expect(outcome.ok).toBe(true)
    expect(byIdsCalls(provider)).toBe(0)
    expect([...outcome.unplaceable].sort()).toEqual(ids)
  })

  it('an id the service does not return is unplaceable too', async () => {
    const account = seeded(true)
    const db = memoryDb()
    await run(db, createFakeProvider(account, options))
    // Starred on the service, but entriesByIds can't find it.
    const inner = createFakeProvider(account, options)
    const provider: SyncProvider = {
      ...inner,
      async state(ctx, token) {
        const state = await inner.state(ctx, token)
        if (state.kind === 'snapshot') state.starred.add('ghost-1')
        return state
      }
    }
    const outcome = await run(db, provider)
    expect(outcome).toMatchObject({ ok: true, unplaceable: ['ghost-1'] })
  })
})

describe('delta changes that carry their entry (port change P1)', () => {
  const options: FakeProviderOptions = { stateMode: 'delta', deltaEntries: true, pageSize: 10 }

  it('a first sync also brings every unread or starred entry the state names', async () => {
    const db = memoryDb()
    const account = seeded(false)
    const outcome = await run(db, createFakeProvider(account, options))
    expect(outcome.ok).toBe(true)
    const ids = snapshotOf(db).articles.map((a) => a.id)
    expect(ids.sort()).toEqual(expectedIds(account, 'snapshot'))
    expectFlagsMatch(db, account)
  })

  it('an old entry starred on the service after the first sync arrives, starred', async () => {
    const db = memoryDb()
    const account = seeded(false)
    const provider = createFakeProvider(account, options)
    await run(db, provider)
    const old = account
      .entryList()
      .find(
        (e) =>
          Date.parse(e.createdAt) < FROM.getTime() &&
          account.isRead(e.remoteId) &&
          !account.isStarred(e.remoteId)
      )
    expect(old).toBeDefined()
    expect(articleRow(db, old!.remoteId)).toBeUndefined()
    account.star([old!.remoteId])
    const outcome = await run(db, provider)
    expect(outcome).toMatchObject({ ok: true, changed: true })
    expect(articleRow(db, old!.remoteId)).toMatchObject({ isRead: true, isFavourite: true })
  })

  it('an old entry whose change leaves it read and unstarred is not brought in', async () => {
    const db = memoryDb()
    const account = seeded(false)
    const provider = createFakeProvider(account, options)
    await run(db, provider)
    const old = account
      .entryList()
      .find(
        (e) =>
          Date.parse(e.createdAt) < FROM.getTime() &&
          account.isRead(e.remoteId) &&
          !account.isStarred(e.remoteId)
      )!
    account.star([old.remoteId])
    account.unstar([old.remoteId])
    await run(db, provider)
    expect(articleRow(db, old.remoteId)).toBeUndefined()
  })

  it('a change without an entry for an unknown id is still ignored', async () => {
    const db = memoryDb()
    const account = seeded(false)
    const provider = createFakeProvider(account, { stateMode: 'delta', pageSize: 10 })
    await run(db, provider)
    const old = account.entryList().find((e) => Date.parse(e.createdAt) < FROM.getTime())!
    account.markUnread([old.remoteId])
    account.star([old.remoteId])
    await run(db, provider)
    expect(articleRow(db, old.remoteId)).toBeUndefined()
  })
})
