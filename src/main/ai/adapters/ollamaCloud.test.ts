// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ollamaCloud } from './ollamaCloud'

const KEY = 'ollama-test-0123456789'
const headers = { authorization: `Bearer ${KEY}` }

describe('ollama cloud', () => {
  it('asks only ollama.com, with the key in a header', () => {
    expect(ollamaCloud.host).toBe('ollama.com')
    expect(ollamaCloud.modelsRequest(KEY)).toEqual({
      method: 'GET',
      url: 'https://ollama.com/api/tags',
      headers
    })
    // The model list is public, so it can't tell a good key from a bad one.
    expect(ollamaCloud.keyCheckRequest?.(KEY)).toEqual({
      method: 'GET',
      url: 'https://ollama.com/api/balance',
      headers
    })
    const chat = ollamaCloud.generateRequest(KEY, 'hy4', {
      system: 's',
      input: 'i',
      maxOutputTokens: 640
    })
    expect(chat).toMatchObject({ method: 'POST', url: 'https://ollama.com/api/chat' })
    expect(chat.headers).toEqual({ ...headers, 'content-type': 'application/json' })
    expect(chat.body).not.toContain(KEY)
    expect(JSON.parse(chat.body as string)).toMatchObject({
      model: 'hy4',
      truncate: false,
      shift: false,
      options: { num_predict: 640 }
    })
  })

  it('only a 401 on the key check is about the key', () => {
    const despite = ollamaCloud.keyAcceptedDespite as (status: number) => boolean
    expect([402, 403, 404].map(despite)).toEqual([true, true, true])
    expect([401, 429, 500].map(despite)).toEqual([false, false, false])
  })

  it('lists the recorded chat models by name', () => {
    const file = join(__dirname, '__fixtures__', 'ollama', 'tags-cloud.json')
    const { models } = ollamaCloud.parseModels(JSON.parse(readFileSync(file, 'utf8')))
    expect(models.map((m) => m.id)).toEqual([
      'hy4',
      'kimi-k2.7-code',
      'minimax-m3',
      'mistral-large-4'
    ])
    expect(ollamaCloud.parseModels('x')).toEqual({ models: [] })
  })

  it.each([
    [400, { error: 'prompt is longer than the context length' }, { code: 'ai-too-long' }],
    [400, { error: 'other' }, { code: 'http', status: 400 }],
    [401, { error: 'Unauthorized' }, { code: 'ai-auth' }],
    [402, null, { code: 'ai-quota' }],
    [403, null, { code: 'ai-model-unavailable' }],
    [404, null, { code: 'ai-model-unavailable' }],
    [429, null, { code: 'ai-rate-limit' }],
    [500, null, { code: 'ai-overloaded' }],
    [502, null, { code: 'ai-overloaded' }],
    [503, null, { code: 'ai-overloaded' }],
    [418, null, { code: 'http', status: 418 }]
  ])('maps %i %j', (status, body, error) =>
    expect(ollamaCloud.mapError(status, body)).toEqual(error)
  )

  it('reads its stream with a parser per request', () => {
    const parse = ollamaCloud.createParser!()
    expect(ollamaCloud.createParser!()).not.toBe(parse)
    expect(parse({ data: '{"message":{"content":"Hi"},"done":false}' })).toEqual([
      { type: 'text', text: 'Hi' }
    ])
    expect(parse({ data: '{"error":"upstream"}' })).toEqual({
      type: 'error',
      error: { code: 'ai-overloaded' }
    })
  })
})
