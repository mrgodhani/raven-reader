// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gemini } from './gemini'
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
