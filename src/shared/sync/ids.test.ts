import { describe, expect, it } from 'vitest'
import { localArticleId, localFeedId, localFolderId, remoteIdOf } from './ids'

const acc = 'feedbin-lq3x9k'

describe('local ids', () => {
  it('builds ids with the documented shape', () => {
    expect(localFeedId(acc, '42')).toBe(`${acc}:f:42`)
    expect(localArticleId(acc, '42')).toBe(`${acc}:a:42`)
    expect(localFolderId(acc, 'News')).toBe(`${acc}:d:News`)
  })

  const remoteIds = [
    '42',
    '1765432109876543210',
    '9007199254740993',
    'deadbeefcafe0123',
    '507f1f77bcf86cd799439011',
    'a:b',
    '100%',
    '%3A',
    'x:%:y%25',
    ':',
    '%'
  ]

  it.each(remoteIds)('round-trips remote id %s', (id) => {
    expect(remoteIdOf(localFeedId(acc, id))).toEqual({ accountId: acc, kind: 'f', remoteId: id })
    expect(remoteIdOf(localArticleId(acc, id))).toEqual({ accountId: acc, kind: 'a', remoteId: id })
  })

  it.each(['News', 'a:b', 'ニュース', 'أخبار', 'Tech: 100% fun', 'Café'])(
    'round-trips folder name %s',
    (name) => {
      expect(remoteIdOf(localFolderId(acc, name))).toEqual({
        accountId: acc,
        kind: 'd',
        remoteId: name
      })
    }
  )

  it('never lets different remote ids collide', () => {
    const ids = ['a:b', 'a%3Ab', 'a%253Ab', 'a', 'b', '%', '%25']
    expect(new Set(ids.map((i) => localFeedId(acc, i))).size).toBe(ids.length)
  })

  it('keeps the escaped part free of colons', () => {
    expect(localFeedId(acc, 'a:b').split(':')).toHaveLength(3)
  })

  it('returns null for Local ids', () => {
    for (const id of [
      'feed-k3j2h1',
      'folder-abc123',
      'feed-k3j2h1:9f8e7d6c',
      'feed-k3j2h1:f',
      'f:a:b',
      'sample-feed:3'
    ]) {
      expect(remoteIdOf(id)).toBeNull()
    }
  })

  it('returns null for malformed input', () => {
    for (const id of [
      '',
      ':',
      `${acc}`,
      `${acc}:f`,
      `${acc}:f:`,
      `${acc}:x:1`,
      `${acc}:f:1:2`,
      `${acc}:f:bad%zz`,
      `${acc}:f:bad%`,
      `${acc}:f:bad%3a`,
      `Feedbin:f:1`,
      `-x:f:1`
    ]) {
      expect(remoteIdOf(id)).toBeNull()
    }
  })
})
