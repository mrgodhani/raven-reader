// One refresh run: check the feeds a few at a time and record what each one said. Everything it
// touches is injected (the fetcher, the parser, the library), so it is tested in plain Node.
import { isHttpStatus, type CodedError } from './errors'
import type {
  FeedCheckResult,
  FetchOptions,
  FetchResult,
  MediaKind,
  ParsedItem,
  RefreshableFeed
} from './types'
import { isPrivateHost } from './url'

export interface ParsedFeedData {
  siteUrl: string
  kind: MediaKind
  items: ParsedItem[]
}

export interface RunProgress {
  done: number
  total: number
  failed: number
}

export interface RunSummary {
  feeds: number
  failed: number
  added: number
}

export interface RunDeps {
  feeds(): Promise<RefreshableFeed[]>
  fetch(url: string, options: FetchOptions): Promise<FetchResult>
  parse(text: string, url: string): Promise<ParsedFeedData | null>
  /** Saves one check; resolves to how many articles it added. */
  record(check: FeedCheckResult): Promise<number>
  onProgress?(progress: RunProgress): void
  concurrency?: number
}

const TIMEOUT_MS = 10_000

export function createRunner(deps: RunDeps): {
  run(): Promise<RunSummary>
  readonly running: boolean
} {
  const { concurrency = 6 } = deps
  let current: Promise<RunSummary> | null = null

  async function check(feed: RefreshableFeed): Promise<FeedCheckResult> {
    const { id: feedId, url } = feed
    try {
      // A feed on the reader's own network is theirs to reach; nothing else gets private access.
      const res = await deps.fetch(url, {
        timeoutMs: TIMEOUT_MS,
        allowPrivate: isPrivateHost(new URL(url).hostname),
        ...(feed.etag ? { ifNoneMatch: feed.etag } : {}),
        ...(feed.lastModified ? { ifModifiedSince: feed.lastModified } : {})
      })
      if (res.notModified) {
        return {
          feedId,
          ok: true,
          notModified: true,
          url,
          ...(res.etag ? { etag: res.etag } : {}),
          ...(res.lastModified ? { lastModified: res.lastModified } : {})
        }
      }
      if (!res.ok) {
        const error: CodedError = isHttpStatus(res.status)
          ? { code: 'http', status: res.status }
          : (res.error ?? { code: 'network' })
        return { feedId, ok: false, url, error }
      }
      const feedData = await deps.parse(res.body, res.url)
      if (!feedData) return { feedId, ok: false, url, error: { code: 'not-a-feed' } }
      return {
        feedId,
        ok: true,
        url: res.url || url,
        feed: { siteUrl: feedData.siteUrl, kind: feedData.kind, items: feedData.items },
        ...(res.etag ? { etag: res.etag } : {}),
        ...(res.lastModified ? { lastModified: res.lastModified } : {})
      }
    } catch (error) {
      // Fetching reports failures as data, so a throw means the check itself broke.
      console.warn(`Couldn’t check feed ${feedId}`, error)
      return { feedId, ok: false, url, error: { code: 'check-failed' } }
    }
  }

  async function execute(): Promise<RunSummary> {
    const feeds = await deps.feeds()
    const summary: RunSummary = { feeds: feeds.length, failed: 0, added: 0 }
    let done = 0
    let next = 0
    const report = (): void =>
      deps.onProgress?.({ done, total: feeds.length, failed: summary.failed })
    report()

    const worker = async (): Promise<void> => {
      while (next < feeds.length) {
        const result = await check(feeds[next++])
        let failed = !result.ok
        try {
          // Not `summary.added += await …`: that reads the total before the wait and loses
          // what another worker added meanwhile.
          const added = await deps.record(result)
          summary.added += added
        } catch (error) {
          console.warn(`Couldn’t save the check of feed ${result.feedId}`, error)
          failed = true
        }
        if (failed) summary.failed++
        done++
        report()
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, feeds.length) }, worker))
    return summary
  }

  return {
    get running() {
      return current !== null
    },
    run() {
      if (current) return current
      const promise = execute().finally(() => {
        current = null
      })
      current = promise
      return promise
    }
  }
}
