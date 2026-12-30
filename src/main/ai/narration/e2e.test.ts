// @vitest-environment node
// Narration end to end: the real AI service with the real Gemini adapter, the real narration
// service, cache and handlers (as `createNarration` wires them for `index.ts`) and the real bridge
// (`registerCapability`, `exposeBridge`, `broadcaster`) over an in-memory ipc pair. Only the
// transport, the secret store and the stored article are fake. Sentinels mark the key and the
// article text, so a leak into an event, a reply, a log or a cache file name is caught.
import { readFileSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { NarrationEvent } from '../../../shared/ai/narration'
import { FIRST_CHUNK_CHARS, SPEECH_FACTS, splitForSpeech } from '../../../shared/ai/narration'
import { narrationText } from '../../../shared/ai/narrationText'
import type { SummarySource } from '../../../shared/ai/summary'
import { defaultAiPrefs, type AiPrefs } from '../../../shared/ai/types'
import { narration } from '../../../shared/bridge/capabilities'
import type { ApiOf } from '../../../shared/bridge/declare'
import { exposeBridge, type RendererIpcLike } from '../../../shared/bridge/expose'
import { broadcaster } from '../../bridge/broadcast'
import { registerCapability, type IpcLike } from '../../bridge/register'
import { adapters } from '../adapters'
import type { HttpRequest } from '../adapters/types'
import { aiPrefsListener } from '../ipc'
import { createNarration, narrationPrefsListener } from '../narrationWiring'
import { createAiService } from '../service'
import type { SecretStore } from '../../secrets'
import type { JsonOptions, Transport } from '../transport'

const KEY = 'SENTINEL-KEY-123'
const TEXT = 'SENTINEL-TEXT-XYZ'
const GEMINI_HOST = 'generativelanguage.googleapis.com'
const MODEL = SPEECH_FACTS.gemini!.model

// ---- The audio Gemini answers with ----

/** A 24 kHz mono 16-bit PCM WAV of `seconds`, every sample byte set to `fill`. */
function makeWav(seconds: number, fill: number): Uint8Array {
  const data = Math.round(seconds * 24000) * 2
  const out = new Uint8Array(44 + data)
  const view = new DataView(out.buffer)
  const tag = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i)
  }
  tag(0, 'RIFF')
  view.setUint32(4, 36 + data, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 24000, true)
  view.setUint32(28, 48000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, data, true)
  out.fill(fill, 44)
  return out
}

/** The documented Interactions reply (the adapter's own fixture) carrying this WAV. */
function speechReply(wav: Uint8Array): unknown {
  const json = JSON.parse(
    readFileSync(join(__dirname, '../adapters/__fixtures__/gemini-speech/reply-audio.json'), 'utf8')
  ) as { steps: { content: { data: unknown }[] }[] }
  json.steps[0].content[0].data = Buffer.from(wav).toString('base64')
  return json
}

// ---- The fakes: transport, secrets, article ----

interface Sent {
  req: HttpRequest
  signal?: AbortSignal
  options?: JsonOptions
}

/** Every string anywhere in a parsed JSON value. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const v of value) strings(v, out)
  else if (value !== null && typeof value === 'object')
    for (const v of Object.values(value)) strings(v, out)
  return out
}

/**
 * Answers every speech request with a WAV whose samples are the piece's number (1, 2, …), so the
 * order of the chunks can be checked. A request's piece is found from its text, never from the
 * order requests arrive in (that depends on real file-system timing). Held requests wait until
 * their piece is released; an aborted request rejects as the real transport does.
 */
function fakeTransport(pieces: string[]): Transport & {
  sent: Sent[]
  /** The piece index of each entry of `sent`. */
  pieceOf: number[]
  hold: boolean
  /** Answers the first `count` pieces (all of them by default), whenever their request arrives. */
  release(count?: number): void
} {
  const waiting = new Map<number, () => void>()
  let released = -1
  const transport = {
    sent: [] as Sent[],
    pieceOf: [] as number[],
    hold: false,
    release(count = Infinity) {
      released = Math.max(released, count - 1)
      for (const [index, go] of [...waiting]) {
        if (index <= released) {
          waiting.delete(index)
          go()
        }
      }
    },
    getJson(req: HttpRequest, signal?: AbortSignal, options?: JsonOptions) {
      const texts = strings(JSON.parse(req.body ?? 'null'))
      const index = pieces.findIndex((piece) => texts.some((t) => t.includes(piece)))
      if (index < 0) throw new Error('a speech request carries none of the pieces')
      transport.sent.push({ req, signal, options })
      transport.pieceOf.push(index)
      const answer = { status: 200, json: speechReply(makeWav(1.2, index + 1)) }
      if (!transport.hold || index <= released) return Promise.resolve(answer)
      return new Promise<{ status: number; json: unknown }>((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        waiting.set(index, () => resolve(answer))
      })
    },
    stream(): AsyncIterable<never> {
      throw new Error('narration never streams')
    }
  }
  return transport
}

const secrets: Pick<SecretStore, 'get' | 'set' | 'has' | 'delete'> = {
  get: async (name) => (name === 'ai.gemini' ? KEY : undefined),
  set: async () => ({ ok: true }),
  has: async (name) => name === 'ai.gemini',
  delete: async () => undefined
}

/** `paragraphs` paragraphs of about 900 characters, each carrying the text sentinel. */
function article(paragraphs: number): SummarySource {
  const sentence = `${TEXT} is a sentence about the weather in the valley today. `
  const html = Array.from(
    { length: paragraphs },
    (_, i) => `<p>Part ${i}. ${sentence.repeat(paragraphs === 1 ? 2 : 14)}</p>`
  ).join('\n')
  return {
    title: `A title with ${TEXT}`,
    feedTitle: 'A feed',
    contentHtml: html,
    fullContentHtml: null,
    hasMedia: false
  }
}

// ---- An in-memory ipc pair that structured-clones, as Electron does ----

type MainHandler = (event: unknown, ...args: unknown[]) => unknown
type Listener = (event: unknown, ...args: unknown[]) => void

function ipcPair(): {
  ipcMain: IpcLike
  window: { webContents: { send(channel: string, payload: unknown): void } }
  ipc: RendererIpcLike
} {
  const handlers = new Map<string, MainHandler>()
  const listeners = new Map<string, Listener[]>()
  const webContents = {
    send(channel: string, payload: unknown) {
      for (const l of listeners.get(channel) ?? []) l({}, structuredClone(payload))
    }
  }
  return {
    ipcMain: { handle: (channel, listener) => void handlers.set(channel, listener) },
    window: { webContents },
    ipc: {
      async invoke(channel, ...args) {
        const handler = handlers.get(channel)
        if (!handler) throw new Error(`No handler registered for '${channel}'`)
        return structuredClone(await handler({ sender: webContents }, ...structuredClone(args)))
      },
      on(channel, listener) {
        listeners.set(channel, [...(listeners.get(channel) ?? []), listener])
      },
      removeListener(channel, listener) {
        listeners.set(
          channel,
          (listeners.get(channel) ?? []).filter((l) => l !== listener)
        )
      }
    }
  }
}

// ---- The whole chain ----

let userData: string
let consoleSpies: MockInstance[]

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'raven-narration-e2e-'))
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {})
  )
})

afterEach(async () => {
  await rm(userData, { recursive: true, force: true })
})

function wire(source: SummarySource): {
  api: ApiOf<typeof narration>
  transport: ReturnType<typeof fakeTransport>
  events: NarrationEvent[]
  replies: unknown[]
  setPrefs(next: AiPrefs): void
  start(): Promise<string>
} {
  let prefs: AiPrefs = { ...defaultAiPrefs(), enabled: true, provider: 'gemini' }
  // The pieces the service cuts the article into, so a request can be told apart by its text.
  const built = narrationText(source.title, source.contentHtml)
  const pieces = splitForSpeech(
    built?.text ?? '',
    FIRST_CHUNK_CHARS,
    SPEECH_FACTS.gemini!.maxChunkChars
  )
  const transport = fakeTransport(pieces)
  const aiService = createAiService({
    adapters,
    local: null as never,
    transport,
    secrets,
    prefs: () => prefs,
    keychainUsable: () => true
  })
  const pair = ipcPair()
  const emit = broadcaster(() => [pair.window])
  const wired = createNarration({
    userData,
    ai: aiService,
    prefs: () => prefs,
    read: (id) => (id === 'a1' ? source : null),
    emit: (event) => emit(narration, 'onEvent', event)
  })
  // The same listeners, in the same order, as main's settings mirror runs them.
  const listeners = [
    aiPrefsListener(aiService, { cancelAll: () => {} }),
    narrationPrefsListener(wired.service)
  ]
  registerCapability(pair.ipcMain, narration, wired.handlers)
  const api = exposeBridge(pair.ipc, { narration }).narration
  const events: NarrationEvent[] = []
  api.onEvent((event) => events.push(event))
  const replies: unknown[] = []
  return {
    api,
    transport,
    events,
    replies,
    setPrefs(next) {
      const previous = prefs
      prefs = next
      for (const listen of listeners) listen(next, previous)
    },
    async start() {
      const reply = await api.start({ articleId: 'a1', text: 'full' })
      replies.push(reply)
      expect(reply).toStrictEqual({ ok: true, id: expect.any(String) })
      return reply.ok ? reply.id : ''
    }
  }
}

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const typesOf = (events: NarrationEvent[]): string[] =>
  events.map((e) => (e.type === 'chunk' ? `chunk${e.index}` : e.type))

const chunksOf = (events: NarrationEvent[]): Extract<NarrationEvent, { type: 'chunk' }>[] =>
  events.filter((e): e is Extract<NarrationEvent, { type: 'chunk' }> => e.type === 'chunk')

/** Every file name under the cache, as paths relative to userData. */
async function cacheFiles(): Promise<string[]> {
  return (await readdir(userData, { recursive: true })).map(String)
}

/** Waits until the cache holds `count` finished WAV files (writes are not awaited by the run). */
async function cacheHolds(count: number): Promise<void> {
  await vi.waitFor(async () => {
    const wavs = (await cacheFiles()).filter((f) => f.endsWith('.wav'))
    expect(wavs).toHaveLength(count)
  })
}

/** Nothing the renderer or a log could see carries either sentinel. */
async function expectNoLeak(w: ReturnType<typeof wire>): Promise<void> {
  const seen = JSON.stringify([w.events, w.replies], (_k, v: unknown) =>
    v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v
  )
  for (const sentinel of [KEY, TEXT]) {
    expect(seen).not.toContain(sentinel)
    for (const spy of consoleSpies) {
      for (const args of spy.mock.calls)
        expect(inspect(args, { depth: 10 })).not.toContain(sentinel)
    }
    for (const name of await cacheFiles()) expect(join(userData, name)).not.toContain(sentinel)
  }
  // A cache file holds audio only.
  for (const name of await cacheFiles()) {
    if (!name.endsWith('.wav')) continue
    const bytes = await readFile(join(userData, name))
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('RIFF')
    expect(bytes.includes(KEY)).toBe(false)
    expect(bytes.includes(TEXT)).toBe(false)
  }
}

/** Every request went to Gemini's host, carrying the key in its header and nowhere else. */
function expectKeyOnlyInHeader(transport: ReturnType<typeof fakeTransport>): void {
  expect(transport.sent.length).toBeGreaterThan(0)
  for (const { req } of transport.sent) {
    const url = new URL(req.url)
    expect(url.protocol).toBe('https:')
    expect(url.host).toBe(GEMINI_HOST)
    expect(req.url).not.toContain(KEY)
    expect(req.body ?? '').not.toContain(KEY)
    expect(req.headers['x-goog-api-key']).toBe(KEY)
    for (const [name, value] of Object.entries(req.headers)) {
      if (name !== 'x-goog-api-key') expect(value).not.toContain(KEY)
    }
    const body = JSON.parse(req.body ?? '{}') as { model?: string }
    expect(body.model).toBe(MODEL)
  }
}

describe('narration, end to end', () => {
  it('reads a short article as meta, its chunk and done, and keeps the key in the header', async () => {
    const w = wire(article(1))
    const id = await w.start()
    await vi.waitFor(() => expect(w.events.at(-1)?.type).toBe('done'))

    expect(typesOf(w.events)).toStrictEqual(['meta', 'chunk0', 'done'])
    expect(w.events[0]).toStrictEqual({
      id,
      type: 'meta',
      provider: 'gemini',
      model: MODEL,
      voice: 'Kore',
      chunks: 1,
      truncated: false
    })
    const [chunk] = chunksOf(w.events)
    expect(chunk.id).toBe(id)
    expect(chunk.audio).toBeInstanceOf(Uint8Array)
    expect(chunk.audio).toStrictEqual(makeWav(1.2, 1))
    expect(chunk.seconds).toBeCloseTo(1.2)
    expect(w.transport.sent).toHaveLength(1)
    expectKeyOnlyInHeader(w.transport)
    await cacheHolds(1)
    await expectNoLeak(w)
  })

  it('reads the same article again from the cache, with no request at all', async () => {
    const w = wire(article(4))
    await w.start()
    await vi.waitFor(() => expect(w.events.at(-1)?.type).toBe('done'))
    const first = chunksOf(w.events)
    const requests = w.transport.sent.length
    expect(requests).toBe(first.length)
    await cacheHolds(first.length)

    w.events.length = 0
    const id = await w.start()
    await vi.waitFor(() => expect(w.events.at(-1)?.type).toBe('done'))
    expect(w.transport.sent).toHaveLength(requests)
    const again = chunksOf(w.events)
    expect(again.map((c) => c.id)).toStrictEqual(again.map(() => id))
    expect(again.map((c) => [...c.audio])).toStrictEqual(first.map((c) => [...c.audio]))
    expect(await w.api.cacheInfo()).toStrictEqual({
      bytes: first.reduce((n, c) => n + c.audio.byteLength, 0)
    })
    await expectNoLeak(w)
  })

  it('cuts a long article into several chunks, sent in order', async () => {
    const w = wire(article(4))
    const id = await w.start()
    await vi.waitFor(() => expect(w.events.at(-1)?.type).toBe('done'))

    const meta = w.events[0] as Extract<NarrationEvent, { type: 'meta' }>
    expect(meta.type).toBe('meta')
    expect(meta.chunks).toBeGreaterThanOrEqual(3)
    const chunks = chunksOf(w.events)
    expect(chunks.map((c) => c.index)).toStrictEqual([...Array(meta.chunks).keys()])
    // Piece n answers with samples of n + 1, whatever order the requests arrived in.
    expect(chunks.map((c) => c.audio[44])).toStrictEqual(chunks.map((_, i) => i + 1))
    expect(w.events.every((e) => e.id === id)).toBe(true)
    expect(typesOf(w.events).at(-1)).toBe('done')
    expectKeyOnlyInHeader(w.transport)
    await expectNoLeak(w)
  })

  it('stops sending requests and events once cancelled mid-run', async () => {
    const w = wire(article(6))
    w.transport.hold = true
    const id = await w.start()
    await vi.waitFor(() => expect(w.transport.sent.length).toBeGreaterThanOrEqual(2))
    w.transport.release(1)
    await vi.waitFor(() => expect(chunksOf(w.events)).toHaveLength(1))
    // The first chunk sent, the next ones are asked for.
    await vi.waitFor(() => expect(w.transport.sent.length).toBeGreaterThanOrEqual(3))

    const replied = await w.api.cancel(id)
    w.replies.push(replied)
    const requests = w.transport.sent.length
    const seen = w.events.length
    w.transport.release()
    await settle()

    expect(w.transport.sent).toHaveLength(requests)
    expect(w.events).toHaveLength(seen)
    expect(typesOf(w.events)).toStrictEqual(['meta', 'chunk0'])
    // Every request still out when it was cancelled was aborted; the answered first one was not.
    expect(w.transport.sent.map((s) => s.signal?.aborted)).toStrictEqual(
      w.transport.pieceOf.map((piece) => piece > 0)
    )
    expect(await w.api.clearCache()).toStrictEqual({ freed: expect.any(Number) })
    await expectNoLeak(w)
  })

  it('stops when AI is turned off mid-run', async () => {
    const w = wire(article(6))
    w.transport.hold = true
    await w.start()
    await vi.waitFor(() => expect(w.transport.sent.length).toBeGreaterThanOrEqual(2))
    const requests = w.transport.sent.length

    w.setPrefs({ ...defaultAiPrefs(), enabled: false, provider: 'gemini' })
    w.transport.release()
    await settle()

    expect(w.transport.sent).toHaveLength(requests)
    expect(w.transport.sent.every((s) => s.signal?.aborted)).toBe(true)
    expect(typesOf(w.events)).toStrictEqual(['meta'])
    await expectNoLeak(w)
  })
})
