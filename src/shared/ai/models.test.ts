import { describe, expect, it } from 'vitest'
import { suggestModel } from './models'
import type { AiModel } from './types'

const m = (id: string, createdAt?: string): AiModel => ({ id, name: id, createdAt })

describe('suggestModel', () => {
  it('picks the newest Haiku for Anthropic', () => {
    const models = [
      m('claude-opus-5-5', '2026-10-30T00:00:00Z'),
      m('claude-haiku-4-5', '2026-01-01T00:00:00Z'),
      m('claude-haiku-5-5', '2026-10-20T00:00:00Z'),
      m('claude-sonnet-5-5', '2026-09-15T00:00:00Z')
    ]
    expect(suggestModel('anthropic', models)).toBe('claude-haiku-5-5')
  })

  it('picks a Flash for Gemini, not Lite, image, audio, TTS or live variants', () => {
    const models = [
      m('gemini-3-pro'),
      m('gemini-3-flash-lite'),
      m('gemini-3-flash-image'),
      m('gemini-3-flash-native-audio'),
      m('gemini-3-flash-preview-tts'),
      m('gemini-3-flash-live'),
      m('gemini-2.5-flash'),
      m('gemini-3-flash')
    ]
    expect(suggestModel('gemini', models)).toBe('gemini-3-flash')
  })

  it('without dates, takes the highest version in the id', () => {
    expect(
      suggestModel('gemini', [m('gemini-2.5-flash'), m('gemini-3-flash'), m('gemini-2-flash')])
    ).toBe('gemini-3-flash')
    expect(suggestModel('gemini', [m('gemini-2.5-flash'), m('gemini-2.10-flash')])).toBe(
      'gemini-2.10-flash'
    )
  })

  it('keeps the list order when nothing tells two models apart', () => {
    expect(suggestModel('gemini', [m('flash-a'), m('flash-b')])).toBe('flash-a')
  })

  it('picks a mini for OpenAI, not audio, realtime or search variants', () => {
    const models = [
      m('gpt-5', '2026-09-01T00:00:00Z'),
      m('gpt-5-mini', '2026-09-02T00:00:00Z'),
      m('gpt-4o-mini-audio-preview', '2026-12-01T00:00:00Z'),
      m('gpt-4o-mini-realtime-preview', '2026-12-01T00:00:00Z'),
      m('gpt-4o-mini-search-preview', '2026-12-01T00:00:00Z'),
      m('gpt-4o-mini', '2025-01-01T00:00:00Z')
    ]
    expect(suggestModel('openai', models)).toBe('gpt-5-mini')
  })

  it('does not take a name that merely contains the letters', () => {
    expect(suggestModel('openai', [m('gpt-5-minimal')])).toBeUndefined()
  })

  it('finds the same families under OpenRouter vendor prefixes', () => {
    const models = [
      m('openai/gpt-5', '2026-09-01T00:00:00Z'),
      m('openai/gpt-5-mini', '2026-09-02T00:00:00Z'),
      m('anthropic/claude-haiku-5-5', '2026-10-20T00:00:00Z'),
      m('google/gemini-3-flash', '2026-11-01T00:00:00Z'),
      m('google/gemini-3-flash-lite', '2026-12-01T00:00:00Z'),
      m('meta/llama-9-mini', '2026-12-02T00:00:00Z')
    ]
    expect(suggestModel('openrouter', models)).toBe('google/gemini-3-flash')
    expect(
      suggestModel(
        'openrouter',
        models.filter((x) => !x.id.startsWith('google/'))
      )
    ).toBe('anthropic/claude-haiku-5-5')
    expect(
      suggestModel(
        'openrouter',
        models.filter((x) => x.id.startsWith('openai/'))
      )
    ).toBe('openai/gpt-5-mini')
  })

  it('does not apply one vendor’s family to another vendor under OpenRouter', () => {
    expect(
      suggestModel('openrouter', [m('meta/llama-9-mini'), m('mistral/haiku-ish')])
    ).toBeUndefined()
  })

  it('returns undefined when nothing matches or the list is empty', () => {
    expect(suggestModel('anthropic', [m('claude-opus-5-5')])).toBeUndefined()
    expect(suggestModel('gemini', [])).toBeUndefined()
  })
})
