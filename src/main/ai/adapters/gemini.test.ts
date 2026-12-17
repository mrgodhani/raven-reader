// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PROVIDER_INFO } from '../../../shared/ai/providers'
import { wavSeconds } from '../../../shared/ai/wav'
import { gemini } from './gemini'
import { adapters } from './index'
import { play, playEverySplit } from './streamTest'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'gemini', name), 'utf8')
const json = (name: string): unknown => JSON.parse(fixture(name))

const KEY = 'AIzaSy-test-0123456789'

describe('gemini requests', () => {
  it('lists models with the key only in x-goog-api-key', () => {
    const req = gemini.modelsRequest(KEY)
    expect(req.method).toBe('GET')
    expect(req.url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000')
    expect(req.headers['x-goog-api-key']).toBe(KEY)
    expect(req.url).not.toContain(KEY)
    expect(req.url).not.toContain('key=')
  })

  it('follows page tokens', () => {
    expect(gemini.modelsRequest(KEY, 'tok/en=').url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=tok%2Fen%3D'
    )
  })

  it('builds the streamed request with alt=sse and the key in a header', () => {
    const req = gemini.generateRequest(KEY, 'gemini-3-flash', {
      system: 'Be brief.',
      input: 'Summarise this.',
      maxOutputTokens: 500
    })
    expect(req.method).toBe('POST')
    expect(req.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash:streamGenerateContent?alt=sse'
    )
    expect(req.headers['x-goog-api-key']).toBe(KEY)
    expect(req.url + req.body).not.toContain(KEY)
    expect(JSON.parse(req.body as string)).toEqual({
      systemInstruction: { parts: [{ text: 'Be brief.' }] },
      contents: [{ role: 'user', parts: [{ text: 'Summarise this.' }] }],
      generationConfig: { maxOutputTokens: 500 }
    })
  })

  it('encodes a model id that is not a plain slug', () => {
    const req = gemini.generateRequest(KEY, 'a/b?c', { system: '', input: '', maxOutputTokens: 1 })
    expect(req.url).toContain('/models/a%2Fb%3Fc:streamGenerateContent')
  })
})

describe('gemini model list', () => {
  it('keeps text models and drops embedding, image, audio, TTS and live families', () => {
    const page = gemini.parseModels(json('models-page1.json'))
    expect(page.models.map((m) => m.id)).toEqual([
      'gemini-3-pro',
      'gemini-3-flash',
      'gemini-3-flash-lite'
    ])
    expect(page.models[0]).toEqual({
      id: 'gemini-3-pro',
      name: 'Gemini 3 Pro',
      contextTokens: 1048576
    })
    expect(page.nextPage).toBe('page-2-token')
  })

  it('reads the second page, drops what cannot generate, and names a model by its id when it has no name', () => {
    const page = gemini.parseModels(json('models-page2.json'))
    expect(page.models).toEqual([{ id: 'gemma-4', name: 'gemma-4', contextTokens: undefined }])
    expect(page.nextPage).toBeUndefined()
  })

  it.each([null, 7, {}, { models: 'x' }, { models: [null, {}, { name: 5 }] }])(
    'survives %j',
    (bad) => {
      expect(gemini.parseModels(bad).models).toEqual([])
    }
  )
})

describe('gemini stream', () => {
  it('joins the text parts in order, skips thought parts, and ends at STOP, wherever the bytes are cut', async () => {
    for (const played of await playEverySplit(gemini, fixture('stream-text.sse'))) {
      expect(played).toEqual({
        text: 'Hello, wörld! Done.',
        end: { truncated: false },
        error: null
      })
    }
  })

  it('delivers the last chunk’s text and then ends truncated on MAX_TOKENS', async () => {
    expect(await play(gemini, fixture('stream-max-tokens.sse'))).toEqual({
      text: 'Cut off',
      end: { truncated: true },
      error: null
    })
  })

  it('reports a SAFETY finish as ai-refused, keeping the text before it', async () => {
    expect(await play(gemini, fixture('stream-safety.sse'))).toEqual({
      text: 'Begin',
      end: null,
      error: { code: 'ai-refused' }
    })
  })

  it('reports a blocked prompt as ai-refused', async () => {
    expect(await play(gemini, fixture('stream-blocked-prompt.sse'))).toEqual({
      text: '',
      end: null,
      error: { code: 'ai-refused' }
    })
  })

  it.each(['PROHIBITED_CONTENT', 'BLOCKLIST'])(
    'maps the finish reason %s to ai-refused',
    (reason) => {
      const out = gemini.parseEvent({
        data: JSON.stringify({ candidates: [{ finishReason: reason }] })
      })
      expect(out).toEqual([{ type: 'error', error: { code: 'ai-refused' } }])
    }
  )

  it('maps an error object in the stream', async () => {
    expect(await play(gemini, fixture('stream-error.sse'))).toEqual({
      text: 'Partial',
      end: null,
      error: { code: 'ai-overloaded' }
    })
  })

  it('skips an event with nothing to say and data that is not JSON', () => {
    expect(gemini.parseEvent({ data: 'nope' })).toEqual({ type: 'skip' })
    expect(gemini.parseEvent({ data: '{"usageMetadata":{}}' })).toEqual({ type: 'skip' })
    expect(
      gemini.parseEvent({ data: '{"candidates":[{"content":{"parts":[{"text":""}]}}]}' })
    ).toEqual({
      type: 'skip'
    })
  })
})

describe('gemini errors', () => {
  const body = (status: string, message: string, details: unknown[] = []): unknown => ({
    error: { code: 0, message, status, details }
  })

  it.each([
    [
      400,
      body('INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', [
        { reason: 'API_KEY_INVALID' }
      ]),
      'ai-auth'
    ],
    [
      400,
      body(
        'INVALID_ARGUMENT',
        'The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).'
      ),
      'ai-too-long'
    ],
    [401, body('UNAUTHENTICATED', 'x'), 'ai-auth'],
    [403, body('PERMISSION_DENIED', 'x'), 'ai-auth'],
    [404, body('NOT_FOUND', 'models/x is not found'), 'ai-model-unavailable'],
    [413, body('INVALID_ARGUMENT', 'x'), 'ai-too-long'],
    [
      429,
      body('RESOURCE_EXHAUSTED', 'x', [
        { violations: [{ quotaId: 'GenerateRequestsPerMinutePerProject' }] }
      ]),
      'ai-rate-limit'
    ],
    [
      429,
      body('RESOURCE_EXHAUSTED', 'x', [
        { violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }] }
      ]),
      'ai-quota'
    ],
    [503, body('UNAVAILABLE', 'overloaded'), 'ai-overloaded']
  ])('maps %i %#', (status, errorBody, code) => {
    expect(gemini.mapError(status as number, errorBody)).toEqual({ code })
  })

  it('keeps the status for anything else, and for an unparseable body', () => {
    expect(gemini.mapError(500, body('INTERNAL', 'x'))).toEqual({ code: 'http', status: 500 })
    expect(gemini.mapError(400, body('INVALID_ARGUMENT', 'bad field'))).toEqual({
      code: 'http',
      status: 400
    })
    for (const bad of [undefined, null, '<html>', 1, []]) {
      expect(gemini.mapError(500, bad)).toEqual({ code: 'http', status: 500 })
      expect(gemini.mapError(503, bad)).toEqual({ code: 'ai-overloaded' })
      expect(gemini.mapError(403, bad)).toEqual({ code: 'ai-auth' })
    }
  })

  it('never returns the provider’s own message', () => {
    expect(
      JSON.stringify(gemini.mapError(400, body('INVALID_ARGUMENT', 'SECRET-WORDING')))
    ).not.toContain('SECRET-WORDING')
  })
})

// ---- Speech (Interactions API) ----

const speechFixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'gemini-speech', name), 'utf8'))

/** A PCM WAV of silence-ish samples with a RIFF header; 24 kHz mono 16-bit unless told otherwise. */
function makeWav(seconds: number, rate = 24000, channels = 1, bits = 16): Uint8Array {
  const dataBytes = Math.round(seconds * rate) * channels * (bits / 8)
  const out = new Uint8Array(44 + dataBytes)
  const view = new DataView(out.buffer)
  const text = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i)
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, (rate * channels * bits) / 8, true)
  view.setUint16(32, (channels * bits) / 8, true)
  view.setUint16(34, bits, true)
  text(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 44; i < out.length; i++) out[i] = (i * 31) & 0xff
  return out
}

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

/** The documented reply with `data` as given. */
function reply(data: unknown): unknown {
  const json = speechFixture('reply-audio.json') as {
    steps: { content: { data: unknown }[] }[]
  }
  json.steps[0].content[0].data = data
  return json
}

const EMPTY = { ok: false, error: { code: 'ai-empty' } }
const MODEL = 'gemini-3.8-flash-tts'
const SENTINEL_KEY = 'AIzaSy-SENTINEL-KEY-do-not-leak'

describe('gemini speech request', () => {
  it('posts to the Interactions API with the documented body and the key only in a header', () => {
    const req = gemini.speechRequest!(KEY, MODEL, { text: 'Hello, wörld.', voice: 'Kore' })
    expect(req.method).toBe('POST')
    expect(req.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(req.headers).toEqual({ 'x-goog-api-key': KEY, 'content-type': 'application/json' })
    expect(JSON.parse(req.body as string)).toEqual({
      model: MODEL,
      input: [{ type: 'user_input', content: [{ type: 'text', text: 'Hello, wörld.' }] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: 'Kore' }] }
    })
  })

  it('never puts the key in the URL or the body', () => {
    const req = gemini.speechRequest!(SENTINEL_KEY, MODEL, { text: 'x', voice: 'Puck' })
    expect(req.url).not.toContain(SENTINEL_KEY)
    expect(req.url).not.toContain('key=')
    expect(req.body).not.toContain(SENTINEL_KEY)
    expect(req.headers['x-goog-api-key']).toBe(SENTINEL_KEY)
  })

  it('keeps hostile text and voice inside JSON strings', () => {
    const text = '"}],"model":"evil","x":[{"a":"\n '
    const req = gemini.speechRequest!(KEY, MODEL, { text, voice: '"Kore"' })
    const body = JSON.parse(req.body as string)
    expect(body.model).toBe(MODEL)
    expect(body.input[0].content[0].text).toBe(text)
    expect(body.generation_config.speech_config[0].voice).toBe('"Kore"')
  })

  it('reaches only the Gemini host', () => {
    const req = gemini.speechRequest!(KEY, MODEL, { text: 'x', voice: 'Kore' })
    expect(new URL(req.url).host).toBe(PROVIDER_INFO.gemini.host)
    expect(new URL(req.url).host).toBe(gemini.host)
  })

  it('is offered by Gemini alone', () => {
    expect(typeof gemini.parseSpeech).toBe('function')
    for (const id of ['openai', 'anthropic', 'openrouter'] as const) {
      expect(adapters[id].speechRequest).toBeUndefined()
      expect(adapters[id].parseSpeech).toBeUndefined()
    }
  })
})

describe('gemini speech reply', () => {
  const parse = (json: unknown): ReturnType<NonNullable<typeof gemini.parseSpeech>> =>
    gemini.parseSpeech!(json)

  it('decodes the WAV from the documented reply', () => {
    const wav = makeWav(1.2)
    const out = parse(reply(b64(wav)))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.wav).toEqual(wav)
    expect(Object.getPrototypeOf(out.wav)).toBe(Uint8Array.prototype)
    expect(wavSeconds(out.wav)).toBeCloseTo(1.2)
  })

  it('takes the first audio item, past text items and other step types', () => {
    const wav = makeWav(1)
    const out = parse({
      steps: [
        { type: 'user_input', content: [{ type: 'audio', data: b64(makeWav(0.1)) }] },
        { type: 'thought', content: [{ type: 'audio', data: 'junk' }] },
        null,
        { type: 'model_output', content: 'nope' },
        {
          type: 'model_output',
          content: [null, { type: 'text', text: 'Here you go' }, { type: 'audio', data: b64(wav) }]
        },
        { type: 'model_output', content: [{ type: 'audio', data: b64(makeWav(2)) }] }
      ]
    })
    expect(out).toEqual({ ok: true, wav })
  })

  it.each([
    ['a text-only reply', speechFixture('reply-text-only.json')],
    ['a reply with no steps', speechFixture('reply-no-steps.json')],
    ['an error body', speechFixture('error-503.json')],
    ['an empty object', {}],
    ['null', null],
    ['undefined', undefined],
    ['a string', 'UklGRg=='],
    ['a number', 42],
    ['an array', [reply(b64(makeWav(1.2)))]],
    ['steps that is not an array', { steps: { type: 'model_output' } }],
    ['audio with no data', reply(undefined)],
    ['audio whose data is not a string', reply(12345)],
    ['an empty data string', reply('')]
  ])('gives ai-empty for %s', (_name, json) => {
    expect(parse(json)).toEqual(EMPTY)
  })

  it.each([
    ['too short (0.5 s)', makeWav(0.5)],
    ['44.1 kHz', makeWav(1.2, 44100)],
    ['stereo', makeWav(1.2, 24000, 2)],
    ['8-bit', makeWav(1.2, 24000, 1, 8)],
    ['not a WAV at all', new TextEncoder().encode('ID3 this is an mp3, honest '.repeat(100))],
    ['a header with no samples', makeWav(0)]
  ])('gives ai-empty for audio that is %s', (_name, bytes) => {
    expect(parse(reply(b64(bytes)))).toEqual(EMPTY)
  })

  it('accepts exactly one second', () => {
    expect(parse(reply(b64(makeWav(1)))).ok).toBe(true)
  })

  describe('strict base64', () => {
    const good = b64(makeWav(1.2))
    it.each([
      ['an invalid character', good.slice(0, 100) + '*' + good.slice(101)],
      ['URL-safe characters', good.replace(/\+/g, '-').replace(/\//g, '_') + '-_'],
      ['a line break inside', good.slice(0, 76) + '\n' + good.slice(76)],
      ['surrounding spaces', ` ${good} `],
      ['a missing padding', good.replace(/=+$/, '') + (good.endsWith('=') ? '' : 'A')],
      ['padding in the middle', 'AA==' + good],
      ['too much padding', good + '===='],
      ['non-zero trailing bits', good.slice(0, -4) + 'AB=='],
      ['a data URL', `data:audio/wav;base64,${good}`]
    ])('rejects %s', (_name, data) => {
      expect(parse(reply(data))).toEqual(EMPTY)
    })

    it('refuses audio over 16 MiB without decoding it', () => {
      const huge = 'A'.repeat(Math.ceil((16 * 1024 * 1024 + 3) / 3) * 4)
      expect(parse(reply(huge))).toEqual(EMPTY)
    })
  })

  it('never throws on hostile input', () => {
    let deep: unknown = { type: 'audio', data: 'x' }
    for (let i = 0; i < 100_000; i++) deep = [deep]
    const throwing = new Proxy(
      {},
      {
        get() {
          throw new Error('boom')
        },
        has() {
          throw new Error('boom')
        },
        ownKeys() {
          throw new Error('boom')
        },
        getPrototypeOf() {
          throw new Error('boom')
        }
      }
    )
    const getter = {
      get steps(): unknown {
        throw new Error('boom')
      }
    }
    const hostile: unknown[] = [
      { steps: deep },
      { steps: [{ type: 'model_output', content: deep }] },
      throwing,
      { steps: [throwing] },
      { steps: [{ type: 'model_output', content: [throwing] }] },
      getter,
      { steps: [{ type: 'model_output', content: new Array(100_000).fill({ type: 'text' }) }] },
      JSON.parse('{"__proto__":{"steps":[]},"constructor":{"prototype":{}}}')
    ]
    for (const json of hostile) {
      expect(() => parse(json)).not.toThrow()
      expect(parse(json)).toEqual(EMPTY)
    }
  })

  it('never echoes the input in an error', () => {
    const secret = 'SENTINEL-TEXT-the reader’s article'
    for (const json of [
      { steps: [{ type: 'model_output', content: [{ type: 'text', text: secret }] }] },
      reply(secret),
      reply(Buffer.from(secret).toString('base64')),
      { error: { message: secret } }
    ]) {
      const out = parse(json)
      expect(out).toEqual(EMPTY)
      expect(JSON.stringify(out)).not.toContain('SENTINEL')
    }
  })
})

describe('gemini speech errors', () => {
  it.each([
    ['error-401.json', 401, { code: 'ai-auth' }],
    ['error-403.json', 403, { code: 'ai-auth' }],
    ['error-400-key-invalid.json', 400, { code: 'ai-auth' }],
    ['error-400-too-long.json', 400, { code: 'ai-too-long' }],
    ['error-404-model.json', 404, { code: 'ai-model-unavailable' }],
    ['error-429-minute.json', 429, { code: 'ai-rate-limit' }],
    ['error-429-day.json', 429, { code: 'ai-quota' }],
    ['error-503.json', 503, { code: 'ai-overloaded' }],
    ['error-500-unavailable.json', 500, { code: 'ai-overloaded' }],
    ['error-500-internal.json', 500, { code: 'http', status: 500 }]
  ])('maps %s', (name, status, code) => {
    const mapped = gemini.mapError(status, speechFixture(name))
    expect(mapped).toEqual(code)
    expect(JSON.stringify(mapped)).not.toMatch(/message|quota,|overloaded\./)
  })
})
