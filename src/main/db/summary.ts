// The article summary's database side: the text a summary is built from, and the saved summary.
import { and, eq } from 'drizzle-orm'
import { isAiProvider } from '../../shared/ai/types'
import type { SummaryRecord, SummarySource } from '../../shared/ai/summary'
import { isLocaleCode } from '../../shared/i18n/locales'
import type { Db } from './index'
import { isShown } from './library'
import { aiSummaries, articles, feeds } from './schema'

/** The article's own text, its full text if saved, and its feed's title; null when it's gone. */
export function articleForSummary(db: Db, id: string): SummarySource | null {
  const row = db
    .select({
      title: articles.title,
      feedTitle: feeds.title,
      contentHtml: articles.contentHtml,
      fullContentHtml: articles.fullContentHtml,
      media: articles.media
    })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(and(eq(articles.id, id), isShown))
    .get()
  if (!row) return null
  const { media, ...rest } = row
  return { ...rest, hasMedia: media !== null }
}

/** Upserts the article's summary. */
export function saveSummary(db: Db, record: SummaryRecord): void {
  const values = {
    text: record.output,
    source: record.text,
    trimmed: record.trimmed,
    truncated: record.truncated,
    model: record.model,
    provider: record.provider,
    language: record.language,
    createdAt: record.createdAt
  }
  db.insert(aiSummaries)
    .values({ articleId: record.articleId, ...values })
    .onConflictDoUpdate({ target: aiSummaries.articleId, set: values })
    .run()
}

/** The saved summary, or null when absent or when the row can't be read as one. */
export function summaryFor(db: Db, id: string): SummaryRecord | null {
  const row = db.select().from(aiSummaries).where(eq(aiSummaries.articleId, id)).get()
  if (!row) return null
  if (row.source !== 'feed' && row.source !== 'full') return null
  if (!isAiProvider(row.provider)) return null
  if (row.language !== 'article' && !isLocaleCode(row.language)) return null
  return {
    articleId: row.articleId,
    output: row.text,
    text: row.source,
    trimmed: row.trimmed,
    truncated: row.truncated,
    provider: row.provider,
    model: row.model,
    language: row.language,
    createdAt: row.createdAt
  }
}
