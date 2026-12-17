// The narration ("Listen") parts main wires together: the cache under userData, the article reader
// over the stored text, the service and the handlers. No Electron imports, so `index.ts` keeps only
// the Electron side (the path, the broadcaster, the registration and the lifecycle hooks).
import { join } from 'node:path'
import type { NarrationEvent } from '../../shared/ai/narration'
import type { SummarySource } from '../../shared/ai/summary'
import type { AiPrefs } from '../../shared/ai/types'
import {
  createNarrationCache,
  NARRATION_CACHE_MAX_BYTES,
  type NarrationCache
} from './narration/cache'
import {
  createNarrationService,
  type NarrationArticleReader,
  type NarrationService
} from './narration/service'
import {
  createNarrationHandlers,
  plainNarrationEvent,
  type NarrationHandlers
} from './narrationIpc'
import type { AiService } from './service'
import { chooseHtml } from './summaryKind'

/** Reads an article for narration from the stored text, with the same column choice as Summarise. */
export function narrationArticles(
  read: (articleId: string) => SummarySource | null
): NarrationArticleReader {
  return (articleId, text) => {
    const article = read(articleId)
    if (article === null) return null
    return { title: article.title, html: chooseHtml(article, text).html }
  }
}

/** Stops any narration when AI is turned off, as `aiPrefsListener` does for jobs. */
export function narrationPrefsListener(
  service: Pick<NarrationService, 'cancelAll'>
): (next: AiPrefs, previous: AiPrefs) => void {
  return (next, previous) => {
    if (previous.enabled && !next.enabled) service.cancelAll()
  }
}

export interface NarrationWiringDeps {
  /** `app.getPath('userData')`; the audio is kept in its `narration` folder. */
  userData: string
  ai: Pick<AiService, 'synthesize'>
  /** The live AI preferences, the same getter the AI service reads. */
  prefs: () => AiPrefs
  /** The stored article, as `articleForSummary` gives it. */
  read: (articleId: string) => SummarySource | null
  /** Sends one event to the main windows; it has already been rebuilt. */
  emit: (event: NarrationEvent) => void
}

export function createNarration(deps: NarrationWiringDeps): {
  service: NarrationService
  cache: NarrationCache
  handlers: NarrationHandlers
} {
  const cache = createNarrationCache({
    dir: join(deps.userData, 'narration'),
    maxBytes: NARRATION_CACHE_MAX_BYTES
  })
  const service = createNarrationService({
    ai: deps.ai,
    cache,
    article: narrationArticles(deps.read),
    prefs: deps.prefs,
    emit: (event) => deps.emit(plainNarrationEvent(event))
  })
  return { service, cache, handlers: createNarrationHandlers(service, cache) }
}
