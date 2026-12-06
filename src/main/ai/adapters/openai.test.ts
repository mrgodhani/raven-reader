// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OPENAI_EXCLUDED, openai } from './openai'
import { play, playEverySplit } from './streamTest'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'openai', name), 'utf8')

const KEY = 'sk-proj-test-0123456789'

describe('openai requests', () => {
  it('lists models with a bearer key and none in the URL', () => {
    const req = openai.modelsRequest(KEY)
    expect(req).toEqual({
      method: 'GET',
      url: 'https://api.openai.com/v1/models',
      headers: { authorization: `Bearer ${KEY}` }
    })
  })

  it('posts a streamed Responses request that asks OpenAI not to store it', () => {
    const req = openai.generateRequest(KEY, 'gpt-5-mini', {
      system: 'Be brief.',
      input: 'Summarise this.',
      maxOutputTokens: 900
    })
    expect(req.method).toBe('POST')
    expect(req.url).toBe('https://api.openai.com/v1/responses')
    expect(req.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(req.url + req.body).not.toContain(KEY)
    expect(JSON.parse(req.body as string)).toEqual({
      model: 'gpt-5-mini',
      instructions: 'Be brief.',
      input: 'Summarise this.',
      max_output_tokens: 900,
      stream: true,
      store: false
    })
  })

  it('only ever talks to its own host', () => {
    expect(openai.host).toBe('api.openai.com')
  })
})

describe('openai model list', () => {
  it('drops embedding, moderation, audio, speech, transcription, realtime, image, search and legacy families', () => {
    const { models, nextPage } = openai.parseModels(JSON.parse(fixture('models.json')))
    expect(nextPage).toBeUndefined()
    expect(models.map((m) => m.id)).toEqual(['gpt-5-mini', 'gpt-5', 'gpt-4o-mini', 'no-date-model'])
  })

  it('sorts by created, newest first, with the id as the name', () => {
    const { models } = openai.parseModels(JSON.parse(fixture('models.json')))
    expect(models[0]).toEqual({
      id: 'gpt-5-mini',
      name: 'gpt-5-mini',
      createdAt: new Date(1790000000 * 1000).toISOString()
    })
  })

  it('has one exported exclusion list', () => {
    expect(OPENAI_EXCLUDED.length).toBeGreaterThan(5)
    expect(OPENAI_EXCLUDED.every((p) => p instanceof RegExp)).toBe(true)
  })

  it.each([null, 3, {}, { data: 'x' }, { data: [null, {}, { id: 5 }] }])('survives %j', (bad) => {
    expect(openai.parseModels(bad).models).toEqual([])
  })
})

describe('openai stream', () => {
  it('yields output_text deltas in order and ends at response.completed, wherever the bytes are cut', async () => {
    for (const played of await playEverySplit(openai, fixture('stream-text.sse'))) {
      expect(played).toEqual({ text: 'Hello, wörld!', end: { truncated: false }, error: null })
    }
  })

  it('ends truncated when the response is incomplete for max_output_tokens', async () => {
    expect(await play(openai, fixture('stream-incomplete.sse'))).toEqual({
      text: 'Cut of',
      end: { truncated: true },
      error: null
    })
  })

  it('reports an incomplete response for content_filter as ai-refused', async () => {
    expect(await play(openai, fixture('stream-content-filter.sse'))).toEqual({
      text: 'Begin',
      end: null,
      error: { code: 'ai-refused' }
    })
  })

  it('reports a refusal as ai-refused', async () => {
    expect(await play(openai, fixture('stream-refusal.sse'))).toEqual({
      text: '',
      end: null,
      error: { code: 'ai-refused' }
    })
  })

  it('maps response.failed and error events', async () => {
    expect(await play(openai, fixture('stream-failed.sse'))).toEqual({
      text: 'Partial',
      end: null,
      error: { code: 'ai-rate-limit' }
    })
    expect(await play(openai, fixture('stream-error.sse'))).toEqual({
      text: '',
      end: null,
      error: { code: 'ai-too-long' }
    })
  })

  it('gives an unmapped failure as an HTTP 500', () => {
    const out = openai.parseEvent({
      data: JSON.stringify({
        type: 'response.failed',
        response: { error: { code: 'server_error', message: 'x' } }
      })
    })
    expect(out).toEqual({ type: 'error', error: { code: 'http', status: 500 } })
  })

  it('skips what it does not know, and data that is not JSON', () => {
    expect(openai.parseEvent({ data: 'nope' })).toEqual({ type: 'skip' })
    expect(openai.parseEvent({ data: '{"type":"response.new_thing"}' })).toEqual({ type: 'skip' })
    expect(openai.parseEvent({ data: '{"type":"response.output_text.delta","delta":""}' })).toEqual(
      { type: 'skip' }
    )
  })
})

describe('openai errors', () => {
  const body = (code: string | null, type = 'x', message = 'm'): unknown => ({
    error: { message, type, param: null, code }
  })

  it.each([
    [401, body('invalid_api_key', 'invalid_request_error'), 'ai-auth'],
    [403, body(null, 'x'), 'ai-auth'],
    [404, body('model_not_found', 'invalid_request_error'), 'ai-model-unavailable'],
    [400, body('model_not_found', 'invalid_request_error'), 'ai-model-unavailable'],
    [400, body('context_length_exceeded', 'invalid_request_error'), 'ai-too-long'],
    [413, body(null), 'ai-too-long'],
    [429, body('insufficient_quota', 'insufficient_quota'), 'ai-quota'],
    [429, body('rate_limit_exceeded', 'requests'), 'ai-rate-limit'],
    [503, body('server_is_overloaded', 'server_error'), 'ai-overloaded']
  ])('maps %i %#', (status, errorBody, code) => {
    expect(openai.mapError(status as number, errorBody)).toEqual({ code })
  })

  it('tells quota from rate limit by the message when the code is missing', () => {
    expect(
      openai.mapError(
        429,
        body(
          null,
          'x',
          'You exceeded your current quota, please check your plan and billing details.'
        )
      )
    ).toEqual({ code: 'ai-quota' })
  })

  it('keeps the status for anything else, and for an unparseable body', () => {
    expect(openai.mapError(500, body('server_error'))).toEqual({ code: 'http', status: 500 })
    expect(openai.mapError(400, body('invalid_value'))).toEqual({ code: 'http', status: 400 })
    for (const bad of [undefined, null, '<html>', 5, [], { error: 'x' }]) {
      expect(openai.mapError(500, bad)).toEqual({ code: 'http', status: 500 })
      expect(openai.mapError(401, bad)).toEqual({ code: 'ai-auth' })
      expect(openai.mapError(429, bad)).toEqual({ code: 'ai-rate-limit' })
    }
  })

  it('never returns the provider’s own message', () => {
    expect(
      JSON.stringify(openai.mapError(400, body('invalid_value', 'x', 'SECRET-WORDING')))
    ).not.toContain('SECRET-WORDING')
  })
})
