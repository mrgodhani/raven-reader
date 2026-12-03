// The hidden refresh-worker window's only script: parse the text the main process sends, using the
// same parser the reader uses, and send the result back.
import type { RefreshWorkerApi } from '@shared/types'
import { parseFeed } from './lib/feedparse'

export function startRefreshWorker(
  api: RefreshWorkerApi,
  parse: typeof parseFeed = parseFeed
): void {
  api.onParse((id, text, url) => {
    try {
      const feed = parse(text, url)
      api.reply(id, feed ? { siteUrl: feed.siteUrl, kind: feed.kind, items: feed.items } : null)
    } catch (error) {
      api.fail(id, error instanceof Error ? error.message : 'The parser failed')
    }
  })
  api.ready()
}

const api = (window as unknown as { refreshWorker?: RefreshWorkerApi }).refreshWorker
if (api) startRefreshWorker(api)
