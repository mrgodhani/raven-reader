import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '@shared/types'
import { RSS } from './__fixtures__/feeds'
import { checkFeeds } from './importRunner'

const ok = (url: string, body = RSS): FetchResult => ({
  ok: true,
  status: 200,
  url,
  contentType: 'application/rss+xml',
  body
})

// Shaped like blogTO's feed: declares atom, dc and xlink, but uses media: without declaring it.
const UNDECLARED_MEDIA = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xlink="http://www.w3.org/1999/xlink"><channel>
<title>City Guide</title><link>https://city.example</link>
<item><title>A bakery opens</title><link>https://city.example/bakery/</link><guid>bakery</guid>
<description>&lt;p&gt;Fresh bread &amp;amp; pastries.&lt;/p&gt;</description><dc:creator>Sam Lee</dc:creator>
<media:content medium="image" type="image/jpeg" url="https://cdn.city.example/a.jpg" width="1200"><media:title>Bakery</media:title></media:content></item>
</channel></rss>`

afterEach(() => {
  vi.restoreAllMocks()
})

const down = (url: string, error?: FetchResult['error']): FetchResult => ({
  ok: false,
  status: 0,
  url,
  contentType: '',
  body: '',
  ...(error ? { error } : {})
})

describe('checkFeeds', () => {
  it('fetches and parses every feed, reporting progress as it goes', async () => {
    const fetchText = vi.fn(async (url: string) =>
      url.includes('broken') ? { ...ok(url), ok: false, status: 404 } : ok(url)
    )
    const progress = vi.fn()
    const results = await checkFeeds(
      [
        { feedId: 'a', url: 'https://a.example/feed' },
        { feedId: 'b', url: 'https://broken.example/feed' },
        { feedId: 'c', url: 'https://c.example/feed' }
      ],
      fetchText,
      { onProgress: progress }
    )
    expect(results.map((r) => [r.feedId, r.ok])).toEqual([
      ['a', true],
      ['b', false],
      ['c', true]
    ])
    expect(results[0].ok && results[0].feed.items).toHaveLength(2)
    expect(results[1]).toMatchObject({ ok: false, error: { code: 'http', status: 404 } })
    expect(progress).toHaveBeenLastCalledWith({ done: 3, total: 3, failed: 1 })
  })

  it('parses a feed that uses a namespace prefix it never declares', async () => {
    const fetchText = vi.fn(async (url: string) => ok(url, UNDECLARED_MEDIA))
    const [result] = await checkFeeds(
      [{ feedId: 'a', url: 'https://city.example/rss/articles.xml' }],
      fetchText
    )
    expect(result.ok).toBe(true)
    expect(result.ok && result.feed.items).toEqual([
      expect.objectContaining({
        title: 'A bakery opens',
        author: 'Sam Lee',
        thumbnail: 'https://cdn.city.example/a.jpg'
      })
    ])
  })

  it('treats a page that is not a feed as a failure with a reason', async () => {
    const fetchText = vi.fn(async (url: string) => ok(url, '<html><body>Hi</body></html>'))
    const [result] = await checkFeeds([{ feedId: 'a', url: 'https://a.example/' }], fetchText)
    expect(result).toMatchObject({ ok: false, error: { code: 'not-a-feed' } })
  })

  it('passes on why the fetch failed, or says the site couldn’t be reached', async () => {
    const fetchText = vi.fn(async (url: string) =>
      url.includes('slow') ? down(url, { code: 'timeout' }) : down(url)
    )
    const results = await checkFeeds(
      [
        { feedId: 'a', url: 'https://slow.example/feed' },
        { feedId: 'b', url: 'https://silent.example/feed' }
      ],
      fetchText
    )
    expect(results.map((r) => !r.ok && r.error)).toEqual([{ code: 'timeout' }, { code: 'network' }])
  })

  it('reports a check that broke as check-failed, and logs what broke', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchText = vi.fn(async () => {
      throw new Error('An object could not be cloned.')
    })
    const [result] = await checkFeeds([{ feedId: 'a', url: 'https://a.example/' }], fetchText)
    expect(result).toEqual({
      feedId: 'a',
      ok: false,
      url: 'https://a.example/',
      error: { code: 'check-failed' }
    })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].map(String).join(' ')).toContain('could not be cloned')
  })

  it('stops starting new checks once cancelled', async () => {
    let cancelled = false
    const fetchText = vi.fn(async (url: string) => {
      cancelled = true
      return ok(url)
    })
    const feeds = Array.from({ length: 10 }, (_, i) => ({
      feedId: `f${i}`,
      url: `https://f${i}.example/`
    }))
    const results = await checkFeeds(feeds, fetchText, {
      concurrency: 1,
      isCancelled: () => cancelled
    })
    expect(fetchText).toHaveBeenCalledTimes(1)
    expect(results).toHaveLength(1)
  })

  it('hands each result over as soon as that feed is checked', async () => {
    const order: string[] = []
    const fetchText = vi.fn(async (url: string) => ok(url))
    await checkFeeds(
      [
        { feedId: 'a', url: 'https://a.example/' },
        { feedId: 'b', url: 'https://b.example/' }
      ],
      fetchText,
      {
        concurrency: 1,
        onResult: (r) => order.push(r.feedId),
        onProgress: () => order.push('progress')
      }
    )
    expect(order).toEqual(['a', 'progress', 'b', 'progress'])
  })
})
