// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { contractFixture } from '../../shared/backendContract'
import type { Feed, MetaChange } from '../../shared/types'
import { applyServiceChange } from './library'
import { memoryDb, repoFor } from './testing'
import { createLibraryRepository } from './repository'

const none: MetaChange = {
  upsertFolders: [],
  deleteFolderIds: [],
  upsertFeeds: [],
  deleteFeedIds: []
}
const newFeed = (id: string, over: Partial<Feed> = {}): Feed => ({
  id,
  title: id,
  url: `https://${id}.example/feed.xml`,
  siteUrl: `https://${id}.example`,
  folderId: null,
  color: '#2F5D8A',
  kind: 'article',
  status: 'ok',
  ...over
})
const count = (db: ReturnType<typeof memoryDb>, table: string): number =>
  (db.$client.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n

describe('library metadata', () => {
  it('starts empty on a fresh database', async () => {
    const repo = createLibraryRepository(memoryDb())
    expect(await repo.loadMeta()).toEqual({ folders: [], feeds: [] })
  })

  it('round-trips optional feed fields and leaves absent ones out', async () => {
    const { repo } = repoFor({ ...contractFixture(), feeds: [], articles: [], states: {} })
    const full = newFeed('a', {
      iconUrl: 'https://a.example/i.ico',
      lastError: 'boom',
      status: 'error',
      addedAt: '2026-01-01T00:00:00.000Z',
      accountId: 'acct1',
      folderId: 'fo-work'
    })
    await repo.applyMetaChange({ ...none, upsertFeeds: [full, newFeed('b')] })
    const { feeds } = await repo.loadMeta()
    expect(feeds.find((f) => f.id === 'a')).toEqual(full)
    expect(Object.keys(feeds.find((f) => f.id === 'b')!).sort()).toEqual(
      ['color', 'folderId', 'id', 'kind', 'siteUrl', 'status', 'title', 'url'].sort()
    )
  })

  it('applies a whole change in one transaction: a refused row undoes the rest', async () => {
    const { db, repo } = repoFor(contractFixture())
    const before = await repo.loadMeta()
    await expect(
      repo.applyMetaChange({
        ...none,
        upsertFolders: [{ id: 'fo-new', name: 'New' }],
        // f3 already uses this address in Local.
        upsertFeeds: [newFeed('dup', { url: before.feeds.find((f) => f.id === 'f3')!.url })]
      })
    ).rejects.toThrow()
    expect(await repo.loadMeta()).toEqual(before)
    expect(count(db, 'folders')).toBe(before.folders.length)
  })

  it('rejects a duplicate feed address inside one account but allows it across accounts', async () => {
    const { repo } = repoFor(contractFixture())
    const url = 'https://same.example/feed.xml'
    await repo.applyMetaChange({ ...none, upsertFeeds: [newFeed('l1', { url })] })
    await expect(
      repo.applyMetaChange({ ...none, upsertFeeds: [newFeed('l2', { url })] })
    ).rejects.toThrow()
    await repo.applyMetaChange({
      ...none,
      upsertFeeds: [newFeed('s2', { url, accountId: 'acct1' })]
    })
    await expect(
      repo.applyMetaChange({ ...none, upsertFeeds: [newFeed('s3', { url, accountId: 'acct1' })] })
    ).rejects.toThrow()
    await repo.applyMetaChange({
      ...none,
      upsertFeeds: [newFeed('s4', { url, accountId: 'acct2' })]
    })
  })

  it('lets a feed keep its own address when it is edited', async () => {
    const { repo } = repoFor(contractFixture())
    const f3 = (await repo.loadMeta()).feeds.find((f) => f.id === 'f3')!
    await repo.applyMetaChange({ ...none, upsertFeeds: [{ ...f3, title: 'Renamed' }] })
    expect((await repo.loadMeta()).feeds.find((f) => f.id === 'f3')?.title).toBe('Renamed')
  })

  it('a sync service sets every field of its own feed, the site and icon included', async () => {
    const { db, repo } = repoFor(contractFixture())
    const s1 = (await repo.loadMeta()).feeds.find((f) => f.id === 's1')!
    const next = {
      ...s1,
      siteUrl: 'https://moved.example/',
      iconUrl: 'https://moved.example/i.png'
    }
    applyServiceChange(db, { ...none, upsertFeeds: [next] })
    expect((await repo.loadMeta()).feeds.find((f) => f.id === 's1')).toEqual(next)
  })

  it('a sync service can replace a feed with a new one at the same address', async () => {
    const { db, repo } = repoFor(contractFixture())
    const s1 = (await repo.loadMeta()).feeds.find((f) => f.id === 's1')!
    applyServiceChange(db, {
      ...none,
      upsertFeeds: [{ ...s1, id: 's1-again' }],
      deleteFeedIds: ['s1']
    })
    const same = (await repo.loadMeta()).feeds.filter(
      (f) => f.url === s1.url && f.accountId === s1.accountId
    )
    expect(same.map((f) => f.id)).toEqual(['s1-again'])
  })

  it('two feeds of a service can trade addresses', async () => {
    const { db, repo } = repoFor(contractFixture())
    const x = newFeed('x', { accountId: 'acct1' })
    const y = newFeed('y', { accountId: 'acct1' })
    applyServiceChange(db, { ...none, upsertFeeds: [x, y] })
    applyServiceChange(db, {
      ...none,
      upsertFeeds: [
        { ...x, url: y.url },
        { ...y, url: x.url }
      ]
    })
    const { feeds } = await repo.loadMeta()
    expect(feeds.find((f) => f.id === 'x')?.url).toBe(y.url)
    expect(feeds.find((f) => f.id === 'y')?.url).toBe(x.url)
  })

  it('deleting a feed cascades its articles; deleting a folder unfiles its feeds', async () => {
    const { db, repo } = repoFor(contractFixture())
    await repo.applyMetaChange({ ...none, deleteFolderIds: ['fo-tech'], deleteFeedIds: ['f3'] })
    const { feeds } = await repo.loadMeta()
    expect(feeds.find((f) => f.id === 'f1')?.folderId).toBeNull()
    expect(feeds.find((f) => f.id === 'f3')).toBeUndefined()
    expect(
      (
        db.$client.prepare("select count(*) as n from articles where feed_id = 'f3'").get() as {
          n: number
        }
      ).n
    ).toBe(0)
  })
})
