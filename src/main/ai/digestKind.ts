// The `digest` job kind: reads the source's unread items, sends them under the fixed prompt, streams
// the briefing and saves it once it has ended cleanly. No Electron imports: the reader and
// the store are injected. Nothing it emits, throws or saves carries a key, the prompt,
// the article text or a provider's message; the saved row holds only the model's own answer.
import {
  DIGEST_MAX_OUTPUT_TOKENS,
  MAX_DIGEST_ITEMS,
  digestKey,
  parseDigestArgs,
  type DigestArgs,
  type DigestItem,
  type DigestMeta,
  type DigestRequest,
  type DigestSource,
  type SavedDigest
} from '../../shared/ai/digest'
import { buildDigestInput, digestSystemPrompt } from '../../shared/ai/digestPrompt'
import { LOCAL_DIGEST_OUTPUT_TOKENS, localBudget, utf8Length } from '../../shared/ai/budget'
import { AiFailure, codedErrorOf } from './failure'
import { textOf, type AiJobContext, type AiJobKind } from './jobs'

export interface DigestReader {
  unread(args: DigestRequest, limit: number): { items: DigestSource[]; total: number }
}

export interface DigestWriter {
  save(key: string, row: SavedDigest): void
}

export function createDigestKind(deps: {
  items: DigestReader
  store: DigestWriter
  now?: () => Date
}): AiJobKind<DigestArgs> {
  const now = deps.now ?? (() => new Date())

  async function* build(args: DigestArgs, ctx: AiJobContext): AsyncGenerator<string> {
    const { provider, model } = ctx.target
    const fit = await ctx.prepare()
    if (ctx.signal.aborted) return

    const { items, total } = deps.items.unread(args, MAX_DIGEST_ITEMS)
    const announce = (table: DigestItem[]): void => {
      const meta: DigestMeta = {
        items: table,
        sent: table.length,
        total,
        language: args.language,
        provider,
        model
      }
      ctx.emitMeta(meta)
    }

    const system = digestSystemPrompt(args.language)
    // A model on this computer has a small window, so only the items that fit in it are sent.
    const local = fit ? localBudget(fit, system, LOCAL_DIGEST_OUTPUT_TOKENS) : null
    const room = local ? { budget: local.inputBytes, sizeOf: utf8Length } : {}
    let { input, table } = buildDigestInput(items, { total, ...room })
    announce(table)
    // Everything was read meanwhile: nothing to send, nothing to save.
    if (table.length === 0) return

    let text = ''
    let truncated = false
    const marks: Pick<AiJobContext, 'markTruncated'> = {
      markTruncated: () => {
        truncated = true
        ctx.markTruncated()
      }
    }
    let retried = false
    for (;;) {
      try {
        const steps = ctx.generate({
          system,
          input,
          maxOutputTokens: local?.maxOutputTokens ?? DIGEST_MAX_OUTPUT_TOKENS,
          ...(fit ? { contextTokens: fit.window } : {}),
          signal: ctx.signal
        })
        for await (const piece of textOf(steps, marks)) {
          if (piece === '') continue
          text += piece
          yield piece
        }
        break
      } catch (error) {
        // Too long before any text: once, with the newest half of the items.
        const tooLong = codedErrorOf(error).code === 'ai-too-long'
        if (!tooLong || retried || text !== '' || ctx.signal.aborted) throw error
        const smaller = buildDigestInput(items, {
          total,
          ...room,
          limit: Math.floor(table.length / 2)
        })
        if (smaller.table.length === 0) throw error
        retried = true
        ;({ input, table } = smaller)
        announce(table)
      }
    }

    if (ctx.signal.aborted) return
    const row: SavedDigest = {
      accountId: args.account,
      text,
      items: table,
      provider,
      model,
      language: args.language,
      sent: table.length,
      total,
      truncated,
      createdAt: now().toISOString()
    }
    try {
      deps.store.save(digestKey(args), row)
    } catch {
      throw new AiFailure({ code: 'save-failed' })
    }
  }

  return {
    validate: parseDigestArgs,
    target: digestKey,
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
