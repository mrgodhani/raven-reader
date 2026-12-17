// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  FIRST_CHUNK_CHARS,
  SPEECH_FACTS,
  splitForSpeech,
  type NarrationEvent
} from '../../../shared/ai/narration'
import { narrationText } from '../../../shared/ai/narrationText'
import { defaultAiPrefs, type AiPrefs, type AiResult } from '../../../shared/ai/types'
import type { CodedError } from '../../../shared/errors'
import { narrationCacheKey, type NarrationCache } from './cache'
import {
  createNarrationService,
  type NarrationArticle,
  type NarrationArticleReader
} from './service'

const GEMINI = SPEECH_FACTS.gemini!
const ARTICLE_ID = 'a1'
const SENTINEL = 'SENTINEL-ARTICLE-TEXT'

/** A valid 24 kHz mono 16-bit WAV of `samples` samples. */
function wav(samples: number, fill = 0): Uint8Array {
  const data = samples * 2
  const b = new Uint8Array(44 + data)
  const v = new DataView(b.buffer)
  const tag = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i)
  }
  tag(0, 'RIFF')
  v.setUint32(4, 36 + data, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, 24000, true)
  v.setUint32(28, 48000, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  tag(36, 'data')
  v.setUint32(40, data, true)
  b.fill(fill, 44)
  return b
}

/** A body of `paragraphs` paragraphs of about 900 characters, each marked with the sentinel. */
function longHtml(paragraphs: number): string {
  const sentence = `${SENTINEL} reads a sentence about the weather in the valley today. `
  return Array.from(
    { length: paragraphs },
    (_, i) => `<p>Part ${i}. ${sentence.repeat(14)}</p>`
  ).join('\n')
}

function piecesOf(title: string, html: string): string[] {
  const built = narrationText(title, html)!
  return splitForSpeech(built.text, FIRST_CHUNK_CHARS, GEMINI.maxChunkChars)
}

const prefsOn = (over: Partial<AiPrefs> = {}): AiPrefs => ({
  ...defaultAiPrefs(),
  enabled: true,
  provider: 'gemini',
  ...over
})

type SynthReq = { text: string; voice: string; signal: AbortSignal }
type SynthResult = AiResult<{ wav: Uint8Array; provider: 'gemini'; model: string }>
interface Call extends SynthReq {
  resolve(r: SynthResult): void
  settled: boolean
}

/** A synthesize whose calls stay pending until the test answers them. */
function manualAi() {
  const calls: Call[] = []
  const synthesize = vi.fn(
    (req: SynthReq) =>
      new Promise<SynthResult>((resolve) => {
        const call: Call = {
          ...req,
          settled: false,
          resolve: (r) => {
            call.settled = true
            resolve(r)
          }
        }
        calls.push(call)
      })
  )
  const outstanding = (): number => calls.filter((c) => !c.settled && !c.signal.aborted).length
  const ok = (i: number, samples = 2400 * (i + 1)): void =>
    calls[i].resolve({ ok: true, wav: wav(samples), provider: 'gemini', model: GEMINI.model })
  const fail = (i: number, error: CodedError): void => calls[i].resolve({ ok: false, error })
  return { ai: { synthesize }, calls, outstanding, ok, fail }
}

/** A synthesize that answers at once with 0.1 s of audio per call. */
function autoAi() {
  const synthesize = vi.fn<(req: SynthReq) => Promise<SynthResult>>(async () => ({
    ok: true,
    wav: wav(2400),
    provider: 'gemini',
    model: GEMINI.model
  }))
  return { ai: { synthesize } }
}

function memoryCache(seed: Record<string, Uint8Array> = {}) {
  const store = new Map(Object.entries(seed))
  const cache = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, bytes: Uint8Array) => {
      store.set(key, bytes)
    }),
    size: vi.fn(async () => 0),
    clear: vi.fn(async () => 0)
  } satisfies NarrationCache
  return { cache, store }
}

const keyOf = (text: string, voice = GEMINI.defaultVoice): string =>
  narrationCacheKey({ provider: 'gemini', model: GEMINI.model, voice, text })

const flush = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0))
}

function setup(
  o: {
    ai?: { synthesize: (req: SynthReq) => Promise<SynthResult> }
    cache?: NarrationCache
    article?: NarrationArticle | null | (() => NarrationArticle | null)
    prefs?: AiPrefs
  } = {}
) {
  const events: NarrationEvent[] = []
  const article = vi.fn<NarrationArticleReader>(() => {
    const a = o.article === undefined ? { title: 'Title', html: longHtml(3) } : o.article
    return typeof a === 'function' ? a() : a
  })
  let n = 0
  const log = vi.fn()
  const service = createNarrationService({
    ai: o.ai ?? autoAi().ai,
    cache: o.cache ?? memoryCache().cache,
    article,
    prefs: () => o.prefs ?? prefsOn(),
    emit: (e) => events.push(e),
    newId: () => `n${++n}`,
    log
  })
  const of = (id: string): NarrationEvent[] => events.filter((e) => e.id === id)
  const types = (id: string): string[] => of(id).map((e) => e.type)
  return { service, events, article, of, types, log }
}

function startOk(service: ReturnType<typeof setup>['service'], text: 'feed' | 'full' = 'feed') {
  const r = service.start({ articleId: ARTICLE_ID, text })
  if (!r.ok) throw new Error('start refused')
  return r.id
}

describe('createNarrationService', () => {
  describe('start', () => {
    it('refuses bad arguments with check-failed and emits nothing', async () => {
      const { service, events } = setup()
      for (const bad of [null, 'x', [], { articleId: ARTICLE_ID }, { articleId: 5, text: 'feed' }])
        expect(service.start(bad)).toEqual({ ok: false, error: { code: 'check-failed' } })
      await flush()
      expect(events).toEqual([])
    })

    it('returns the id at once and emits nothing until later', async () => {
      const { service, events } = setup()
      const id = startOk(service)
      expect(id).toBe('n1')
      expect(events).toEqual([])
      await flush()
      expect(events.length).toBeGreaterThan(0)
    })

    it('gives distinct ids to two starts for the same article, by default from randomUUID', () => {
      const service = createNarrationService({
        ai: autoAi().ai,
        cache: memoryCache().cache,
        article: () => null,
        prefs: () => prefsOn(),
        emit: () => undefined
      })
      const a = service.start({ articleId: ARTICLE_ID, text: 'feed' })
      const b = service.start({ articleId: ARTICLE_ID, text: 'feed' })
      expect(a.ok && b.ok).toBe(true)
      if (a.ok && b.ok) {
        expect(a.id).not.toBe(b.id)
        expect(a.id).toMatch(/^[0-9a-f-]{36}$/)
      }
      service.cancelAll()
    })

    it('reads the article with the asked-for text column', async () => {
      const { service, article } = setup()
      startOk(service, 'full')
      await flush()
      expect(article).toHaveBeenCalledWith(ARTICLE_ID, 'full')
    })
  })

  describe('refusals', () => {
    const cases: [string, AiPrefs, CodedError][] = [
      ['AI is off', prefsOn({ enabled: false }), { code: 'ai-off' }],
      ['no provider', prefsOn({ provider: null }), { code: 'ai-no-key' }],
      ['the provider cannot speak', prefsOn({ provider: 'openai' }), { code: 'speech-unsupported' }]
    ]
    for (const [name, prefs, error] of cases) {
      it(`emits only ${error.code} when ${name}, before any work`, async () => {
        const { ai } = autoAi()
        const { cache } = memoryCache()
        const { service, events, article } = setup({ ai, cache, prefs })
        const id = startOk(service)
        await flush()
        expect(events).toEqual([{ id, type: 'error', error }])
        expect(article).not.toHaveBeenCalled()
        expect(ai.synthesize).not.toHaveBeenCalled()
        expect(cache.get).not.toHaveBeenCalled()
      })
    }

    it('emits no-article when the article is missing', async () => {
      const { ai } = autoAi()
      const { service, events } = setup({ ai, article: null })
      const id = startOk(service)
      await flush()
      expect(events).toEqual([{ id, type: 'error', error: { code: 'no-article' } }])
      expect(ai.synthesize).not.toHaveBeenCalled()
    })

    it('emits no-article and logs when the reader throws', async () => {
      const { service, events, log } = setup({
        article: () => {
          throw new Error('db gone')
        }
      })
      const id = startOk(service)
      await flush()
      expect(events).toEqual([{ id, type: 'error', error: { code: 'no-article' } }])
      expect(log).toHaveBeenCalled()
    })

    it('emits no-text when nothing can be read aloud', async () => {
      const { ai } = autoAi()
      const { service, events } = setup({
        ai,
        article: { title: '', html: '<pre>code only</pre><img src="x.png">' }
      })
      const id = startOk(service)
      await flush()
      expect(events).toEqual([{ id, type: 'error', error: { code: 'no-text' } }])
      expect(ai.synthesize).not.toHaveBeenCalled()
    })
  })

  describe('a full run', () => {
    it('emits meta first, then every chunk in order, then done exactly once', async () => {
      const html = longHtml(3)
      const pieces = piecesOf('Title', html)
      expect(pieces.length).toBeGreaterThan(2)
      const { ai } = autoAi()
      const { service, of, types } = setup({ ai, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      expect(types(id)).toEqual(['meta', ...pieces.map(() => 'chunk'), 'done'])
      expect(of(id)[0]).toEqual({
        id,
        type: 'meta',
        provider: 'gemini',
        model: GEMINI.model,
        voice: GEMINI.defaultVoice,
        chunks: pieces.length,
        truncated: false
      })
      const chunks = of(id).filter((e) => e.type === 'chunk')
      expect(chunks.map((c) => c.type === 'chunk' && c.index)).toEqual(pieces.map((_, i) => i))
      for (const c of chunks) if (c.type === 'chunk') expect(c.seconds).toBeCloseTo(0.1)
      expect(ai.synthesize.mock.calls.map(([req]) => req.text)).toEqual(pieces)
    })

    it('uses the chosen voice when it is valid, and the default otherwise', async () => {
      for (const [chosen, used] of [
        ['Puck', 'Puck'],
        ['Nobody', GEMINI.defaultVoice]
      ]) {
        const { ai } = autoAi()
        const prefs = prefsOn({ narration: { voice: { gemini: chosen }, speed: 1 } })
        const { service, of } = setup({ ai, prefs })
        const id = startOk(service)
        await flush()
        const meta = of(id)[0]
        expect(meta.type === 'meta' && meta.voice).toBe(used)
        expect(ai.synthesize.mock.calls.every(([req]) => req.voice === used)).toBe(true)
      }
    })

    it('reads a one-chunk article', async () => {
      const { ai } = autoAi()
      const { service, types, of } = setup({
        ai,
        article: { title: 'Short', html: '<p>Only one line.</p>' }
      })
      const id = startOk(service)
      await flush()
      expect(types(id)).toEqual(['meta', 'chunk', 'done'])
      const meta = of(id)[0]
      expect(meta.type === 'meta' && meta.chunks).toBe(1)
      expect(ai.synthesize).toHaveBeenCalledTimes(1)
      expect(ai.synthesize.mock.calls[0][0].text).toBe('Short\n\nOnly one line.')
    })

    it('reads a Japanese article, cut at 。', async () => {
      const unit = readFileSync(
        join(__dirname, '../../../shared/ai/__fixtures__/narration/japanese.txt'),
        'utf8'
      ).trim()
      const html = `<p>${unit.repeat(30)}</p>`
      const pieces = piecesOf('日記', html)
      expect(pieces.length).toBeGreaterThan(1)
      const { ai } = autoAi()
      const { service, types } = setup({ ai, article: { title: '日記', html } })
      const id = startOk(service)
      await flush()
      expect(types(id)).toEqual(['meta', ...pieces.map(() => 'chunk'), 'done'])
      const sent = ai.synthesize.mock.calls.map(([req]) => req.text)
      expect(sent).toEqual(pieces)
      for (const t of sent.slice(0, -1)) expect(t.endsWith('。')).toBe(true)
    })

    it('marks a truncated article in meta', async () => {
      const { ai } = autoAi()
      const { service, of } = setup({ ai, article: { title: 'Long', html: longHtml(20) } })
      const id = startOk(service)
      await flush()
      const meta = of(id)[0]
      expect(meta.type === 'meta' && meta.truncated).toBe(true)
      expect(of(id).at(-1)?.type).toBe('done')
    })

    it('sends each chunk as a plain Uint8Array copy', async () => {
      const original = Buffer.from(wav(2400))
      const ai = {
        synthesize: vi.fn(async (): Promise<SynthResult> => ({
          ok: true,
          wav: original,
          provider: 'gemini',
          model: GEMINI.model
        }))
      }
      const { service, of } = setup({
        ai,
        article: { title: 'Short', html: '<p>One line.</p>' }
      })
      const id = startOk(service)
      await flush()
      const chunk = of(id).find((e) => e.type === 'chunk')
      if (chunk?.type !== 'chunk') throw new Error('no chunk')
      expect(Object.getPrototypeOf(chunk.audio)).toBe(Uint8Array.prototype)
      expect(chunk.audio.buffer).not.toBe(original.buffer)
      expect(Array.from(chunk.audio)).toEqual(Array.from(original))
    })

    it('treats audio that is not a usable WAV as ai-empty', async () => {
      const ai = {
        synthesize: vi.fn(async (): Promise<SynthResult> => ({
          ok: true,
          wav: new Uint8Array([1, 2, 3]),
          provider: 'gemini',
          model: GEMINI.model
        }))
      }
      const { cache } = memoryCache()
      const { service, of } = setup({ ai, cache })
      const id = startOk(service)
      await flush()
      expect(of(id).slice(1)).toEqual([
        { id, type: 'error', error: { code: 'ai-empty' }, index: 0 }
      ])
      expect(cache.put).not.toHaveBeenCalled()
    })
  })

  describe('the pipeline', () => {
    it('emits in order when a later chunk finishes first', async () => {
      const html = longHtml(3)
      const pieces = piecesOf('Title', html)
      const m = manualAi()
      const { service, types, of } = setup({ ai: m.ai, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      expect(m.calls).toHaveLength(2)
      m.ok(1)
      await flush()
      expect(types(id)).toEqual(['meta'])
      m.ok(0)
      await flush()
      const idx = of(id).flatMap((e) => (e.type === 'chunk' ? [e.index] : []))
      expect(idx).toEqual([0, 1])
      for (let i = 2; i < pieces.length; i++) {
        await flush()
        m.ok(i)
      }
      await flush()
      expect(types(id)).toEqual(['meta', ...pieces.map(() => 'chunk'), 'done'])
      const all = of(id).flatMap((e) => (e.type === 'chunk' ? [e.index] : []))
      expect(all).toEqual(pieces.map((_, i) => i))
    })

    it('never has more than two chunks in flight ahead of the last one sent', async () => {
      const html = longHtml(6)
      const pieces = piecesOf('Title', html)
      expect(pieces.length).toBeGreaterThan(4)
      const m = manualAi()
      const { service, of } = setup({ ai: m.ai, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      for (let i = 0; i < pieces.length; i++) {
        const sent = of(id).filter((e) => e.type === 'chunk').length
        expect(sent).toBe(i)
        // Requested so far: at most the two after the last one sent.
        expect(m.calls.length).toBe(Math.min(pieces.length, i + 2))
        expect(m.outstanding()).toBeLessThanOrEqual(2)
        m.ok(i)
        await flush()
      }
      expect(of(id).at(-1)?.type).toBe('done')
    })

    it('requests nothing more once stopped early', async () => {
      const html = longHtml(6)
      const m = manualAi()
      const { service, of } = setup({ ai: m.ai, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      m.ok(0)
      await flush()
      expect(m.calls).toHaveLength(3)
      service.cancel(id)
      expect(m.calls[1].signal.aborted).toBe(true)
      expect(m.calls[2].signal.aborted).toBe(true)
      m.ok(1)
      m.ok(2)
      await flush()
      expect(m.calls).toHaveLength(3)
      expect(of(id).map((e) => e.type)).toEqual(['meta', 'chunk'])
    })
  })

  describe('the cache', () => {
    it('makes no request when every chunk is cached', async () => {
      const html = longHtml(3)
      const pieces = piecesOf('Title', html)
      const seed = Object.fromEntries(pieces.map((p) => [keyOf(p), wav(4800)]))
      const { cache } = memoryCache(seed)
      const { ai } = autoAi()
      const { service, types, of } = setup({ ai, cache, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      expect(ai.synthesize).not.toHaveBeenCalled()
      expect(types(id)).toEqual(['meta', ...pieces.map(() => 'chunk'), 'done'])
      for (const e of of(id)) if (e.type === 'chunk') expect(e.seconds).toBeCloseTo(0.2)
      expect(cache.put).not.toHaveBeenCalled()
    })

    it('requests only the missing chunks on a partial hit and stores them', async () => {
      const html = longHtml(3)
      const pieces = piecesOf('Title', html)
      const { cache, store } = memoryCache({ [keyOf(pieces[0])]: wav(4800) })
      const { ai } = autoAi()
      const { service, types } = setup({ ai, cache, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      expect(types(id)).toEqual(['meta', ...pieces.map(() => 'chunk'), 'done'])
      expect(ai.synthesize.mock.calls.map(([r]) => r.text)).toEqual(pieces.slice(1))
      expect(cache.put).toHaveBeenCalledTimes(pieces.length - 1)
      for (const p of pieces) expect(store.has(keyOf(p))).toBe(true)
    })

    it('keys the cache by the voice used', async () => {
      const { cache } = memoryCache()
      const prefs = prefsOn({ narration: { voice: { gemini: 'Puck' }, speed: 1 } })
      const { service } = setup({
        cache,
        prefs,
        article: { title: 'Short', html: '<p>One line.</p>' }
      })
      startOk(service)
      await flush()
      expect(cache.get).toHaveBeenCalledWith(keyOf('Short\n\nOne line.', 'Puck'))
    })

    it('keeps playing when the cache fails to read or store', async () => {
      const html = longHtml(3)
      const pieces = piecesOf('Title', html)
      const cache: NarrationCache = {
        get: vi.fn(async () => {
          throw new Error('read failed')
        }),
        put: vi.fn(async () => {
          throw new Error('disk full')
        }),
        size: async () => 0,
        clear: async () => 0
      }
      const { ai } = autoAi()
      const { service, types, log } = setup({ ai, cache, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      expect(types(id)).toEqual(['meta', ...pieces.map(() => 'chunk'), 'done'])
      expect(ai.synthesize).toHaveBeenCalledTimes(pieces.length)
      expect(log).toHaveBeenCalled()
    })

    it('keeps playing when put throws synchronously', async () => {
      const cache: NarrationCache = {
        get: async () => null,
        put: () => {
          throw new Error('sync failure')
        },
        size: async () => 0,
        clear: async () => 0
      }
      const { service, types } = setup({
        cache,
        article: { title: 'Short', html: '<p>One line.</p>' }
      })
      const id = startOk(service)
      await flush()
      expect(types(id)).toEqual(['meta', 'chunk', 'done'])
    })
  })

  describe('one at a time', () => {
    it('a second start aborts the first, which emits nothing more', async () => {
      const m = manualAi()
      const { service, of, types } = setup({ ai: m.ai })
      const first = startOk(service)
      await flush()
      expect(types(first)).toEqual(['meta'])
      const firstCalls = m.calls.slice()
      const second = startOk(service)
      expect(firstCalls.every((c) => c.signal.aborted)).toBe(true)
      firstCalls.forEach((_, i) => m.ok(i))
      await flush()
      expect(types(first)).toEqual(['meta'])
      expect(of(second)[0]?.type).toBe('meta')
    })

    it('a second start during the article read stops the first before its meta', async () => {
      let release: (a: NarrationArticle) => void = () => undefined
      const article = vi
        .fn()
        .mockImplementationOnce(() => new Promise<NarrationArticle>((r) => (release = r)))
        .mockImplementation(() => ({ title: 'Two', html: '<p>Second.</p>' }))
      const events: NarrationEvent[] = []
      let n = 0
      const service = createNarrationService({
        ai: autoAi().ai,
        cache: memoryCache().cache,
        article,
        prefs: () => prefsOn(),
        emit: (e) => events.push(e),
        newId: () => `n${++n}`
      })
      service.start({ articleId: ARTICLE_ID, text: 'feed' })
      await flush()
      service.start({ articleId: 'a2', text: 'feed' })
      release({ title: 'One', html: '<p>First.</p>' })
      await flush()
      expect(events.filter((e) => e.id === 'n1')).toEqual([])
      expect(events.filter((e) => e.id === 'n2').map((e) => e.type)).toEqual([
        'meta',
        'chunk',
        'done'
      ])
    })

    it('cancel stops the running narration at once and ignores unknown ids', async () => {
      const m = manualAi()
      const { service, types } = setup({ ai: m.ai })
      const id = startOk(service)
      await flush()
      service.cancel('someone-else')
      expect(m.calls.some((c) => c.signal.aborted)).toBe(false)
      service.cancel(id)
      expect(m.calls.every((c) => c.signal.aborted)).toBe(true)
      m.calls.forEach((_, i) => m.ok(i))
      await flush()
      expect(types(id)).toEqual(['meta'])
      expect(m.calls).toHaveLength(2)
    })

    it('cancel before the run begins emits nothing at all', async () => {
      const { ai } = autoAi()
      const { service, events } = setup({ ai })
      const id = startOk(service)
      service.cancel(id)
      await flush()
      expect(events).toEqual([])
      expect(ai.synthesize).not.toHaveBeenCalled()
    })

    it('cancelAll stops the running narration', async () => {
      const m = manualAi()
      const { service, types } = setup({ ai: m.ai })
      const id = startOk(service)
      await flush()
      service.cancelAll()
      expect(m.calls.every((c) => c.signal.aborted)).toBe(true)
      m.calls.forEach((_, i) => m.ok(i))
      await flush()
      expect(types(id)).toEqual(['meta'])
      service.cancelAll()
    })
  })

  describe('errors', () => {
    it('a failing chunk emits error with its index after the chunks before it, then stops', async () => {
      const html = longHtml(6)
      const m = manualAi()
      const { service, of } = setup({ ai: m.ai, article: { title: 'Title', html } })
      const id = startOk(service)
      await flush()
      // Chunk 2 fails before chunks 0 and 1 arrive; its error waits for them.
      m.ok(0)
      await flush()
      m.fail(2, { code: 'ai-quota' })
      await flush()
      expect(of(id).map((e) => e.type)).toEqual(['meta', 'chunk'])
      m.ok(1)
      await flush()
      const after = of(id).slice(1)
      expect(after.map((e) => (e.type === 'chunk' ? e.index : e.type))).toEqual([0, 1, 'error'])
      expect(after.at(-1)).toEqual({ id, type: 'error', error: { code: 'ai-quota' }, index: 2 })
      // Chunk 3 was requested once chunk 1 was sent; it is aborted, and nothing later is asked.
      const requested = m.calls.length
      expect(m.calls.slice(3).every((c) => c.signal.aborted)).toBe(true)
      m.calls.forEach((c, i) => {
        if (!c.settled) m.ok(i)
      })
      await flush()
      expect(m.calls).toHaveLength(requested)
      expect(of(id).at(-1)?.type).toBe('error')
      expect(of(id).filter((e) => e.type === 'error')).toHaveLength(1)
      expect(of(id).some((e) => e.type === 'done')).toBe(false)
    })

    it('a synthesize that throws becomes an error event and is logged', async () => {
      const ai = {
        synthesize: vi.fn(async (): Promise<SynthResult> => {
          throw new Error('boom')
        })
      }
      const { service, of, log } = setup({ ai })
      const id = startOk(service)
      await flush()
      expect(of(id).slice(1)).toEqual([
        { id, type: 'error', error: { code: 'check-failed' }, index: 0 }
      ])
      expect(log).toHaveBeenCalled()
    })

    it('a no-key answer from the first chunk is reported with index 0', async () => {
      const m = manualAi()
      const { service, of } = setup({ ai: m.ai })
      const id = startOk(service)
      await flush()
      m.fail(0, { code: 'ai-no-key' })
      await flush()
      expect(of(id).slice(1)).toEqual([
        { id, type: 'error', error: { code: 'ai-no-key' }, index: 0 }
      ])
    })

    it('an emit that throws is logged and does not break the run', async () => {
      const log = vi.fn()
      let calls = 0
      const service = createNarrationService({
        ai: autoAi().ai,
        cache: memoryCache().cache,
        article: () => ({ title: 'Short', html: '<p>One line.</p>' }),
        prefs: () => prefsOn(),
        emit: () => {
          calls++
          throw new Error('window gone')
        },
        newId: () => 'x',
        log
      })
      service.start({ articleId: ARTICLE_ID, text: 'feed' })
      await flush()
      expect(calls).toBe(3)
      expect(log).toHaveBeenCalled()
    })
  })

  describe('what events carry', () => {
    it('never carries the cache key, the article text or a chunk', async () => {
      const html = longHtml(3)
      const pieces = piecesOf('Title', html)
      const { cache } = memoryCache({ [keyOf(pieces[1])]: wav(2400) })
      const m = manualAi()
      const { service, events } = setup({ ai: m.ai, cache, article: { title: 'Title', html } })
      startOk(service)
      await flush()
      m.ok(0)
      await flush()
      m.fail(1, { code: 'network' })
      for (let i = 2; i < m.calls.length; i++) m.ok(i)
      await flush()
      // A second, full run so done is scanned too.
      const auto = setup({ article: { title: 'Title', html } })
      startOk(auto.service)
      await flush()
      const text = JSON.stringify(
        [...events, ...auto.events].map((e) =>
          e.type === 'chunk' ? { ...e, audio: Array.from(e.audio) } : e
        )
      )
      expect(text).not.toContain(SENTINEL)
      expect(text).not.toContain('Title')
      for (const p of pieces) {
        expect(text).not.toContain(keyOf(p))
        expect(text).not.toContain(p.slice(0, 40))
      }
      const keys = (e: NarrationEvent): string[] => Object.keys(e).sort()
      const allowed: Record<NarrationEvent['type'], string[]> = {
        meta: ['chunks', 'id', 'model', 'provider', 'truncated', 'type', 'voice'],
        chunk: ['audio', 'id', 'index', 'seconds', 'type'],
        done: ['id', 'type'],
        error: ['error', 'id', 'index', 'type']
      }
      for (const e of [...events, ...auto.events])
        for (const k of keys(e)) expect(allowed[e.type]).toContain(k)
    })
  })
})
