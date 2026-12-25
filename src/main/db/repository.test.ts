// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { contractFixture } from '../../shared/backendContract'
import type { Article, ArticleFilter, LibraryBackend, LibraryState } from '../../shared/types'
import type { Db } from './index'
import { createLibraryRepository } from './repository'
import { syncOutbox, syncState, syncEdits } from './schema'
import { pendingCount, readSyncState, writeSyncState, type OutboxRow } from './sync'
import { memoryDb, repoFor } from './testing'

describe('removeAccountData and sync rows', () => {
  it('clears that account’s sync state and outbox, and no other account’s', async () => {
    const { db, repo } = repoFor(contractFixture())
    for (const id of ['acct1', 'acct2']) {
      writeSyncState(db, id, { cursor: 'c', validators: { a: 'b' } })
      db.insert(syncOutbox)
        .values({ accountId: id, articleId: `${id}:x`, field: 'read', value: true, queuedAt: 't' })
        .run()
      db.insert(syncEdits).values({ accountId: id, id: 'e1', position: 0, editJson: '{}' }).run()
    }
    await repo.removeAccountData('acct1')
    expect(db.select().from(syncEdits).all()).toMatchObject([{ accountId: 'acct2' }])
    expect(readSyncState(db, 'acct1')).toBeNull()
    expect(pendingCount(db, 'acct1')).toBe(0)
    expect(readSyncState(db, 'acct2')?.cursor).toBe('c')
    expect(pendingCount(db, 'acct2')).toBe(1)
    expect(db.select().from(syncState).all()).toHaveLength(1)
    expect(db.select().from(syncOutbox).all()).toHaveLength(1)
  })

  it('leaves Local alone', async () => {
    const { db, repo } = repoFor(contractFixture())
    writeSyncState(db, 'local', { cursor: 'c' })
    await repo.removeAccountData('local')
    expect(readSyncState(db, 'local')?.cursor).toBe('c')
  })
})

// ---- Queuing local changes for sync (spec behaviours 10–11) ----

const article = (id: string, feedId: string, publishedAt: string): Article => ({
  id,
  feedId,
  title: id,
  url: `https://${feedId}.example/${id}`,
  publishedAt,
  summary: '',
  contentHtml: `<p>Body of ${id}</p>`
})

/** The contract fixture plus more articles in acct1 (one already read) and a second sync account. */
function syncFixture(): LibraryState {
  const fixture = contractFixture()
  fixture.feeds.push({
    id: 't1',
    title: 'Other Account Feed',
    url: 'https://t1.example/feed.xml',
    siteUrl: 'https://t1.example',
    folderId: null,
    color: '#2F5D8A',
    kind: 'article',
    status: 'ok',
    accountId: 'acct2'
  })
  fixture.articles.push(
    article('s1:two', 's1', '2026-11-28T07:00:00.000Z'),
    article('s1:done', 's1', '2026-11-27T07:00:00.000Z'),
    article('t1:one', 't1', '2026-11-28T07:00:00.000Z')
  )
  fixture.states['s1:done'] = { read: true, favourite: false }
  return fixture
}

function syncRepo(onQueued?: (accountIds: string[]) => void): { db: Db; repo: LibraryBackend } {
  const db = memoryDb(syncFixture())
  return { db, repo: createLibraryRepository(db, { onQueued }) }
}

const outbox = (db: Db): OutboxRow[] =>
  db
    .select()
    .from(syncOutbox)
    .all()
    .sort((a, b) => (a.articleId + a.field).localeCompare(b.articleId + b.field))

const flags = (db: Db, id: string): { read: boolean; favourite: boolean } => {
  const row = db.$client
    .prepare('select is_read as r, is_favourite as f from articles where id = ?')
    .get(id) as { r: number; f: number }
  return { read: row.r === 1, favourite: row.f === 1 }
}

const acct1All: ArticleFilter = { account: 'acct1', source: { kind: 'all' }, unreadOnly: false }

describe('queuing local changes of sync articles', () => {
  it('queues a read change of a sync article as its target value', async () => {
    const { db, repo } = syncRepo()
    await repo.setRead(['s1:synced'], true)
    const rows = outbox(db)
    expect(rows).toEqual([
      {
        accountId: 'acct1',
        articleId: 's1:synced',
        field: 'read',
        value: true,
        queuedAt: expect.any(String)
      }
    ])
    expect(Number.isNaN(Date.parse(rows[0].queuedAt))).toBe(false)
    expect(new Date(rows[0].queuedAt).toISOString()).toBe(rows[0].queuedAt)
  })

  it('read then unread leaves no row', async () => {
    const { db, repo } = syncRepo()
    await repo.setRead(['s1:synced'], true)
    await repo.setRead(['s1:synced'], false)
    expect(outbox(db)).toEqual([])
    expect(flags(db, 's1:synced').read).toBe(false)
  })

  it('unread then read of an already-read article leaves no row', async () => {
    const { db, repo } = syncRepo()
    await repo.setRead(['s1:done'], false)
    expect(outbox(db)).toMatchObject([{ articleId: 's1:done', field: 'read', value: false }])
    await repo.setRead(['s1:done'], true)
    expect(outbox(db)).toEqual([])
  })

  it('star then unstar leaves no row', async () => {
    const { db, repo } = syncRepo()
    expect(await repo.toggleFavourite('s1:synced')).toBe(true)
    expect(outbox(db)).toMatchObject([
      { accountId: 'acct1', articleId: 's1:synced', field: 'favourite', value: true }
    ])
    expect(await repo.toggleFavourite('s1:synced')).toBe(false)
    expect(outbox(db)).toEqual([])
  })

  it('keeps read and favourite changes apart', async () => {
    const { db, repo } = syncRepo()
    await repo.setRead(['s1:synced'], true)
    await repo.toggleFavourite('s1:synced')
    expect(outbox(db).map((r) => [r.field, r.value])).toEqual([
      ['favourite', true],
      ['read', true]
    ])
    await repo.toggleFavourite('s1:synced')
    expect(outbox(db).map((r) => [r.field, r.value])).toEqual([['read', true]])
  })

  it('setRead on an already-read article queues and writes nothing', async () => {
    const { db, repo } = syncRepo()
    const before = db.$client.prepare('select total_changes() as n').get() as { n: number }
    await repo.setRead(['s1:done'], true)
    const after = db.$client.prepare('select total_changes() as n').get() as { n: number }
    expect(after.n - before.n).toBe(0)
    expect(outbox(db)).toEqual([])
  })

  it('in a mixed batch queues only the articles whose value changes', async () => {
    const { db, repo } = syncRepo()
    await repo.setRead(['s1:synced', 's1:done', 's1:two', 'f3:quiet', 'ghost'], true)
    expect(outbox(db).map((r) => r.articleId)).toEqual(['s1:synced', 's1:two'])
  })

  it('Local articles queue nothing', async () => {
    const { db, repo } = syncRepo()
    await repo.setRead(['f1:rust', 'f3:quiet'], true)
    await repo.setRead(['f1:cafe'], false)
    expect(await repo.toggleFavourite('f3:quiet')).toBe(true)
    await repo.markAllRead({ account: 'local', source: { kind: 'all' }, unreadOnly: false })
    expect(outbox(db)).toEqual([])
  })

  it('toggleFavourite on an unknown id changes nothing and queues nothing', async () => {
    const { db, repo } = syncRepo()
    expect(await repo.toggleFavourite('s1:nope')).toBe(false)
    expect(outbox(db)).toEqual([])
  })

  it('Mark all read queues exactly the ids it changed, and Undo clears them', async () => {
    const { db, repo } = syncRepo()
    const changed = await repo.markAllRead(acct1All)
    expect([...changed].sort()).toEqual(['s1:synced', 's1:two'])
    const rows = outbox(db)
    expect(rows.map((r) => [r.accountId, r.articleId, r.field, r.value])).toEqual([
      ['acct1', 's1:synced', 'read', true],
      ['acct1', 's1:two', 'read', true]
    ])
    await repo.setRead(changed, false)
    expect(outbox(db)).toEqual([])
  })

  it('Mark all read over thousands of sync articles queues every one', async () => {
    const fixture = syncFixture()
    for (let i = 0; i < 1200; i++)
      fixture.articles.push(article(`s1:m${i}`, 's1', '2026-11-20T07:00:00.000Z'))
    const db = memoryDb(fixture)
    const repo = createLibraryRepository(db)
    const changed = await repo.markAllRead(acct1All)
    expect(changed).toHaveLength(1202)
    expect(outbox(db)).toHaveLength(1202)
    await repo.setRead(changed, false)
    expect(outbox(db)).toHaveLength(0)
  })
})

describe('onQueued', () => {
  it('is called once with the accounts after the change commits', async () => {
    const calls: string[][] = []
    let seen: { inTransaction: boolean; rows: number } | null = null
    const { db, repo } = syncRepo((ids) => {
      calls.push([...ids].sort())
      seen = { inTransaction: db.$client.inTransaction, rows: outbox(db).length }
    })
    await repo.setRead(['s1:synced', 't1:one', 'f3:quiet'], true)
    expect(calls).toEqual([['acct1', 'acct2']])
    expect(seen).toEqual({ inTransaction: false, rows: 2 })
  })

  it('is called for a star and for Mark all read', async () => {
    const calls: string[][] = []
    const { repo } = syncRepo((ids) => calls.push(ids))
    await repo.toggleFavourite('t1:one')
    await repo.markAllRead(acct1All)
    expect(calls).toEqual([['acct2'], ['acct1']])
  })

  it('is called when a change cancels a queued one, since the outbox changed', async () => {
    const calls: string[][] = []
    const { repo } = syncRepo((ids) => calls.push(ids))
    await repo.setRead(['s1:synced'], true)
    await repo.setRead(['s1:synced'], false)
    expect(calls).toEqual([['acct1'], ['acct1']])
  })

  it('a failing onQueued doesn’t undo or fail the saved change', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, repo } = syncRepo(() => {
      throw new Error('boom')
    })
    await expect(repo.setRead(['s1:synced'], true)).resolves.toBeUndefined()
    expect(flags(db, 's1:synced').read).toBe(true)
    expect(outbox(db)).toHaveLength(1)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('is not called for Local-only changes or changes that change nothing', async () => {
    const calls: string[][] = []
    const { repo } = syncRepo((ids) => calls.push(ids))
    await repo.setRead(['f1:rust'], true)
    await repo.toggleFavourite('f1:rust')
    await repo.markAllRead({ account: 'local', source: { kind: 'all' }, unreadOnly: false })
    await repo.setRead(['s1:done'], true)
    await repo.toggleFavourite('nope')
    await repo.markAllRead({
      account: 'acct1',
      source: { kind: 'feed', id: 'nope' },
      unreadOnly: false
    })
    expect(calls).toEqual([])
  })
})

describe('a change and its queue entry are one transaction', () => {
  function failingOutbox(): {
    db: Db
    repo: LibraryBackend
    calls: string[][]
  } {
    const calls: string[][] = []
    const { db, repo } = syncRepo((ids) => calls.push(ids))
    db.$client.exec(
      "create trigger outbox_fails before insert on sync_outbox begin select raise(abort, 'x'); end"
    )
    return { db, repo, calls }
  }

  it('setRead throws and leaves the flag as it was', async () => {
    const { db, repo, calls } = failingOutbox()
    await expect(repo.setRead(['f3:quiet', 's1:synced'], true)).rejects.toThrow()
    expect(flags(db, 's1:synced').read).toBe(false)
    expect(flags(db, 'f3:quiet').read).toBe(false)
    expect(outbox(db)).toEqual([])
    expect(calls).toEqual([])
  })

  it('toggleFavourite throws and leaves the flag as it was', async () => {
    const { db, repo, calls } = failingOutbox()
    await expect(repo.toggleFavourite('s1:synced')).rejects.toThrow()
    expect(flags(db, 's1:synced').favourite).toBe(false)
    expect(calls).toEqual([])
  })

  it('markAllRead throws and leaves every article unread', async () => {
    const { db, repo, calls } = failingOutbox()
    await expect(repo.markAllRead(acct1All)).rejects.toThrow()
    expect(flags(db, 's1:synced').read).toBe(false)
    expect(flags(db, 's1:two').read).toBe(false)
    expect(calls).toEqual([])
  })

  it('a cancelling change rolls back its delete too', async () => {
    const { db, repo } = syncRepo()
    await repo.setRead(['s1:synced', 's1:two'], true)
    // The cancel of s1:synced deletes; s1:done's insert fails, so the delete must not stand.
    db.$client.exec(
      "create trigger outbox_fails before insert on sync_outbox begin select raise(abort, 'x'); end"
    )
    await expect(repo.setRead(['s1:synced', 's1:done'], false)).rejects.toThrow()
    expect(flags(db, 's1:synced').read).toBe(true)
    expect(flags(db, 's1:done').read).toBe(true)
    expect(outbox(db).map((r) => r.articleId)).toEqual(['s1:synced', 's1:two'])
  })
})
