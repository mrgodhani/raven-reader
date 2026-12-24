import { describe, expect, it } from 'vitest'
import type { Feed, Folder, LibraryMeta } from '../types'
import { colorFor } from '../feedColor'
import { localFeedId, localFolderId } from './ids'
import type { RemoteFeed } from './types'
import { structureChange } from './structure'

const acc = 'feedbin-lq3x9k'
const other = 'feedbin-zzzzzz'
const now = '2026-01-02T03:04:05.000Z'

const rf = (remoteId: string, over: Partial<RemoteFeed> = {}): RemoteFeed => ({
  remoteId,
  title: `Feed ${remoteId}`,
  feedUrl: `https://example.com/${remoteId}.xml`,
  siteUrl: 'https://example.com',
  folderNames: [],
  ...over
})

const feedOf = (remote: RemoteFeed, over: Partial<Feed> = {}): Feed => ({
  id: localFeedId(acc, remote.remoteId),
  title: remote.title,
  url: remote.feedUrl,
  siteUrl: remote.siteUrl,
  folderId: remote.folderNames[0] ? localFolderId(acc, remote.folderNames[0]) : null,
  color: '#B4462E',
  kind: 'article',
  status: 'ok',
  addedAt: '2025-01-01T00:00:00.000Z',
  accountId: acc,
  ...over
})
const folderOf = (name: string, accountId = acc): Folder => ({
  id: localFolderId(accountId, name),
  name,
  accountId
})

const empty: LibraryMeta = { folders: [], feeds: [] }

describe('structureChange', () => {
  it('adds feeds and folders', () => {
    const c = structureChange(acc, empty, [rf('1', { folderNames: ['News'] }), rf('2')], now)
    expect(c.upsertFolders).toEqual([folderOf('News')])
    expect(c.upsertFeeds).toHaveLength(2)
    const [a, b] = c.upsertFeeds
    expect(a).toMatchObject({
      id: localFeedId(acc, '1'),
      title: 'Feed 1',
      url: 'https://example.com/1.xml',
      siteUrl: 'https://example.com',
      folderId: localFolderId(acc, 'News'),
      kind: 'article',
      status: 'ok',
      accountId: acc,
      addedAt: now,
      color: colorFor('example.com')
    })
    expect(b.folderId).toBeNull()
    expect(c.deleteFeedIds).toEqual([])
    expect(c.deleteFolderIds).toEqual([])
  })

  it('sets the icon only when the service sends one', () => {
    const c = structureChange(
      acc,
      empty,
      [rf('1', { iconUrl: 'https://example.com/i.png' }), rf('2')],
      now
    )
    expect(c.upsertFeeds[0].iconUrl).toBe('https://example.com/i.png')
    expect('iconUrl' in c.upsertFeeds[1]).toBe(false)
  })

  it('produces no change when nothing differs', () => {
    const r = rf('1', { folderNames: ['News'] })
    const cur: LibraryMeta = { folders: [folderOf('News')], feeds: [feedOf(r)] }
    expect(structureChange(acc, cur, [r], now)).toEqual({
      upsertFolders: [],
      deleteFolderIds: [],
      upsertFeeds: [],
      deleteFeedIds: []
    })
  })

  it('renames a feed and updates urls, keeping colour, kind, addedAt and icon', () => {
    const r = rf('1')
    const cur: LibraryMeta = {
      folders: [],
      feeds: [feedOf(r, { color: '#123456', kind: 'video', iconUrl: 'https://example.com/i.png' })]
    }
    const c = structureChange(
      acc,
      cur,
      [
        rf('1', {
          title: 'New',
          feedUrl: 'https://example.com/new.xml',
          siteUrl: 'https://new.example'
        })
      ],
      now
    )
    expect(c.upsertFeeds).toEqual([
      {
        ...cur.feeds[0],
        title: 'New',
        url: 'https://example.com/new.xml',
        siteUrl: 'https://new.example'
      }
    ])
  })

  it('moves a feed between folders and unfiles it', () => {
    const r = rf('1', { folderNames: ['A'] })
    const cur: LibraryMeta = { folders: [folderOf('A')], feeds: [feedOf(r)] }
    const moved = structureChange(acc, cur, [rf('1', { folderNames: ['B'] })], now)
    expect(moved.upsertFeeds[0].folderId).toBe(localFolderId(acc, 'B'))
    expect(moved.upsertFolders).toEqual([folderOf('B')])
    expect(moved.deleteFolderIds).toEqual([localFolderId(acc, 'A')])
    const unfiled = structureChange(acc, cur, [rf('1')], now)
    expect(unfiled.upsertFeeds[0].folderId).toBeNull()
    expect(unfiled.deleteFolderIds).toEqual([localFolderId(acc, 'A')])
  })

  it('removes feeds missing remotely and folders nothing uses', () => {
    const r1 = rf('1', { folderNames: ['A'] })
    const r2 = rf('2')
    const cur: LibraryMeta = { folders: [folderOf('A')], feeds: [feedOf(r1), feedOf(r2)] }
    const c = structureChange(acc, cur, [r2], now)
    expect(c.deleteFeedIds).toEqual([localFeedId(acc, '1')])
    expect(c.deleteFolderIds).toEqual([localFolderId(acc, 'A')])
    expect(c.upsertFeeds).toEqual([])
  })

  it('handles a renamed folder: old deleted, new created, feeds moved', () => {
    const r1 = rf('1', { folderNames: ['Old'] })
    const r2 = rf('2', { folderNames: ['Old'] })
    const cur: LibraryMeta = { folders: [folderOf('Old')], feeds: [feedOf(r1), feedOf(r2)] }
    const c = structureChange(
      acc,
      cur,
      [rf('1', { folderNames: ['New'] }), rf('2', { folderNames: ['New'] })],
      now
    )
    expect(c.upsertFolders).toEqual([folderOf('New')])
    expect(c.deleteFolderIds).toEqual([localFolderId(acc, 'Old')])
    expect(c.upsertFeeds.map((f) => f.folderId)).toEqual([
      localFolderId(acc, 'New'),
      localFolderId(acc, 'New')
    ])
  })

  it('puts a feed with several tags in the first by case fold, ties by raw string', () => {
    const c = structureChange(
      acc,
      empty,
      [rf('1', { folderNames: ['beta', 'Alpha', 'alpha'] })],
      now
    )
    // 'Alpha' and 'alpha' fold equal; the raw string 'Alpha' sorts first.
    expect(c.upsertFeeds[0].folderId).toBe(localFolderId(acc, 'Alpha'))
    const d = structureChange(acc, empty, [rf('1', { folderNames: ['Zed', 'apple'] })], now)
    expect(d.upsertFeeds[0].folderId).toBe(localFolderId(acc, 'apple'))
    // Only the chosen folder exists.
    expect(d.upsertFolders.map((f) => f.name)).toEqual(['apple'])
  })

  it('names folders with colons and non-Latin text', () => {
    const c = structureChange(acc, empty, [rf('1', { folderNames: ['ニュース: 今日'] })], now)
    expect(c.upsertFolders).toEqual([folderOf('ニュース: 今日')])
  })

  it('removes everything of the account when the remote is empty', () => {
    const r = rf('1', { folderNames: ['A'] })
    const cur: LibraryMeta = { folders: [folderOf('A')], feeds: [feedOf(r)] }
    const c = structureChange(acc, cur, [], now)
    expect(c).toEqual({
      upsertFolders: [],
      deleteFolderIds: [localFolderId(acc, 'A')],
      upsertFeeds: [],
      deleteFeedIds: [localFeedId(acc, '1')]
    })
  })

  it('keeps an existing icon when the service sends none', () => {
    const r = rf('1')
    const cur: LibraryMeta = {
      folders: [],
      feeds: [feedOf(r, { iconUrl: 'https://example.com/i.png' })]
    }
    expect(structureChange(acc, cur, [rf('1', { title: 'T' })], now).upsertFeeds[0].iconUrl).toBe(
      'https://example.com/i.png'
    )
  })

  describe('feeds sharing one address (FreshRSS allows it)', () => {
    const url = 'https://example.com/same.xml'
    const a = rf('1', { feedUrl: url })
    const b = rf('2', { feedUrl: url })
    const ids = (feeds: Feed[]): string[] => feeds.map((f) => f.id)

    it('a feed followed again under a new id replaces the old one', () => {
      const c = structureChange(acc, { folders: [], feeds: [feedOf(a)] }, [b], now)
      expect(ids(c.upsertFeeds)).toEqual([localFeedId(acc, '2')])
      expect(c.deleteFeedIds).toEqual([localFeedId(acc, '1')])
    })

    it('takes the first when neither is stored, without its twin’s folder', () => {
      const c = structureChange(acc, empty, [a, { ...b, folderNames: ['Twin'] }], now)
      expect(ids(c.upsertFeeds)).toEqual([localFeedId(acc, '1')])
      expect(c.upsertFolders).toEqual([])
    })

    it.each([
      ['first', [b, a]],
      ['second', [a, b]]
    ])('keeps the stored one when it is listed %s', (_, remote) => {
      const c = structureChange(acc, { folders: [], feeds: [feedOf(b)] }, remote, now)
      expect(c.upsertFeeds).toEqual([])
      expect(c.deleteFeedIds).toEqual([])
    })

    it.each([
      ['first', (x: RemoteFeed, y: RemoteFeed) => [x, y]],
      ['second', (x: RemoteFeed, y: RemoteFeed) => [y, x]]
    ])('a stored feed moved onto a stored address, listed %s, stays as it was', (_, order) => {
      const old = rf('1', { folderNames: ['A'] })
      const cur: LibraryMeta = { folders: [folderOf('A')], feeds: [feedOf(old), feedOf(b)] }
      const c = structureChange(acc, cur, order({ ...a, folderNames: ['A'] }, b), now)
      expect(c).toEqual({
        upsertFolders: [],
        deleteFolderIds: [],
        upsertFeeds: [],
        deleteFeedIds: []
      })
    })

    it('a stored feed that moved wins over a new one, listed after it', () => {
      const c = structureChange(acc, { folders: [], feeds: [feedOf(rf('1'))] }, [b, a], now)
      expect(ids(c.upsertFeeds)).toEqual([localFeedId(acc, '1')])
      expect(c.deleteFeedIds).toEqual([])
    })

    it('leaves out a new feed whose address a kept stored feed still holds', () => {
      const cur: LibraryMeta = { folders: [], feeds: [feedOf(rf('1')), feedOf(b)] }
      const c = structureChange(acc, cur, [a, b, rf('3', { feedUrl: rf('1').feedUrl })], now)
      expect(c.upsertFeeds).toEqual([])
      expect(c.deleteFeedIds).toEqual([])
    })

    it('a stored feed that can’t take its new address still takes its name and folder', () => {
      const cur: LibraryMeta = { folders: [], feeds: [feedOf(rf('1')), feedOf(b)] }
      const c = structureChange(acc, cur, [{ ...a, title: 'New', folderNames: ['A'] }, b], now)
      expect(c.upsertFeeds).toEqual([
        { ...cur.feeds[0], title: 'New', folderId: localFolderId(acc, 'A') }
      ])
      expect(c.upsertFolders).toEqual([folderOf('A')])
    })

    it('one feed that can’t move stops another from taking its old address', () => {
      // 3 wants 1's address, 1 wants 2's, and 2 stays: listed so that 3 is settled first.
      const cur: LibraryMeta = { folders: [], feeds: [feedOf(rf('1')), feedOf(b), feedOf(rf('3'))] }
      const c = structureChange(acc, cur, [rf('3', { feedUrl: rf('1').feedUrl }), a, b], now)
      expect(c.upsertFeeds).toEqual([])
      expect(c.deleteFeedIds).toEqual([])
    })
  })

  it('a moved feed listed twice still moves', () => {
    const cur: LibraryMeta = { folders: [], feeds: [feedOf(rf('1'))] }
    const moved = rf('1', { feedUrl: 'https://example.com/new.xml' })
    const c = structureChange(acc, cur, [moved, moved], now)
    expect(c.upsertFeeds.map((f) => f.url)).toEqual(['https://example.com/new.xml'])
  })

  it('two feeds that traded addresses both move', () => {
    const cur: LibraryMeta = { folders: [], feeds: [feedOf(rf('1')), feedOf(rf('2'))] }
    const c = structureChange(
      acc,
      cur,
      [rf('1', { feedUrl: rf('2').feedUrl }), rf('2', { feedUrl: rf('1').feedUrl })],
      now
    )
    expect(c.upsertFeeds.map((f) => f.url)).toEqual([rf('2').feedUrl, rf('1').feedUrl])
  })

  it('never touches Local or other accounts', () => {
    const r = rf('1')
    const cur: LibraryMeta = {
      folders: [{ id: 'folder-local', name: 'Local' }, folderOf('X', other)],
      feeds: [
        {
          id: 'feed-local',
          title: 'L',
          url: 'https://l.example/rss',
          siteUrl: 'https://l.example',
          folderId: 'folder-local',
          color: '#B4462E',
          kind: 'article',
          status: 'ok'
        },
        feedOf(rf('9', { folderNames: ['X'] }), { id: localFeedId(other, '9'), accountId: other })
      ]
    }
    const c = structureChange(acc, cur, [r], now)
    expect(c.deleteFeedIds).toEqual([])
    expect(c.deleteFolderIds).toEqual([])
    expect(c.upsertFolders).toEqual([])
    expect(c.upsertFeeds.map((f) => f.id)).toEqual([localFeedId(acc, '1')])
    expect(c.upsertFeeds.every((f) => f.accountId === acc)).toBe(true)
  })
})
