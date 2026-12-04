// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { anthropic } from './anthropic'
import { play, playEverySplit } from './streamTest'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'anthropic', name), 'utf8')
const json = (name: string): unknown => JSON.parse(fixture(name))

const KEY = 'sk-ant-test-0123456789'

describe('anthropic requests', () => {
  it('lists models with the key in x-api-key and never in the URL', () => {
    const req = anthropic.modelsRequest(KEY)
    expect(req.method).toBe('GET')
    expect(req.url).toBe('https://api.anthropic.com/v1/models?limit=1000')
    expect(req.headers['x-api-key']).toBe(KEY)
    expect(req.headers['anthropic-version']).toBe('2023-06-01')
    expect(req.url).not.toContain(KEY)
  })

  it('pages with the cursor', () => {
    expect(anthropic.modelsRequest(KEY, 'claude-2-gone').url).toBe(
      'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-2-gone'
    )
  })

  it('builds the streamed message request', () => {
    const req = anthropic.generateRequest(KEY, 'claude-haiku-5-5', {
      system: 'Be brief.',
      input: 'Summarise this.',
      maxOutputTokens: 777
    })
    expect(req.method).toBe('POST')
    expect(req.url).toBe('https://api.anthropic.com/v1/messages')
    expect(req.headers['x-api-key']).toBe(KEY)
    expect(req.url).not.toContain(KEY)
    expect(req.body).not.toContain(KEY)
    expect(JSON.parse(req.body as string)).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 777,
      system: 'Be brief.',
      messages: [{ role: 'user', content: 'Summarise this.' }],
      stream: true
    })
  })

  it('only ever talks to its own host', () => {
    expect(anthropic.host).toBe('api.anthropic.com')
  })
})

describe('anthropic model list', () => {
  it('keeps active models, newest first, and drops deprecated and retired ones', () => {
    const page = anthropic.parseModels(json('models-page1.json'))
    expect(page.models.map((m) => m.id)).toEqual(['claude-haiku-5-5', 'claude-opus-5-5'])
    expect(page.models[0]).toEqual({
      id: 'claude-haiku-5-5',
      name: 'Claude Haiku 5.5',
      contextTokens: 200000,
      createdAt: '2026-10-20T00:00:00.000Z'
    })
    expect(page.nextPage).toBe('claude-2-gone')
  })

  it('ends paging when there is no more, and falls back to the id for a name', () => {
    const page = anthropic.parseModels(json('models-page2.json'))
    expect(page.nextPage).toBeUndefined()
    expect(page.models.map((m) => [m.id, m.name])).toEqual([
      ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
      ['claude-no-name', 'claude-no-name']
    ])
    expect(page.models[1].createdAt).toBeUndefined()
    expect(page.models[1].contextTokens).toBeUndefined()
  })

  it.each([null, 'x', {}, { data: 'x' }, { data: [null, 5, {}] }])('survives %j', (bad) => {
    expect(anthropic.parseModels(bad)).toEqual({ models: [], nextPage: undefined })
  })
})

describe('anthropic stream', () => {
  it('yields the text deltas in order and ends at message_stop, wherever the bytes are cut', async () => {
    const stream = fixture('stream-text.sse')
    for (const played of await playEverySplit(anthropic, stream)) {
      expect(played).toEqual({ text: 'Hello, wörld!', end: { truncated: false }, error: null })
    }
  })

  it('ends truncated on max_tokens', async () => {
    expect(await play(anthropic, fixture('stream-max-tokens.sse'))).toEqual({
      text: 'Cut of',
      end: { truncated: true },
      error: null
    })
  })

  it('reports a refusal as ai-refused', async () => {
    expect(await play(anthropic, fixture('stream-refusal.sse'))).toEqual({
      text: 'I can',
      end: null,
      error: { code: 'ai-refused' }
    })
  })

  it('maps an error event in the stream', async () => {
    expect(await play(anthropic, fixture('stream-error.sse'))).toEqual({
      text: 'Partial',
      end: null,
      error: { code: 'ai-overloaded' }
    })
  })

  it('skips events it does not know and data that is not JSON', () => {
    expect(anthropic.parseEvent({ data: 'not json' })).toEqual({ type: 'skip' })
    expect(anthropic.parseEvent({ data: '{"type":"brand_new_event"}' })).toEqual({ type: 'skip' })
    expect(anthropic.parseEvent({ data: '[1]' })).toEqual({ type: 'skip' })
  })

  it.each([
    ['overloaded_error', { code: 'ai-overloaded' }],
    ['rate_limit_error', { code: 'ai-rate-limit' }],
    ['authentication_error', { code: 'ai-auth' }],
    ['permission_error', { code: 'ai-auth' }],
    ['not_found_error', { code: 'ai-model-unavailable' }],
    ['billing_error', { code: 'ai-quota' }],
    ['request_too_large', { code: 'ai-too-long' }],
    ['api_error', { code: 'http', status: 500 }]
  ])('maps an in-stream %s', (type, expected) => {
    const step = anthropic.parseEvent({
      data: JSON.stringify({ type: 'error', error: { type, message: 'x' } })
    })
    expect(step).toEqual({ type: 'error', error: expected })
  })
})

describe('anthropic errors', () => {
  const body = (type: string, message = 'm', details?: object): unknown => ({
    type: 'error',
    error: { type, message, ...(details ? { details } : {}) }
  })

  it.each([
    [
      400,
      body('invalid_request_error', 'prompt is too long: 250000 tokens > 200000 maximum'),
      'ai-too-long'
    ],
    [
      400,
      body('invalid_request_error', 'Your credit balance is too low to access the API.'),
      'ai-quota'
    ],
    [
      400,
      body('invalid_request_error', 'You have reached your specified workspace API usage limits.'),
      'ai-quota'
    ],
    [401, body('authentication_error', 'invalid x-api-key'), 'ai-auth'],
    [402, body('billing_error'), 'ai-quota'],
    [403, body('permission_error'), 'ai-auth'],
    [404, body('not_found_error', 'model: nope'), 'ai-model-unavailable'],
    [413, body('request_too_large'), 'ai-too-long'],
    [429, body('rate_limit_error'), 'ai-rate-limit'],
    [
      429,
      body('rate_limit_error', 'limits', { error_code: 'enforced_spend_limit_reached' }),
      'ai-quota'
    ],
    [503, body('overloaded_error'), 'ai-overloaded'],
    [529, body('overloaded_error'), 'ai-overloaded']
  ])('maps %i %#', (status, errorBody, code) => {
    expect(anthropic.mapError(status as number, errorBody)).toEqual({ code })
  })

  it('keeps the status for anything else, and for an unparseable body', () => {
    expect(anthropic.mapError(500, body('api_error'))).toEqual({ code: 'http', status: 500 })
    expect(anthropic.mapError(400, body('invalid_request_error', 'bad field'))).toEqual({
      code: 'http',
      status: 400
    })
    for (const bad of [undefined, null, '<html>', 42, [], { error: 'x' }]) {
      expect(anthropic.mapError(502, bad)).toEqual({ code: 'http', status: 502 })
      expect(anthropic.mapError(401, bad)).toEqual({ code: 'ai-auth' })
      expect(anthropic.mapError(529, bad)).toEqual({ code: 'ai-overloaded' })
    }
  })

  it('never returns the provider’s own message', () => {
    const mapped = anthropic.mapError(
      400,
      body('invalid_request_error', 'SECRET-WORDING bad field')
    )
    expect(JSON.stringify(mapped)).not.toContain('SECRET-WORDING')
  })
})
