// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { AiJobEvent, AiProvider } from '../../shared/ai/types'
import {
  DIGEST_MAX_OUTPUT_TOKENS,
  MAX_DIGEST_ITEMS,
  digestKey,
  parseDigestMeta,
  type DigestArgs,
  type DigestMeta,
  type DigestRequest,
  type DigestSource,
  type SavedDigest
} from '../../shared/ai/digest'
import { buildDigestInput, digestSystemPrompt } from '../../shared/ai/digestPrompt'
import { localBudget, utf8Length, type LocalFit } from '../../shared/ai/budget'
import type { CodedError } from '../../shared/errors'
import type { GenerateRequest, StreamStep } from './adapters/types'
import { createDigestKind, type DigestReader, type DigestWriter } from './digestKind'
import { AiFailure } from './failure'
import { createAiJobs, type AiJobContext } from './jobs'

// Strings that may reach the provider but must never come back out of the kind.
const KEY = 'sk-ant-FAKE-KEY-0123456789abcdef'
const EXCERPT = 'EXCERPT-only-for-the-prompt'
const FEED_TITLE = 'FEED-TITLE-only-for-the-prompt'

const PROVIDER: AiProvider = 'anthropic'
const MODEL = 'claude-test-1'
const NOW = new Date('2026-12-04T09:30:00.000Z')

const ARGS: DigestArgs = { account: 'local', source: { kind: 'feed', id: 'f1' }, language: 'fr' }

function sources(count: number): DigestSource[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `f1:${i + 1}`,
    feedId: 'f1',
    feedTitle: FEED_TITLE,
    title: `Title ${i + 1}`,
    publishedAt: `2026-12-0${(i % 3) + 1}T08:00:00.000Z`,
    summary: `${EXCERPT} ${i + 1}`
  }))
}

/** One call to `generate`: steps (a function runs when reached), or a failure before any step. */
type Attempt =
  Array<StreamStep | (() => void)> | { throwNow: CodedError } | { throwOnStart: CodedError }

const text = (t: string): StreamStep => ({ type: 'text', text: t })
const end: StreamStep = { type: 'end' }
const fail = (code: CodedError['code']): StreamStep => ({ type: 'error', error: { code } as never })

function setup(
  opts: {
    items?: DigestSource[]
    total?: number
    attempts?: Attempt[]
    /** Why the provider can't be used, checked before anything is read. */
    refused?: CodedError
    /** What a model on this computer can take; hosted when absent. */
    fit?: LocalFit
    save?: DigestWriter['save']
  } = {}
) {
  const items = opts.items ?? sources(6)
  const total = opts.total ?? items.length + 4
  const attempts = [...(opts.attempts ?? [[text('Hello'), end]])]
  const log: string[] = []
  const metas: unknown[] = []
  const requests: Array<GenerateRequest & { signal: AbortSignal }> = []
  const saved: Array<{ key: string; row: SavedDigest }> = []
  const controller = new AbortController()

  const reader: DigestReader = {
    unread: vi.fn((_args: DigestRequest, limit: number) => ({
      items: items.slice(0, limit),
      total
    }))
  }
  const writer: DigestWriter = {
    save: vi.fn(
      opts.save ??
        ((key: string, row: SavedDigest) => {
          log.push('save')
          saved.push({ key, row })
        })
    )
  }
  const prepare = vi.fn(async () => {
    if (opts.refused) throw new AiFailure(opts.refused)
    return opts.fit ?? null
  })

  // Like the real service, the fake holds a key and never hands it out.
  const heldKey = KEY
  const generate = vi.fn(
    (req: GenerateRequest & { signal: AbortSignal }): AsyncIterable<StreamStep> => {
      requests.push(req)
      void heldKey
      const attempt = attempts.shift()
      if (attempt === undefined) throw new Error('unexpected generate call')
      if ('throwNow' in attempt) throw new AiFailure(attempt.throwNow)
      return (async function* () {
        if ('throwOnStart' in attempt) throw new AiFailure(attempt.throwOnStart)
        for (const step of attempt) {
          if (typeof step === 'function') step()
          else yield step
        }
      })()
    }
  )
  const markTruncated = vi.fn()
  const ctx: AiJobContext = {
    target: { provider: PROVIDER, model: MODEL },
    prepare,
    generate,
    signal: controller.signal,
    markTruncated,
    emitMeta: (meta) => {
      log.push('meta')
      metas.push(meta)
    }
  }
  const kind = createDigestKind({ items: reader, store: writer, now: () => NOW })

  async function drain(args: DigestArgs = ARGS): Promise<{ pieces: string[]; error: unknown }> {
    const pieces: string[] = []
    try {
      for await (const piece of kind.run(args, ctx)) {
        log.push('text')
        pieces.push(piece)
      }
      return { pieces, error: undefined }
    } catch (error) {
      return { pieces, error }
    }
  }

  return {
    kind,
    ctx,
    items,
    total,
    log,
    metas,
    requests,
    saved,
    controller,
    reader,
    writer,
    prepare,
    generate,
    markTruncated,
    drain
  }
}

function metaFor(
  items: DigestSource[],
  total: number,
  limit?: number
): { meta: DigestMeta; input: string } {
  const { table, input } = buildDigestInput(
    items,
    limit === undefined ? { total } : { total, limit }
  )
  return {
    meta: {
      items: table,
      sent: table.length,
      total,
      language: 'fr',
      provider: PROVIDER,
      model: MODEL
    },
    input
  }
}

function codeOf(error: unknown): string | undefined {
  return error instanceof AiFailure ? error.error.code : undefined
}

describe('validate and target', () => {
  const { kind } = setup()

  it('accepts good arguments, rebuilt from known fields', () => {
    expect(kind.validate({ ...ARGS, extra: 'dropped' })).toStrictEqual(ARGS)
    expect(
      kind.validate({
        account: 'acc-1',
        source: { kind: 'today' },
        today: { from: '2026-12-03T23:00:00.000Z', to: '2026-12-04T23:00:00.000Z' },
        language: 'article'
      })
    ).toStrictEqual({
      account: 'acc-1',
      source: { kind: 'today' },
      today: { from: '2026-12-03T23:00:00.000Z', to: '2026-12-04T23:00:00.000Z' },
      language: 'article'
    })
  })

  it('rejects bad arguments', () => {
    expect(kind.validate({ account: 'local', source: { kind: 'all' } })).toBeNull()
    expect(kind.validate({ ...ARGS, source: { kind: 'feed' } })).toBeNull()
    expect(kind.validate({ ...ARGS, language: 'xx' })).toBeNull()
    expect(kind.validate(null)).toBeNull()
  })

  it('targets the digest key', () => {
    expect(kind.target(ARGS)).toBe(digestKey(ARGS))
  })
})

describe('run', () => {
  it('fails when the provider can’t be used, without calling the model', async () => {
    const s = setup({ refused: { code: 'ai-no-key' } })
    const { pieces, error } = await s.drain()
    expect(codeOf(error)).toBe('ai-no-key')
    expect(pieces).toEqual([])
    expect(s.generate).not.toHaveBeenCalled()
    expect(s.writer.save).not.toHaveBeenCalled()
    expect(s.metas).toEqual([])
  })

  it('emits the item table as meta before any text, then calls the model with the prompt and input', async () => {
    const s = setup({ attempts: [[text('Hello'), text(' there'), end]] })
    await s.drain()
    const expected = metaFor(s.items, s.total)
    expect(s.reader.unread).toHaveBeenCalledWith(ARGS, MAX_DIGEST_ITEMS)
    expect(s.log.slice(0, 2)).toEqual(['meta', 'text'])
    expect(s.metas).toStrictEqual([expected.meta])
    expect(s.requests).toHaveLength(1)
    expect(s.requests[0]).toStrictEqual({
      system: digestSystemPrompt('fr'),
      input: expected.input,
      maxOutputTokens: DIGEST_MAX_OUTPUT_TOKENS,
      signal: s.ctx.signal
    })
    expect(s.prepare).toHaveBeenCalledOnce()
  })

  it('returns at once on an empty table: no model call and nothing saved', async () => {
    const s = setup({ items: [], total: 0 })
    const { pieces, error } = await s.drain()
    expect(error).toBeUndefined()
    expect(pieces).toEqual([])
    expect(s.metas).toStrictEqual([
      { items: [], sent: 0, total: 0, language: 'fr', provider: PROVIDER, model: MODEL }
    ])
    expect(s.generate).not.toHaveBeenCalled()
    expect(s.writer.save).not.toHaveBeenCalled()
  })

  it('streams the text in order and saves it once with every field', async () => {
    const s = setup({ attempts: [[text('## Topic\n'), text('- One [1]'), text(' [2]'), end]] })
    const { pieces, error } = await s.drain()
    expect(error).toBeUndefined()
    expect(pieces).toEqual(['## Topic\n', '- One [1]', ' [2]'])
    expect(s.writer.save).toHaveBeenCalledOnce()
    const { meta } = metaFor(s.items, s.total)
    expect(s.saved).toStrictEqual([
      {
        key: digestKey(ARGS),
        row: {
          accountId: 'local',
          text: '## Topic\n- One [1] [2]',
          items: meta.items,
          provider: PROVIDER,
          model: MODEL,
          language: 'fr',
          sent: 6,
          total: 10,
          truncated: false,
          createdAt: '2026-12-04T09:30:00.000Z'
        }
      }
    ])
    expect(s.markTruncated).not.toHaveBeenCalled()
    expect(s.log.at(-1)).toBe('save')
  })

  it('saves a truncated end as truncated and tells the runner', async () => {
    const s = setup({ attempts: [[text('Cut'), { type: 'end', truncated: true }]] })
    const { error } = await s.drain()
    expect(error).toBeUndefined()
    expect(s.markTruncated).toHaveBeenCalledOnce()
    expect(s.saved[0].row.truncated).toBe(true)
    expect(s.saved[0].row.text).toBe('Cut')
  })

  it('does not start when the job was cancelled before the model call', async () => {
    const s = setup()
    s.controller.abort()
    const { pieces, error } = await s.drain()
    expect(error).toBeUndefined()
    expect(pieces).toEqual([])
    expect(s.generate).not.toHaveBeenCalled()
    expect(s.writer.save).not.toHaveBeenCalled()
  })
})

describe('retrying ai-too-long', () => {
  it.each<[string, Attempt]>([
    ['thrown by generate', { throwNow: { code: 'ai-too-long' } }],
    ['thrown when the stream starts', { throwOnStart: { code: 'ai-too-long' } }],
    ['arriving as the first step', [fail('ai-too-long')]]
  ])('retries once with the newest half when it is %s', async (_name, first) => {
    const s = setup({ attempts: [first, [text('Short'), end]] })
    const { pieces, error } = await s.drain()
    expect(error).toBeUndefined()
    expect(pieces).toEqual(['Short'])
    const full = metaFor(s.items, s.total)
    const half = metaFor(s.items, s.total, 3)
    expect(s.metas).toStrictEqual([full.meta, half.meta])
    expect(half.meta.items).toHaveLength(3)
    expect(s.requests.map((r) => r.input)).toEqual([full.input, half.input])
    expect(s.requests[1].system).toBe(digestSystemPrompt('fr'))
    expect(s.saved).toHaveLength(1)
    expect(s.saved[0].row).toMatchObject({
      text: 'Short',
      items: half.meta.items,
      sent: 3,
      total: 10
    })
    expect(s.prepare).toHaveBeenCalledOnce()
    expect(s.log).toEqual(['meta', 'meta', 'text', 'save'])
  })

  it('fails with ai-too-long when the retry is too long as well', async () => {
    const s = setup({
      attempts: [{ throwOnStart: { code: 'ai-too-long' } }, [fail('ai-too-long')]]
    })
    const { error } = await s.drain()
    expect(codeOf(error)).toBe('ai-too-long')
    expect(s.generate).toHaveBeenCalledTimes(2)
    expect(s.metas).toHaveLength(2)
    expect(s.writer.save).not.toHaveBeenCalled()
  })

  it('never retries once text has arrived', async () => {
    const s = setup({
      attempts: [
        [text('Partial'), fail('ai-too-long')],
        [text('never'), end]
      ]
    })
    const { pieces, error } = await s.drain()
    expect(codeOf(error)).toBe('ai-too-long')
    expect(pieces).toEqual(['Partial'])
    expect(s.generate).toHaveBeenCalledOnce()
    expect(s.metas).toHaveLength(1)
    expect(s.writer.save).not.toHaveBeenCalled()
  })

  it('fails without a second call when a one-item table is too long', async () => {
    const s = setup({ items: sources(1), attempts: [[fail('ai-too-long')], [text('never'), end]] })
    const { error } = await s.drain()
    expect(codeOf(error)).toBe('ai-too-long')
    expect(s.generate).toHaveBeenCalledOnce()
    expect(s.metas).toHaveLength(1)
    expect(s.writer.save).not.toHaveBeenCalled()
  })

  it('does not retry after a cancel', async () => {
    let abort = (): void => undefined
    const s = setup({
      attempts: [
        [() => abort(), fail('ai-too-long')],
        [text('never'), end]
      ]
    })
    abort = () => s.controller.abort()
    const { error } = await s.drain()
    expect(codeOf(error)).toBe('ai-too-long')
    expect(s.generate).toHaveBeenCalledOnce()
    expect(s.writer.save).not.toHaveBeenCalled()
  })
})

describe('failures and cancelling', () => {
  it.each<[string, Attempt, string]>([
    ['an error step', [text('Some'), fail('ai-rate-limit')], 'ai-rate-limit'],
    ['an error as the first step', [fail('ai-refused')], 'ai-refused'],
    ['a failure before the stream', { throwOnStart: { code: 'ai-auth' } }, 'ai-auth']
  ])('fails with the code of %s, without a retry, and saves nothing', async (_n, attempt, code) => {
    const s = setup({ attempts: [attempt, [text('never'), end]] })
    const { error } = await s.drain()
    expect(codeOf(error)).toBe(code)
    expect(s.generate).toHaveBeenCalledOnce()
    expect(s.writer.save).not.toHaveBeenCalled()
  })

  it('saves nothing when cancelled mid-stream', async () => {
    let abort = (): void => undefined
    const s = setup({ attempts: [[text('a'), () => abort(), text('b'), end]] })
    abort = () => s.controller.abort()
    const { error } = await s.drain()
    expect(error).toBeUndefined()
    expect(s.writer.save).not.toHaveBeenCalled()
  })

  it('fails with save-failed when saving throws, carrying none of the store’s message', async () => {
    const s = setup({
      save: () => {
        throw new Error('SQLITE_FULL: database or disk is full at /secret/path')
      }
    })
    const { pieces, error } = await s.drain()
    expect(pieces).toEqual(['Hello'])
    expect(error).toBeInstanceOf(AiFailure)
    expect((error as AiFailure).error).toStrictEqual({ code: 'save-failed' })
    expect(s.writer.save).toHaveBeenCalledOnce()
    expect(`${String(error)} ${JSON.stringify(error)}`).not.toMatch(/SQLITE|secret/)
  })

  it('turns an unexpected throw from a dependency into a bare code', async () => {
    const s = setup()
    vi.mocked(s.reader.unread).mockImplementation(() => {
      throw new Error(`database said ${EXCERPT}`)
    })
    const { error } = await s.drain()
    expect(error).toBeInstanceOf(AiFailure)
    expect((error as AiFailure).error).toStrictEqual({ code: 'check-failed' })
    expect(String(error)).not.toContain(EXCERPT)
  })
})

describe('what leaves the kind', () => {
  it('no meta, error or saved row carries the key, the prompt or the article text', async () => {
    const seen: unknown[] = []
    const scenarios: Parameters<typeof setup>[0][] = [
      { attempts: [[text('Fine'), end]] },
      { attempts: [{ throwOnStart: { code: 'ai-too-long' } }, [text('Short'), end]] },
      { attempts: [[fail('ai-too-long')], [fail('ai-too-long')]] },
      { attempts: [[text('x'), fail('ai-quota')]] },
      {
        save: () => {
          throw new Error(KEY)
        }
      },
      { refused: { code: 'ai-no-key' } }
    ]
    const sentToProvider: string[] = []
    for (const scenario of scenarios) {
      const s = setup(scenario)
      const { error } = await s.drain()
      seen.push(...s.metas, ...s.saved)
      if (error !== undefined) seen.push(error, String(error), (error as Error).message)
      sentToProvider.push(...s.requests.map((r) => `${r.system}\n${r.input}`))
    }
    // The fakes did put the prompt and the article text in front of the provider.
    expect(sentToProvider.join('\n')).toContain(EXCERPT)
    expect(sentToProvider.join('\n')).toContain(digestSystemPrompt('fr'))
    const out = JSON.stringify(seen)
    expect(out).not.toContain(KEY)
    expect(out).not.toContain(EXCERPT)
    expect(out).not.toContain(FEED_TITLE)
    expect(out).not.toContain('You write a catch-up briefing')
    expect(out).not.toContain('<item')
  })
})

describe('through the jobs runner', () => {
  it('emits meta, then text, then done, with the briefing saved before done', async () => {
    const log: string[] = []
    const events: AiJobEvent[] = []
    const items = sources(3)
    let finished = (): void => undefined
    const settled = new Promise<void>((resolve) => (finished = resolve))
    const jobs = createAiJobs({
      target: () => ({ provider: PROVIDER, model: MODEL }),
      prepare: async () => null,
      generate: async function* () {
        yield text('Hello ')
        yield text('world')
        yield end
      },
      emit: (event) => {
        events.push(event)
        log.push(event.type)
        if (event.type === 'done' || event.type === 'error') finished()
      }
    })
    const save = vi.fn(() => {
      log.push('save')
    })
    jobs.register(
      'digest',
      createDigestKind({
        items: { unread: () => ({ items, total: 3 }) },
        store: { save },
        now: () => NOW
      })
    )
    const started = jobs.start({ kind: 'digest', args: ARGS })
    expect(started.ok).toBe(true)
    await settled

    expect(log[0]).toBe('meta')
    expect(log.at(-1)).toBe('done')
    expect(log.indexOf('save')).toBeGreaterThan(log.indexOf('meta'))
    expect(log.indexOf('save')).toBeLessThan(log.indexOf('done'))
    expect(log.filter((t) => t === 'save')).toHaveLength(1)
    expect(
      log.filter((t) => t !== 'save').every((t) => ['meta', 'delta', 'done'].includes(t))
    ).toBe(true)
    const deltas = events.flatMap((e) => (e.type === 'delta' ? [e.text] : []))
    expect(deltas.join('')).toBe('Hello world')
    const meta = events.find((e) => e.type === 'meta')
    expect(parseDigestMeta(meta?.type === 'meta' ? meta.meta : null)).toStrictEqual(
      metaFor(items, 3).meta
    )
    expect(save).toHaveBeenCalledWith(
      digestKey(ARGS),
      expect.objectContaining({ text: 'Hello world' })
    )
  })
})

describe('a model on this computer', () => {
  const fit: LocalFit = { window: 4096, thinking: false }
  const budget = localBudget(fit, digestSystemPrompt('fr'), 3072)

  it('gets only the items that fit, and the reader hears how many', async () => {
    const items = sources(90).map((i) => ({ ...i, summary: '新しい自転車レーン。'.repeat(12) }))
    const s = setup({ fit, items })
    await s.drain()
    const [request] = s.requests
    expect(request).toMatchObject({ contextTokens: 4096, maxOutputTokens: 1024 })
    expect(utf8Length(request.input)).toBeLessThanOrEqual(budget.inputBytes)
    const { sent } = s.metas[0] as DigestMeta
    expect(sent).toBeGreaterThan(1)
    expect(sent).toBeLessThan(90)
    expect(request.input.match(/<item /g)).toHaveLength(sent)
  })

  it('halves the items it sent when Ollama still says too long', async () => {
    const s = setup({
      fit,
      items: sources(8),
      attempts: [[fail('ai-too-long')], [text('Short'), end]]
    })
    await s.drain()
    expect(s.metas.map((m) => (m as DigestMeta).sent)).toEqual([8, 4])
    expect(s.requests[1].contextTokens).toBe(4096)
  })
})
