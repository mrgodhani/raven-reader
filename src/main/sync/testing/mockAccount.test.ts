// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ABOVE_SAFE_INTEGER, createMockAccount, seedMockAccount } from './mockAccount'

describe('MockAccount', () => {
  it('gives entries strictly increasing creation order and time, unread and unstarred by default', () => {
    const account = createMockAccount({ start: '2026-01-01T00:00:00.000Z', stepMs: 1000 })
    const feed = account.addFeed()
    const [a, b] = account.addEntries(feed.remoteId, 2)
    expect(b.created).toBeGreaterThan(a.created)
    expect(a.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(b.createdAt).toBe('2026-01-01T00:00:01.000Z')
    expect(account.isRead(a.remoteId)).toBe(false)
    expect(account.isStarred(a.remoteId)).toBe(false)
    expect(account.entryList().map((e) => e.remoteId)).toEqual([a.remoteId, b.remoteId])
  })

  it('state helpers return the ids the account has, changed or not, and log only real changes', () => {
    const account = createMockAccount()
    const feed = account.addFeed()
    const [a] = account.addEntries(feed.remoteId, 1)
    const logged = account.log.length
    expect(account.markRead([a.remoteId, 'nope'])).toEqual([a.remoteId])
    expect(account.markRead([a.remoteId])).toEqual([a.remoteId])
    expect(account.log.length).toBe(logged + 1)
    expect(account.isRead(a.remoteId)).toBe(true)
    account.star([a.remoteId])
    account.unstar([a.remoteId])
    expect(account.isStarred(a.remoteId)).toBe(false)
  })

  it('changesSince coalesces per entry with current values, and skips removed entries', () => {
    const account = createMockAccount()
    const feed = account.addFeed()
    const [a, b, c] = account.addEntries(feed.remoteId, 3)
    const token = account.seq
    account.markRead([a.remoteId])
    account.markUnread([a.remoteId])
    account.markRead([a.remoteId])
    account.star([b.remoteId])
    account.removeEntries([c.remoteId])
    const [d] = account.addEntries(feed.remoteId, [{ unread: false }])
    expect(account.changesSince(token)).toEqual([
      { remoteId: a.remoteId, read: true },
      { remoteId: b.remoteId, starred: true },
      { remoteId: d.remoteId, read: true, starred: false }
    ])
    expect(account.changesSince(account.seq)).toEqual([])
  })

  it('removing a feed removes its entries and their state, and bumps the structure tag', () => {
    const account = createMockAccount()
    const keep = account.addFeed()
    const drop = account.addFeed({ folderNames: ['A'] })
    account.addEntries(keep.remoteId, 1)
    const [gone] = account.addEntries(drop.remoteId, [{ starred: true }])
    const tag = account.structureTag()
    expect(account.removeFeed(drop.remoteId)).toBe(true)
    expect(account.structureTag()).not.toBe(tag)
    expect(account.hasEntry(gone.remoteId)).toBe(false)
    expect(account.unread.has(gone.remoteId)).toBe(false)
    expect(account.starred.has(gone.remoteId)).toBe(false)
    expect(account.feedList().map((f) => f.remoteId)).toEqual([keep.remoteId])
  })

  it('renames a folder on every feed, merging duplicates, and bumps only the folders version', () => {
    const account = createMockAccount()
    const f1 = account.addFeed({ folderNames: ['Old', 'New'] })
    const f2 = account.addFeed({ folderNames: ['Old'] })
    const before = { ...account.versions }
    account.renameFolder('Old', 'New')
    expect(f1.folderNames).toEqual(['New'])
    expect(f2.folderNames).toEqual(['New'])
    expect(account.versions).toEqual({ ...before, folders: before.folders + 1 })
  })

  it('seeds deterministically', () => {
    const a = seedMockAccount({ feeds: 5, entriesPerFeed: 4, seed: 42 })
    const b = seedMockAccount({ feeds: 5, entriesPerFeed: 4, seed: 42 })
    expect(a.entryList()).toEqual(b.entryList())
    expect([...a.unread]).toEqual([...b.unread])
    expect(a.feedList()).toEqual(b.feedList())
    expect(a.entries.size).toBe(20)
    expect(a.feedList().some((f) => f.folderNames.length === 2)).toBe(true)
    expect(a.feedList().some((f) => f.folderNames.length === 0)).toBe(true)
    expect(a.entryList().some((e) => e.enclosure)).toBe(true)
  })

  it('seeds at most one folder per feed when multiFolder is off', () => {
    const account = seedMockAccount({ feeds: 8, entriesPerFeed: 1, seed: 1, multiFolder: false })
    expect(account.feedList().every((f) => f.folderNames.length <= 1)).toBe(true)
  })

  it('seeds ids above 2^53 as exact decimal strings', () => {
    const account = seedMockAccount({ feeds: 2, entriesPerFeed: 3, seed: 5, bigIds: true })
    const all = [...account.feeds.keys(), ...account.entries.keys()]
    for (const id of all) {
      expect(id).toMatch(/^\d+$/)
      expect(BigInt(id) >= ABOVE_SAFE_INTEGER).toBe(true)
      expect(Number.isSafeInteger(Number(id))).toBe(false)
    }
    expect(new Set(all).size).toBe(all.length)
  })

  it('seeds opaque ids containing ":" when asked', () => {
    const account = seedMockAccount({ feeds: 6, entriesPerFeed: 6, seed: 9, opaqueIds: true })
    const all = [...account.feeds.keys(), ...account.entries.keys()]
    expect(all.some((id) => id.includes(':'))).toBe(true)
    for (const e of account.entryList()) expect(account.feeds.has(e.remoteFeedId)).toBe(true)
  })
})
