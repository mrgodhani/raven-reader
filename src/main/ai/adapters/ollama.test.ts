// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  chatRequest,
  checkVersion,
  isCloudName,
  localName,
  mapError,
  parseModels,
  parseShow,
  showRequest,
  tagsRequest,
  versionRequest
} from './ollama'

const json = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'ollama', name), 'utf8'))
const AT = 'http://127.0.0.1:11434'

describe('requests', () => {
  it('uses four paths and sends no key', () => {
    const req = { system: 's', input: 'i', maxOutputTokens: 8, contextTokens: 4096 }
    const all = [
      versionRequest(AT),
      tagsRequest(AT),
      showRequest(AT, 'qwen3'),
      chatRequest(AT, 'qwen3', req)
    ]
    expect(all.map((r) => `${r.method} ${r.url}`)).toEqual([
      `GET ${AT}/api/version`,
      `GET ${AT}/api/tags`,
      `POST ${AT}/api/show`,
      `POST ${AT}/api/chat`
    ])
    for (const r of all) expect(Object.keys(r.headers)).not.toContain('authorization')
    // Show is asked by the plain name, chat by the one that can't leave this computer.
    expect(JSON.parse(all[2].body as string)).toEqual({ model: 'qwen3' })
    expect(JSON.parse(all[3].body as string).model).toBe('qwen3:latest:local')
  })
})

describe('model names', () => {
  it.each([
    ['llama3.2:1b', 'llama3.2:1b:local'],
    ['llama3.2', 'llama3.2:latest:local'],
    ['hf.co/someone/model:Q4', 'hf.co/someone/model:Q4:local'],
    ['localhost:5000/team/model', 'localhost:5000/team/model:latest:local']
  ])('%s is asked for as %s', (name, local) => expect(localName(name)).toBe(local))

  it.each(['gpt-oss:20b-cloud', 'qwen3:cloud', 'team/x:480B-Cloud', 'x:CLOUD'])(
    '%s is a cloud model',
    (name) => expect(isCloudName(name)).toBe(true)
  )
  it.each(['cloud', 'cloud/model', 'mycloud:7b', 'my-cloud', 'x:cloudy', 'x:mycloud'])(
    '%s is not',
    (name) => expect(isCloudName(name)).toBe(false)
  )
})

describe('checkVersion', () => {
  it.each(['0.30.0', '0.40.26', '1.0.0', 'v0.31.2', '0.30.0-rc1', '0.0.0'])('accepts %s', (v) =>
    expect(checkVersion({ version: v })).toBeNull()
  )
  it.each(['0.29.9', '0.5.13', '0.0.1'])('finds %s too old', (v) =>
    expect(checkVersion({ version: v })).toEqual({ code: 'ollama-outdated' })
  )
  it.each([null, [], {}, { version: 5 }, { version: 'latest' }, 'Ollama is running'])(
    'does not take %j for Ollama',
    (reply) => expect(checkVersion(reply)).toEqual({ code: 'ollama-not-found' })
  )
})

describe('parseModels', () => {
  it('lists the recorded chat models and not the embedding one', () => {
    expect(parseModels(json('tags.json'))).toEqual({
      models: [
        { id: 'llama3.2:1b', name: 'llama3.2:1b' },
        { id: 'qwen3:0.6b', name: 'qwen3:0.6b' }
      ]
    })
  })

  const chat = ['completion']
  it('leaves out every kind of cloud model, and a tag Ollama would misread', () => {
    const models = [
      { name: 'gpt-oss:20b-cloud', capabilities: chat },
      { name: 'renamed:latest', capabilities: chat, remote_host: 'https://ollama.com:443' },
      { name: 'other:latest', capabilities: chat, remote_model: 'gpt-oss:20b' },
      { name: 'mine:local', capabilities: chat },
      { name: 'mine:7b' }
    ]
    expect(parseModels({ models })?.models.map((m) => m.id)).toEqual(['mine:7b'])
  })

  it('says when there are only cloud models', () => {
    const cloud = { name: 'gpt-oss:20b-cloud', capabilities: chat }
    expect(parseModels({ models: [cloud] })).toEqual({ models: [], cloudOnly: true })
    expect(parseModels({ models: [] })).toEqual({ models: [] })
    expect(parseModels({ models: [{ name: 'e', capabilities: ['embedding'] }] })).toEqual({
      models: []
    })
    expect(parseModels('x')).toBeNull()
  })
})

describe('parseShow', () => {
  it('reads the recorded models', () => {
    expect(parseShow(json('show-llama.json'))).toEqual({ window: 16_384, thinking: false })
    expect(parseShow(json('show-qwen.json'))).toEqual({ window: 16_384, thinking: true })
  })

  it('takes a small model’s own window, and Raven’s when it isn’t given', () => {
    const info = { 'general.architecture': 'gemma', 'gemma.context_length': 8192 }
    expect(parseShow({ model_info: info })).toEqual({ window: 8192, thinking: false })
    expect(parseShow({})).toEqual({ window: 16_384, thinking: false })
  })

  it('refuses a model that runs elsewhere', () => {
    expect(parseShow({ remote_host: 'https://ollama.com:443' })).toEqual({
      code: 'ollama-cloud-model'
    })
    expect(parseShow('x')).toEqual({ code: 'ollama-failed' })
  })
})

describe('mapError', () => {
  it.each([
    [400, json('too-long-0.30.json'), 'ai-too-long'],
    [400, json('too-long-0.40.json'), 'ai-too-long'],
    [400, { error: '"all-minilm:local" does not support chat' }, 'ollama-failed'],
    [404, { error: "model 'nope' not found" }, 'ai-model-unavailable'],
    [503, { error: 'server busy' }, 'ai-overloaded'],
    [500, { error: 'model requires more system memory' }, 'ollama-failed'],
    [401, { error: 'Unauthorized' }, 'ollama-failed'],
    [307, null, 'ollama-failed']
  ])('%i %j is %s', (status, body, code) => expect(mapError(status, body)).toEqual({ code }))
})
