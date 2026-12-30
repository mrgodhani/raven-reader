// @vitest-environment node
// What the reader's rules do to synced articles, and exactly what the service is told
// (spec/SPEC-rules.md). Runs under `npm run test:db`.
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { Rule } from '../../shared/rules'
import { localArticleId, localFeedId } from '../../shared/sync/ids'
import type { Db } from '../db/index'
import { createLibraryRepository } from '../db/repository'
import { articles, hiddenArticles, syncOutbox } from '../db/schema'
import { readSyncState } from '../db/sync'
import { writeRefetch } from '../db/syncEdits'
import { memoryDb } from '../db/testing'
import { createSyncEngine, type SyncOutcome } from './engine'
import type { SyncProvider } from './protocols/types'
import { createFakeProvider, type FakeProviderOptions } from './testing/fakeProvider'
import { createMockAccount, type MockAccount } from './testing/mockAccount'

const ACCOUNT = 'feedbin-test1'
const NOW = new Date('2026-12-01T00:00:00.000Z')

const rule = (id: string, action: Rule['action'], word = 'ad'): Rule => ({
  id,
  name: '',
  enabled: true,
  match: 'all',
  action,
  conditions: [{ field: 'title', test: 'word', value: word }],
  feedIds: null,
  createdAt: '2026-11-01T00:00:00.000Z'
})

interface Remote {
  account: MockAccount
  feedId: string
  add: (n: number, over?: { unread?: boolean; starred?: boolean }) => string[]
}

function remoteWith(entries: number): Remote {
  const account = createMockAccount({ start: '2026-11-20T00:00:00.000Z', stepMs: 60_000 })
  const feedId = account.addFeed({
    title: 'News',
    feedUrl: 'https://news.example.test/feed',
    siteUrl: 'https://news.example.test/',
    folderNames: []
  }).remoteId
  const add: Remote['add'] = (n, over = {}) =>
    account
      .addEntries(
        feedId,
        Array.from({ length: n }, (_, i) => ({ title: `An ad ${i}`, unread: true, ...over }))
      )
      .map((e) => e.remoteId)
  add(entries)
  return { account, feedId, add }
}

const sync = (db: Db, provider: SyncProvider): Promise<SyncOutcome> =>
  createSyncEngine({ db, now: () => NOW }).sync({
    accountId: ACCOUNT,
    provider,
    http: {
      async request(): Promise<never> {
        throw new Error('no http here')
      }
    },
    signal: new AbortController().signal
  })

const outbox = (db: Db): unknown[] =>
  db
    .select({ id: syncOutbox.articleId, field: syncOutbox.field, value: syncOutbox.value })
    .from(syncOutbox)
    .orderBy(syncOutbox.articleId, syncOutbox.field)
    .all()

const row = (db: Db, remoteId: string) =>
  db
    .select()
    .from(articles)
    .where(eq(articles.id, localArticleId(ACCOUNT, remoteId)))
    .get()!

describe.each<FakeProviderOptions>([
  { stateMode: 'snapshot', pageSize: 2 },
  { stateMode: 'delta', pageSize: 2 }
])('rules on synced articles ($stateMode)', (options) => {
  const provider = (r: Remote): SyncProvider => createFakeProvider(r.account, options)

  it('hides articles from the first sync on, and tells the service nothing', async () => {
    const remote = remoteWith(5)
    const db = memoryDb()
    await createLibraryRepository(db).saveRule(rule('h', 'hide'))
    await sync(db, provider(remote))
    const [fresh] = remote.add(1)
    expect(await sync(db, provider(remote))).not.toHaveProperty('ruleChanges')
    expect(db.select().from(articles).all()).toHaveLength(6)
    expect(row(db, fresh)).toMatchObject({ isRead: false })
    expect(
      db
        .select()
        .from(hiddenArticles)
        .all()
        .map((h) => h.ruleId)
    ).toEqual(Array(6).fill('h'))
    expect(outbox(db)).toEqual([])
    expect(remote.account.isRead(fresh)).toBe(false)
  })

  it('sends one change for each article it marks read or favourites', async () => {
    const remote = remoteWith(3)
    const db = memoryDb()
    const repo = createLibraryRepository(db)
    await repo.saveRule(rule('r', 'read'))
    await repo.saveRule(rule('f', 'favourite'))
    // The first sync is an import: only hiding applies.
    expect(await sync(db, provider(remote))).not.toHaveProperty('ruleChanges')
    expect(outbox(db)).toEqual([])
    expect(remote.account.entryList().some((e) => remote.account.isStarred(e.remoteId))).toBe(false)

    const [fresh] = remote.add(1)
    expect(await sync(db, provider(remote))).toMatchObject({ added: 1, ruleChanges: true })
    const id = localArticleId(ACCOUNT, fresh)
    expect(outbox(db)).toEqual([
      { id, field: 'favourite', value: true },
      { id, field: 'read', value: true }
    ])
    // The state read in the same sync says unread and unstarred; the rules' changes stand.
    expect(row(db, fresh)).toMatchObject({ isRead: true, isFavourite: true })

    await sync(db, provider(remote))
    expect(outbox(db)).toEqual([])
    expect(remote.account.isRead(fresh)).toBe(true)
    expect(remote.account.isStarred(fresh)).toBe(true)
  })

  it('never acts on a first sync that stopped halfway and went on later', async () => {
    const remote = remoteWith(8)
    const db = memoryDb()
    await createLibraryRepository(db).saveRule(rule('f', 'favourite'))
    const whole = provider(remote)
    const stopping: SyncProvider = {
      ...whole,
      async *entries(ctx, cursor, from) {
        let n = 0
        for await (const page of whole.entries(ctx, cursor, from)) {
          if (n++ === 1) throw new Error('the network went')
          yield page
        }
      }
    }
    expect(await sync(db, stopping)).toMatchObject({ ok: false })
    expect(db.select().from(articles).all().length).toBeGreaterThan(0)
    expect(readSyncState(db, ACCOUNT)?.lastSyncAt).toBeNull()

    expect(await sync(db, provider(remote))).toMatchObject({ ok: true })
    expect(db.select().from(articles).all()).toHaveLength(8)
    expect(outbox(db)).toEqual([])
  })

  it('treats a feed followed later, or still to be read whole, as an import', async () => {
    const remote = remoteWith(2)
    const db = memoryDb()
    await createLibraryRepository(db).saveRule(rule('f', 'favourite'))
    await sync(db, provider(remote))

    const added = remote.account.addFeed({
      title: 'More',
      feedUrl: 'https://more.example.test/feed',
      siteUrl: 'https://more.example.test/',
      folderNames: []
    }).remoteId
    remote.account.addEntries(added, [{ title: 'Another ad', unread: true }])
    await sync(db, provider(remote))
    const inFeed = eq(articles.feedId, localFeedId(ACCOUNT, added))
    expect(db.select().from(articles).where(inFeed).all()).toHaveLength(1)
    expect(outbox(db)).toEqual([])

    writeRefetch(db, ACCOUNT, [remote.feedId])
    remote.add(1)
    await sync(db, provider(remote))
    expect(outbox(db)).toEqual([])
  })
})
