// The `digest` job kind: reads the source's unread items, sends them under the fixed prompt, streams
// the briefing and saves it once it has ended cleanly. No Electron imports: the reader, the store
// and the active model are injected. Nothing it emits, throws or saves carries a key, the prompt,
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
import type { AiProvider } from '../../shared/ai/types'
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
  active: () => Promise<{ provider: AiProvider; model: string } | null>
  now?: () => Date
}): AiJobKind<DigestArgs> {
  const now = deps.now ?? (() => new Date())

  async function* build(args: DigestArgs, ctx: AiJobContext): AsyncGenerator<string> {
    // Read once, so the saved row names the model that wrote it.
    const active = await deps.active()
    if (active === null) throw new AiFailure({ code: 'ai-no-key' })
    if (ctx.signal.aborted) return
    const { provider, model } = active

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

    let { input, table } = buildDigestInput(items, { total })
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
          system: digestSystemPrompt(args.language),
          input,
          maxOutputTokens: DIGEST_MAX_OUTPUT_TOKENS,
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
        const smaller = buildDigestInput(items, { total, limit: Math.floor(table.length / 2) })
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
