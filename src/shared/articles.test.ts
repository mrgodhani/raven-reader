import { describe, expect, it } from 'vitest'
import {
  MAX_IMPORTED_PER_FEED,
  articleHash,
  articleId,
  feedAfterCheck,
  newArticles,
  readingMinutes
} from './articles'
import type { Feed, ParsedItem } from './types'

const NOW = new Date('2026-11-29T10:00:00.000Z')

const item = (over: Partial<ParsedItem> = {}): ParsedItem => ({
  guid: 'guid-1',
  title: 'Hello',
  url: 'https://x.example/a',
  publishedAt: '2026-11-28T08:00:00.000Z',
  summary: 'Short',
  contentHtml: '<p>Body</p>',
  ...over
})

const feed = (over: Partial<Feed> = {}): Feed => ({
  id: 'f1',
  title: 'Feed',
  url: 'https://x.example/feed.xml',
  siteUrl: 'https://x.example',
  folderId: null,
  color: '#000000',
  kind: 'article',
  status: 'ok',
  ...over
})

describe('articleHash and articleId', () => {
  it('keeps producing the ids the library already holds', () => {
    expect(articleHash('guid-1')).toBe('73wl0m')
    expect(articleId('f1', item())).toBe('f1:73wl0m')
  })

  it('falls back from guid to url to title', () => {
    expect(articleId('f1', item({ guid: '' }))).toBe(`f1:${articleHash('https://x.example/a')}`)
    expect(articleId('f1', item({ guid: '', url: '' }))).toBe(`f1:${articleHash('Hello')}`)
  })
})

describe('readingMinutes', () => {
  it('estimates at 230 words per minute and never below one', () => {
    expect(readingMinutes('')).toBe(1)
    expect(readingMinutes(`<p>${'word '.repeat(231)}</p>`)).toBe(2)
  })
})

describe('newArticles', () => {
  const base = { feedId: 'f1', siteUrl: 'https://x.example', now: NOW }

  it('maps items to articles, newest first', () => {
    const older = item({ guid: 'a', publishedAt: '2026-11-01T00:00:00.000Z' })
    const newer = item({ guid: 'b', publishedAt: '2026-11-20T00:00:00.000Z', author: 'Ana' })
    const out = newArticles({ ...base, items: [older, newer], existingIds: new Set() })
    expect(out.map((a) => a.id)).toEqual([`f1:${articleHash('b')}`, `f1:${articleHash('a')}`])
    expect(out[0]).toMatchObject({ feedId: 'f1', title: 'Hello', author: 'Ana', summary: 'Short' })
  })

  it('skips ids already in the library and repeats within one batch', () => {
    const existing = new Set([articleId('f1', item())])
    const out = newArticles({
      ...base,
      items: [item(), item({ guid: 'b' }), item({ guid: 'b' })],
      existingIds: existing
    })
    expect(out.map((a) => a.id)).toEqual([articleId('f1', item({ guid: 'b' }))])
  })

  it(`keeps only the newest ${MAX_IMPORTED_PER_FEED} of a large backlog`, () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      item({ guid: `g-${i}`, publishedAt: new Date(Date.UTC(2026, 9, 1, i)).toISOString() })
    )
    const out = newArticles({ ...base, items: many, existingIds: new Set() })
    expect(out).toHaveLength(MAX_IMPORTED_PER_FEED)
    expect(out[0].publishedAt).toBe(many[59].publishedAt)
  })

  it('stamps a missing date and title, and replaces an unsafe link with the site', () => {
    const out = newArticles({
      ...base,
      items: [item({ publishedAt: '', title: '', url: 'javascript:alert(1)' })],
      existingIds: new Set()
    })
    expect(out[0]).toMatchObject({
      publishedAt: NOW.toISOString(),
      title: 'Untitled',
      url: 'https://x.example'
    })
  })

  it('drops an unsafe thumbnail and keeps media', () => {
    const media = {
      kind: 'audio',
      src: 'https://x.example/a.mp3',
      type: 'audio/mpeg',
      durationSec: 5
    } as const
    const out = newArticles({
      ...base,
      items: [item({ thumbnail: 'javascript:x', media })],
      existingIds: new Set()
    })
    expect(out[0].thumbnail).toBeUndefined()
    expect(out[0].media).toEqual(media)
  })
})

describe('feedAfterCheck', () => {
  it('records a failure with its reason as a code, and leaves the rest alone', () => {
    const out = feedAfterCheck(feed(), {
      feedId: 'f1',
      ok: false,
      url: 'u',
      error: { code: 'http', status: 500 }
    })
    expect(out).toMatchObject({
      status: 'error',
      lastError: 'http:500',
      siteUrl: 'https://x.example'
    })
    const slow = feedAfterCheck(feed(), {
      feedId: 'f1',
      ok: false,
      url: 'u',
      error: { code: 'timeout' }
    })
    expect(slow.lastError).toBe('timeout')
  })

  it('replaces an error stored as a sentence with the new code', () => {
    const out = feedAfterCheck(
      feed({ status: 'error', lastError: 'The site took too long to respond.' }),
      { feedId: 'f1', ok: false, url: 'u', error: { code: 'not-a-feed' } }
    )
    expect(out.lastError).toBe('not-a-feed')
  })

  it('applies a success: kind, site, favicon, and clears the old error', () => {
    const out = feedAfterCheck(feed({ status: 'error', lastError: 'old' }), {
      feedId: 'f1',
      ok: true,
      url: 'u',
      feed: { siteUrl: 'https://blog.example/', kind: 'podcast', items: [] }
    })
    expect(out).toMatchObject({ status: 'ok', kind: 'podcast', siteUrl: 'https://blog.example/' })
    expect(out.iconUrl).toBe('https://blog.example/favicon.ico')
    expect(out.lastError).toBeUndefined()
  })

  it('keeps the current site when the reported one is unsafe, and an existing icon', () => {
    const out = feedAfterCheck(feed({ iconUrl: 'https://x.example/i.png' }), {
      feedId: 'f1',
      ok: true,
      url: 'u',
      feed: { siteUrl: 'javascript:x', kind: 'article', items: [] }
    })
    expect(out.siteUrl).toBe('https://x.example')
    expect(out.iconUrl).toBe('https://x.example/i.png')
  })

  it('still records the check when no valid site address is known', () => {
    const out = feedAfterCheck(feed({ siteUrl: '' }), {
      feedId: 'f1',
      ok: true,
      url: 'u',
      feed: { siteUrl: '', kind: 'article', items: [] }
    })
    expect(out).toMatchObject({ status: 'ok', kind: 'article' })
    expect(out.iconUrl).toBeUndefined()
  })
})
