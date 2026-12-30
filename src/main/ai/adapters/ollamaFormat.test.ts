// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CodedError } from '../../../shared/errors'
import {
  canChat,
  chatBody,
  createChatParser,
  errorText,
  isTooLong,
  parseTags
} from './ollamaFormat'
import type { StreamStep } from './types'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'ollama', name), 'utf8')

const FAILED: CodedError = { code: 'ollama-failed' }

/** Every step of a stream, with the pieces of text joined into one. */
function play(lines: string[]): { text: string; rest: StreamStep[] } {
  const parse = createChatParser(() => FAILED)
  const steps = lines.flatMap((data) => {
    const out = parse({ data })
    const all = (Array.isArray(out) ? out : [out]) as StreamStep[]
    return all.filter((s) => s.type !== 'skip')
  })
  return {
    text: steps.map((s) => (s.type === 'text' ? s.text : '')).join(''),
    rest: steps.filter((s) => s.type !== 'text')
  }
}
const linesOf = (text: string): string[] => text.trim().split('\n')
const say = (content: string): string => JSON.stringify({ message: { content }, done: false })
const DONE = JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop' })

describe('chatBody', () => {
  const req = { system: 'Be brief.', input: 'Hi', maxOutputTokens: 64 }

  it('never lets Ollama trim or slide the prompt, and turns thinking off', () => {
    expect(JSON.parse(chatBody('m', req))).toEqual({
      model: 'm',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Hi' }
      ],
      stream: true,
      think: false,
      truncate: false,
      shift: false,
      options: { num_predict: 64 }
    })
  })

  it('asks for a context only when it is given one', () => {
    const body = JSON.parse(chatBody('m', { ...req, contextTokens: 8192 }))
    expect(body.options).toEqual({ num_predict: 64, num_ctx: 8192 })
  })
})

describe('the chat parser on recorded replies', () => {
  it('reads a finished answer', () => {
    const { text, rest } = play(linesOf(fixture('chat.ndjson')))
    expect(text).toMatch(/^Hello/)
    expect(rest).toEqual([{ type: 'end' }])
  })

  it('marks an answer that ran out of room', () => {
    const { text, rest } = play(linesOf(fixture('chat-cut.ndjson')))
    expect(text).not.toBe('')
    expect(rest).toEqual([{ type: 'end', truncated: true }])
  })

  it('does not end a stream that never said done', () => {
    expect(play(linesOf(fixture('chat.ndjson')).slice(0, -1)).rest).toEqual([])
  })

  it('ends with an error line, even after text', () => {
    const { text, rest } = play([say('Half an'), '{"error":"llama runner process has terminated"}'])
    expect(text).toBe('Half an')
    expect(rest).toEqual([{ type: 'error', error: FAILED }])
  })

  it('skips what isn’t an object, and never shows separate thinking', () => {
    const thinking = JSON.stringify({ message: { content: '', thinking: 'Hmm' }, done: false })
    expect(play(['nonsense', '[]', 'null', '{}', thinking, say('Yes'), DONE])).toEqual({
      text: 'Yes',
      rest: [{ type: 'end' }]
    })
  })
})

describe('a <think> block written as text', () => {
  it.each([
    ['at the start', '<think>Let me see.</think>\n\nThe answer.', 'The answer.'],
    ['after white space', '\n <think>\nA < b\n</think>The answer.', 'The answer.'],
    ['empty', '<think></think>The answer.', 'The answer.'],
    ['never closed', '<think>Let me see, the answer', ''],
    ['later in the text, which stays', 'Use <think>x</think> here.', 'Use <think>x</think> here.'],
    ['only begun, which stays', '<thin', '<thin'],
    ['nothing but white space, which is no answer', '\n \n', ''],
    ['a different tag, which stays', '<thing>x</thing>', '<thing>x</thing>']
  ])('%s', (_name, written, shown) => {
    expect(play([say(written), DONE]).text).toBe(shown)
    expect(play([...[...written].map(say), DONE]).text).toBe(shown)
    for (let i = 1; i < written.length; i++)
      expect(play([say(written.slice(0, i)), say(written.slice(i)), DONE]).text).toBe(shown)
  })

  it('starts afresh for each request', () => {
    expect(play([say('<think>x')]).text).toBe('')
    expect(play([say('Hello')]).text).toBe('Hello')
  })
})

describe('parseTags and canChat', () => {
  it('keeps chat models and those that don’t say', () => {
    const rows = parseTags({
      models: [
        { name: 'a', capabilities: ['completion', 'tools'] },
        { name: 'b', capabilities: ['embedding'] },
        { model: 'c' },
        { name: 'd', capabilities: [] },
        { name: '' },
        null,
        'x'
      ]
    })
    expect(rows?.filter(canChat).map((m) => m.name)).toEqual(['a', 'c'])
  })

  it('reads an empty list, and refuses what isn’t one', () => {
    expect(parseTags({ models: [] })).toEqual([])
    expect(parseTags({ models: null })).toEqual([])
    for (const json of [null, [], 'x', {}, { models: 'x' }]) expect(parseTags(json)).toBeNull()
  })
})

describe('too long', () => {
  it.each(['too-long-0.30.json', 'too-long-0.40.json'])('knows the wording of %s', (name) => {
    expect(isTooLong(errorText(JSON.parse(fixture(name))))).toBe(true)
  })

  it('knows the third form, and nothing else', () => {
    expect(isTooLong('input exceeds maximum context length')).toBe(true)
    expect(isTooLong('"all-minilm:local" does not support chat')).toBe(false)
    expect(isTooLong(errorText({ error: { message: 'x' } }))).toBe(false)
    expect(isTooLong(errorText(null))).toBe(false)
  })
})
