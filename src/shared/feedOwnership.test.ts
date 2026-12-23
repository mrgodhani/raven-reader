// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mergeFeed } from './feedOwnership'
import type { Feed } from './types'

const feed = (over: Partial<Feed> = {}): Feed => ({
  id: 'f1',
  title: 'Title',
  url: 'https://f1.example/feed.xml',
  siteUrl: 'https://f1.example/',
  folderId: null,
  color: '#111111',
  kind: 'article',
  status: 'ok',
  ...over
})

describe('mergeFeed', () => {
  it('takes the reader’s fields from the edit and a check’s fields from the checked copy', () => {
    const edited = feed({ title: 'Mine', url: 'https://f1.example/b.xml', folderId: 'fo' })
    const checked = feed({
      status: 'error',
      lastError: 'http:500',
      kind: 'podcast',
      siteUrl: 'https://found.example/',
      iconUrl: 'https://found.example/i.png',
      lastCheckedAt: '2026-12-01T09:00:00.000Z'
    })
    expect(mergeFeed({ edited, checked })).toEqual({
      ...checked,
      title: 'Mine',
      url: 'https://f1.example/b.xml',
      folderId: 'fo'
    })
  })

  it('drops an error the check has cleared, rather than leaving an undefined key', () => {
    const merged = mergeFeed({
      edited: feed({ status: 'error', lastError: 'timeout', iconUrl: 'https://old.example/i.png' }),
      checked: feed()
    })
    expect(merged).toEqual(feed())
    expect(merged).not.toHaveProperty('lastError')
    expect(merged).not.toHaveProperty('iconUrl')
  })

  it('changes neither copy', () => {
    const edited = Object.freeze(feed({ title: 'Mine' }))
    const checked = Object.freeze(feed({ status: 'error' }))
    expect(() => mergeFeed({ edited, checked })).not.toThrow()
  })
})
