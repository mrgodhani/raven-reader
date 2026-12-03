// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type {
  FeedCheckResult,
  FetchOptions,
  FetchResult,
  ParsedItem,
  RefreshableFeed
} from './types'
import { createRunner, type ParsedFeedData } from './refreshRun'

const ok = (body = '<rss/>', extra: Partial<FetchResult> = {}): FetchResult => ({
  ok: true,
  status: 200,
  url: 'https://a.example/feed',
  contentType: 'application/rss+xml',
  body,
  ...extra
})
const parsed = (n = 1): ParsedFeedData => ({
  siteUrl: 'https://a.example/',
  kind: 'article',
  items: Array.from({ length: n }, (_, i) => ({ guid: `g${i}` }) as ParsedItem)
})
const feedsOf = (...urls: string[]): RefreshableFeed[] =>
  urls.map((url, i) => ({ id: `f${i + 1}`, url }))

function setup(
  feeds: RefreshableFeed[],
  overrides: Partial<Parameters<typeof createRunner>[0]> = {}
) {
  const recorded: FeedCheckResult[] = []
  const deps = {
    feeds: async () => feeds,
    fetch: vi.fn<(url: string, options: FetchOptions) => Promise<FetchResult>>(async () => ok()),
    parse: vi.fn(async () => parsed()),
    record: vi.fn(async (check: FeedCheckResult) => {
      recorded.push(check)
      return check.ok && !('notModified' in check) ? check.feed.items.length : 0
    }),
    onProgress: vi.fn(),
    ...overrides
  }
  return { deps, recorded, runner: createRunner(deps) }
}

describe('refresh run', () => {
  it('checks every feed, records each result and totals the new articles', async () => {
    const { runner, recorded } = setup(feedsOf('https://a.example/1', 'https://b.example/2'))
    const summary = await runner.run()
    expect(summary).toEqual({ feeds: 2, failed: 0, added: 2 })
    expect(recorded.map((c) => c.feedId).sort()).toEqual(['f1', 'f2'])
  })

  it('sends stored validators and a 10 second timeout, and never allows a public host private access', async () => {
    const { runner, deps } = setup([
      {
        id: 'f1',
        url: 'https://a.example/1',
        etag: '"v1"',
        lastModified: 'Mon, 30 Nov 2026 10:00:00 GMT'
      }
    ])
    await runner.run()
    expect(deps.fetch).toHaveBeenCalledWith('https://a.example/1', {
      timeoutMs: 10_000,
      allowPrivate: false,
      ifNoneMatch: '"v1"',
      ifModifiedSince: 'Mon, 30 Nov 2026 10:00:00 GMT'
    })
  })

  it('allows private access only for a feed whose own host is private', async () => {
    const { runner, deps } = setup(feedsOf('http://192.168.1.5/feed', 'https://a.example/1'))
    await runner.run()
    const byUrl = Object.fromEntries(
      vi.mocked(deps.fetch).mock.calls.map(([u, o]) => [u, o.allowPrivate])
    )
    expect(byUrl).toEqual({ 'http://192.168.1.5/feed': true, 'https://a.example/1': false })
  })

  it('records a 304 as a good check and downloads and parses nothing', async () => {
    const { runner, deps, recorded } = setup(feedsOf('https://a.example/1'), {
      fetch: vi.fn(async () => ok('', { status: 304, notModified: true, etag: '"v1"' }))
    })
    const summary = await runner.run()
    expect(deps.parse).not.toHaveBeenCalled()
    expect(recorded[0]).toMatchObject({ ok: true, notModified: true, etag: '"v1"' })
    expect(summary).toEqual({ feeds: 1, failed: 0, added: 0 })
  })

  it('carries the validators of a fresh response into the recorded check', async () => {
    const { runner, recorded } = setup(feedsOf('https://a.example/1'), {
      fetch: vi.fn(async () =>
        ok('<rss/>', { etag: '"new"', lastModified: 'Tue, 01 Dec 2026 10:00:00 GMT' })
      )
    })
    await runner.run()
    expect(recorded[0]).toMatchObject({
      ok: true,
      etag: '"new"',
      lastModified: 'Tue, 01 Dec 2026 10:00:00 GMT'
    })
  })

  it('one failure, parse miss or throw never stops the others', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/bad')) return { ...ok(), ok: false, status: 500 }
      if (url.endsWith('/down'))
        return { ...ok(), ok: false, status: 0, error: { code: 'timeout' as const } }
      if (url.endsWith('/boom')) throw new Error('kaboom')
      return ok(url.endsWith('/notfeed') ? 'x' : '<rss/>')
    })
    const parse = vi.fn(async (body: string) => (body === 'x' ? null : parsed()))
    const { runner, recorded } = setup(
      feedsOf(
        'https://a.example/bad',
        'https://a.example/down',
        'https://a.example/boom',
        'https://a.example/notfeed',
        'https://a.example/good'
      ),
      { fetch, parse }
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const summary = await runner.run()
    expect(summary).toEqual({ feeds: 5, failed: 4, added: 1 })
    const errors = Object.fromEntries(
      recorded.map((c) => [c.feedId, c.ok ? 'ok' : JSON.stringify(c.error)])
    )
    expect(errors).toEqual({
      f1: '{"code":"http","status":500}',
      f2: '{"code":"timeout"}',
      f3: '{"code":"check-failed"}',
      f4: '{"code":"not-a-feed"}',
      f5: 'ok'
    })
  })

  it('counts a feed whose result could not be saved as failed and carries on', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let calls = 0
    const { runner } = setup(feedsOf('https://a.example/1', 'https://a.example/2'), {
      record: vi.fn(async () => {
        if (calls++ === 0) throw new Error('disk full')
        return 3
      })
    })
    expect(await runner.run()).toEqual({ feeds: 2, failed: 1, added: 3 })
  })

  it('runs at most the given number of checks at once', async () => {
    let active = 0
    let peak = 0
    const fetch = vi.fn(async () => {
      active++
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return ok()
    })
    const urls = Array.from({ length: 20 }, (_, i) => `https://a.example/${i}`)
    const { runner } = setup(feedsOf(...urls), { fetch, concurrency: 4 })
    await runner.run()
    expect(peak).toBe(4)
  })

  it('reports progress after each feed, ending at the total', async () => {
    const { runner, deps } = setup(feedsOf('https://a.example/1', 'https://a.example/2'))
    await runner.run()
    const calls = (vi.mocked(deps.onProgress!).mock.calls as [unknown][]).map(([p]) => p)
    expect(calls[0]).toEqual({ done: 0, total: 2, failed: 0 })
    expect(calls.at(-1)).toEqual({ done: 2, total: 2, failed: 0 })
  })

  it('joins a run that is already going instead of starting a second one', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const fetch = vi.fn(async () => {
      await gate
      return ok()
    })
    const { runner } = setup(feedsOf('https://a.example/1'), { fetch })
    const first = runner.run()
    expect(runner.running).toBe(true)
    const second = runner.run()
    expect(second).toBe(first)
    release()
    await first
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(runner.running).toBe(false)
    await runner.run()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('with no feeds, finishes at once', async () => {
    const { runner } = setup([])
    expect(await runner.run()).toEqual({ feeds: 0, failed: 0, added: 0 })
  })

  it('reports a failure to list the feeds as a thrown error and is runnable again', async () => {
    let first = true
    const { runner } = setup([], {
      feeds: async () => {
        if (first) {
          first = false
          throw new Error('db gone')
        }
        return []
      }
    })
    await expect(runner.run()).rejects.toThrow('db gone')
    expect(runner.running).toBe(false)
    await expect(runner.run()).resolves.toEqual({ feeds: 0, failed: 0, added: 0 })
  })
})
