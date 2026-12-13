import type { ApiOf } from '@shared/bridge/declare'
import type { refresh } from '@shared/bridge/capabilities'
import type { RefreshPrefs, RefreshStatus } from '@shared/types'
import { createRefreshService } from '@shared/refreshService'
import { bridge } from './bridge/port'
import type { Fetcher } from './discovery'
import { parseFeed } from './feedparse'

/** What the refresh store talks to: the main process under Electron, a small stand-in in dev:web. */
export interface RefreshDriver {
  now(): Promise<void>
  status(): Promise<RefreshStatus>
  onStatus(listener: (status: RefreshStatus) => void): () => void
  setPrefs(prefs: RefreshPrefs): Promise<void>
}

/** The pieces of the library store the dev:web stand-in needs. */
export interface DriverLibrary {
  run: <T>(job: (b: import('@shared/types').LibraryBackend) => Promise<T>) => Promise<T | undefined>
  recordCheck: (check: import('@shared/types').FeedCheckResult) => Promise<number>
}

/**
 * dev:web has no main process, so refresh runs here with the same service, over the in-memory library
 * and the dev fetch route. It has no schedule and no run at launch (the sample library's feeds are
 * made up, and checking them would mark every one as failing): only Refresh now runs it.
 */
export function webDriver(
  library: DriverLibrary,
  // Asked at call time, so a preview or test that swaps the bridge is heard.
  fetchText: Fetcher = (url, options) => bridge().net.fetchText(url, options)
): RefreshDriver {
  const listeners = new Set<(status: RefreshStatus) => void>()
  const service = createRefreshService({
    now: () => new Date(),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
    initialPrefs: { mode: 'manual', intervalMinutes: 30, cron: '0 7 * * *', keepRunning: false },
    runnerDeps: {
      feeds: async () => (await library.run((b) => b.refreshableFeeds())) ?? [],
      fetch: fetchText,
      parse: async (text, url) => {
        const feed = parseFeed(text, url)
        return feed ? { siteUrl: feed.siteUrl, kind: feed.kind, items: feed.items } : null
      },
      record: (check) => library.recordCheck(check)
    },
    loadLastRunAt: async () => (await library.run((b) => b.lastRefreshAt())) ?? null,
    saveLastRunAt: async (iso) => {
      await library.run((b) => b.setLastRefreshAt(iso))
    },
    broadcast: (status) => listeners.forEach((l) => l(status))
  })
  return {
    now: () => service.refreshNow(),
    status: async () => service.status(),
    onStatus: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // The schedule never runs here, so there is nothing to tell.
    setPrefs: async () => {}
  }
}

export function bridgeDriver(api: ApiOf<typeof refresh>): RefreshDriver {
  return api
}
