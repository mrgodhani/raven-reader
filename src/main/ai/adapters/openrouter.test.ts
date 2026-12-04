// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openrouter } from './openrouter'
import { play, playEverySplit } from './streamTest'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'openrouter', name), 'utf8')

const KEY = 'sk-or-v1-test-0123456789'

describe('openrouter requests', () => {
  it('lists the key-scoped models with a bearer key and none in the URL', () => {
    expect(openrouter.modelsRequest(KEY)).toEqual({
      method: 'GET',
      url: 'https://openrouter.ai/api/v1/models/user',
      headers: { authorization: `Bearer ${KEY}` }
    })
  })

  it('checks a key with GET /api/v1/key', () => {
    expect(openrouter.keyCheckRequest?.(KEY)).toEqual({
      method: 'GET',
      url: 'https://openrouter.ai/api/v1/key',
      headers: { authorization: `Bearer ${KEY}` }
    })
  })

  it('posts system and user messages, with no attribution headers', () => {
    const req = openrouter.generateRequest(KEY, 'openai/gpt-5', {
      system: 'Be brief.',
      input: 'Summarise this.',
      maxOutputTokens: 640
    })
    expect(req.method).toBe('POST')
    expect(req.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(req.url + req.body).not.toContain(KEY)
    expect(Object.keys(req.headers).map((h) => h.toLowerCase())).not.toEqual(
      expect.arrayContaining(['http-referer'])
    )
    expect(Object.keys(req.headers).map((h) => h.toLowerCase())).not.toContain('x-title')
    expect(JSON.parse(req.body as string)).toEqual({
      model: 'openai/gpt-5',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Summarise this.' }
      ],
      max_tokens: 640,
      stream: true
    })
  })

  it('only ever talks to its own host', () => {
    expect(openrouter.host).toBe('openrouter.ai')
  })
})

describe('openrouter model list', () => {
  it('keeps text-output models, newest first, with the context length', () => {
    const { models } = openrouter.parseModels(JSON.parse(fixture('models.json')))
    expect(models.map((m) => m.id)).toEqual([
      'google/gemini-3-flash-image',
      'anthropic/claude-haiku-5-5',
      'openai/gpt-5',
      'meta/llama-9',
      'mistral/nameless'
    ])
    expect(models[1]).toEqual({
      id: 'anthropic/claude-haiku-5-5',
      name: 'Anthropic: Claude Haiku 5.5',
      contextTokens: 200000,
      createdAt: new Date(1790000000 * 1000).toISOString()
    })
  })

  it('drops a model that cannot write text, and names a nameless one by its id', () => {
    const { models } = openrouter.parseModels(JSON.parse(fixture('models.json')))
    expect(models.map((m) => m.id)).not.toContain('google/gemini-3-flash-image-only')
    expect(models.find((m) => m.id === 'mistral/nameless')?.name).toBe('mistral/nameless')
  })

  it.each([null, 3, {}, { data: 'x' }, { data: [null, {}, { id: 5 }] }])('survives %j', (bad) => {
    expect(openrouter.parseModels(bad).models).toEqual([])
  })
})

describe('openrouter stream', () => {
  it('yields the deltas in order, ignores comment lines, and ends at the finish reason, wherever the bytes are cut', async () => {
    for (const played of await playEverySplit(openrouter, fixture('stream-text.sse'))) {
      expect(played).toEqual({ text: 'Hello, wörld!', end: { truncated: false }, error: null })
    }
  })

  it('ends at [DONE] when no finish reason came', async () => {
    expect(await play(openrouter, fixture('stream-done-only.sse'))).toEqual({
      text: 'No finish reason',
      end: { truncated: false },
      error: null
    })
  })

  it('ends truncated on finish_reason length, after that chunk’s text', async () => {
    expect(await play(openrouter, fixture('stream-length.sse'))).toEqual({
      text: 'Cut off',
      end: { truncated: true },
      error: null
    })
  })

  it('reports content_filter as ai-refused', async () => {
    expect(await play(openrouter, fixture('stream-filter.sse'))).toEqual({
      text: 'Begin',
      end: null,
      error: { code: 'ai-refused' }
    })
  })

  it('maps a mid-stream error object', async () => {
    expect(await play(openrouter, fixture('stream-error.sse'))).toEqual({
      text: 'Partial',
      end: null,
      error: { code: 'ai-overloaded' }
    })
  })

  it('skips data that is not JSON and chunks with nothing in them', () => {
    expect(openrouter.parseEvent({ data: 'nope' })).toEqual({ type: 'skip' })
    expect(openrouter.parseEvent({ data: '{"choices":[]}' })).toEqual({ type: 'skip' })
    expect(
      openrouter.parseEvent({ data: '{"choices":[{"delta":{"content":""},"finish_reason":null}]}' })
    ).toEqual({ type: 'skip' })
  })
})

describe('openrouter errors', () => {
  const body = (code: number, message = 'm', metadata?: object): unknown => ({
    error: { code, message, ...(metadata ? { metadata } : {}) }
  })

  it.each([
    [400, body(400, 'maximum context length is 8192 tokens'), 'ai-too-long'],
    [401, body(401, 'No auth credentials found'), 'ai-auth'],
    [402, body(402, 'Insufficient credits'), 'ai-quota'],
    [
      403,
      body(403, 'Your chosen model requires moderation', {
        reasons: ['violence'],
        flagged_input: 'x'
      }),
      'ai-refused'
    ],
    [403, body(403, 'Key lacks permission'), 'ai-auth'],
    [404, body(404, 'No endpoints found'), 'ai-model-unavailable'],
    [408, body(408), 'timeout'],
    [429, body(429), 'ai-rate-limit'],
    [502, body(502), 'ai-overloaded'],
    [503, body(503), 'ai-overloaded']
  ])('maps %i %#', (status, errorBody, code) => {
    expect(openrouter.mapError(status as number, errorBody)).toEqual({ code })
  })

  it('keeps the status for anything else, and for an unparseable body', () => {
    expect(openrouter.mapError(400, body(400, 'bad field'))).toEqual({ code: 'http', status: 400 })
    expect(openrouter.mapError(500, body(500))).toEqual({ code: 'http', status: 500 })
    for (const bad of [undefined, null, '<html>', 5, [], { error: 'x' }]) {
      expect(openrouter.mapError(500, bad)).toEqual({ code: 'http', status: 500 })
      expect(openrouter.mapError(402, bad)).toEqual({ code: 'ai-quota' })
      expect(openrouter.mapError(429, bad)).toEqual({ code: 'ai-rate-limit' })
    }
  })

  it('never returns the provider’s own message', () => {
    expect(JSON.stringify(openrouter.mapError(400, body(400, 'SECRET-WORDING')))).not.toContain(
      'SECRET-WORDING'
    )
  })
})
