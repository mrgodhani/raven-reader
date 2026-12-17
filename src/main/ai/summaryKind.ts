// The `summary` job kind: reads one article, sends its plain text under the fixed prompt, streams
// the summary and saves it once it has ended cleanly. No Electron imports: the reader, the store
// and the active model are injected. Nothing it emits, throws or saves carries a key, the prompt,
// the article text or a provider's message; the saved record holds only the model's own answer.
import { MIN_SUMMARY_TEXT, articleText } from '../../shared/ai/articleText'
import {
  SUMMARY_MAX_OUTPUT_TOKENS,
  parseSummaryArgs,
  type SummaryArgs,
  type SummaryMeta,
  type SummaryRecord,
  type SummarySource,
  type SummaryText
} from '../../shared/ai/summary'
import { buildSummaryInput, firstHalf, summarySystemPrompt } from '../../shared/ai/summaryPrompt'
import type { AiProvider } from '../../shared/ai/types'
import { AiFailure, codedErrorOf } from './failure'
import { textOf, type AiJobContext, type AiJobKind } from './jobs'

export interface SummaryReader {
  read(id: string): SummarySource | null
}

export interface SummaryWriter {
  save(record: SummaryRecord): void
}

/**
 * The HTML to use and the column it came from: full text only when asked and saved. Narration
 * reads the same column through it.
 */
export function chooseHtml(
  article: SummarySource,
  wanted: SummaryText
): { html: string; used: SummaryText } {
  const full = article.fullContentHtml
  if (wanted === 'full' && typeof full === 'string' && full !== '') {
    return { html: full, used: 'full' }
  }
  return { html: article.contentHtml, used: 'feed' }
}

export function createSummaryKind(deps: {
  articles: SummaryReader
  store: SummaryWriter
  active: () => Promise<{ provider: AiProvider; model: string } | null>
  now?: () => Date
}): AiJobKind<SummaryArgs> {
  const now = deps.now ?? (() => new Date())

  async function* build(args: SummaryArgs, ctx: AiJobContext): AsyncGenerator<string> {
    // Read once, so the saved record names the model that wrote it.
    const active = await deps.active()
    if (active === null) throw new AiFailure({ code: 'ai-no-key' })
    if (ctx.signal.aborted) return
    const { provider, model } = active

    const article = deps.articles.read(args.articleId)
    if (article === null || article.hasMedia) throw new AiFailure({ code: 'check-failed' })
    const { html, used } = chooseHtml(article, args.text)
    const full = articleText(html)
    // Too little to summarise: refused before anything reaches the model.
    if (full.length < MIN_SUMMARY_TEXT) throw new AiFailure({ code: 'check-failed' })

    let trimmed = false
    const announce = (): void => {
      const meta: SummaryMeta = { text: used, trimmed, provider, model, language: args.language }
      ctx.emitMeta(meta)
    }
    const inputOf = (text: string): string =>
      buildSummaryInput({ title: article.title, feedTitle: article.feedTitle, text })

    let input = inputOf(full)
    announce()

    let output = ''
    let truncated = false
    const marks: Pick<AiJobContext, 'markTruncated'> = {
      markTruncated: () => {
        truncated = true
        ctx.markTruncated()
      }
    }
    for (;;) {
      try {
        const steps = ctx.generate({
          system: summarySystemPrompt(args.language),
          input,
          maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
          signal: ctx.signal
        })
        for await (const piece of textOf(steps, marks)) {
          if (piece === '') continue
          output += piece
          yield piece
        }
        break
      } catch (error) {
        // Too long before any text: once, with the start of the article.
        const tooLong = codedErrorOf(error).code === 'ai-too-long'
        if (!tooLong || trimmed || output !== '' || ctx.signal.aborted) throw error
        const half = firstHalf(full)
        if (half === '') throw error
        trimmed = true
        input = inputOf(half)
        announce()
      }
    }

    if (ctx.signal.aborted) return
    const record: SummaryRecord = {
      articleId: args.articleId,
      output,
      text: used,
      trimmed,
      truncated,
      provider,
      model,
      language: args.language,
      createdAt: now().toISOString()
    }
    try {
      deps.store.save(record)
    } catch {
      throw new AiFailure({ code: 'save-failed' })
    }
  }

  return {
    validate: parseSummaryArgs,
    target: (args) => args.articleId,
    async *run(args, ctx) {
      try {
        yield* build(args, ctx)
      } catch (error) {
        // Only a code leaves the kind, whatever a dependency threw.
        throw error instanceof AiFailure ? error : new AiFailure(codedErrorOf(error))
      }
    }
  }
}
