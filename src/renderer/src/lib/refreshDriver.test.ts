import { describe, expect, it, vi } from 'vitest'
import type { FeedCheckResult, LibraryBackend, RefreshStatus } from '@shared/types'
import { setBridge } from './bridge/port'
import { webDriver, type DriverLibrary } from './refreshDriver'

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>https://a.example/</link>
<item><guid>1</guid><title>One</title><link>https://a.example/1</link><pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate><description>x</description></item>
</channel></rss>`

function fakeLibrary() {
  const recorded: FeedCheckResult[] = []
  let last: string | null = null
  const backend = {
    refreshableFeeds: async () => [{ id: 'f1', url: 'https://a.example/feed' }],
    lastRefreshAt: async () => last,
    setLastRefreshAt: async (iso: string) => {
      last = iso
    }
  } as unknown as LibraryBackend
  const library: DriverLibrary = {
    run: (job) => job(backend),
    recordCheck: async (check) => {
      recorded.push(check)
      return check.ok && !('notModified' in check) ? check.feed.items.length : 0
    }
  }
  return { library, recorded, last: () => last }
}

const okFetch = vi.fn(async () => ({
  ok: true,
  status: 200,
  url: 'https://a.example/feed',
  contentType: 'application/rss+xml',
  body: RSS
}))

describe('dev:web refresh driver', () => {
  it('Refresh now checks the feeds with the renderer’s parser and records the result', async () => {
    const { library, recorded, last } = fakeLibrary()
    const driver = webDriver(library, okFetch)
    const seen: RefreshStatus[] = []
    driver.onStatus((s) => seen.push(s))
    await driver.now()
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({ feedId: 'f1', ok: true })
    expect(seen.at(-1)?.phase).toBe('idle')
    expect(last()).not.toBeNull()
    expect((await driver.status()).lastRunAt).toBe(last())
  })

  it('fetches through the bridge as it is when a run starts, not as it was at load', async () => {
    const { library, recorded } = fakeLibrary()
    const fetchText = vi.fn(okFetch)
    const restore = setBridge({ net: { fetchText } })
    try {
      await webDriver(library).now()
    } finally {
      restore()
    }
    expect(fetchText).toHaveBeenCalledWith('https://a.example/feed', expect.anything())
    expect(recorded).toHaveLength(1)
  })

  it('has no schedule: nothing runs until asked', async () => {
    vi.useFakeTimers()
    okFetch.mockClear()
    const { library } = fakeLibrary()
    const driver = webDriver(library, okFetch)
    await driver.setPrefs({ mode: 'interval', intervalMinutes: 15, cron: '', keepRunning: true })
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
    expect(okFetch).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('stops calling a listener that unsubscribed', async () => {
    const { library } = fakeLibrary()
    const driver = webDriver(library, okFetch)
    const listener = vi.fn()
    driver.onStatus(listener)()
    await driver.now()
    expect(listener).not.toHaveBeenCalled()
  })
})
