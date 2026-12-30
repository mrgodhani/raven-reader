// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { AiJobEvent, AiProvider } from '../../shared/ai/types'
import { MIN_SUMMARY_TEXT, articleText } from '../../shared/ai/articleText'
import {
  SUMMARY_MAX_OUTPUT_TOKENS,
  parseSummaryMeta,
  type SummaryArgs,
  type SummaryMeta,
  type SummaryRecord,
  type SummarySource
} from '../../shared/ai/summary'
import { buildSummaryInput, firstHalf, summarySystemPrompt } from '../../shared/ai/summaryPrompt'
import { localBudget, utf8Length, type LocalFit } from '../../shared/ai/budget'
import type { CodedError } from '../../shared/errors'
import type { GenerateRequest, StreamStep } from './adapters/types'
import { AiFailure } from './failure'
import { createAiJobs, type AiJobContext } from './jobs'
import { createSummaryKind, type SummaryReader, type SummaryWriter } from './summaryKind'

// Strings that may reach the provider but must never come back out of the kind.
const KEY = 'sk-ant-FAKE-KEY-0123456789abcdef'
const TEXT_MARKER = 'ARTICLE-TEXT-MARKER-only-for-the-prompt'
const LATE_MARKER = 'SECOND-HALF-MARKER-only-for-the-prompt'
const FULL_MARKER = 'FULL-TEXT-MARKER-only-for-the-prompt'
const TITLE = 'TITLE-MARKER-only-for-the-prompt'
const FEED_TITLE = 'FEED-TITLE-MARKER-only-for-the-prompt'

const PROVIDER: AiProvider = 'anthropic'
const MODEL = 'claude-test-1'
const NOW = new Date('2026-12-06T09:30:00.000Z')

const ARTICLE_ID = 'f1:abc123'
const ARGS: SummaryArgs = { articleId: ARTICLE_ID, text: 'feed', language: 'fr' }

const sentence = 'The council voted on the new cycle lanes after a long public debate. '

/** Four paragraphs, the first carrying the text marker and the last the second-half marker. */
function longHtml(first: string, last: string): string {
  const filler = sentence.repeat(6)
  return [
    `<p>${first} ${filler}</p>`,
    `<p>${filler}</p>`,
    `<p>${filler}</p>`,
    `<p>${filler} ${last}</p>`
  ].join('\n')
}

const FEED_HTML = longHtml(TEXT_MARKER, LATE_MARKER)
const FULL_HTML = longHtml(FULL_MARKER, LATE_MARKER)

function source(over: Partial<SummarySource> = {}): SummarySource {
  return {
    title: TITLE,
    feedTitle: FEED_TITLE,
    contentHtml: FEED_HTML,
    fullContentHtml: null,
    hasMedia: false,
    ...over
  }
}

/** One call to `generate`: steps (a function runs when reached), or a failure before any step. */
type Attempt =
  Array<StreamStep | (() => void)> | { throwNow: CodedError } | { throwOnStart: CodedError }

const text = (t: string): StreamStep => ({ type: 'text', text: t })
const end: StreamStep = { type: 'end' }
const fail = (code: CodedError['code']): StreamStep => ({ type: 'error', error: { code } as never })

function inputFor(html: string, cut = false): string {
  const plain = articleText(html)
  return buildSummaryInput({
    title: TITLE,
    feedTitle: FEED_TITLE,
    text: cut ? firstHalf(plain) : plain
  })
}

function setup(
  opts: {
    article?: SummarySource | null
    attempts?: Attempt[]
    /** Why the provider can't be used, checked before anything is read. */
    refused?: CodedError
    /** What a model on this computer can take; hosted when absent. */
    fit?: LocalFit
    save?: SummaryWriter['save']
  } = {}
) {
  const article = opts.article === undefined ? source() : opts.article
  const attempts = [...(opts.attempts ?? [[text('Hello'), end]])]
  const log: string[] = []
  const metas: unknown[] = []
  const requests: Array<GenerateRequest & { signal: AbortSignal }> = []
  const saved: SummaryRecord[] = []
  const controller = new AbortController()

  const reader: SummaryReader = { read: vi.fn(() => article) }
  const writer: SummaryWriter = {
    save: vi.fn(
      opts.save ??
        ((record: SummaryRecord) => {
          log.push('save')
          saved.push(record)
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
  const kind = createSummaryKind({ articles: reader, store: writer, now: () => NOW })

  async function drain(args: SummaryArgs = ARGS): Promise<{ pieces: string[]; error: unknown }> {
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

function meta(over: Partial<SummaryMeta> = {}): SummaryMeta {
  return { text: 'feed', trimmed: false, provider: PROVIDER, model: MODEL, language: 'fr', ...over }
}

function codeOf(error: unknown): string | undefined {
  return error instanceof AiFailure ? error.error.code : undefined
}

describe('the fixtures', () => {
  it('are long enough to summarise, with the late marker only in the second half', () => {
    const plain = articleText(FEED_HTML)
    expect(plain.length).toBeGreaterThanOrEqual(MIN_SUMMARY_TEXT)
    expect(plain).toContain(TEXT_MARKER)
    expect(firstHalf(plain)).toContain(TEXT_MARKER)
    expect(firstHalf(plain)).not.toContain(LATE_MARKER)
  })
})

describe('validate and target', () => {
  const { kind } = setup()

  it('accepts good arguments, rebuilt from known fields', () => {
    expect(kind.validate({ ...ARGS, extra: 'dropped' })).toStrictEqual(ARGS)
    expect(kind.validate({ articleId: 'x', text: 'full', language: 'article' })).toStrictEqual({
      articleId: 'x',
      text: 'full',
      language: 'article'
    })
  })

  it('rejects bad arguments', () => {
    expect(kind.validate({ ...ARGS, articleId: '' })).toBeNull()
    expect(kind.validate({ ...ARGS, articleId: 42 })).toBeNull()
    expect(kind.validate({ ...ARGS, articleId: 'a'.repeat(501) })).toBeNull()
    expect(kind.validate({ ...ARGS, text: 'page' })).toBeNull()
    expect(kind.validate({ ...ARGS, language: 'xx' })).toBeNull()
    expect(kind.validate({ articleId: ARTICLE_ID, text: 'feed' })).toBeNull()
    expect(kind.validate(null)).toBeNull()
    expect(kind.validate([ARGS])).toBeNull()
  })

  it('targets the article id', () => {
    expect(kind.target(ARGS)).toBe(ARTICLE_ID)
    expect(kind.target({ ...ARGS, text: 'full', language: 'de' })).toBe(ARTICLE_ID)
  })
})

describe('run', () => {
  it('fails when the provider can’t be used, without reading or calling the model', async () => {
    const s = setup({ refused: { code: 'ai-no-key' } })
    const { pieces, error } = await s.drain()
    expect(codeOf(error)).toBe('ai-no-key')
    expect(pieces).toEqual([])
    expect(s.generate).not.toHaveBeenCalled()
    expect(s.writer.save).not.toHaveBeenCalled()
    expect(s.metas).toEqual([])
  })

  it('emits meta before any text, then calls the model with the prompt and the input', async () => {
    const s = setup({ attempts: [[text('Hello'), text(' there'), end]] })
    await s.drain()
    expect(s.reader.read).toHaveBeenCalledExactlyOnceWith(ARTICLE_ID)
    expect(s.log.slice(0, 2)).toEqual(['meta', 'text'])
    expect(s.metas).toStrictEqual([meta()])
    expect(s.requests).toHaveLength(1)
    expect(s.requests[0]).toStrictEqual({
      system: summarySystemPrompt('fr'),
      input: inputFor(FEED_HTML),
      maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
      signal: s.ctx.signal
    })
    expect(s.prepare).toHaveBeenCalledOnce()
  })

  it('reads the full text when asked and one is saved', async () => {
    const s = setup({ article: source({ fullContentHtml: FULL_HTML }) })
    await s.drain({ ...ARGS, text: 'full' })
    expect(s.metas).toStrictEqual([meta({ text: 'full' })])
    expect(s.requests[0].input).toBe(inputFor(FULL_HTML))
    expect(s.requests[0].input).toContain(FULL_MARKER)
    expect(s.saved[0].text).toBe('full')
  })

  it('reads the feed text when asked for it, even with a full text saved', async () => {
    const s = setup({ article: source({ fullContentHtml: FULL_HTML }) })
    await s.drain(ARGS)
    expect(s.metas).toStrictEqual([meta({ text: 'feed' })])
    expect(s.requests[0].input).toBe(inputFor(FEED_HTML))
  })

  it.each<[string, string | null]>([
    ['null', null],
    ['an empty string', '']
  ])('falls back to the feed text when the full text is %s', async (_name, full) => {
    const s = setup({ article: source({ fullContentHtml: full }) })
    const { error } = await s.drain({ ...ARGS, text: 'full' })
    expect(error).toBeUndefined()
    expect(s.metas).toStrictEqual([meta({ text: 'feed' })])
    expect(s.requests[0].input).toBe(inputFor(FEED_HTML))
    expect(s.saved[0].text).toBe('feed')
  })

  it('streams the text in order and saves it once with every field', async () => {
    const s = setup({
      attempts: [[text('About cycle lanes.\n\n'), text('- One'), text('\n- Two'), end]]
    })
    const { pieces, error } = await s.drain()
    expect(error).toBeUndefined()
    expect(pieces).toEqual(['About cycle lanes.\n\n', '- One', '\n- Two'])
    expect(s.writer.save).toHaveBeenCalledOnce()
    expect(s.saved).toStrictEqual([
      {
        articleId: ARTICLE_ID,
        output: 'About cycle lanes.\n\n- One\n- Two',
        text: 'feed',
        trimmed: false,
        truncated: false,
        provider: PROVIDER,
        model: MODEL,
        language: 'fr',
        createdAt: '2026-12-06T09:30:00.000Z'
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
    expect(s.saved).toHaveLength(1)
    expect(s.saved[0]).toMatchObject({ output: 'Cut', truncated: true })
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

describe('refusing before the model', () => {
  it.each<[string, SummarySource | null, SummaryArgs]>([
    ['a missing article', null, ARGS],
    ['a media article', source({ hasMedia: true }), ARGS],
    ['too short a text', source({ contentHtml: '<p>Too short to summarise.</p>' }), ARGS],
    [
      'too short a full text (no fallback once one is saved)',
      source({ fullContentHtml: '<p>Short full text.</p>' }),
      { ...ARGS, text: 'full' }
    ],
    [
      'long markup with too little text',
      source({ contentHtml: `<p><img src="x.png">${'<span></span>'.repeat(500)}Hi</p>` }),
      ARGS
    ]
  ])('fails %s with check-failed and never calls the model', async (_name, article, args) => {
    const s = setup({ article })
    const { pieces, error } = await s.drain(args)
    expect(codeOf(error)).toBe('check-failed')
    expect(pieces).toEqual([])
    expect(s.generate).not.toHaveBeenCalled()
    expect(s.writer.save).not.toHaveBeenCalled()
    expect(s.metas).toEqual([])
  })

  it('accepts a text of exactly the minimum length', async () => {
    const exact = 'a'.repeat(MIN_SUMMARY_TEXT)
    expect(articleText(`<p>${exact}</p>`).length).toBe(MIN_SUMMARY_TEXT)
    const s = setup({ article: source({ contentHtml: `<p>${exact}</p>` }) })
    const { error } = await s.drain()
    expect(error).toBeUndefined()
    expect(s.generate).toHaveBeenCalledOnce()
  })
})

describe('retrying ai-too-long', () => {
  it.each<[string, Attempt]>([
    ['thrown by generate', { throwNow: { code: 'ai-too-long' } }],
    ['thrown when the stream starts', { throwOnStart: { code: 'ai-too-long' } }],
    ['arriving as the first step', [fail('ai-too-long')]]
  ])('retries once with the first half when it is %s', async (_name, first) => {
    const s = setup({ attempts: [first, [text('Short'), end]] })
    const { pieces, error } = await s.drain()
    expect(error).toBeUndefined()
    expect(pieces).toEqual(['Short'])
    expect(s.metas).toStrictEqual([meta(), meta({ trimmed: true })])
    expect(s.requests.map((r) => r.input)).toEqual([inputFor(FEED_HTML), inputFor(FEED_HTML, true)])
    expect(s.requests[0].input).toContain(LATE_MARKER)
    expect(s.requests[1].input).toContain(TEXT_MARKER)
    expect(s.requests[1].input).not.toContain(LATE_MARKER)
    expect(s.requests[1].system).toBe(summarySystemPrompt('fr'))
    expect(s.requests[1].maxOutputTokens).toBe(SUMMARY_MAX_OUTPUT_TOKENS)
    expect(s.saved).toHaveLength(1)
    expect(s.saved[0]).toMatchObject({ output: 'Short', trimmed: true, text: 'feed' })
    expect(s.prepare).toHaveBeenCalledOnce()
    expect(s.reader.read).toHaveBeenCalledOnce()
    expect(s.log).toEqual(['meta', 'meta', 'text', 'save'])
  })

  it('keeps the column actually read in the retry’s meta', async () => {
    const s = setup({
      article: source({ fullContentHtml: FULL_HTML }),
      attempts: [[fail('ai-too-long')], [text('Short'), end]]
    })
    await s.drain({ ...ARGS, text: 'full' })
    expect(s.metas).toStrictEqual([meta({ text: 'full' }), meta({ text: 'full', trimmed: true })])
    expect(s.requests[1].input).toBe(inputFor(FULL_HTML, true))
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
    vi.mocked(s.reader.read).mockImplementation(() => {
      throw new Error(`database said ${TEXT_MARKER}`)
    })
    const { error } = await s.drain()
    expect(error).toBeInstanceOf(AiFailure)
    expect((error as AiFailure).error).toStrictEqual({ code: 'check-failed' })
    expect(String(error)).not.toContain(TEXT_MARKER)
  })
})

describe('what leaves the kind', () => {
  it('no meta, error or saved record carries the key, the prompt, the title or the article text', async () => {
    const seen: unknown[] = []
    const scenarios: Array<{ opts: Parameters<typeof setup>[0]; args?: SummaryArgs }> = [
      { opts: { attempts: [[text('Fine'), end]] } },
      {
        opts: {
          article: source({ fullContentHtml: FULL_HTML }),
          attempts: [[text('Full'), end]]
        },
        args: { ...ARGS, text: 'full' }
      },
      { opts: { attempts: [{ throwOnStart: { code: 'ai-too-long' } }, [text('Short'), end]] } },
      { opts: { attempts: [[fail('ai-too-long')], [fail('ai-too-long')]] } },
      { opts: { attempts: [[text('x'), fail('ai-quota')]] } },
      { opts: { attempts: [[text('Cut'), { type: 'end', truncated: true }]] } },
      {
        opts: {
          save: () => {
            throw new Error(`${KEY} ${TEXT_MARKER}`)
          }
        }
      },
      { opts: { article: source({ contentHtml: `<p>${TEXT_MARKER}</p>` }) } },
      { opts: { article: null } },
      { opts: { refused: { code: 'ai-no-key' } } }
    ]
    const sentToProvider: string[] = []
    for (const { opts, args } of scenarios) {
      const s = setup(opts)
      const { error } = await s.drain(args)
      seen.push(...s.metas, ...s.saved)
      if (error !== undefined) seen.push(error, String(error), (error as Error).message)
      sentToProvider.push(...s.requests.map((r) => `${r.system}\n${r.input}`))
    }
    // The fakes did put the prompt, the title and the article text in front of the provider.
    const sent = sentToProvider.join('\n')
    for (const marker of [TEXT_MARKER, LATE_MARKER, FULL_MARKER, TITLE, FEED_TITLE]) {
      expect(sent).toContain(marker)
    }
    expect(sent).toContain(summarySystemPrompt('fr'))
    const out = JSON.stringify(seen)
    for (const marker of [KEY, TEXT_MARKER, LATE_MARKER, FULL_MARKER, TITLE, FEED_TITLE]) {
      expect(out).not.toContain(marker)
    }
    expect(out).not.toContain('You summarise one article')
    expect(out).not.toContain('<article')
    expect(out).not.toContain('cycle lanes after a long public debate')
  })
})

describe('through the jobs runner', () => {
  function runner(steps: () => AsyncIterable<StreamStep>, article: SummarySource = source()) {
    const log: string[] = []
    const events: AiJobEvent[] = []
    let finished = (): void => undefined
    const settled = new Promise<void>((resolve) => (finished = resolve))
    const jobs = createAiJobs({
      target: () => ({ provider: PROVIDER, model: MODEL }),
      prepare: async () => null,
      generate: steps,
      emit: (event) => {
        events.push(event)
        log.push(event.type)
        if (event.type === 'done' || event.type === 'error') finished()
      }
    })
    const save = vi.fn<SummaryWriter['save']>(() => {
      log.push('save')
    })
    jobs.register(
      'summary',
      createSummaryKind({
        articles: { read: () => article },
        store: { save },
        now: () => NOW
      })
    )
    return { jobs, log, events, settled, save }
  }

  it('emits meta, then text, then done, with the summary saved before done', async () => {
    const r = runner(async function* () {
      yield text('Hello ')
      yield text('world')
      yield end
    })
    const started = r.jobs.start({ kind: 'summary', args: ARGS })
    expect(started.ok).toBe(true)
    await r.settled

    expect(r.log[0]).toBe('meta')
    expect(r.log.at(-1)).toBe('done')
    expect(r.log.indexOf('save')).toBeGreaterThan(r.log.indexOf('meta'))
    expect(r.log.indexOf('save')).toBeLessThan(r.log.indexOf('done'))
    expect(r.log.filter((t) => t === 'save')).toHaveLength(1)
    expect(
      r.log.filter((t) => t !== 'save').every((t) => ['meta', 'delta', 'done'].includes(t))
    ).toBe(true)
    const deltas = r.events.flatMap((e) => (e.type === 'delta' ? [e.text] : []))
    expect(deltas.join('')).toBe('Hello world')
    const metaEvent = r.events.find((e) => e.type === 'meta')
    expect(parseSummaryMeta(metaEvent?.type === 'meta' ? metaEvent.meta : null)).toStrictEqual(
      meta()
    )
    expect(r.events.at(-1)).toStrictEqual({ jobId: expect.any(String), type: 'done' })
    expect(r.save).toHaveBeenCalledWith(expect.objectContaining({ output: 'Hello world' }))
  })

  it('ends done with truncated and saves the summary as truncated', async () => {
    const r = runner(async function* () {
      yield text('Cut short')
      yield { type: 'end', truncated: true }
    })
    r.jobs.start({ kind: 'summary', args: ARGS })
    await r.settled
    expect(r.events.at(-1)).toStrictEqual({
      jobId: expect.any(String),
      type: 'done',
      truncated: true
    })
    expect(r.save).toHaveBeenCalledOnce()
    expect(r.save.mock.calls[0][0]).toMatchObject({ output: 'Cut short', truncated: true })
  })

  it('a cancel mid-stream saves nothing and sends no error or done', async () => {
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    let firstSent = (): void => undefined
    const sent = new Promise<void>((resolve) => (firstSent = resolve))
    let closed = (): void => undefined
    const streamClosed = new Promise<void>((resolve) => (closed = resolve))
    const r = runner(async function* () {
      try {
        yield text('Partial ')
        firstSent()
        await gate
        yield text('more')
        yield end
      } finally {
        closed()
      }
    })
    const started = r.jobs.start({ kind: 'summary', args: ARGS })
    if (!started.ok) throw new Error('not started')
    await sent
    r.jobs.cancel(started.jobId)
    release()
    await streamClosed
    await new Promise((resolve) => setTimeout(resolve, 80))

    expect(r.save).not.toHaveBeenCalled()
    expect(r.log).not.toContain('error')
    expect(r.log).not.toContain('done')
    expect(r.log).not.toContain('save')
  })

  it('a refused article ends in a check-failed error event with no text', async () => {
    const generate = vi.fn(async function* (): AsyncGenerator<StreamStep> {
      yield text('never')
      yield end
    })
    const r = runner(generate, source({ hasMedia: true }))
    r.jobs.start({ kind: 'summary', args: ARGS })
    await r.settled
    expect(r.events.map((e) => e.type)).toEqual(['error'])
    expect(r.events[0]).toMatchObject({ type: 'error', error: { code: 'check-failed' } })
    expect(generate).not.toHaveBeenCalled()
    expect(r.save).not.toHaveBeenCalled()
  })
})

describe('a model on this computer', () => {
  const fit: LocalFit = { window: 4096, thinking: false }
  const budget = localBudget(fit, summarySystemPrompt('fr'), 2048)

  it('sends an article that fits whole, with the window and output it computed', async () => {
    const s = setup({ fit })
    await s.drain()
    expect(s.metas).toEqual([meta()])
    expect(s.requests[0]).toMatchObject({
      input: inputFor(FEED_HTML),
      contextTokens: 4096,
      maxOutputTokens: 1024
    })
  })

  it.each([
    ['English', sentence],
    ['Japanese', '市議会は長い議論の末に自転車レーンの新設を可決した。'],
    ['escaped text', 'A < B & C > D, "so they say". ']
  ])('cuts a long article to fit, and says so: %s', async (_name, unit) => {
    const article = source({
      contentHtml: `<p>${unit.replace(/&/g, '&amp;').replace(/</g, '&lt;').repeat(2000)}</p>`
    })
    const s = setup({ fit, article })
    await s.drain()
    expect(s.metas).toEqual([meta({ trimmed: true })])
    const size = utf8Length(s.requests[0].input)
    expect(size).toBeLessThanOrEqual(budget.inputBytes)
    // Close to all the room there is.
    expect(size).toBeGreaterThan(budget.inputBytes * 0.8)
    expect(s.saved[0].trimmed).toBe(true)
  })

  it('still retries once with half of what it had already cut', async () => {
    const article = source({ contentHtml: `<p>${sentence.repeat(2000)}</p>` })
    const s = setup({ fit, article, attempts: [[fail('ai-too-long')], [text('Short'), end]] })
    expect((await s.drain()).pieces).toEqual(['Short'])
    const [first, second] = s.requests.map((r) => r.input.length)
    expect(second).toBeLessThan(first * 0.55)
    expect(s.requests).toHaveLength(2)
  })

  it('says so when nothing fits, sending nothing', async () => {
    const s = setup({ fit: { window: 512, thinking: false } })
    expect(codeOf((await s.drain()).error)).toBe('ai-too-long')
    expect(s.requests).toHaveLength(0)
  })
})
