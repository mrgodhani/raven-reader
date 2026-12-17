// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  FIRST_CHUNK_CHARS,
  NARRATION_MAX_CHARS,
  NARRATION_SPEEDS,
  SPEECH_FACTS,
  canSpeak,
  parseNarrationArgs,
  splitForSpeech
} from './narration'

describe('constants', () => {
  it('holds the planned limits and speeds', () => {
    expect(NARRATION_MAX_CHARS).toBe(10_000)
    expect(FIRST_CHUNK_CHARS).toBe(400)
    expect([...NARRATION_SPEEDS]).toEqual([1, 1.25, 1.5, 2])
  })

  it('speaks with Gemini only, with 30 distinct voices and a default among them', () => {
    expect(Object.keys(SPEECH_FACTS)).toEqual(['gemini'])
    const facts = SPEECH_FACTS.gemini!
    expect(facts.model).toBe('gemini-3.8-flash-tts')
    expect(facts.voices).toHaveLength(30)
    expect(new Set(facts.voices).size).toBe(30)
    expect(facts.voices[0]).toBe('Zephyr')
    expect(facts.voices[29]).toBe('Sulafat')
    expect(facts.defaultVoice).toBe('Kore')
    expect(facts.voices).toContain(facts.defaultVoice)
    expect(facts.maxChunkChars).toBe(1500)
  })
})

describe('canSpeak', () => {
  it('is true for Gemini and false for other providers and null', () => {
    expect(canSpeak('gemini')).toBe(true)
    expect(canSpeak('anthropic')).toBe(false)
    expect(canSpeak('openai')).toBe(false)
    expect(canSpeak(null)).toBe(false)
  })
})

describe('parseNarrationArgs', () => {
  it('rebuilds the arguments from known fields', () => {
    expect(parseNarrationArgs({ articleId: 'a1', text: 'full' })).toEqual({
      articleId: 'a1',
      text: 'full'
    })
    expect(parseNarrationArgs({ articleId: 'a1', text: 'feed' })).toEqual({
      articleId: 'a1',
      text: 'feed'
    })
  })

  it('drops extra fields', () => {
    const out = parseNarrationArgs({ articleId: 'a1', text: 'feed', voice: 'x', key: 'secret' })
    expect(out).toEqual({ articleId: 'a1', text: 'feed' })
    expect(Object.keys(out!)).toEqual(['articleId', 'text'])
  })

  it('refuses a bad id, a bad text value and anything that is not an object', () => {
    expect(parseNarrationArgs({ articleId: '', text: 'feed' })).toBeNull()
    expect(parseNarrationArgs({ articleId: 'a'.repeat(501), text: 'feed' })).toBeNull()
    expect(parseNarrationArgs({ articleId: 7, text: 'feed' })).toBeNull()
    expect(parseNarrationArgs({ text: 'feed' })).toBeNull()
    expect(parseNarrationArgs({ articleId: 'a1', text: 'html' })).toBeNull()
    expect(parseNarrationArgs({ articleId: 'a1' })).toBeNull()
    for (const v of [null, undefined, 'a1', 3, [], [{ articleId: 'a1', text: 'feed' }]]) {
      expect(parseNarrationArgs(v)).toBeNull()
    }
  })
})

/** Whitespace-insensitive: the split may only change where whitespace falls. */
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()

function check(pieces: string[], text: string, first: number, max: number, glue = ' '): void {
  for (const [i, p] of pieces.entries()) {
    expect(p.trim(), `piece ${i} is empty`).not.toBe('')
    expect(p.length, `piece ${i} too long`).toBeLessThanOrEqual(i === 0 ? first : max)
  }
  expect(squash(pieces.join(glue))).toBe(squash(text))
}

describe('splitForSpeech', () => {
  it('returns one piece for short text, and none for empty text', () => {
    expect(splitForSpeech('Hello there.', 400, 1500)).toEqual(['Hello there.'])
    expect(splitForSpeech('', 400, 1500)).toEqual([])
    expect(splitForSpeech('  \n\n ', 400, 1500)).toEqual([])
  })

  it('makes a short first piece, then pieces up to the limit, cut at sentences', () => {
    const sentence = 'This is a sentence of moderate length. '
    const text = sentence.repeat(200).trim()
    const pieces = splitForSpeech(text, 100, 500)
    check(pieces, text, 100, 500)
    expect(pieces.length).toBeGreaterThan(3)
    expect(pieces[0]!.length).toBeLessThanOrEqual(100)
    for (const p of pieces) expect(p.endsWith('.')).toBe(true)
  })

  it('prefers a paragraph break to a sentence break', () => {
    const para1 = 'First one. Second one. Third one.'
    const para2 = 'Next paragraph here. It goes on.'
    const text = `${para1}\n\n${para2}`
    const pieces = splitForSpeech(text, para1.length + 5, 1000)
    expect(pieces).toEqual([para1, para2])
  })

  it('cuts one over-long sentence at a word, never mid-word', () => {
    const words = Array.from({ length: 300 }, (_, i) => `word${i}`)
    const text = words.join(' ') + '.'
    const pieces = splitForSpeech(text, 50, 120)
    check(pieces, text, 50, 120)
    const all = new Set(text.replace('.', '').split(' '))
    for (const p of pieces) {
      for (const w of p.replace('.', '').split(' ')) expect(all.has(w), w).toBe(true)
    }
  })

  it('cuts text with no spaces at a sentence mark, else at the limit', () => {
    const ja = '今日は晴れです。明日は雨でしょう。'.repeat(30)
    const pieces = splitForSpeech(ja, 40, 100)
    check(pieces, ja, 40, 100, '')
    expect(pieces.length).toBeGreaterThan(2)
    for (const p of pieces) expect(p.endsWith('。')).toBe(true)

    const zh = '没有标点的很长的一段文字'.repeat(40)
    const cut = splitForSpeech(zh, 30, 90)
    expect(cut.join('')).toBe(zh)
    expect(cut[0]!.length).toBe(30)
    for (const p of cut.slice(1, -1)) expect(p.length).toBe(90)
  })

  it('does not split a surrogate pair at a hard cut', () => {
    const text = '😀'.repeat(100)
    const pieces = splitForSpeech(text, 11, 21)
    expect(pieces.join('')).toBe(text)
    for (const p of pieces) expect(p).toMatch(/^(?:😀)+$/u)
  })

  it('leaves Arabic and Hebrew text unchanged by the split', () => {
    const ar = 'مرحبا بالعالم. هذه جملة طويلة إلى حد ما؟ نعم! '.repeat(40).trim()
    const he = 'שלום עולם. זה משפט ארוך למדי? כן! '.repeat(40).trim()
    for (const text of [ar, he]) {
      const pieces = splitForSpeech(text, 80, 300)
      check(pieces, text, 80, 300)
      expect(pieces.length).toBeGreaterThan(2)
      expect(pieces.join(' ')).toBe(text)
    }
  })

  it('never makes an empty piece with runs of blank lines', () => {
    const text = ('Alpha beta gamma.\n\n\n\n   \n\n' + 'Delta epsilon.\n\n').repeat(30)
    const pieces = splitForSpeech(text, 40, 90)
    check(pieces, text, 40, 90)
  })
})
