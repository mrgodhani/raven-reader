// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RefreshableFeed, RefreshPrefs, RefreshStatus } from './types'
import { createRefreshService } from './refreshService'

const MIN = 60_000
const interval = (minutes: number, over: Partial<RefreshPrefs> = {}): RefreshPrefs => ({
  mode: 'interval',
  intervalMinutes: minutes,
  cron: '0 7 * * *',
  keepRunning: true,
  ...over
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 1, 10, 0, 0))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup(
  prefs: RefreshPrefs,
  options: {
    lastRunAt?: string | null
    windowOpen?: boolean
    feeds?: () => Promise<RefreshableFeed[]>
    afterRun?: () => Promise<void>
  } = {}
) {
  let saved: string | null = options.lastRunAt ?? null
  const broadcasts: RefreshStatus[] = []
  const gate = { hold: null as Promise<void> | null }
  const fetch = vi.fn(async () => {
    if (gate.hold) await gate.hold
    return {
      ok: true,
      status: 200,
      url: 'https://a.example/feed',
      contentType: 'x',
      body: '<rss/>'
    }
  })
  const record = vi.fn(async () => 1)
  const onInvalidCron = vi.fn()
  const service = createRefreshService({
    now: () => new Date(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    initialPrefs: prefs,
    loadLastRunAt: async () => saved,
    saveLastRunAt: async (iso) => {
      saved = iso
    },
    broadcast: (s) => broadcasts.push(s),
    onInvalidCron,
    ...(options.afterRun ? { afterRun: options.afterRun } : {}),
    runnerDeps: {
      feeds: options.feeds ?? (async () => [{ id: 'f1', url: 'https://a.example/feed' }]),
      fetch,
      parse: async () => ({ siteUrl: 'https://a.example/', kind: 'article', items: [] }),
      record
    }
  })
  service.setWindowOpen(options.windowOpen ?? true)
  return { service, fetch, record, broadcasts, gate, onInvalidCron, saved: () => saved }
}

const iso = (ms: number): string => new Date(Date.now() - ms).toISOString()

describe('refresh service', () => {
  it('runs at launch when it never ran, and records when it ended', async () => {
    const { service, fetch, saved } = setup(interval(30))
    await service.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(service.status()).toMatchObject({ phase: 'idle', lastRunAt: new Date().toISOString() })
    expect(saved()).toBe(new Date().toISOString())
  })

  it('does not run at launch when the last run is recent, then runs when the interval is up', async () => {
    const { service, fetch } = setup(interval(30), { lastRunAt: iso(10 * MIN) })
    await service.start()
    await vi.advanceTimersByTimeAsync(19 * MIN)
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2 * MIN)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps running on the interval after each run', async () => {
    const { service, fetch } = setup(interval(15), { lastRunAt: iso(1 * MIN) })
    await service.start()
    await vi.advanceTimersByTimeAsync(15 * MIN)
    await vi.advanceTimersByTimeAsync(15 * MIN)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('manual never runs by itself, not even at launch, but Refresh now works', async () => {
    const { service, fetch } = setup(interval(30, { mode: 'manual' }))
    await service.start()
    await vi.advanceTimersByTimeAsync(24 * 60 * MIN)
    expect(fetch).not.toHaveBeenCalled()
    await service.refreshNow()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('cron runs at the matching time once, not in a loop', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 6, 59, 30))
    const { service, fetch } = setup(interval(30, { mode: 'cron', cron: '0 7 * * *' }), {
      lastRunAt: iso(60 * MIN)
    })
    await service.start()
    await vi.advanceTimersByTimeAsync(29_000)
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(24 * 60 * MIN)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a missed cron time while closed triggers one run at launch', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 8, 0, 0))
    const { service, fetch } = setup(interval(30, { mode: 'cron', cron: '0 7 * * *' }), {
      lastRunAt: new Date(2026, 10, 30, 7, 5).toISOString()
    })
    await service.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('never overlaps: Refresh now joins a running run and a due timer is skipped', async () => {
    const { service, fetch, gate } = setup(interval(15), { lastRunAt: iso(1 * MIN) })
    let release!: () => void
    gate.hold = new Promise<void>((r) => (release = r))
    await service.start()
    const first = service.refreshNow()
    const second = service.refreshNow()
    await vi.advanceTimersByTimeAsync(20 * MIN)
    expect(service.status().phase).toBe('running')
    expect(fetch).toHaveBeenCalledTimes(1)
    gate.hold = null
    release()
    await Promise.all([first, second])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(service.status().phase).toBe('idle')
  })

  it('reports progress to every listener, then the finished state', async () => {
    const { service, broadcasts } = setup(interval(30), { lastRunAt: iso(1 * MIN) })
    await service.start()
    await service.refreshNow()
    const phases = broadcasts.map((s) => s.phase)
    expect(phases).toContain('running')
    expect(phases.at(-1)).toBe('idle')
    expect(broadcasts.some((s) => s.phase === 'running' && s.total === 1)).toBe(true)
    expect(broadcasts.at(-1)).toMatchObject({ done: 1, total: 1, failed: 0 })
  })

  it('a new schedule takes effect at once', async () => {
    const { service, fetch } = setup(interval(120), { lastRunAt: iso(1 * MIN) })
    await service.start()
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(fetch).not.toHaveBeenCalled()
    service.setPrefs(interval(15))
    await vi.advanceTimersByTimeAsync(0)
    // 31 minutes since the last run is past a 15 minute interval: due now.
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('switching to manual stops the timer', async () => {
    const { service, fetch } = setup(interval(15), { lastRunAt: iso(1 * MIN) })
    await service.start()
    service.setPrefs(interval(15, { mode: 'manual' }))
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('with no window and keep-running off the schedule is paused, and resumes when a window opens', async () => {
    const { service, fetch } = setup(interval(15, { keepRunning: false }), {
      lastRunAt: iso(1 * MIN),
      windowOpen: true
    })
    await service.start()
    service.setWindowOpen(false)
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(fetch).not.toHaveBeenCalled()
    service.setWindowOpen(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('with no window and keep-running on it carries on', async () => {
    const { service, fetch } = setup(interval(15), { lastRunAt: iso(1 * MIN), windowOpen: true })
    await service.start()
    service.setWindowOpen(false)
    await vi.advanceTimersByTimeAsync(16 * MIN)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('a run that cannot even list the feeds ends cleanly and does not spin', async () => {
    let calls = 0
    const { service } = setup(interval(30), {
      feeds: async () => {
        calls++
        throw new Error('db gone')
      }
    })
    await service.start()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(calls).toBe(1)
    expect(service.status().phase).toBe('idle')
  })

  it('an unusable cron falls back to the default interval and says so once', async () => {
    const { service, onInvalidCron } = setup(interval(30, { mode: 'cron', cron: 'nonsense' }), {
      lastRunAt: iso(1 * MIN)
    })
    await service.start()
    service.setPrefs(interval(30, { mode: 'cron', cron: 'nonsense' }))
    expect(onInvalidCron).toHaveBeenCalledTimes(1)
    expect(onInvalidCron).toHaveBeenCalledWith('nonsense')
  })

  it('resuming from sleep runs if a run is overdue', async () => {
    const { service, fetch } = setup(interval(15), { lastRunAt: iso(1 * MIN) })
    await service.start()
    vi.setSystemTime(Date.now() + 3 * 60 * MIN)
    service.resume()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stop clears the timer', async () => {
    const { service, fetch } = setup(interval(15), { lastRunAt: iso(1 * MIN) })
    await service.start()
    service.stop()
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('refresh service: afterRun (sync after Local)', () => {
  it('runs after the Local run and before the last-run time is saved', async () => {
    const seen: Array<{ fetches: number; saved: string | null }> = []
    let probe = (): void => {}
    const { service, fetch, saved } = setup(interval(30), {
      lastRunAt: iso(1 * MIN),
      afterRun: async () => probe()
    })
    probe = () => seen.push({ fetches: fetch.mock.calls.length, saved: saved() })
    await service.start()
    const before = saved()
    await service.refreshNow()
    expect(seen).toEqual([{ fetches: 1, saved: before }])
    expect(saved()).toBe(new Date().toISOString())
    expect(service.status().phase).toBe('idle')
  })

  it('a failing afterRun is logged and the last-run time is still saved', async () => {
    const afterRun = vi.fn(async () => {
      throw new Error('sync broke')
    })
    const { service, saved } = setup(interval(30), { lastRunAt: iso(1 * MIN), afterRun })
    await service.start()
    await service.refreshNow()
    expect(afterRun).toHaveBeenCalledTimes(1)
    expect(saved()).toBe(new Date().toISOString())
    expect(console.warn).toHaveBeenCalled()
    expect(service.status().phase).toBe('idle')
  })

  it('never overlaps: Refresh now during afterRun joins the run', async () => {
    let release!: () => void
    const afterRun = vi.fn(() => new Promise<void>((r) => (release = r)))
    const { service, fetch, saved } = setup(interval(15), { lastRunAt: iso(1 * MIN), afterRun })
    await service.start()
    const first = service.refreshNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(afterRun).toHaveBeenCalledTimes(1)
    const second = service.refreshNow()
    // A due timer while afterRun is still going is skipped, not queued.
    await vi.advanceTimersByTimeAsync(20 * MIN)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(afterRun).toHaveBeenCalledTimes(1)
    const savedBefore = saved()
    release()
    await Promise.all([first, second])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(afterRun).toHaveBeenCalledTimes(1)
    expect(saved()).not.toBe(savedBefore)
  })
})
