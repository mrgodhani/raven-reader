// Checks imported feeds: fetch and parse each one, a few at a time, reporting progress.
import { isHttpStatus, type CodedError } from '@shared/errors'
import { isPrivateHost } from '@shared/url'
import type { Fetcher } from './discovery'
import { parseFeed, type ParsedFeed } from './feedparse'

export type FeedCheck =
  | { feedId: string; ok: true; url: string; feed: ParsedFeed }
  | { feedId: string; ok: false; url: string; error: CodedError }

export interface CheckProgress {
  done: number
  total: number
  failed: number
}

export async function checkFeeds(
  feeds: { feedId: string; url: string }[],
  fetchText: Fetcher,
  options: {
    concurrency?: number
    /** Called with each result as soon as it lands, before the matching progress update. */
    onResult?: (result: FeedCheck) => void
    onProgress?: (progress: CheckProgress) => void
    isCancelled?: () => boolean
  } = {}
): Promise<FeedCheck[]> {
  const { concurrency = 6, onResult, onProgress, isCancelled = () => false } = options
  const results: (FeedCheck | undefined)[] = new Array(feeds.length)
  let next = 0
  let done = 0
  let failed = 0

  const check = async ({ feedId, url }: { feedId: string; url: string }): Promise<FeedCheck> => {
    try {
      // A feed address from the reader's own file may point at their own network.
      const res = await fetchText(url, {
        timeoutMs: 10_000,
        allowPrivate: isPrivateHost(new URL(url).hostname)
      })
      if (!res.ok) {
        const error: CodedError = isHttpStatus(res.status)
          ? { code: 'http', status: res.status }
          : (res.error ?? { code: 'network' })
        return { feedId, ok: false, url, error }
      }
      const feed = parseFeed(res.body, res.url)
      return feed
        ? { feedId, ok: true, url: res.url || url, feed }
        : { feedId, ok: false, url, error: { code: 'not-a-feed' } }
    } catch (error) {
      // Fetching reports failures as data, so a throw means the check itself broke.
      console.warn(`Couldn’t check feed ${feedId}`, error)
      return { feedId, ok: false, url, error: { code: 'check-failed' } }
    }
  }

  const worker = async (): Promise<void> => {
    while (next < feeds.length && !isCancelled()) {
      const index = next++
      const result = await check(feeds[index])
      results[index] = result
      done++
      if (!result.ok) failed++
      onResult?.(result)
      onProgress?.({ done, total: feeds.length, failed })
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, feeds.length) }, worker))
  return results.filter((r): r is FeedCheck => Boolean(r))
}
